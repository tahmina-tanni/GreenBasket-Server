import { z } from "zod";
import { SELF_ASSIGNABLE_ROLES } from "../user/user.constant";
import {
  emailSchema,
  nameSchema,
  optionalPhotoUrlSchema,
  passwordSchema,
} from "../user/user.validation";

const selfAssignableRole = z.enum(SELF_ASSIGNABLE_ROLES, {
  error: "Role must be either customer or manager",
});

export const registerSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    password: passwordSchema,
    photoURL: optionalPhotoUrlSchema,
    role: selfAssignableRole.default("customer"),
  })
  .strict();

export const loginSchema = z
  .object({
    email: emailSchema,
    // Do not apply the registration rules on login: just require a bounded string.
    password: z.string({ error: "Password is required" }).min(1, "Password is required").max(128),
  })
  .strict();

export const googleLoginSchema = z
  .object({
    credential: z.string({ error: "Google credential is required" }).min(20).max(4096),
    /** Only used when the Google account signs up for the first time. */
    role: selfAssignableRole.optional(),
  })
  .strict();

export const forgotPasswordSchema = z.object({ email: emailSchema }).strict();

export const resetPasswordSchema = z
  .object({
    token: z
      .string({ error: "Reset token is required" })
      .regex(/^[a-f0-9]{64}$/, "Invalid reset token"),
    password: passwordSchema,
  })
  .strict();

export const changePasswordSchema = z
  .object({
    /** Not required for Google-only accounts that are setting their first password. */
    currentPassword: z.string().max(128).optional(),
    newPassword: passwordSchema,
  })
  .strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type GoogleLoginInput = z.infer<typeof googleLoginSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
