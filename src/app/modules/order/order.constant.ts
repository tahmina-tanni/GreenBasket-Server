export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "processing",
  "ready_for_delivery",
  "out_for_delivery",
  "delivered",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_METHODS = ["cod", "sslcommerz", "stripe"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Currencies accepted for stored payments. Stripe Test Mode uses the same unit convention. */
export const PAYMENT_CURRENCIES = ["BDT", "USD"] as const;
export type PaymentCurrency = (typeof PAYMENT_CURRENCIES)[number];

/** Assignment: payment status is Paid/Unpaid; failed/cancelled/refunded record gateway outcomes. */
export const PAYMENT_STATUSES = ["unpaid", "paid", "failed", "cancelled", "refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** Outcome of refunding money that arrived after the order had already been cancelled. */
export const REFUND_STATUSES = ["pending", "refunded", "manual_review"] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

/**
 * Allowed order status transitions, enforced by the order services. A store may hand an order to
 * delivery straight from processing; "ready for delivery" is an optional step in between.
 */
export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["processing", "cancelled"],
  processing: ["ready_for_delivery", "out_for_delivery", "cancelled"],
  ready_for_delivery: ["out_for_delivery"],
  out_for_delivery: ["delivered"],
  delivered: [],
  cancelled: [],
};
