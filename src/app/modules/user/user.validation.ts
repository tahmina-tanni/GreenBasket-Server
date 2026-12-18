import { z } from "zod";
import { PASSWORD_RULES } from "./user.constant";

export const nameSchema = z
  .string({ error: "Name is required" })
  .trim()
  .min(2, "Name must be at least 2 characters")
  .max(60, "Name must be at most 60 characters");

export const emailSchema = z
  .string({ error: "Email is required" })
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address").max(254));

export const passwordSchema = z
  .string({ error: "Password is required" })
  .min(PASSWORD_RULES.minLength, `Password must be at least ${PASSWORD_RULES.minLength} characters`)
  .max(PASSWORD_RULES.maxLength, `Password must be at most ${PASSWORD_RULES.maxLength} characters`)
  .regex(PASSWORD_RULES.uppercase, "Password must contain at least one uppercase letter")
  .regex(PASSWORD_RULES.lowercase, "Password must contain at least one lowercase letter");

export const photoUrlSchema = z
  .string()
  .trim()
  .max(2048, "URL is too long")
  .pipe(z.url({ protocol: /^https?$/, error: "Photo URL must be a valid http(s) URL" }));

/** Registration: an omitted or empty photo URL is stored as "no photo". */
export const optionalPhotoUrlSchema = z
  .union([z.literal(""), photoUrlSchema])
  .optional()
  .transform((value) => value || undefined);

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9\s-]{7,20}$/, "Enter a valid phone number");

/** In a profile update an empty string clears that field. */
export const updateProfileSchema = z
  .object({
    name: nameSchema.optional(),
    photoURL: z.union([z.literal(""), photoUrlSchema]).optional(),
    phone: z.union([phoneSchema, z.literal("")]).optional(),
    address: z
      .union([z.string().trim().min(5, "Address is too short").max(300), z.literal("")])
      .optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update",
  });

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
