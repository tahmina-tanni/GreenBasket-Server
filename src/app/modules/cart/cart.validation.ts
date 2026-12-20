import { z } from "zod";
import { objectIdSchema } from "../../utils/query";
import { MAX_CART_ITEM_QUANTITY } from "./cart.model";

export const addCartItemSchema = z
  .object({
    productId: objectIdSchema,
    quantity: z.coerce
      .number({ message: "Quantity must be a number" })
      .int("Quantity must be a whole number")
      .min(1, "Quantity must be at least 1")
      .max(MAX_CART_ITEM_QUANTITY, `Quantity cannot exceed ${MAX_CART_ITEM_QUANTITY}`)
      .default(1),
  })
  .strict();

export const updateCartItemSchema = z
  .object({
    quantity: z.coerce
      .number({ message: "Quantity must be a number" })
      .int("Quantity must be a whole number")
      .min(1, "Quantity must be at least 1")
      .max(MAX_CART_ITEM_QUANTITY, `Quantity cannot exceed ${MAX_CART_ITEM_QUANTITY}`),
  })
  .strict();

export const cartItemParamSchema = z.object({ productId: objectIdSchema }).strict();

export type AddCartItemInput = z.infer<typeof addCartItemSchema>;
export type UpdateCartItemInput = z.infer<typeof updateCartItemSchema>;
