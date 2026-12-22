import { Router } from "express";
import { validateRequest } from "../../middlewares/validateRequest";
import * as analyticsController from "./analytics.controller";
import { adminOrdersQuerySchema, adminTransactionsQuerySchema } from "./analytics.validation";

/** Mounted on the admin router, which already requires an admin session. */
export const adminAnalyticsRouter = Router();
adminAnalyticsRouter.get("/overview", analyticsController.adminOverview);
adminAnalyticsRouter.get(
  "/orders",
  validateRequest({ query: adminOrdersQuerySchema }),
  analyticsController.adminListOrders,
);
adminAnalyticsRouter.get(
  "/transactions",
  validateRequest({ query: adminTransactionsQuerySchema }),
  analyticsController.adminListTransactions,
);

/** Mounted on the manager router; always limited to the caller's own assigned store. */
export const managerAnalyticsRouter = Router();
managerAnalyticsRouter.get("/overview", analyticsController.managerOverview);

/** Mounted on the customer router; always the signed-in customer's own orders. */
export const customerAnalyticsRouter = Router();
customerAnalyticsRouter.get("/overview", analyticsController.customerOverview);
