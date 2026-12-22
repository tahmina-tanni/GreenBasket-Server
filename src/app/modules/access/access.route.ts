import { Request, Response, Router } from "express";
import { authenticate, authorize, requireUser } from "../../middlewares/auth";
import { sendResponse } from "../../utils/sendResponse";
import { Store } from "../store/store.model";
import { adminStoreRouter, managerStoreRouter } from "../store/store.route";
import { adminCategoryRouter } from "../category/category.route";
import { adminProductRouter, managerProductRouter } from "../product/product.route";
import {
  adminAnalyticsRouter,
  customerAnalyticsRouter,
  managerAnalyticsRouter,
} from "../analytics/analytics.route";
import { customerAssistantRouter } from "../assistant/assistant.route";
import { adminManagerRouter } from "../user/manager.route";
import { customerCartRouter } from "../cart/cart.route";
import { managerOrderRouter } from "../order/order.manager.route";
import { customerOrderRouter } from "../order/order.route";
import { customerPaymentRouter } from "../payment/payment.route";

/**
 * Role-scoped route groups. Each group is guarded once at the router level, so every route
 * added to it in later phases inherits the authentication + role check.
 * `GET /` on each group returns the caller's access scope (used by the dashboard shell).
 */
export const adminRouter = Router();
adminRouter.use(authenticate, authorize("admin"));
adminRouter.get("/", (req: Request, res: Response) => {
  sendResponse(res, {
    message: "Admin access granted",
    data: { role: requireUser(req).role, scope: "platform" },
  });
});
adminRouter.use("/stores", adminStoreRouter);
adminRouter.use("/categories", adminCategoryRouter);
adminRouter.use("/products", adminProductRouter);
adminRouter.use("/managers", adminManagerRouter);
adminRouter.use("/", adminAnalyticsRouter);

export const managerRouter = Router();
managerRouter.use(authenticate, authorize("manager"));
managerRouter.get("/", async (req: Request, res: Response) => {
  const user = requireUser(req);
  // A manager may only ever work with their own assigned store.
  const store = await Store.findOne({ manager: user.id }).select("name slug status city").lean();
  sendResponse(res, {
    message: "Store manager access granted",
    data: {
      role: user.role,
      scope: "store",
      store: store
        ? {
            id: String(store._id),
            name: store.name,
            slug: store.slug,
            status: store.status,
            city: store.city,
          }
        : null,
    },
  });
});
managerRouter.use("/store", managerStoreRouter);
managerRouter.use("/products", managerProductRouter);
managerRouter.use("/orders", managerOrderRouter);
managerRouter.use("/", managerAnalyticsRouter);

export const customerRouter = Router();
customerRouter.use(authenticate, authorize("customer"));
customerRouter.get("/", (req: Request, res: Response) => {
  sendResponse(res, {
    message: "Customer access granted",
    data: { role: requireUser(req).role, scope: "customer" },
  });
});
customerRouter.use("/cart", customerCartRouter);
customerRouter.use("/orders", customerOrderRouter);
customerRouter.use("/payments", customerPaymentRouter);
customerRouter.use("/assistant", customerAssistantRouter);
customerRouter.use("/", customerAnalyticsRouter);
