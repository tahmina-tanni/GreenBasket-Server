import { Router } from "express";
import { validateRequest } from "../../middlewares/validateRequest";
import { idParamSchema } from "../../utils/query";
import * as categoryController from "./category.controller";
import {
  adminListCategoriesQuerySchema,
  categoryRefParamSchema,
  createCategorySchema,
  updateCategorySchema,
} from "./category.validation";

/** Public: /api/v1/categories (active categories only, with visible product counts). */
export const categoryRouter = Router();
categoryRouter.get("/", categoryController.listCategories);
categoryRouter.get(
  "/:idOrSlug",
  validateRequest({ params: categoryRefParamSchema }),
  categoryController.getCategory,
);

/** Mounted at /api/v1/admin/categories; the admin router already requires an admin session. */
export const adminCategoryRouter = Router();
adminCategoryRouter.get(
  "/",
  validateRequest({ query: adminListCategoriesQuerySchema }),
  categoryController.adminListCategories,
);
adminCategoryRouter.post(
  "/",
  validateRequest({ body: createCategorySchema }),
  categoryController.createCategory,
);
adminCategoryRouter.get(
  "/:id",
  validateRequest({ params: idParamSchema }),
  categoryController.adminGetCategory,
);
adminCategoryRouter.patch(
  "/:id",
  validateRequest({ params: idParamSchema, body: updateCategorySchema }),
  categoryController.updateCategory,
);
adminCategoryRouter.delete(
  "/:id",
  validateRequest({ params: idParamSchema }),
  categoryController.deleteCategory,
);
