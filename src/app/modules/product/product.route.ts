import { Router } from "express";
import { validateRequest } from "../../middlewares/validateRequest";
import { idParamSchema } from "../../utils/query";
import * as productController from "./product.controller";
import {
  adminProductsQuerySchema,
  createProductSchema,
  highlightQuerySchema,
  listProductsQuerySchema,
  managerProductsQuerySchema,
  updateProductSchema,
} from "./product.validation";

/** Public catalogue: /api/v1/products. Only active products of active stores/categories. */
export const productRouter = Router();
productRouter.get(
  "/",
  validateRequest({ query: listProductsQuerySchema }),
  productController.listProducts,
);
productRouter.get(
  "/featured",
  validateRequest({ query: highlightQuerySchema }),
  productController.listFeaturedProducts,
);
productRouter.get(
  "/offers",
  validateRequest({ query: highlightQuerySchema }),
  productController.listOfferProducts,
);
productRouter.get("/:id", validateRequest({ params: idParamSchema }), productController.getProduct);

/** Mounted at /api/v1/admin/products: read-only overview of every store's products. */
export const adminProductRouter = Router();
adminProductRouter.get(
  "/",
  validateRequest({ query: adminProductsQuerySchema }),
  productController.adminListProducts,
);

/**
 * Mounted at /api/v1/manager/products; the manager router already requires a Store Manager
 * session. Every handler scopes to the store assigned to that manager in the database.
 */
export const managerProductRouter = Router();
managerProductRouter.get(
  "/",
  validateRequest({ query: managerProductsQuerySchema }),
  productController.listMyProducts,
);
managerProductRouter.post(
  "/",
  validateRequest({ body: createProductSchema }),
  productController.createProduct,
);
managerProductRouter.get(
  "/:id",
  validateRequest({ params: idParamSchema }),
  productController.getMyProduct,
);
managerProductRouter.patch(
  "/:id",
  validateRequest({ params: idParamSchema, body: updateProductSchema }),
  productController.updateProduct,
);
managerProductRouter.delete(
  "/:id",
  validateRequest({ params: idParamSchema }),
  productController.deleteProduct,
);
