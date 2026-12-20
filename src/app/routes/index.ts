import { NextFunction, Request, Response, Router } from "express";
import { requireDatabase } from "../middlewares/requireDatabase";
import { adminRouter, customerRouter, managerRouter } from "../modules/access/access.route";
import { authRouter } from "../modules/auth/auth.route";
import { categoryRouter } from "../modules/category/category.route";
import { healthRouter } from "../modules/health/health.route";
import { productRouter } from "../modules/product/product.route";
import { paymentRouter } from "../modules/payment/payment.route";
import { storeRouter } from "../modules/store/store.route";
import { uploadRouter } from "../modules/upload/upload.route";
import { userRouter } from "../modules/user/user.route";

export const router = Router();

/** Responses carrying personal data or tokens must never be cached by browsers or proxies. */
const noStore = (_req: Request, res: Response, next: NextFunction) => {
  res.set("Cache-Control", "no-store");
  next();
};

/**
 * - `private`: personal data or tokens: never cached, and needs the database.
 * - `catalog`: public marketplace data: needs the database, may be cached briefly.
 */
const moduleRoutes: { path: string; route: Router; kind?: "private" | "catalog" }[] = [
  { path: "/health", route: healthRouter },
  { path: "/payments", route: paymentRouter, kind: "private" },
  { path: "/auth", route: authRouter, kind: "private" },
  { path: "/users", route: userRouter, kind: "private" },
  { path: "/admin", route: adminRouter, kind: "private" },
  { path: "/manager", route: managerRouter, kind: "private" },
  { path: "/customer", route: customerRouter, kind: "private" },
  { path: "/uploads", route: uploadRouter, kind: "private" },
  { path: "/stores", route: storeRouter, kind: "catalog" },
  { path: "/categories", route: categoryRouter, kind: "catalog" },
  { path: "/products", route: productRouter, kind: "catalog" },
];

/** Public catalogue responses may be reused for a short time by browsers and CDNs. */
const shortCache = (_req: Request, res: Response, next: NextFunction) => {
  res.set("Cache-Control", "public, max-age=30, stale-while-revalidate=60");
  next();
};

moduleRoutes.forEach(({ path, route, kind }) => {
  if (kind === "private") {
    router.use(path, noStore, requireDatabase, route);
  } else if (kind === "catalog") {
    router.use(path, shortCache, requireDatabase, route);
  } else {
    router.use(path, route);
  }
});
