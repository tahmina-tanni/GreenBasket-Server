import { NextFunction, Request, Response, Router } from "express";
import { requireDatabase } from "../middlewares/requireDatabase";
import { adminRouter, customerRouter, managerRouter } from "../modules/access/access.route";
import { authRouter } from "../modules/auth/auth.route";
import { healthRouter } from "../modules/health/health.route";
import { userRouter } from "../modules/user/user.route";

export const router = Router();

/** Responses carrying personal data or tokens must never be cached by browsers or proxies. */
const noStore = (_req: Request, res: Response, next: NextFunction) => {
  res.set("Cache-Control", "no-store");
  next();
};

const moduleRoutes: { path: string; route: Router; private?: boolean }[] = [
  { path: "/health", route: healthRouter },
  { path: "/auth", route: authRouter, private: true },
  { path: "/users", route: userRouter, private: true },
  { path: "/admin", route: adminRouter, private: true },
  { path: "/manager", route: managerRouter, private: true },
  { path: "/customer", route: customerRouter, private: true },
];

moduleRoutes.forEach(({ path, route, private: isPrivate }) => {
  if (isPrivate) {
    router.use(path, noStore, requireDatabase, route);
  } else {
    router.use(path, route);
  }
});
