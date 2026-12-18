import { NextFunction, Request, Response } from "express";
import { ZodType } from "zod";

interface RequestSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

/**
 * Validates the request with Zod. The parsed body replaces `req.body` (so unknown keys are
 * stripped); Express 5 makes `req.query` read-only, so parsed query/params go to `req.validated`.
 * Validation failures are turned into 400 responses by the error handler.
 */
export const validateRequest =
  (schemas: RequestSchemas) => (req: Request, _res: Response, next: NextFunction) => {
    if (schemas.body) {
      req.body = schemas.body.parse(req.body ?? {});
    }
    if (schemas.query || schemas.params) {
      req.validated = {
        ...(schemas.query ? { query: schemas.query.parse(req.query) } : {}),
        ...(schemas.params ? { params: schemas.params.parse(req.params) } : {}),
      };
    }
    next();
  };
