import { NextFunction, Request, Response } from "express";
import { env } from "../../config";

export interface AppError extends Error {
  statusCode?: number;
}

export const errorHandler = (err: AppError, _req: Request, res: Response, _next: NextFunction) => {
  const statusCode = err.statusCode ?? 500;
  const message = err.message || "Internal server error";

  if (env.NODE_ENV !== "test") {
    console.error(`[error] ${statusCode} ${message}`);
  }

  res.status(statusCode).json({
    success: false,
    message,
    ...(env.NODE_ENV === "development" ? { stack: err.stack } : {}),
  });
};
