import { NextFunction, Request, Response } from "express";
import { isDBConnected } from "../../config";
import { AppError } from "../errors/AppError";

/** Fails fast with 503 instead of letting Mongoose buffer the request until it times out. */
export const requireDatabase = (_req: Request, _res: Response, next: NextFunction) => {
  if (!isDBConnected()) {
    throw AppError.serviceUnavailable("Service temporarily unavailable. Please try again shortly.");
  }
  next();
};
