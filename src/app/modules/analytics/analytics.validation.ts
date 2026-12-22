import { z } from "zod";
import { objectIdSchema, paginationQuery } from "../../utils/query";
import { ORDER_STATUSES, PAYMENT_METHODS, PAYMENT_STATUSES } from "../order/order.constant";

const search = z.string().trim().max(100, "Search is too long").optional();

export const adminOrdersQuerySchema = z
  .object({
    ...paginationQuery,
    /** Matches the order number. */
    search,
    status: z.enum(ORDER_STATUSES).optional(),
    paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
    paymentMethod: z.enum(PAYMENT_METHODS).optional(),
    store: objectIdSchema.optional(),
  })
  .strict();

export const adminTransactionsQuerySchema = z
  .object({
    ...paginationQuery,
    /** Matches the transaction id or the order number. */
    search,
    status: z.enum(PAYMENT_STATUSES).optional(),
    method: z.enum(PAYMENT_METHODS).optional(),
    store: objectIdSchema.optional(),
  })
  .strict();

export type AdminOrdersQuery = z.infer<typeof adminOrdersQuerySchema>;
export type AdminTransactionsQuery = z.infer<typeof adminTransactionsQuerySchema>;
