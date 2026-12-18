import { Router } from "express";
import { healthRouter } from "../modules/health/health.route";

export const router = Router();

const moduleRoutes: { path: string; route: Router }[] = [
  {
    path: "/health",
    route: healthRouter,
  },
];

moduleRoutes.forEach(({ path, route }) => {
  router.use(path, route);
});
