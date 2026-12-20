import { z } from "zod";

/** SSLCommerz posts form fields on success/fail/cancel/IPN. Values are verified server-side. */
export const gatewayCallbackSchema = z
  .object({
    tran_id: z.string().trim().min(1).max(100).optional(),
    val_id: z.string().trim().min(1).max(100).optional(),
    amount: z.union([z.string(), z.number()]).optional(),
    currency: z.string().trim().optional(),
    status: z.string().trim().optional(),
    bank_tran_id: z.string().trim().optional(),
    card_type: z.string().trim().optional(),
    error: z.string().trim().optional(),
    error_description: z.string().trim().optional(),
  })
  .passthrough();

export const transactionParamSchema = z
  .object({ transactionId: z.string().trim().min(1).max(100) })
  .strict();

export type GatewayCallbackPayload = z.infer<typeof gatewayCallbackSchema>;
