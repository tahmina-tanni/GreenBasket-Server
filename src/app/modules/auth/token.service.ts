import { createHash, randomUUID } from "node:crypto";
import { CookieOptions, Request, Response } from "express";
import jwt, { SignOptions } from "jsonwebtoken";
import { env } from "../../../config";
import { AppError } from "../../errors/AppError";
import { UserRole } from "../user/user.constant";

export const ACCESS_COOKIE = "gb_access";
export const REFRESH_COOKIE = "gb_refresh";

const ISSUER = "greenbasket-api";
const AUDIENCE = "greenbasket-client";

export interface AccessTokenPayload {
  sub: string;
  sid: string;
  role: UserRole;
  typ: "access";
}

export interface RefreshTokenPayload {
  sub: string;
  sid: string;
  typ: "refresh";
  jti: string;
}

const UNIT_MS = { s: 1e3, m: 6e4, h: 3.6e6, d: 8.64e7, w: 6.048e8, y: 3.1536e10 } as const;

/** Converts "15m" / "7d" style durations (already validated by env.ts) to milliseconds. */
export const durationToMs = (value: string): number => {
  const match = /^(\d+)\s*([smhdwy])$/.exec(value.trim());
  if (!match) {
    throw new Error(`Invalid duration: ${value}`);
  }
  return Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
};

export const accessTokenTtlMs = durationToMs(env.JWT_ACCESS_EXPIRES_IN);
export const refreshTokenTtlMs = durationToMs(env.JWT_REFRESH_EXPIRES_IN);

const signOptions = (ttlMs: number): SignOptions => ({
  algorithm: "HS256",
  issuer: ISSUER,
  audience: AUDIENCE,
  expiresIn: Math.floor(ttlMs / 1000),
});

export const signAccessToken = (payload: Omit<AccessTokenPayload, "typ">): string =>
  jwt.sign({ ...payload, typ: "access" }, env.JWT_ACCESS_SECRET, signOptions(accessTokenTtlMs));

export const signRefreshToken = (payload: Omit<RefreshTokenPayload, "typ" | "jti">): string =>
  jwt.sign(
    { ...payload, typ: "refresh", jti: randomUUID() },
    env.JWT_REFRESH_SECRET,
    signOptions(refreshTokenTtlMs),
  );

const verify = <T extends { typ: string }>(
  token: string,
  secret: string,
  expectedType: T["typ"],
  ignoreExpiration = false,
): T => {
  const decoded = jwt.verify(token, secret, {
    algorithms: ["HS256"],
    issuer: ISSUER,
    audience: AUDIENCE,
    ignoreExpiration,
  });
  if (typeof decoded !== "object" || decoded === null || decoded.typ !== expectedType) {
    throw new AppError(401, "Invalid authentication token", "INVALID_TOKEN");
  }
  return decoded as unknown as T;
};

export const verifyAccessToken = (token: string, ignoreExpiration = false) =>
  verify<AccessTokenPayload>(token, env.JWT_ACCESS_SECRET, "access", ignoreExpiration);

export const verifyRefreshToken = (token: string, ignoreExpiration = false) =>
  verify<RefreshTokenPayload>(token, env.JWT_REFRESH_SECRET, "refresh", ignoreExpiration);

/** Refresh tokens are stored only as SHA-256 hashes, so a database leak does not leak sessions. */
export const hashToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

const baseCookieOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: env.COOKIE_SECURE,
  sameSite: env.COOKIE_SAME_SITE,
  path: "/",
  ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
});

export const setAuthCookies = (res: Response, accessToken: string, refreshToken: string): void => {
  res.cookie(ACCESS_COOKIE, accessToken, { ...baseCookieOptions(), maxAge: accessTokenTtlMs });
  res.cookie(REFRESH_COOKIE, refreshToken, { ...baseCookieOptions(), maxAge: refreshTokenTtlMs });
};

export const clearAuthCookies = (res: Response): void => {
  res.clearCookie(ACCESS_COOKIE, baseCookieOptions());
  res.clearCookie(REFRESH_COOKIE, baseCookieOptions());
};

/** Access token from the httpOnly cookie, or from an `Authorization: Bearer` header. */
export const readAccessToken = (req: Request): string | undefined => {
  const cookieToken = (req.cookies as Record<string, string | undefined> | undefined)?.[
    ACCESS_COOKIE
  ];
  if (cookieToken) {
    return cookieToken;
  }
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    return header.slice(7).trim() || undefined;
  }
  return undefined;
};

export const readRefreshToken = (req: Request): string | undefined =>
  (req.cookies as Record<string, string | undefined> | undefined)?.[REFRESH_COOKIE] || undefined;
