import { Request, Response } from "express";
import { requireUser } from "../../middlewares/auth";
import { sendResponse } from "../../utils/sendResponse";
import * as cartService from "./cart.service";
import type { AddCartItemInput, UpdateCartItemInput } from "./cart.validation";

const params = (req: Request) => req.validated?.params as { productId: string };

export const getMyCart = async (req: Request, res: Response) => {
  const cart = await cartService.getMyCart(requireUser(req).id);
  sendResponse(res, { message: "Cart retrieved successfully", data: { cart } });
};

export const addItem = async (req: Request, res: Response) => {
  const body = req.body as AddCartItemInput;
  const cart = await cartService.addToCart(requireUser(req).id, body.productId, body.quantity);
  sendResponse(res, { statusCode: 200, message: "Cart updated successfully", data: { cart } });
};

export const updateItem = async (req: Request, res: Response) => {
  const body = req.body as UpdateCartItemInput;
  const cart = await cartService.updateCartItemQuantity(
    requireUser(req).id,
    params(req).productId,
    body.quantity,
  );
  sendResponse(res, { message: "Cart item updated successfully", data: { cart } });
};

export const removeItem = async (req: Request, res: Response) => {
  const cart = await cartService.removeCartItem(requireUser(req).id, params(req).productId);
  sendResponse(res, { message: "Cart item removed successfully", data: { cart } });
};

export const clear = async (req: Request, res: Response) => {
  const cart = await cartService.clearCart(requireUser(req).id);
  sendResponse(res, { message: "Cart cleared successfully", data: { cart } });
};
