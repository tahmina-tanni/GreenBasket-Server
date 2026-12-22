import { Request } from "express";
import { rateLimit } from "express-rate-limit";
import { env } from "../../config";
import { requireUser } from "./auth";
import { accountRateLimitKey, ipRateLimitKey } from "./clientIdentity";

const windowMs = env.API_RATE_LIMIT_WINDOW_MINUTES * 60 * 1000;

/**
 * Who a limit counts against:
 * - `ip`: the visitor's IP (signed by the client app, see clientIdentity.ts). For credential
 *   endpoints, where nobody is signed in yet.
 * - `account`: the signed-in account when the access token is valid, otherwise the visitor's IP.
 * - `user`: the authenticated user. Only for routes behind `authenticate`.
 */
type LimiterKey = "ip" | "account" | "user";

interface LimiterOptions {
  limit: number;
  message: string;
  /** Do not count successful (status < 400) responses against the client. */
  skipSuccessfulRequests?: boolean;
  windowMs?: number;
  /** Defaults to `ip`. */
  key?: LimiterKey;
}

const keyGenerators: Record<LimiterKey, (req: Request) => string> = {
  ip: ipRateLimitKey,
  account: accountRateLimitKey,
  user: (req) => `user:${requireUser(req).id}`,
};

export const buildRateLimiter = (options: LimiterOptions) =>
  rateLimit({
    windowMs: options.windowMs ?? windowMs,
    limit: options.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: keyGenerators[options.key ?? "ip"],
    skipSuccessfulRequests: options.skipSuccessfulRequests ?? false,
    message: { success: false, message: options.message, code: "RATE_LIMITED" },
  });

/** Applied to every /api/v1 request: per signed-in account, otherwise per visitor IP. */
export const apiRateLimiter = buildRateLimiter({
  limit: env.API_RATE_LIMIT_MAX,
  message: "Too many requests. Please try again later.",
  key: "account",
});

/** Stricter limit for credential endpoints, per visitor IP; successful sign-ins do not count. */
export const authRateLimiter = buildRateLimiter({
  limit: env.AUTH_RATE_LIMIT_MAX,
  message: "Too many attempts. Please wait a few minutes and try again.",
  skipSuccessfulRequests: true,
  key: "ip",
});
