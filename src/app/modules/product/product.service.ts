import { Types } from "mongoose";
import { AppError } from "../../errors/AppError";
import { containsInsensitive, definedOnly, paginationMeta, uniqueSlug } from "../../utils/query";
import { Category } from "../category/category.model";
import { activeCategoryIds, resolveCategoryId } from "../category/category.service";
import { activeStoreIds, findActiveManagerStore, findManagerStore } from "../store/store.service";
import { assertStoreMayUse, releaseImages } from "../upload/upload.service";
import { IProduct, Product, getAvailability } from "./product.model";
import type {
  CreateProductInput,
  HighlightQuery,
  ProductListQuery,
  ProductSort,
  UpdateProductInput,
} from "./product.validation";

type LeanProduct = IProduct & { _id: Types.ObjectId };
type PopulatedRef = { _id: Types.ObjectId } & Record<string, unknown>;

const STORE_FIELDS = "name slug city address phone deliveryCharge logo status";
const CATEGORY_FIELDS = "name slug isActive";

const populate = [
  { path: "store", select: STORE_FIELDS },
  { path: "category", select: CATEGORY_FIELDS },
];

/** Every sort ends with _id so pagination is stable when values tie. */
const SORTS: Record<ProductSort, Record<string, 1 | -1>> = {
  newest: { createdAt: -1, _id: -1 },
  price_asc: { finalPrice: 1, _id: 1 },
  price_desc: { finalPrice: -1, _id: -1 },
  name_asc: { name: 1, _id: 1 },
  name_desc: { name: -1, _id: -1 },
  discount_desc: { discountPercent: -1, createdAt: -1, _id: -1 },
};

const refOrNull = (value: unknown) =>
  value && typeof value === "object" && "_id" in value ? (value as PopulatedRef) : null;

/** The API shape of a product. Internal fields (createdBy, __v) are never exposed. */
const toProduct = (product: LeanProduct, view: "public" | "manager" = "public") => {
  const store = refOrNull(product.store);
  const category = refOrNull(product.category);
  return {
    id: String(product._id),
    name: product.name,
    slug: product.slug,
    description: product.description,
    images: product.images,
    image: product.images[0] ?? null,
    unit: product.unit,
    unitQuantity: product.unitQuantity,
    price: product.price,
    discountPrice: product.discountPrice ?? null,
    finalPrice: product.finalPrice,
    discountPercent: product.discountPercent,
    hasDiscount: product.discountPercent > 0,
    stock: product.stock,
    availability: getAvailability(product.stock, product.lowStockThreshold),
    isFeatured: product.isFeatured,
    category: category
      ? { id: String(category._id), name: category.name as string, slug: category.slug as string }
      : null,
    store: store
      ? {
          id: String(store._id),
          name: store.name as string,
          slug: store.slug as string,
          city: store.city as string,
          address: store.address as string,
          phone: (store.phone as string | undefined) ?? null,
          logo: (store.logo as string | undefined) ?? null,
          deliveryCharge: store.deliveryCharge as number,
        }
      : null,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
    ...(view === "manager"
      ? {
          isActive: product.isActive,
          lowStockThreshold: product.lowStockThreshold,
          /** Shoppers see a product only while its store and category are active too. */
          isVisible: product.isActive && store?.status === "active" && category?.isActive === true,
        }
      : {}),
  };
};

export type ProductView = ReturnType<typeof toProduct>;

const availabilityFilter = (availability: ProductListQuery["availability"]) => {
  switch (availability) {
    case "available":
      return { stock: { $gt: 0 } };
    case "out_of_stock":
      return { stock: { $lte: 0 } };
    case "low_stock":
      return { stock: { $gt: 0 }, $expr: { $lte: ["$stock", "$lowStockThreshold"] } };
    case "in_stock":
      return { $expr: { $gt: ["$stock", "$lowStockThreshold"] } };
    default:
      return {};
  }
};

/**
 * Builds a MongoDB filter from validated query values only. Every value is a typed
 * primitive or an escaped RegExp, so no operator can be injected from the query string.
 */
const buildFilter = async (
  query: ProductListQuery,
  scope: { publicOnly: boolean; storeId?: Types.ObjectId },
): Promise<Record<string, unknown> | null> => {
  const filter: Record<string, unknown> = {};

  if (scope.publicOnly) {
    filter.isActive = true;
    const [stores, categories] = await Promise.all([activeStoreIds(), activeCategoryIds()]);
    filter.store = { $in: stores };
    filter.category = { $in: categories };
  } else if (query.isActive !== undefined) {
    filter.isActive = query.isActive;
  }

  if (scope.storeId) {
    filter.store = scope.storeId;
  } else if (query.store) {
    const requested = new Types.ObjectId(query.store);
    const allowed = filter.store as { $in: Types.ObjectId[] } | undefined;
    if (allowed && !allowed.$in.some((id) => id.equals(requested))) return null;
    filter.store = requested;
  }

  if (query.category) {
    const categoryId = await resolveCategoryId(query.category, scope.publicOnly);
    if (!categoryId) return null;
    filter.category = categoryId;
  }

  if (query.search) {
    const pattern = containsInsensitive(query.search);
    filter.$or = [{ name: pattern }, { description: pattern }];
  }

  if (query.minPrice !== undefined || query.maxPrice !== undefined) {
    filter.finalPrice = {
      ...(query.minPrice !== undefined ? { $gte: query.minPrice } : {}),
      ...(query.maxPrice !== undefined ? { $lte: query.maxPrice } : {}),
    };
  }

  const availability = query.availability ?? (query.inStock === true ? "available" : undefined);
  Object.assign(
    filter,
    availabilityFilter(query.inStock === false ? "out_of_stock" : availability),
  );

  if (query.discounted === true) filter.discountPercent = { $gt: 0 };
  if (query.discounted === false) filter.discountPercent = 0;
  if (query.featured !== undefined) filter.isFeatured = query.featured;

  return filter;
};

const runList = async (
  filter: Record<string, unknown> | null,
  query: { page: number; limit: number; sort: ProductSort },
  view: "public" | "manager",
) => {
  if (!filter) {
    return { products: [], meta: paginationMeta(query.page, query.limit, 0) };
  }
  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort(SORTS[query.sort])
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .populate(populate)
      .lean(),
    Product.countDocuments(filter),
  ]);
  return {
    products: products.map((p) => toProduct(p, view)),
    meta: paginationMeta(query.page, query.limit, total),
  };
};

// ---------------------------------------------------------------- public

export const listPublicProducts = async (query: ProductListQuery) =>
  runList(await buildFilter(query, { publicOnly: true }), query, "public");

export const listPublicStoreProducts = async (storeId: string, query: ProductListQuery) =>
  runList(
    await buildFilter(query, { publicOnly: true, storeId: new Types.ObjectId(storeId) }),
    query,
    "public",
  );

export const listFeaturedProducts = async ({ limit }: HighlightQuery) => {
  const filter = await buildFilter({ featured: true } as ProductListQuery, { publicOnly: true });
  const { products } = await runList(filter, { page: 1, limit, sort: "newest" }, "public");
  return products;
};

export const listOfferProducts = async ({ limit }: HighlightQuery) => {
  const filter = await buildFilter({ discounted: true } as ProductListQuery, {
    publicOnly: true,
  });
  const { products } = await runList(filter, { page: 1, limit, sort: "discount_desc" }, "public");
  return products;
};

/** A product is publicly visible only while it, its store and its category are all active. */
export const getPublicProduct = async (id: string) => {
  const product = await Product.findOne({ _id: id, isActive: true }).populate(populate).lean();
  const store = refOrNull(product?.store);
  const category = refOrNull(product?.category);
  if (!product || store?.status !== "active" || category?.isActive !== true) {
    throw AppError.notFound("Product not found");
  }
  return toProduct(product);
};

/** Publicly visible products among `ids`, in the given order, with current price and stock. */
export const getPublicProductsByIds = async (ids: string[]) => {
  if (ids.length === 0) return [];
  const filter = await buildFilter({} as ProductListQuery, { publicOnly: true });
  const products = await Product.find({ ...filter, _id: { $in: ids } })
    .populate(populate)
    .lean();
  const byId = new Map(products.map((p) => [String(p._id), toProduct(p)]));
  return ids.flatMap((id) => byId.get(id) ?? []);
};

// ---------------------------------------------------------------- admin

/** Every store's products, including hidden ones. */
export const listProductsForAdmin = async (query: ProductListQuery) =>
  runList(await buildFilter(query, { publicOnly: false }), query, "manager");

// ---------------------------------------------------------------- manager

const requireActiveCategory = async (categoryId: string) => {
  const category = await Category.findById(categoryId).select("isActive").lean();
  if (!category) {
    throw AppError.badRequest("Selected category does not exist", [
      { path: "category", message: "Category not found" },
    ]);
  }
  if (!category.isActive) {
    throw AppError.badRequest("Selected category is not active", [
      { path: "category", message: "Category is inactive" },
    ]);
  }
};

/** Loads a product only if it belongs to the manager's own store; otherwise 404 (no leak). */
const loadOwnProduct = async (storeId: Types.ObjectId, productId: string) => {
  const product = await Product.findOne({ _id: productId, store: storeId });
  if (!product) throw AppError.notFound("Product not found in your store");
  return product;
};

const loadView = async (id: Types.ObjectId) => {
  const product = await Product.findById(id).populate(populate).lean();
  if (!product) throw AppError.notFound("Product not found");
  return toProduct(product, "manager");
};

export const listManagerProducts = async (managerUserId: string, query: ProductListQuery) => {
  const store = await findManagerStore(managerUserId);
  const filter = await buildFilter(query, { publicOnly: false, storeId: store._id });
  return runList(filter, query, "manager");
};

export const getManagerProduct = async (managerUserId: string, productId: string) => {
  const store = await findManagerStore(managerUserId);
  const product = await loadOwnProduct(store._id, productId);
  return loadView(product._id);
};

export const createProduct = async (managerUserId: string, input: CreateProductInput) => {
  const store = await findActiveManagerStore(managerUserId);
  await requireActiveCategory(input.category);
  assertStoreMayUse(input.images, String(store._id), "images");

  const product = new Product({
    ...input,
    store: store._id,
    createdBy: new Types.ObjectId(managerUserId),
    slug: await uniqueSlug(Product, input.name, {
      fallback: "product",
      scope: { store: store._id },
    }),
  });
  await product.save();
  return loadView(product._id);
};

export const updateProduct = async (
  managerUserId: string,
  productId: string,
  input: UpdateProductInput,
) => {
  const store = await findActiveManagerStore(managerUserId);
  const product = await loadOwnProduct(store._id, productId);

  const { category, name, discountPrice, ...fields } = input;

  if (category !== undefined && category !== String(product.category)) {
    await requireActiveCategory(category);
    product.category = new Types.ObjectId(category);
  }
  if (name !== undefined && name !== product.name) {
    product.name = name;
    product.slug = await uniqueSlug(Product, name, {
      fallback: "product",
      scope: { store: store._id },
      excludeId: productId,
    });
  }
  if (discountPrice === null) {
    product.discountPrice = undefined;
  } else if (discountPrice !== undefined) {
    product.discountPrice = discountPrice;
  }

  const previousImages = [...product.images];
  assertStoreMayUse(
    (fields.images ?? []).filter((url) => !previousImages.includes(url)),
    String(store._id),
    "images",
  );
  product.set(definedOnly(fields));

  // Checked on the merged values, e.g. a new price below the existing discount.
  if (product.discountPrice !== undefined && product.discountPrice >= product.price) {
    throw AppError.badRequest("Discount price must be lower than the regular price", [
      { path: "discountPrice", message: "Discount price must be lower than the regular price" },
    ]);
  }

  await product.save();

  const removed = previousImages.filter((url) => !product.images.includes(url));
  await releaseImages(removed);

  return loadView(product._id);
};

export const deleteProduct = async (managerUserId: string, productId: string) => {
  const store = await findActiveManagerStore(managerUserId);
  const product = await loadOwnProduct(store._id, productId);
  await product.deleteOne();
  await releaseImages(product.images);
};
