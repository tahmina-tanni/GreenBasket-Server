import { z } from "zod";
import {
  clearableHttpsUrl,
  clearableText,
  objectIdSchema,
  optionalHttpsUrl,
  optionalText,
  paginationQuery,
} from "../../utils/query";
import { STORE_STATUSES } from "./store.model";

const PHONE_PATTERN = /^\+?[0-9][0-9\s-]{5,18}$/;
const phoneMessage = "Enter a valid phone number";

const name = z.string().trim().min(2, "Name is too short").max(100, "Name is too long");
const address = z.string().trim().min(5, "Address is too short").max(300, "Address is too long");
const city = z.string().trim().min(2, "City is too short").max(80, "City is too long");
const deliveryCharge = z.coerce
  .number()
  .min(0, "Delivery charge cannot be negative")
  .max(5000, "Delivery charge is too high");
const status = z.enum(STORE_STATUSES);

export const createStoreSchema = z
  .object({
    name,
    description: optionalText(1000, "Description"),
    logo: optionalHttpsUrl,
    coverImage: optionalHttpsUrl,
    phone: z
      .union([z.literal(""), z.string().trim().regex(PHONE_PATTERN, phoneMessage)])
      .optional()
      .transform((value) => value || undefined),
    email: z
      .union([z.literal(""), z.email("Enter a valid email address").trim().toLowerCase()])
      .optional()
      .transform((value) => value || undefined),
    address,
    city,
    deliveryCharge: deliveryCharge.default(60),
    status: status.default("active"),
    manager: z
      .union([z.literal(""), objectIdSchema])
      .optional()
      .transform((value) => value || undefined),
  })
  .strict();

/**
 * Fields a store's own manager may edit: contact and presentation details only.
 * In updates, an absent key keeps the value; "" or null clears an optional field.
 */
const managerEditable = {
  description: clearableText(1000, "Description"),
  logo: clearableHttpsUrl,
  coverImage: clearableHttpsUrl,
  phone: z
    .union([z.literal(""), z.null(), z.string().trim().regex(PHONE_PATTERN, phoneMessage)])
    .optional()
    .transform((value) => (value === "" ? null : value)),
  email: z
    .union([z.literal(""), z.null(), z.email("Enter a valid email address").trim().toLowerCase()])
    .optional()
    .transform((value) => (value === "" ? null : value)),
  address: address.optional(),
  city: city.optional(),
};

const hasFields = [
  (value: Record<string, unknown>) => Object.values(value).some((v) => v !== undefined),
  { message: "Provide at least one field to update" },
] as const;

export const updateStoreSchema = z
  .object({
    ...managerEditable,
    name: name.optional(),
    deliveryCharge: deliveryCharge.optional(),
    status: status.optional(),
    /** `null` (or "") unassigns the current manager. */
    manager: z
      .union([z.literal(""), z.null(), objectIdSchema])
      .optional()
      .transform((value) => (value === "" ? null : value)),
  })
  .strict()
  .refine(...hasFields);

/** Unknown keys (name, status, deliveryCharge, manager) are rejected, not silently dropped. */
export const managerUpdateStoreSchema = z
  .object(managerEditable)
  .strict()
  .refine(...hasFields);

export const listStoresQuerySchema = z
  .object({
    ...paginationQuery,
    search: z.string().trim().max(100).optional(),
    city: z.string().trim().max(80).optional(),
  })
  .strict();

export const adminListStoresQuerySchema = listStoresQuerySchema
  .extend({ status: status.optional() })
  .strict();

export type CreateStoreInput = z.infer<typeof createStoreSchema>;
export type UpdateStoreInput = z.infer<typeof updateStoreSchema>;
export type ManagerUpdateStoreInput = z.infer<typeof managerUpdateStoreSchema>;
export type ListStoresQuery = z.infer<typeof adminListStoresQuerySchema>;
