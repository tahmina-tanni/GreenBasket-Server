import { HydratedDocument, Schema, Types, model } from "mongoose";
import { slugify } from "../../utils/slugify";
import { toPublicId } from "../upload/image.asset";

export const STORE_STATUSES = ["active", "inactive"] as const;
export type StoreStatus = (typeof STORE_STATUSES)[number];

export interface IStore {
  name: string;
  slug: string;
  description?: string;
  logo?: string;
  coverImage?: string;
  /** Cloudinary public ids of uploaded logo/cover images. Never client input. */
  logoPublicId?: string;
  coverImagePublicId?: string;
  phone?: string;
  email?: string;
  address: string;
  city: string;
  /** The Store Manager assigned to this store. A manager is assigned to at most one store. */
  manager?: Types.ObjectId;
  deliveryCharge: number;
  status: StoreStatus;
  createdAt: Date;
  updatedAt: Date;
}

export type StoreDocument = HydratedDocument<IStore>;

const storeSchema = new Schema<IStore>(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 100 },
    description: { type: String, trim: true, maxlength: 1000 },
    logo: { type: String, trim: true, maxlength: 2048 },
    coverImage: { type: String, trim: true, maxlength: 2048 },
    logoPublicId: { type: String, maxlength: 300 },
    coverImagePublicId: { type: String, maxlength: 300 },
    phone: { type: String, trim: true, maxlength: 20 },
    email: { type: String, trim: true, lowercase: true, maxlength: 254 },
    address: { type: String, required: true, trim: true, maxlength: 300 },
    city: { type: String, required: true, trim: true, maxlength: 80 },
    manager: { type: Schema.Types.ObjectId, ref: "User" },
    deliveryCharge: { type: Number, required: true, min: 0, default: 60 },
    status: { type: String, enum: STORE_STATUSES, required: true, default: "active" },
  },
  { timestamps: true },
);

storeSchema.index({ slug: 1 }, { unique: true });
storeSchema.index(
  { manager: 1 },
  { unique: true, partialFilterExpression: { manager: { $type: "objectId" } } },
);
storeSchema.index({ status: 1, name: 1 });
storeSchema.index({ name: "text", city: "text" });

storeSchema.pre("validate", function () {
  if (!this.slug && this.name) {
    this.slug = slugify(this.name);
  }
  if (this.isModified("logo")) this.logoPublicId = toPublicId(this.logo);
  if (this.isModified("coverImage")) this.coverImagePublicId = toPublicId(this.coverImage);
});

export const Store = model<IStore>("Store", storeSchema);
