import { NextFunction, Request, Response } from "express";

const MAX_DEPTH = 10;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Recursively removes keys that could be interpreted as MongoDB operators or paths
 * (`$where`, `$gt`, `a.b`) and prototype-pollution keys. Returns a new value.
 */
export const stripDangerousKeys = (value: unknown, depth = 0): unknown => {
  if (depth > MAX_DEPTH) {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeys(item, depth + 1));
  }
  if (!isPlainObject(value)) {
    return value;
  }

  const clean: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (
      key.startsWith("$") ||
      key.includes(".") ||
      key === "__proto__" ||
      key === "constructor" ||
      key === "prototype"
    ) {
      continue;
    }
    clean[key] = stripDangerousKeys(child, depth + 1);
  }
  return clean;
};

export const sanitizeInput = (req: Request, _res: Response, next: NextFunction) => {
  if (req.body !== undefined) {
    req.body = stripDangerousKeys(req.body);
  }
  // Express 5 exposes `req.query` as a getter, so shadow it with the sanitised copy.
  const sanitizedQuery = stripDangerousKeys(req.query);
  Object.defineProperty(req, "query", {
    value: sanitizedQuery,
    writable: true,
    configurable: true,
    enumerable: true,
  });
  next();
};
