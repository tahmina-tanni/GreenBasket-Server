import { NextFunction, Request, Response } from "express";
import { AppError } from "../errors/AppError";

/** Unknown routes go through the central error handler like every other error. */
export const notFound = (_req: Request, _res: Response, next: NextFunction) => {
  next(AppError.notFound("API route not found"));
};
