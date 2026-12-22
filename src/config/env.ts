import dotenv from "dotenv";
import path from "path";
import { z } from "zod";

dotenv.config({ path: path.join(process.cwd(), ".env") });

/** Empty strings and "replace_with_..." template values are treated as "not configured". */
const optionalSecret = z
  .string()
  .optional()
  .transform((value) => {
    const trimmed = value?.trim();
    if (!trimmed || trimmed.startsWith("replace_with_")) {
      return undefined;
    }
    return trimmed;
  });

const optionalUrl = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined)
  .pipe(z.url().optional());

/** Accepts jsonwebtoken / ms style durations such as 15m, 1h, 1d, 7d. */
const duration = (fallback: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+\s*(s|m|h|d|w|y)$/, "must be a duration such as 15m, 1h, 1d or 7d")
    .default(fallback);

const booleanString = (fallback: "true" | "false") =>
  z
    .enum(["true", "false"])
    .default(fallback)
    .transform((value) => value === "true");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  /** One or more comma-separated client origins. The first one is the canonical client URL. */
  CLIENT_URL: z
    .string()
    .min(1, "CLIENT_URL is required")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim().replace(/\/+$/, ""))
        .filter(Boolean),
    )
    .pipe(z.array(z.url()).min(1)),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  DNS_SERVERS: z.string().optional(),
  /** Number of reverse proxies in front of the API (Render/Vercel/Next rewrites). 0 = none. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  /**
   * Shared with the client app, which signs each visitor's IP when it forwards an API request.
   * Without it, requests that arrive through the client's proxy share the proxy's IP.
   */
  VISITOR_IP_SECRET: optionalSecret.pipe(
    z.string().min(32, "VISITOR_IP_SECRET must be at least 32 characters").optional(),
  ),

  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  JWT_REFRESH_SECRET: z.string().min(32, "JWT_REFRESH_SECRET must be at least 32 characters"),
  JWT_ACCESS_EXPIRES_IN: duration("15m"),
  JWT_REFRESH_EXPIRES_IN: duration("7d"),
  COOKIE_SECURE: booleanString("false"),
  COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).default("lax"),
  COOKIE_DOMAIN: z
    .string()
    .optional()
    .transform((value) => value?.trim() || undefined),
  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  PASSWORD_RESET_EXPIRES_MINUTES: z.coerce.number().int().min(5).max(120).default(30),

  API_RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().positive().default(15),
  API_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(500),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),

  GOOGLE_CLIENT_ID: optionalSecret,
  GOOGLE_CLIENT_SECRET: optionalSecret,

  SMTP_HOST: optionalSecret,
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: booleanString("false"),
  SMTP_USER: optionalSecret,
  SMTP_PASS: optionalSecret,
  MAIL_FROM: optionalSecret,

  CLOUDINARY_CLOUD_NAME: optionalSecret,
  CLOUDINARY_API_KEY: optionalSecret,
  CLOUDINARY_API_SECRET: optionalSecret,

  SSLCOMMERZ_STORE_ID: optionalSecret,
  SSLCOMMERZ_STORE_PASSWORD: optionalSecret,
  SSLCOMMERZ_IS_LIVE: booleanString("false"),
  SSLCOMMERZ_SUCCESS_URL: optionalUrl,
  SSLCOMMERZ_FAIL_URL: optionalUrl,
  SSLCOMMERZ_CANCEL_URL: optionalUrl,
  SSLCOMMERZ_IPN_URL: optionalUrl,

  /** Stripe Test Mode only. A live secret key is deliberately rejected at runtime. */
  STRIPE_SECRET_KEY: optionalSecret,
  STRIPE_WEBHOOK_SECRET: optionalSecret,
  STRIPE_CURRENCY: z
    .string()
    .trim()
    .length(3, "must be a three-letter ISO currency code")
    .regex(/^[A-Za-z]{3}$/, "must be a three-letter ISO currency code")
    .default("BDT")
    .transform((value) => value.toUpperCase()),

  GEMINI_API_KEY: optionalSecret,
  GEMINI_MODEL: z
    .string()
    .optional()
    .transform((value) => value?.trim() || "gemini-3.5-flash-lite")
    .pipe(z.string().regex(/^[A-Za-z0-9._-]{1,80}$/, "must be a model name")),
  /** Grocery Assistant messages allowed per customer per rate-limit window. */
  AI_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // Only variable names and rule messages are reported, never the values.
  const issues = parsed.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid environment configuration: ${issues}`);
}

if (parsed.data.COOKIE_SAME_SITE === "none" && !parsed.data.COOKIE_SECURE) {
  throw new Error(
    "Invalid environment configuration: COOKIE_SAME_SITE=none requires COOKIE_SECURE=true",
  );
}

export const env = parsed.data;
export type Env = typeof env;

/** Canonical client URL used for links in emails and redirects. */
export const clientUrl = env.CLIENT_URL[0];
