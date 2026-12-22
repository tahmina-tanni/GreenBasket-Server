import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { Request } from "express";
import { ipKeyGenerator } from "express-rate-limit";
import { env } from "../../config";
import { readAccessToken, verifyAccessToken } from "../modules/auth/token.service";

/**
 * Why this exists: the client app forwards `/api/v1/*` to this API from its own servers, so
 * the connecting address (and the `X-Forwarded-For` the platform sets from it) is the client
 * app's proxy, shared by every visitor. The client app therefore sends the visitor's IP in its
 * own header, signed with VISITOR_IP_SECRET. Only a valid, fresh signature is believed:
 * anyone can send these headers, but nobody without the secret can sign them.
 */
export const VISITOR_IP_HEADER = "x-gb-visitor-ip";
export const VISITOR_SIGNATURE_HEADER = "x-gb-visitor-signature";
/** A signature older (or further in the future) than this is ignored. */
export const VISITOR_SIGNATURE_MAX_AGE_SECONDS = 300;

/** `<unix seconds>.<base64url HMAC-SHA256 of "<ip>|<unix seconds>">`; the client app mirrors this. */
export const signVisitorIp = (ip: string, timestamp: number, secret: string): string =>
  `${timestamp}.${createHmac("sha256", secret).update(`${ip}|${timestamp}`).digest("base64url")}`;

const singleHeader = (req: Request, name: string): string | undefined => {
  const value = req.headers[name];
  return typeof value === "string" ? value.trim() : undefined;
};

/** The signed visitor IP, or null when the headers are missing, malformed, stale or forged. */
export const verifiedVisitorIp = (req: Request, nowMs = Date.now()): string | null => {
  const secret = env.VISITOR_IP_SECRET;
  const ip = singleHeader(req, VISITOR_IP_HEADER);
  const signature = singleHeader(req, VISITOR_SIGNATURE_HEADER);
  if (!secret || !ip || !signature || isIP(ip) === 0) return null;

  const match = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(signature);
  if (!match) return null;
  const timestamp = Number(match[1]);
  if (Math.abs(nowMs / 1000 - timestamp) > VISITOR_SIGNATURE_MAX_AGE_SECONDS) return null;

  const expected = Buffer.from(signVisitorIp(ip, timestamp, secret));
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received) ? ip : null;
};

/**
 * The visitor's IP: the signed one from the client app when valid, otherwise the address
 * Express derives from the connection and the trusted platform proxy (`TRUST_PROXY`).
 * Unsigned or forged visitor headers are ignored, never used.
 */
export const visitorIp = (req: Request): string =>
  verifiedVisitorIp(req) ?? req.ip ?? req.socket.remoteAddress ?? "unknown";

/** Rate-limit key for a visitor; IPv6 addresses are grouped by subnet so rotation does not help. */
export const ipRateLimitKey = (req: Request): string => `ip:${ipKeyGenerator(visitorIp(req))}`;

/**
 * Rate-limit key for a signed-in account, from a valid access token (signature and expiry
 * checked, no database call). Requests without a valid token are counted per visitor IP, so a
 * made-up or expired token cannot open a fresh budget.
 */
export const accountRateLimitKey = (req: Request): string => {
  const token = readAccessToken(req);
  if (token) {
    try {
      return `user:${verifyAccessToken(token).sub}`;
    } catch {
      // Invalid or expired: fall through to the visitor's IP.
    }
  }
  return ipRateLimitKey(req);
};
