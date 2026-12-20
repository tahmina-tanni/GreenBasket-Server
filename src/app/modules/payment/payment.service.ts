import { AppError } from "../../errors/AppError";
import { Cart } from "../cart/cart.model";
import { Order } from "../order/order.model";
import { releaseOrderStock } from "../order/order.stock";
import { Payment } from "../payment/payment.model";
import {
  validateSSLCommerzTransaction,
  type SSLCommerzValidationResponse,
} from "./payment.helpers";
import type { GatewayCallbackPayload } from "./payment.validation";

const findByTranId = async (tranId: string) => {
  const payment = await Payment.findOne({ transactionId: tranId });
  if (!payment) throw AppError.notFound("Payment record not found");
  const order = await Order.findById(payment.order);
  if (!order) throw AppError.notFound("Order not found for payment");
  return { payment, order };
};

/** These callbacks are SSLCommerz-only: an unsigned request must never change a Stripe or COD payment. */
const findSSLCommerzByTranId = async (tranId: string) => {
  const found = await findByTranId(tranId);
  if (found.payment.method !== "sslcommerz") throw AppError.notFound("Payment record not found");
  return found;
};

const isVerifiedSuccess = (
  data: SSLCommerzValidationResponse,
  expected: { tranId: string; amount: number },
) => {
  const status = String(data?.status || "").toUpperCase();
  const tranId = String(data?.tran_id || "");
  const amount = Number(data?.amount);
  const currency = String(data?.currency || "");
  const valid = status === "VALID" || status === "VALIDATED";
  return (
    valid &&
    tranId === expected.tranId &&
    currency === "BDT" &&
    Number.isFinite(amount) &&
    Math.abs(amount - expected.amount) < 0.01
  );
};

export const markPaidFromGateway = async (payload: GatewayCallbackPayload) => {
  const tranId = String(payload.tran_id || "");
  const valId = String(payload.val_id || "");
  if (!tranId || !valId) throw AppError.badRequest("Missing payment verification data");

  const { payment, order } = await findSSLCommerzByTranId(tranId);

  // Idempotent: if already verified paid, return current state.
  if (payment.status === "paid" && order.paymentStatus === "paid") {
    return { payment, order, alreadyProcessed: true, verified: true };
  }

  // Never upgrade a cancelled order to paid.
  if (order.orderStatus === "cancelled") {
    return { payment, order, alreadyProcessed: true };
  }

  const validation = await validateSSLCommerzTransaction(valId, tranId);
  const ok = isVerifiedSuccess(validation, { tranId, amount: payment.amount });

  if (!ok) {
    const reason = `Verification failed (${String(validation?.status || "unknown")})`;
    payment.status = "failed";
    payment.failureReason = reason;
    await payment.save();
    order.paymentStatus = "failed";
    await order.save();
    return { payment, order, alreadyProcessed: false, verified: false, reason };
  }

  // Verified success.
  payment.status = "paid";
  payment.gatewayValidationId = valId;
  if (payload.bank_tran_id) payment.bankTransactionId = String(payload.bank_tran_id);
  if (payload.card_type) payment.cardType = String(payload.card_type);
  payment.failureReason = undefined;
  payment.paidAt = payment.paidAt || new Date();
  await payment.save();

  order.paymentStatus = "paid";
  order.paidAt = order.paidAt || new Date();
  // Keep orderStatus as pending/confirmed flow; payment is confirmed.
  await order.save();

  // Clear cart only after verified success.
  await Cart.updateOne({ user: order.customer }, { $set: { items: [] } });

  return { payment, order, alreadyProcessed: false, verified: true };
};

export const markFailedFromGateway = async (payload: GatewayCallbackPayload) => {
  const tranId = String(payload.tran_id || "");
  if (!tranId) throw AppError.badRequest("Missing payment transaction id");
  const { payment, order } = await findSSLCommerzByTranId(tranId);

  if (payment.status === "paid" || order.paymentStatus === "paid") {
    return { payment, order, alreadyProcessed: true };
  }

  if (payment.status !== "failed") {
    payment.status = "failed";
    payment.failureReason = String(payload.error || payload.status || "Payment failed").slice(
      0,
      300,
    );
    await payment.save();
  }
  order.paymentStatus = "failed";
  await order.save();

  // Restore stock if it was reserved at checkout and not yet restored by cancellation.
  // We use a simple guard: only restore when order is still pending and not cancelled.
  if (order.orderStatus === "pending") {
    await releaseOrderStock(order._id);
    order.orderStatus = "cancelled";
    order.cancelledAt = new Date();
    order.statusHistory.push({
      status: "cancelled",
      changedAt: new Date(),
      note: "Payment failed",
    });
    await order.save();
    await Payment.updateOne({ _id: payment._id }, { $set: { status: "failed" } });
  }

  return { payment, order, alreadyProcessed: false };
};

export const markCancelledFromGateway = async (payload: GatewayCallbackPayload) => {
  const tranId = String(payload.tran_id || "");
  if (!tranId) throw AppError.badRequest("Missing payment transaction id");
  const { payment, order } = await findSSLCommerzByTranId(tranId);

  if (payment.status === "paid" || order.paymentStatus === "paid") {
    return { payment, order, alreadyProcessed: true };
  }

  payment.status = "cancelled";
  payment.failureReason = String(payload.status || "Payment cancelled").slice(0, 300);
  await payment.save();
  if (order.paymentStatus !== "cancelled") {
    order.paymentStatus = "cancelled";
  }
  if (order.orderStatus === "pending") {
    await releaseOrderStock(order._id);
    order.orderStatus = "cancelled";
    order.cancelledAt = new Date();
    order.statusHistory.push({
      status: "cancelled",
      changedAt: new Date(),
      note: "Payment cancelled",
    });
  }
  await order.save();
  return { payment, order, alreadyProcessed: false };
};

export const getPaymentByTransactionForClient = async (tranId: string, userId: string) => {
  const { payment, order } = await findByTranId(tranId);
  if (String(order.customer) !== String(userId))
    throw AppError.forbidden("You do not have access to this payment");
  return { payment, order };
};
