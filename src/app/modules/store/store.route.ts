import { Router } from "express";
import { validateRequest } from "../../middlewares/validateRequest";
import { idParamSchema } from "../../utils/query";
import * as productController from "../product/product.controller";
import { storeProductsQuerySchema } from "../product/product.validation";
import * as storeController from "./store.controller";
import {
  adminListStoresQuerySchema,
  createStoreSchema,
  listStoresQuerySchema,
  managerUpdateStoreSchema,
  updateStoreSchema,
} from "./store.validation";

/** Public marketplace routes: /api/v1/stores (active stores only, no manager details). */
export const storeRouter = Router();
storeRouter.get("/", validateRequest({ query: listStoresQuerySchema }), storeController.listStores);
storeRouter.get("/:id", validateRequest({ params: idParamSchema }), storeController.getStore);
storeRouter.get(
  "/:id/products",
  validateRequest({ params: idParamSchema, query: storeProductsQuerySchema }),
  productController.listStoreProducts,
);

/** Mounted at /api/v1/admin/stores; the admin router already requires an admin session. */
export const adminStoreRouter = Router();
adminStoreRouter.get(
  "/",
  validateRequest({ query: adminListStoresQuerySchema }),
  storeController.adminListStores,
);
adminStoreRouter.post(
  "/",
  validateRequest({ body: createStoreSchema }),
  storeController.createStore,
);
adminStoreRouter.get("/assignable-managers", storeController.listAssignableManagers);
adminStoreRouter.get(
  "/:id",
  validateRequest({ params: idParamSchema }),
  storeController.adminGetStore,
);
adminStoreRouter.patch(
  "/:id",
  validateRequest({ params: idParamSchema, body: updateStoreSchema }),
  storeController.adminUpdateStore,
);

/** Mounted at /api/v1/manager/store; always the caller's own assigned store. */
export const managerStoreRouter = Router();
managerStoreRouter.get("/", storeController.getMyStore);
managerStoreRouter.patch(
  "/",
  validateRequest({ body: managerUpdateStoreSchema }),
  storeController.updateMyStore,
);
