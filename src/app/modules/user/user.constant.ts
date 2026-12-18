export const USER_ROLES = ["admin", "manager", "customer"] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** Roles a person may pick for themselves. Admin accounts are only created by the seed script. */
export const SELF_ASSIGNABLE_ROLES = ["customer", "manager"] as const satisfies readonly UserRole[];
export type SelfAssignableRole = (typeof SELF_ASSIGNABLE_ROLES)[number];

export const USER_STATUSES = ["active", "inactive"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const AUTH_PROVIDERS = ["credentials", "google"] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

/** Assignment rule: at least 6 characters with one uppercase and one lowercase letter. */
export const PASSWORD_RULES = {
  minLength: 6,
  maxLength: 128,
  uppercase: /[A-Z]/,
  lowercase: /[a-z]/,
} as const;
