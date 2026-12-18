import { Model, Types } from "mongoose";
import { z } from "zod";
import { PaginationMeta } from "./sendResponse";
import { slugify } from "./slugify";

/** A 24-character hex MongoDB ObjectId, validated before it ever reaches a query. */
export const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, "Invalid id");

export const idParamSchema = z.object({ id: objectIdSchema }).strict();
export type IdParam = z.infer<typeof idParamSchema>;

/** `"true"` / `"false"` query-string flags; anything else is a validation error. */
export const booleanQuery = z
  .enum(["true", "false"])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === "true"));

/** Optional free text where an empty string means "not provided". */
export const optionalText = (max: number, label = "Text") =>
  z
    .union([z.literal(""), z.string().trim().max(max, `${label} is too long`)])
    .optional()
    .transform((value) => value || undefined);

/** Optional https URL where an empty string means "not provided". */
export const optionalHttpsUrl = z
  .union([
    z.literal(""),
    z
      .url({ protocol: /^https$/, message: "Must be a valid https URL" })
      .trim()
      .max(2048),
  ])
  .optional()
  .transform((value) => value || undefined);

/** For updates: absent = keep, "" or null = clear (stored as null), otherwise the new value. */
export const clearableText = (max: number, label = "Text") =>
  z
    .union([z.literal(""), z.null(), z.string().trim().max(max, `${label} is too long`)])
    .optional()
    .transform((value) => (value === "" ? null : value));

export const clearableHttpsUrl = z
  .union([
    z.literal(""),
    z.null(),
    z
      .url({ protocol: /^https$/, message: "Must be a valid https URL" })
      .trim()
      .max(2048),
  ])
  .optional()
  .transform((value) => (value === "" ? null : value));

/** Drops keys whose value is `undefined`, so a partial update never clears unsent fields. */
export const definedOnly = <T extends Record<string, unknown>>(input: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  ) as Partial<T>;

export const paginationQuery = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
};

/** Escapes user input so it is matched literally inside a RegExp (no ReDoS, no operators). */
export const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const containsInsensitive = (value: string) => new RegExp(escapeRegex(value), "i");

export const toObjectId = (id: string) => new Types.ObjectId(id);

export const paginationMeta = (page: number, limit: number, total: number): PaginationMeta => ({
  page,
  limit,
  total,
  totalPages: Math.max(1, Math.ceil(total / limit)),
});

export const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000;

/**
 * Returns a slug derived from `name` that no other document (within `scope`) uses, adding
 * "-2", "-3", ... when needed. One indexed query fetches every candidate at once.
 * The unique index remains the final guard against races.
 */
export const uniqueSlug = async <T>(
  model: Model<T>,
  name: string,
  options: { fallback: string; scope?: Record<string, unknown>; excludeId?: string },
): Promise<string> => {
  // Leave room for a "-N" suffix within the models' slug length limits.
  const base = (slugify(name) || options.fallback).slice(0, 70).replace(/-+$/, "");
  const taken = await model
    .find({
      ...options.scope,
      slug: new RegExp(`^${escapeRegex(base)}(-\\d+)?$`),
      ...(options.excludeId ? { _id: { $ne: options.excludeId } } : {}),
    })
    .distinct("slug");

  const used = new Set(taken.map(String));
  if (!used.has(base)) return base;

  let counter = 2;
  while (used.has(`${base}-${counter}`)) counter += 1;
  return `${base}-${counter}`;
};
