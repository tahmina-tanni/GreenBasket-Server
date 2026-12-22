import { HydratedDocument, Schema, Types, model } from "mongoose";
import { slugify } from "../../utils/slugify";
import { ImageAsset, toImageAssets } from "../upload/image.asset";

export const PRODUCT_UNITS = ["kg", "g", "litre", "ml", "piece", "pack", "dozen", "bunch"] as const;
export type ProductUnit = (typeof PRODUCT_UNITS)[number];

export const PRODUCT_AVAILABILITY = ["in_stock", "low_stock", "out_of_stock"] as const;
export type ProductAvailability = (typeof PRODUCT_AVAILABILITY)[number];

export const MAX_PRODUCT_IMAGES = 6;

export interface IProduct {
  store: Types.ObjectId;
  category: Types.ObjectId;
  name: string;
  slug: string;
  description: string;
  images: string[];
  /** URL + Cloudinary public id of every uploaded image in `images`. Never client input. */
  imageAssets: ImageAsset[];
  /** Selling unit, e.g. unit "g" with unitQuantity 500 means "500 g". */
  unit: ProductUnit;
  unitQuantity: number;
  /** Regular price. */
  price: number;
  /** Optional sale price; must be lower than `price`. */
  discountPrice?: number;
  /** Server-calculated: the price a customer pays (sale price when set). Never client input. */
  finalPrice: number;
  /** Server-calculated: whole-number percentage saved. Never client input. */
  discountPercent: number;
  stock: number;
  lowStockThreshold: number;
  isActive: boolean;
  isFeatured: boolean;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface IProductVirtuals {
  availability: ProductAvailability;
}

export type ProductDocument = HydratedDocument<IProduct, IProductVirtuals>;

export const getAvailability = (stock: number, lowStockThreshold: number): ProductAvailability => {
  if (stock <= 0) return "out_of_stock";
  if (stock <= lowStockThreshold) return "low_stock";
  return "in_stock";
};

/** Rounds money to 2 decimal places. */
const money = (value: number) => Math.round(value * 100) / 100;

const productSchema = new Schema<IProduct>(
  {
    store: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    category: { type: Schema.Types.ObjectId, ref: "Category", required: true },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 140 },
    description: { type: String, required: true, trim: true, minlength: 10, maxlength: 3000 },
    images: {
      type: [{ type: String, trim: true, maxlength: 2048 }],
      validate: {
        validator: (value: string[]) => value.length >= 1 && value.length <= MAX_PRODUCT_IMAGES,
        message: `A product needs between 1 and ${MAX_PRODUCT_IMAGES} images`,
      },
    },
    imageAssets: {
      type: [
        {
          _id: false,
          url: { type: String, required: true, maxlength: 2048 },
          publicId: { type: String, required: true, maxlength: 300 },
        },
      ],
      default: [],
    },
    unit: { type: String, enum: PRODUCT_UNITS, required: true },
    unitQuantity: { type: Number, required: true, min: 0.01, default: 1 },
    price: { type: Number, required: true, min: 0.01 },
    discountPrice: {
      type: Number,
      min: 0.01,
      // Document validator: runs on create/save. Updates must load the document and save it.
      validate: {
        validator: function (this: unknown, value: unknown) {
          if (value === undefined || value === null) return true;
          // `this` is the document on save; on query updates it is a Query and price is unknown.
          const price = (this as { price?: unknown }).price;
          return typeof price !== "number" || (typeof value === "number" && value < price);
        },
        message: "Discount price must be lower than the regular price",
      },
    },
    finalPrice: { type: Number, required: true, min: 0 },
    discountPercent: { type: Number, required: true, min: 0, max: 100, default: 0 },
    stock: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: "Stock must be a whole number" },
    },
    lowStockThreshold: { type: Number, required: true, min: 0, default: 10 },
    isActive: { type: Boolean, required: true, default: true },
    isFeatured: { type: Boolean, required: true, default: false },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

productSchema.virtual("availability").get(function (this: IProduct) {
  return getAvailability(this.stock, this.lowStockThreshold);
});

productSchema.index({ store: 1, slug: 1 }, { unique: true });
productSchema.index({ isActive: 1, createdAt: -1 });
productSchema.index({ isActive: 1, isFeatured: 1, createdAt: -1 });
productSchema.index({ isActive: 1, finalPrice: 1 });
productSchema.index({ isActive: 1, discountPercent: -1 });
productSchema.index({ category: 1, isActive: 1, finalPrice: 1 });
productSchema.index({ store: 1, isActive: 1, createdAt: -1 });
productSchema.index({ store: 1, stock: 1 });
productSchema.index(
  { name: "text", description: "text" },
  { weights: { name: 5, description: 1 }, name: "product_text_search" },
);

/**
 * Derived fields are recalculated on every validation, so they always match the prices.
 * Services always load + save products (never query updates) so this hook always runs.
 */
productSchema.pre("validate", function () {
  if (!this.slug && this.name) {
    this.slug = slugify(this.name);
  }
  if (this.isModified("images")) {
    this.imageAssets = toImageAssets(this.images);
  }
  if (typeof this.price === "number") {
    const sale = this.discountPrice;
    const hasDiscount = typeof sale === "number" && sale < this.price;
    this.finalPrice = money(hasDiscount ? sale : this.price);
    this.discountPercent = hasDiscount ? Math.round(((this.price - sale) / this.price) * 100) : 0;
  }
});

export const Product = model<IProduct>("Product", productSchema);
