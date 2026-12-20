import type { Types } from "mongoose";
import Stripe from "stripe";
import { clientUrl, env } from "../../../config";
import { AppError } from "../../errors/AppError";
import { Cart } from "../cart/cart.model";
import { Order } from "../order/order.model";
import { releaseOrderStock } from "../order/order.stock";
import { Payment, type PaymentDocument } from "./payment.model";
import { ensureStripeConfigured, getStripeClient, getStripeCurrency } from "./stripe.config";

type StripeLineItemInput = {
  name: string;
  description?: string;
  quantity: number;
  unitAmount: number;
};

type StripeSessionObject = {
  id?: string;
  object?: string;
  client_reference_id?: string | null;
  metadata?: Record<string, string> | null;
  amount_total?: number | null;
  currency?: string | null;
  payment_status?: string | null;
  status?: string | null;
  payment_intent?: string | { id?: string } | null;
};

export type StripeWebhookStatus =
  | "paid"
  | "pending"
  | "failed"
  | "cancelled"
  | "refund_pending"
  | "refunded"
  | "manual_review"
  | "ignored";

export type StripeWebhookResult = {
  status: StripeWebhookStatus;
  alreadyProcessed: boolean;
  orderNumber: string;
  transactionId: string;
};

const toMinorUnits = (amount: number) => Math.round(amount * 100);

const transactionReference = (session: StripeSessionObject) =>
  String(
    session.client_reference_id ||
      session.metadata?.transactionId ||
      session.metadata?.tran_id ||
      "",
  );

const buildRedirectUrl = (
  status: "success" | "cancelled",
  transactionId: string,
  orderNumber: string,
) => {
  const query = new URLSearchParams({
    status,
    tran_id: transactionId,
    order: orderNumber,
  });
  // Stripe replaces this literal placeholder with the Checkout Session id on the success redirect.
  const sessionParam = status === "success" ? "&session_id={CHECKOUT_SESSION_ID}" : "";
  return `${clientUrl}/payment/result?${query.toString()}${sessionParam}`;
};

export async function initiateStripeCheckoutSession(params: {
  transactionId: string;
  orderNumber: string;
  deliveryCharge: number;
  items: StripeLineItemInput[];
  customerEmail: string;
}) {
  ensureStripeConfigured();
  const stripe = getStripeClient();
  const currency = getStripeCurrency().toLowerCase();
  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = params.items.map((item) => ({
    price_data: {
      currency,
      product_data: {
        name: item.name.slice(0, 127) || "GreenBasket item",
        ...(item.description ? { description: item.description.slice(0, 300) } : {}),
      },
      unit_amount: item.unitAmount,
    },
    quantity: item.quantity,
  }));

  const deliveryAmount = toMinorUnits(params.deliveryCharge);
  if (deliveryAmount > 0) {
    lineItems.push({
      price_data: {
        currency,
        product_data: { name: "Delivery charge" },
        unit_amount: deliveryAmount,
      },
      quantity: 1,
    });
  }

  try {
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        allowed_payment_method_types: ["card"],
        client_reference_id: params.transactionId,
        customer_email: params.customerEmail,
        line_items: lineItems,
        metadata: {
          transactionId: params.transactionId,
          orderNumber: params.orderNumber,
        },
        success_url: buildRedirectUrl("success", params.transactionId, params.orderNumber),
        cancel_url: buildRedirectUrl("cancelled", params.transactionId, params.orderNumber),
      },
      { idempotencyKey: `greenbasket-stripe-${params.transactionId}` },
    );

    if (!session.url) {
      throw AppError.serviceUnavailable("Stripe did not return a Checkout URL");
    }
    return {
      sessionId: session.id,
      gatewayUrl: session.url,
      expiresAt: session.expires_at ? new Date(session.expires_at * 1000).toISOString() : null,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    // Stripe errors can contain request details; never forward them to the browser.
    throw AppError.serviceUnavailable("Failed to initiate Stripe Checkout session");
  }
}

export const verifyStripeWebhookEvent = (rawBody: Buffer, signature: string): Stripe.Event => {
  ensureStripeConfigured();
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    throw AppError.serviceUnavailable(
      "Stripe webhook is not configured. Missing: STRIPE_WEBHOOK_SECRET.",
    );
  }
  try {
    return getStripeClient().webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    throw AppError.badRequest("Invalid Stripe webhook signature");
  }
};

const findStripePayment = async (transactionId: string) => {
  const payment = await Payment.findOne({ transactionId, method: "stripe" });
  if (!payment) throw AppError.notFound("Stripe payment record not found");
  const order = await Order.findById(payment.order);
  if (!order) throw AppError.notFound("Order not found for payment");
  return { payment, order };
};

const validateStripeSession = (
  session: StripeSessionObject,
  payment: { amount: number },
  transactionId: string,
) => {
  const reference = transactionReference(session);
  if (!reference || reference !== transactionId) {
    throw AppError.badRequest("Stripe session transaction reference does not match");
  }

  const amount = Number(session.amount_total);
  const expectedAmount = toMinorUnits(payment.amount);
  if (!Number.isInteger(amount) || amount !== expectedAmount) {
    throw AppError.badRequest("Stripe amount does not match the order total");
  }

  const currency = String(session.currency || "").toLowerCase();
  if (currency !== getStripeCurrency().toLowerCase()) {
    throw AppError.badRequest("Stripe currency does not match the configured currency");
  }
};

/**
 * The order document decides every race: "paid" requires a non-cancelled order and "cancelled"
 * requires an unpaid one, each as one conditional update, so only one can win.
 */
const markStripePaid = async (
  session: StripeSessionObject,
  transactionId: string,
): Promise<StripeWebhookResult> => {
  const { payment, order } = await findStripePayment(transactionId);
  validateStripeSession(session, payment, transactionId);
  const orderNumber = order.orderNumber;

  const paidAt = payment.paidAt || new Date();
  const claimed = await Order.findOneAndUpdate(
    {
      _id: order._id,
      orderStatus: { $ne: "cancelled" },
      paymentStatus: { $nin: ["paid", "refunded"] },
    },
    { $set: { paymentStatus: "paid", paidAt } },
    { returnDocument: "after" },
  );
  if (!claimed) {
    const current = await Order.findById(order._id).select("orderStatus paymentStatus").lean();
    if (current?.orderStatus === "cancelled" && current.paymentStatus !== "paid") {
      return refundLatePayment(session, payment, order._id, orderNumber);
    }
  }

  const alreadyProcessed = payment.status === "paid";
  if (!alreadyProcessed) {
    // Stock was reserved at checkout; do not touch it on success. The cart is cleared only after a
    // validated webhook, and not again on redelivery, when it may already hold a new order.
    await Cart.updateOne({ user: order.customer }, { $set: { items: [] } });
    const intentId = paymentIntentId(session);
    await Payment.updateOne(
      { _id: payment._id, status: { $ne: "paid" } },
      {
        $set: {
          status: "paid",
          paidAt,
          gatewayValidationId: String(session.id || "").slice(0, 100),
          ...(intentId ? { bankTransactionId: intentId } : {}),
        },
        $unset: { failureReason: 1 },
      },
    );
  }
  return { status: "paid", alreadyProcessed, orderNumber, transactionId };
};

const paymentIntentId = (session: StripeSessionObject) => {
  const intent = session.payment_intent;
  const id = typeof intent === "string" ? intent : intent?.id;
  return id ? String(id).slice(0, 100) : undefined;
};

const saveRefundOutcome = async (
  paymentId: Types.ObjectId,
  orderId: Types.ObjectId,
  refund: { id?: string; status?: string | null },
): Promise<"refunded" | "refund_pending" | "manual_review"> => {
  const refundId = refund.id ? { refundId: refund.id } : {};
  if (refund.status === "succeeded") {
    await Payment.updateOne(
      { _id: paymentId },
      {
        $set: {
          status: "refunded",
          refundStatus: "refunded",
          failureReason: "Paid after the order was cancelled; refunded in full",
          ...refundId,
        },
      },
    );
    await Order.updateOne(
      { _id: orderId, orderStatus: "cancelled" },
      { $set: { paymentStatus: "refunded" } },
    );
    return "refunded";
  }
  if (refund.status === "failed" || refund.status === "canceled") {
    await Payment.updateOne(
      { _id: paymentId },
      {
        $set: {
          status: "cancelled",
          refundStatus: "manual_review",
          failureReason: "Paid after the order was cancelled; refund failed, manual review needed",
          ...refundId,
        },
      },
    );
    await Order.updateOne(
      { _id: orderId, paymentStatus: "refunded" },
      { $set: { paymentStatus: "cancelled" } },
    );
    return "manual_review";
  }
  // Still processing: never move a finished refund backwards.
  await Payment.updateOne(
    { _id: paymentId, refundStatus: { $ne: "refunded" } },
    { $set: { refundStatus: "pending", ...refundId } },
  );
  return "refund_pending";
};

/**
 * Money arrived for a cancelled order whose stock is already released. The order stays cancelled
 * and the payment is refunded in full. The idempotency key limits this to one Stripe refund, and
 * anything that cannot be refunded automatically is left as `manual_review`.
 */
const refundLatePayment = async (
  session: StripeSessionObject,
  payment: PaymentDocument,
  orderId: Types.ObjectId,
  orderNumber: string,
): Promise<StripeWebhookResult> => {
  const transactionId = payment.transactionId;
  if (payment.refundStatus === "refunded") {
    return { status: "refunded", alreadyProcessed: true, orderNumber, transactionId };
  }

  const intentId = paymentIntentId(session);
  // Recorded before calling Stripe, so a crash still leaves the payment flagged.
  await Payment.updateOne(
    { _id: payment._id, refundStatus: { $ne: "refunded" } },
    {
      $set: {
        refundStatus: intentId ? "pending" : "manual_review",
        failureReason: intentId
          ? "Paid after the order was cancelled; refund in progress"
          : "Paid after the order was cancelled; manual review needed",
        gatewayValidationId: String(session.id || "").slice(0, 100),
        ...(intentId ? { bankTransactionId: intentId } : {}),
      },
    },
  );
  if (!intentId) {
    console.error(`[stripe] manual review: no payment intent for cancelled order ${orderNumber}`);
    return { status: "manual_review", alreadyProcessed: false, orderNumber, transactionId };
  }

  let refund: Stripe.Refund;
  try {
    refund = await getStripeClient().refunds.create(
      { payment_intent: intentId, metadata: { transactionId, orderNumber } },
      { idempotencyKey: `greenbasket-late-refund-${transactionId}` },
    );
  } catch (error) {
    await Payment.updateOne(
      { _id: payment._id, refundStatus: { $ne: "refunded" } },
      {
        $set: {
          refundStatus: "manual_review",
          failureReason: "Paid after the order was cancelled; refund failed, manual review needed",
        },
      },
    );
    console.error(`[stripe] manual review: refund failed for cancelled order ${orderNumber}`);
    // A rejected request will not succeed on retry; anything else asks Stripe to redeliver.
    if (error instanceof Stripe.errors.StripeInvalidRequestError) {
      return { status: "manual_review", alreadyProcessed: false, orderNumber, transactionId };
    }
    throw AppError.serviceUnavailable("Refund for a cancelled order could not be completed yet");
  }

  const status = await saveRefundOutcome(payment._id, orderId, refund);
  return { status, alreadyProcessed: false, orderNumber, transactionId };
};

/** Follows up on refunds started by refundLatePayment(); every other refund is ignored. */
const recordRefundEvent = async (refund: Stripe.Refund): Promise<StripeWebhookResult> => {
  const transactionId = String(refund.metadata?.transactionId || "");
  const payment = transactionId
    ? await Payment.findOne({
        transactionId,
        method: "stripe",
        refundStatus: { $exists: true },
      })
    : null;
  if (!payment)
    return { status: "ignored", alreadyProcessed: true, orderNumber: "", transactionId };
  const status = await saveRefundOutcome(payment._id, payment.order, refund);
  return { status, alreadyProcessed: false, orderNumber: payment.orderNumber, transactionId };
};

/** Best effort: if the page cannot be closed and is paid anyway, refundLatePayment() handles it. */
export const expireStripeCheckoutSession = async (orderId: Types.ObjectId): Promise<void> => {
  const payment = await Payment.findOne({ order: orderId, method: "stripe" }).lean();
  if (!payment?.gatewayValidationId) return;
  try {
    await getStripeClient().checkout.sessions.expire(payment.gatewayValidationId);
  } catch {
    console.warn(`[stripe] Checkout session for order ${payment.orderNumber} was not closed`);
  }
};

export const markStripeUnpaid = async (
  transactionId: string,
  status: "failed" | "cancelled",
  reason: string,
): Promise<StripeWebhookResult> => {
  const { payment, order } = await findStripePayment(transactionId);
  const orderNumber = order.orderNumber;
  const now = new Date();

  const cancelled = await Order.findOneAndUpdate(
    { _id: order._id, orderStatus: "pending", paymentStatus: { $nin: ["paid", "refunded"] } },
    {
      $set: { orderStatus: "cancelled", cancelledAt: now, paymentStatus: status },
      $push: { statusHistory: { status: "cancelled", changedAt: now, note: reason } },
    },
    { returnDocument: "after" },
  );
  if (cancelled) {
    await releaseOrderStock(order._id);
  } else {
    // Already cancelled, or the store has started preparing it: only the payment state changes.
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, paymentStatus: { $nin: ["paid", "refunded"] } },
      { $set: { paymentStatus: status } },
    );
    // A paid or refunded order is never downgraded by a late failure/cancel event.
    if (!updated) return { status: "ignored", alreadyProcessed: true, orderNumber, transactionId };
  }

  const changed = await Payment.updateOne(
    { _id: payment._id, status: "unpaid" },
    { $set: { status, failureReason: reason.slice(0, 300) } },
  );
  return {
    status,
    alreadyProcessed: !cancelled && changed.modifiedCount === 0,
    orderNumber,
    transactionId,
  };
};

export async function processStripeWebhookEvent(event: Stripe.Event): Promise<StripeWebhookResult> {
  if (event.livemode === true) {
    throw AppError.badRequest("Only Stripe Test Mode events are accepted");
  }

  const type = String(event.type);
  if (type === "refund.updated" || type === "refund.failed") {
    return recordRefundEvent(event.data.object as Stripe.Refund);
  }
  if (
    type !== "checkout.session.completed" &&
    type !== "checkout.session.async_payment_succeeded" &&
    type !== "checkout.session.async_payment_failed" &&
    type !== "checkout.session.expired" &&
    type !== "checkout.session.canceled" &&
    type !== "checkout.session.cancelled"
  ) {
    return { status: "ignored", alreadyProcessed: true, orderNumber: "", transactionId: "" };
  }

  const session = event.data.object as unknown as StripeSessionObject;
  const transactionId = transactionReference(session);
  if (!transactionId) {
    throw AppError.badRequest("Stripe session does not include a transaction reference");
  }
  const orderNumber = String(session.metadata?.orderNumber || "");

  if (
    type === "checkout.session.completed" ||
    type === "checkout.session.async_payment_succeeded"
  ) {
    const { payment } = await findStripePayment(transactionId);
    validateStripeSession(session, payment, transactionId);

    // Delayed payment methods can complete the session before money has arrived.
    if (session.payment_status !== "paid") {
      return { status: "pending", alreadyProcessed: false, orderNumber, transactionId };
    }
    return markStripePaid(session, transactionId);
  }

  if (type === "checkout.session.async_payment_failed") {
    return markStripeUnpaid(transactionId, "failed", "Stripe async payment failed");
  }
  if (type === "checkout.session.expired") {
    return markStripeUnpaid(transactionId, "cancelled", "Stripe Checkout session expired");
  }
  return markStripeUnpaid(transactionId, "cancelled", "Stripe Checkout session cancelled");
}
