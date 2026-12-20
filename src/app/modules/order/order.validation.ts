import { z } from "zod";
import { PAYMENT_METHODS } from "./order.constant";

const phoneSchema = z
  .string()
  .trim()
  .min(7, "Contact number is too short")
  .max(20, "Contact number is too long")
  .regex(/^[0-9+()\-\s]+$/, "Enter a valid contact number");

export const checkoutSchema = z
  .object({
    deliveryInfo: z
      .object({
        customerName: z.string().trim().min(2, "Name is too short").max(60, "Name is too long"),
        contactNumber: phoneSchema,
        address: z
          .string()
          .trim()
          .min(10, "Delivery address is too short")
          .max(300, "Delivery address is too long"),
      })
      .strict(),
    paymentMethod: z.enum(PAYMENT_METHODS, { message: "Choose a valid payment method" }),
    /** Optional idempotency key from client to prevent duplicate submissions. */
    clientOrderKey: z.string().trim().max(80).optional(),
  })
  .strict();

export const orderIdParamSchema = z
  .object({
    id: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{24}$/, "Invalid id"),
  })
  .strict();

export const listOrdersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .strict();

export type CheckoutInput = z.infer<typeof checkoutSchema>;
