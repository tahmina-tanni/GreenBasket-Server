import { HydratedDocument, Schema, Types, model } from "mongoose";
import { slugify } from "../../utils/slugify";

export const PRODUCT_UNITS = ["kg", "g", "litre", "ml", "piece", "pack", "dozen", "bunch"] as const;
export type ProductUnit = (typeof PRODUCT_UNITS)[number];

export type ProductAvailability = "in_stock" | "low_stock" | "out_of_stock";

export interface IProduct {
  store: Types.ObjectId;
  category: Types.ObjectId;
  name: string;
  slug: string;
  description: string;
  images: string[];
  /** Selling unit, e.g. unit "g" with unitQuantity 500 means "500 g". */
  unit: ProductUnit;
  unitQuantity: number;
  price: number;
  /** Optional sale price; must be lower than `price`. */
  discountPrice?: number;
  stock: number;
  lowStockThreshold: number;
  isActive: boolean;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface IProductVirtuals {
  finalPrice: number;
  discountPercent: number;
  availability: ProductAvailability;
}

export type ProductDocument = HydratedDocument<IProduct, IProductVirtuals>;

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
        validator: (value: string[]) => value.length >= 1 && value.length <= 6,
        message: "A product needs between 1 and 6 images",
      },
    },
    unit: { type: String, enum: PRODUCT_UNITS, required: true },
    unitQuantity: { type: Number, required: true, min: 0.01, default: 1 },
    price: { type: Number, required: true, min: 0.01 },
    discountPrice: {
      type: Number,
      min: 0,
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
    stock: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: "Stock must be a whole number" },
    },
    lowStockThreshold: { type: Number, required: true, min: 0, default: 10 },
    isActive: { type: Boolean, required: true, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

productSchema.virtual("finalPrice").get(function (this: IProduct) {
  return this.discountPrice ?? this.price;
});

productSchema.virtual("discountPercent").get(function (this: IProduct) {
  if (this.discountPrice === undefined || this.discountPrice === null || !this.price) {
    return 0;
  }
  return Math.round(((this.price - this.discountPrice) / this.price) * 100);
});

productSchema.virtual("availability").get(function (this: IProduct): ProductAvailability {
  if (this.stock <= 0) return "out_of_stock";
  if (this.stock <= this.lowStockThreshold) return "low_stock";
  return "in_stock";
});

productSchema.index({ store: 1, slug: 1 }, { unique: true });
productSchema.index({ isActive: 1, createdAt: -1 });
productSchema.index({ category: 1, isActive: 1, price: 1 });
productSchema.index({ store: 1, isActive: 1, createdAt: -1 });
productSchema.index({ store: 1, stock: 1 });
productSchema.index(
  { discountPrice: 1 },
  { partialFilterExpression: { discountPrice: { $type: "number" } } },
);
productSchema.index(
  { name: "text", description: "text" },
  { weights: { name: 5, description: 1 }, name: "product_text_search" },
);

productSchema.pre("validate", function () {
  if (!this.slug && this.name) {
    this.slug = slugify(this.name);
  }
});

export const Product = model<IProduct>("Product", productSchema);
