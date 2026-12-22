import { Types } from "mongoose";
import { AppError } from "../../errors/AppError";
import {
  containsInsensitive,
  definedOnly,
  isDuplicateKeyError,
  paginationMeta,
  uniqueSlug,
} from "../../utils/query";
import { Product } from "../product/product.model";
import { activeStoreIds } from "../store/store.service";
import { releaseImages } from "../upload/upload.service";
import { Category, ICategory } from "./category.model";
import type {
  AdminListCategoriesQuery,
  CreateCategoryInput,
  UpdateCategoryInput,
} from "./category.validation";

type LeanCategory = ICategory & { _id: Types.ObjectId };

const toCategory = (category: LeanCategory, productCount?: number) => ({
  id: String(category._id),
  name: category.name,
  slug: category.slug,
  description: category.description ?? null,
  image: category.image ?? null,
  isActive: category.isActive,
  ...(productCount !== undefined ? { productCount } : {}),
  createdAt: category.createdAt,
  updatedAt: category.updatedAt,
});

const NAME_TAKEN = "A category with this name already exists";

const saveCategory = async (category: InstanceType<typeof Category>) => {
  try {
    await category.save();
  } catch (error) {
    if (isDuplicateKeyError(error)) throw AppError.conflict(NAME_TAKEN);
    throw error;
  }
};

/** Counts products per category; `publicOnly` counts only products a shopper can see. */
const productCounts = async (publicOnly: boolean) => {
  const match: Record<string, unknown> = {};
  if (publicOnly) {
    match.isActive = true;
    match.store = { $in: await activeStoreIds() };
  }
  const rows = await Product.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: match },
    { $group: { _id: "$category", count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.count]));
};

/** Resolves an id or slug to a category id; `activeOnly` hides deactivated categories. */
export const resolveCategoryId = async (idOrSlug: string, activeOnly: boolean) => {
  const filter: Record<string, unknown> = Types.ObjectId.isValid(idOrSlug)
    ? { $or: [{ _id: idOrSlug }, { slug: idOrSlug }] }
    : { slug: idOrSlug };
  if (activeOnly) filter.isActive = true;
  const category = await Category.findOne(filter).select("_id").lean();
  return category?._id ?? null;
};

/** Ids of categories whose products may be shown publicly. */
export const activeCategoryIds = () => Category.find({ isActive: true }).distinct("_id");

// ---------------------------------------------------------------- public

export const listPublicCategories = async () => {
  const [categories, counts] = await Promise.all([
    Category.find({ isActive: true }).sort({ name: 1 }).limit(200).lean(),
    productCounts(true),
  ]);
  return categories.map((c) => toCategory(c, counts.get(String(c._id)) ?? 0));
};

export const getPublicCategory = async (idOrSlug: string) => {
  const id = await resolveCategoryId(idOrSlug, true);
  const category = id ? await Category.findById(id).lean() : null;
  if (!category) throw AppError.notFound("Category not found");
  return toCategory(category);
};

// ---------------------------------------------------------------- admin

export const listCategoriesForAdmin = async (query: AdminListCategoriesQuery) => {
  const filter: Record<string, unknown> = {};
  if (query.isActive !== undefined) filter.isActive = query.isActive;
  if (query.search) filter.name = containsInsensitive(query.search);

  const [categories, counts] = await Promise.all([
    query.page
      ? Category.find(filter)
          .sort({ name: 1 })
          .skip((query.page - 1) * query.limit)
          .limit(query.limit)
          .lean()
      : Category.find(filter).sort({ name: 1 }).limit(500).lean(),
    productCounts(false),
  ]);
  return {
    categories: categories.map((c) => toCategory(c, counts.get(String(c._id)) ?? 0)),
    meta: query.page
      ? paginationMeta(query.page, query.limit, await Category.countDocuments(filter))
      : undefined,
  };
};

export const getCategoryForAdmin = async (id: string) => {
  const category = await Category.findById(id).lean();
  if (!category) throw AppError.notFound("Category not found");
  const count = await Product.countDocuments({ category: category._id });
  return toCategory(category, count);
};

export const createCategory = async (input: CreateCategoryInput) => {
  const category = new Category({
    ...input,
    slug: await uniqueSlug(Category, input.name, { fallback: "category" }),
  });
  await saveCategory(category);
  return toCategory(category.toObject(), 0);
};

export const updateCategory = async (id: string, input: UpdateCategoryInput) => {
  const category = await Category.findById(id);
  if (!category) throw AppError.notFound("Category not found");

  const { name, ...fields } = input;
  if (name !== undefined && name !== category.name) {
    category.name = name;
    category.slug = await uniqueSlug(Category, name, { fallback: "category", excludeId: id });
  }
  const previousImage = category.image;
  category.set(definedOnly(fields));

  await saveCategory(category);
  if (previousImage !== category.image) await releaseImages([previousImage]);
  return getCategoryForAdmin(id);
};

/**
 * Deleting a category that products still reference would leave them with a dangling
 * reference, so it is refused; the admin can deactivate it (hiding it and its products
 * from the shop) or move the products first.
 */
export const deleteCategory = async (id: string) => {
  const category = await Category.findById(id).select("_id image").lean();
  if (!category) throw AppError.notFound("Category not found");

  const inUse = await Product.countDocuments({ category: category._id });
  if (inUse > 0) {
    throw new AppError(
      409,
      `This category is used by ${inUse} product${inUse === 1 ? "" : "s"}. Deactivate it instead, or move those products to another category first.`,
      "CATEGORY_IN_USE",
    );
  }

  await Category.deleteOne({ _id: category._id });
  await releaseImages([category.image]);
};
