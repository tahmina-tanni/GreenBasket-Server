import { HydratedDocument, Schema, model } from "mongoose";
import { slugify } from "../../utils/slugify";
import { toPublicId } from "../upload/image.asset";

export interface ICategory {
  name: string;
  slug: string;
  description?: string;
  image?: string;
  /** Cloudinary public id of `image` when it was uploaded here. Never client input. */
  imagePublicId?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type CategoryDocument = HydratedDocument<ICategory>;

const categorySchema = new Schema<ICategory>(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 80 },
    description: { type: String, trim: true, maxlength: 500 },
    image: { type: String, trim: true, maxlength: 2048 },
    imagePublicId: { type: String, maxlength: 300 },
    isActive: { type: Boolean, required: true, default: true },
  },
  { timestamps: true },
);

categorySchema.index({ slug: 1 }, { unique: true });
// Case-insensitive uniqueness of the display name.
categorySchema.index({ name: 1 }, { unique: true, collation: { locale: "en", strength: 2 } });
categorySchema.index({ isActive: 1, name: 1 });

categorySchema.pre("validate", function () {
  if (!this.slug && this.name) {
    this.slug = slugify(this.name);
  }
  if (this.isModified("image")) this.imagePublicId = toPublicId(this.image);
});

export const Category = model<ICategory>("Category", categorySchema);
