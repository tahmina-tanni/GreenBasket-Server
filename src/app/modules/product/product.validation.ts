import { z } from "zod";
import { booleanQuery, objectIdSchema, paginationQuery } from "../../utils/query";
import { MAX_PRODUCT_IMAGES, PRODUCT_AVAILABILITY, PRODUCT_UNITS } from "./product.model";

const MAX_PRICE = 1_000_000;

const hasAtMostTwoDecimals = (value: number) =>
  Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

const money = (label: string) =>
  z.coerce
    .number({ message: `${label} must be a number` })
    .positive(`${label} must be greater than 0`)
    .max(MAX_PRICE, `${label} is too high`)
    .refine(hasAtMostTwoDecimals, `${label} can have at most 2 decimal places`);

const imageUrl = z
  .url({ protocol: /^https$/, message: "Each image must be a valid https URL" })
  .trim()
  .max(2048);

const images = z
  .array(imageUrl)
  .min(1, "Add at least one product image")
  .max(MAX_PRODUCT_IMAGES, `A product can have at most ${MAX_PRODUCT_IMAGES} images`)
  .refine((list) => new Set(list).size === list.length, "Images must not repeat");

const stock = z.coerce
  .number({ message: "Stock must be a number" })
  .int("Stock must be a whole number")
  .min(0, "Stock cannot be negative")
  .max(1_000_000, "Stock is too high");

const productFields = {
  category: objectIdSchema,
  name: z.string().trim().min(2, "Name is too short").max(120, "Name is too long"),
  description: z
    .string()
    .trim()
    .min(10, "Description must be at least 10 characters")
    .max(3000, "Description is too long"),
  images,
  unit: z.enum(PRODUCT_UNITS, { message: "Choose a valid unit" }),
  unitQuantity: z.coerce
    .number({ message: "Unit quantity must be a number" })
    .positive("Unit quantity must be greater than 0")
    .max(100_000, "Unit quantity is too high"),
  price: money("Price"),
  stock,
  lowStockThreshold: z.coerce
    .number()
    .int("Low-stock threshold must be a whole number")
    .min(0, "Low-stock threshold cannot be negative")
    .max(100_000),
  isActive: z.boolean(),
  isFeatured: z.boolean(),
};

const discountBelowPrice = (
  value: { price?: number; discountPrice?: number | null },
  ctx: z.RefinementCtx,
) => {
  if (
    typeof value.discountPrice === "number" &&
    typeof value.price === "number" &&
    value.discountPrice >= value.price
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["discountPrice"],
      message: "Discount price must be lower than the regular price",
    });
  }
};

/**
 * Strict: `store`, `createdBy`, `finalPrice`, `discountPercent` and any other unknown key are
 * rejected. The store always comes from the manager's session, derived prices from the server.
 */
export const createProductSchema = z
  .object({
    ...productFields,
    unitQuantity: productFields.unitQuantity.default(1),
    lowStockThreshold: productFields.lowStockThreshold.default(10),
    isActive: productFields.isActive.default(true),
    isFeatured: productFields.isFeatured.default(false),
    discountPrice: z
      .union([z.literal(""), z.null(), money("Discount price")])
      .optional()
      .transform((value) => (value === "" || value === null ? undefined : value)),
  })
  .strict()
  .superRefine(discountBelowPrice);

/** Partial update. `discountPrice: null` (or "") removes the discount. */
export const updateProductSchema = z
  .object({
    category: productFields.category.optional(),
    name: productFields.name.optional(),
    description: productFields.description.optional(),
    images: productFields.images.optional(),
    unit: productFields.unit.optional(),
    unitQuantity: productFields.unitQuantity.optional(),
    price: productFields.price.optional(),
    stock: productFields.stock.optional(),
    lowStockThreshold: productFields.lowStockThreshold.optional(),
    isActive: productFields.isActive.optional(),
    isFeatured: productFields.isFeatured.optional(),
    discountPrice: z
      .union([z.literal(""), z.null(), money("Discount price")])
      .optional()
      .transform((value) => (value === "" ? null : value)),
  })
  .strict()
  .superRefine(discountBelowPrice)
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: "Provide at least one field to update",
  });

export const PRODUCT_SORTS = [
  "newest",
  "price_asc",
  "price_desc",
  "name_asc",
  "name_desc",
  "discount_desc",
] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

const priceBound = z.coerce.number().min(0).max(MAX_PRICE);

const filterFields = {
  ...paginationQuery,
  search: z.string().trim().max(100, "Search is too long").optional(),
  /** Category id or slug. */
  category: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{1,90}$/, "Invalid category")
    .optional(),
  minPrice: priceBound.optional(),
  maxPrice: priceBound.optional(),
  availability: z.enum([...PRODUCT_AVAILABILITY, "available"]).optional(),
  /** Shortcut for availability=available. */
  inStock: booleanQuery,
  discounted: booleanQuery,
  featured: booleanQuery,
  sort: z.enum(PRODUCT_SORTS).default("newest"),
};

const priceRangeIsValid = (value: { minPrice?: number; maxPrice?: number }) =>
  value.minPrice === undefined || value.maxPrice === undefined || value.minPrice <= value.maxPrice;
const priceRangeMessage = {
  message: "Minimum price cannot be greater than maximum price",
  path: ["minPrice"],
};

export const listProductsQuerySchema = z
  .object({ ...filterFields, store: objectIdSchema.optional() })
  .strict()
  .refine(priceRangeIsValid, priceRangeMessage);

/** For /stores/:id/products: the store comes from the path. */
export const storeProductsQuerySchema = z
  .object(filterFields)
  .strict()
  .refine(priceRangeIsValid, priceRangeMessage);

/** For the manager's own catalogue, which also includes hidden (inactive) products. */
export const managerProductsQuerySchema = z
  .object({ ...filterFields, isActive: booleanQuery })
  .strict()
  .refine(priceRangeIsValid, priceRangeMessage);

/** For the administrator's read-only overview of every store's products. */
export const adminProductsQuerySchema = z
  .object({ ...filterFields, isActive: booleanQuery, store: objectIdSchema.optional() })
  .strict()
  .refine(priceRangeIsValid, priceRangeMessage);

/** Home-page rails: /products/featured and /products/offers. */
export const highlightQuerySchema = z
  .object({ limit: z.coerce.number().int().min(1).max(24).default(8) })
  .strict();

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type ProductListQuery = z.infer<typeof managerProductsQuerySchema> & { store?: string };
export type HighlightQuery = z.infer<typeof highlightQuerySchema>;
