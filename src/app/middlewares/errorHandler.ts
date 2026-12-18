import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { ZodError } from "zod";
import { env } from "../../config";
import { AppError, ErrorDetail } from "../errors/AppError";

interface NormalizedError {
  statusCode: number;
  code: string;
  message: string;
  details?: ErrorDetail[];
}

const isDuplicateKeyError = (
  err: unknown,
): err is { code: number; keyValue?: Record<string, unknown> } =>
  typeof err === "object" && err !== null && (err as { code?: unknown }).code === 11000;

const isBodyParserError = (err: unknown): err is { type: string; status: number } =>
  typeof err === "object" &&
  err !== null &&
  typeof (err as { type?: unknown }).type === "string" &&
  typeof (err as { status?: unknown }).status === "number";

const normalizeError = (err: unknown): NormalizedError => {
  if (err instanceof AppError) {
    return {
      statusCode: err.statusCode,
      code: err.code,
      message: err.message,
      details: err.details,
    };
  }

  if (err instanceof ZodError) {
    return {
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "Validation failed",
      details: err.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    };
  }

  if (err instanceof mongoose.Error.ValidationError) {
    return {
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "Validation failed",
      details: Object.values(err.errors).map((error) => ({
        path: error.path,
        message: error.message,
      })),
    };
  }

  if (err instanceof mongoose.Error.CastError) {
    return { statusCode: 400, code: "INVALID_ID", message: `Invalid value for ${err.path}` };
  }

  if (isDuplicateKeyError(err)) {
    const field = Object.keys(err.keyValue ?? {})[0] ?? "field";
    return {
      statusCode: 409,
      code: "DUPLICATE_KEY",
      message: `A record with this ${field} already exists`,
    };
  }

  if (err instanceof jwt.TokenExpiredError) {
    return {
      statusCode: 401,
      code: "TOKEN_EXPIRED",
      message: "Session expired. Please sign in again.",
    };
  }

  if (err instanceof jwt.JsonWebTokenError) {
    return { statusCode: 401, code: "INVALID_TOKEN", message: "Invalid authentication token" };
  }

  if (isBodyParserError(err)) {
    if (err.type === "entity.parse.failed") {
      return {
        statusCode: 400,
        code: "INVALID_JSON",
        message: "Request body contains invalid JSON",
      };
    }
    if (err.type === "entity.too.large") {
      return { statusCode: 413, code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" };
    }
    return { statusCode: err.status, code: "BAD_REQUEST", message: "Malformed request" };
  }

  return {
    statusCode: 500,
    code: "INTERNAL_ERROR",
    message: "Something went wrong. Please try again later.",
  };
};

export const errorHandler = (err: unknown, req: Request, res: Response, _next: NextFunction) => {
  const normalized = normalizeError(err);
  const isDev = env.NODE_ENV === "development";

  // Never log request bodies, cookies or headers: they can carry passwords and tokens.
  if (normalized.statusCode >= 500) {
    console.error(`[error] ${req.method} ${req.path} -> ${normalized.statusCode}`, err);
  } else if (isDev) {
    console.warn(`[warn] ${req.method} ${req.path} -> ${normalized.statusCode} ${normalized.code}`);
  }

  // Errors are never cacheable, even on routes that cache successful responses (catalog).
  res.set("Cache-Control", "no-store");
  res.status(normalized.statusCode).json({
    success: false,
    message: normalized.message,
    code: normalized.code,
    ...(normalized.details ? { details: normalized.details } : {}),
    ...(isDev && normalized.statusCode >= 500 && err instanceof Error ? { stack: err.stack } : {}),
  });
};
