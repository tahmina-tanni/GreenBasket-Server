import { Router } from "express";
import { validateRequest } from "../../middlewares/validateRequest";
import * as cartController from "./cart.controller";
import { addCartItemSchema, cartItemParamSchema, updateCartItemSchema } from "./cart.validation";

/** Mounted at /api/v1/customer/cart (customer-authenticated). */
export const customerCartRouter = Router();

customerCartRouter.get("/", cartController.getMyCart);
customerCartRouter.post("/", validateRequest({ body: addCartItemSchema }), cartController.addItem);
customerCartRouter.patch(
  "/:productId",
  validateRequest({ params: cartItemParamSchema, body: updateCartItemSchema }),
  cartController.updateItem,
);
customerCartRouter.delete(
  "/:productId",
  validateRequest({ params: cartItemParamSchema }),
  cartController.removeItem,
);
customerCartRouter.delete("/", cartController.clear);
