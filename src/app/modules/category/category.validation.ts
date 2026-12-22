import { z } from "zod";
import {
  booleanQuery,
  paginationQuery,
  clearableHttpsUrl,
  clearableText,
  optionalHttpsUrl,
  optionalText,
} from "../../utils/query";

const name = z.string().trim().min(2, "Name is too short").max(60, "Name is too long");

export const createCategorySchema = z
  .object({
    name,
    description: optionalText(500, "Description"),
    image: optionalHttpsUrl,
    isActive: z.boolean().default(true),
  })
  .strict();

export const updateCategorySchema = z
  .object({
    name: name.optional(),
    description: clearableText(500, "Description"),
    image: clearableHttpsUrl,
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: "Provide at least one field to update",
  });

export const adminListCategoriesQuerySchema = z
  .object({
    search: z.string().trim().max(60).optional(),
    isActive: booleanQuery,
    /** Without `page` every category is returned (used by selection lists). */
    page: paginationQuery.page.removeDefault().optional(),
    limit: paginationQuery.limit,
  })
  .strict();

/** Accepts either a category id or its slug, e.g. /categories/fresh-fruits. */
export const categoryRefParamSchema = z
  .object({
    idOrSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9-]{1,90}$/, "Invalid category"),
  })
  .strict();

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type AdminListCategoriesQuery = z.infer<typeof adminListCategoriesQuerySchema>;
