import { rateLimit } from "express-rate-limit";
import { env } from "../../config";

const windowMs = env.API_RATE_LIMIT_WINDOW_MINUTES * 60 * 1000;

interface LimiterOptions {
  limit: number;
  message: string;
  /** Do not count successful (status < 400) responses against the client. */
  skipSuccessfulRequests?: boolean;
  windowMs?: number;
}

export const buildRateLimiter = (options: LimiterOptions) =>
  rateLimit({
    windowMs: options.windowMs ?? windowMs,
    limit: options.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: options.skipSuccessfulRequests ?? false,
    message: { success: false, message: options.message, code: "RATE_LIMITED" },
  });

/** Applied to every /api/v1 request. */
export const apiRateLimiter = buildRateLimiter({
  limit: env.API_RATE_LIMIT_MAX,
  message: "Too many requests. Please try again later.",
});

/** Stricter limit for credential endpoints; successful sign-ins do not count. */
export const authRateLimiter = buildRateLimiter({
  limit: env.AUTH_RATE_LIMIT_MAX,
  message: "Too many attempts. Please wait a few minutes and try again.",
  skipSuccessfulRequests: true,
});
