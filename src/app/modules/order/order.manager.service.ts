import type { Types } from "mongoose";
import { AppError } from "../../errors/AppError";
import { containsInsensitive, paginationMeta } from "../../utils/query";
import { findOrders } from "../analytics/analytics.service";
import { Payment } from "../payment/payment.model";
import { findActiveManagerStore, findManagerStore } from "../store/store.service";
import {
  ORDER_STATUS_TRANSITIONS,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
} from "./order.constant";
import { Order } from "./order.model";
import { cancelOrder, toOrder, type OrderLike } from "./order.service";
import type { ManagerOrdersQuery, UpdateOrderStatusInput } from "./order.validation";

/**
 * Order handling for a store manager. The store always comes from the session and is part of every
 * order query, so another store's order answers 404 exactly like one that does not exist.
 */

type OrderState = {
  orderStatus: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
};

const label = (status: OrderStatus) => status.replace(/_/g, " ");

/** COD is paid at the door; an online order is only prepared once its gateway verified the money. */
const mayBeFulfilled = (order: OrderState) =>
  order.paymentMethod === "cod" || order.paymentStatus === "paid";

const canCollectPayment = (order: OrderState) =>
  order.paymentMethod === "cod" &&
  order.orderStatus === "delivered" &&
  order.paymentStatus === "unpaid";

/** What the manager may do next, so the client never has to repeat these rules. */
const availableActions = (order: OrderState) => ({
  nextStatuses: ORDER_STATUS_TRANSITIONS[order.orderStatus].filter((next) =>
    next === "cancelled" ? order.paymentStatus !== "paid" : mayBeFulfilled(order),
  ),
  canCollectPayment: canCollectPayment(order),
});

const loadOrder = async (storeId: Types.ObjectId, orderId: string) => {
  const order = await Order.findOne({ _id: orderId, store: storeId })
    .populate("store", "name slug city phone")
    .lean();
  if (!order) throw AppError.notFound("Order not found");
  const payment = await Payment.findOne({ order: order._id })
    .sort({ createdAt: -1 })
    .populate<{ collectedBy?: { name: string } | null }>("collectedBy", "name")
    .lean();

  // The delivery details are needed to deliver; the customer's account id is not.
  const { customer: _customer, ...details } = toOrder(order as unknown as OrderLike);
  return {
    order: details,
    payment: payment && {
      transactionId: payment.transactionId,
      amount: payment.amount,
      currency: payment.currency,
      method: payment.method,
      status: payment.status,
      refundStatus: payment.refundStatus ?? null,
      paidAt: payment.paidAt ?? null,
      collectedBy: payment.collectedBy?.name ?? null,
    },
    actions: availableActions(order),
  };
};

export const listStoreOrders = async (managerUserId: string, query: ManagerOrdersQuery) => {
  const store = await findManagerStore(managerUserId);
  const filter: Record<string, unknown> = { store: store._id };
  if (query.status) filter.orderStatus = query.status;
  if (query.paymentStatus) filter.paymentStatus = query.paymentStatus;
  if (query.paymentMethod) filter.paymentMethod = query.paymentMethod;
  if (query.search) {
    const pattern = containsInsensitive(query.search);
    filter.$or = [{ orderNumber: pattern }, { "deliveryInfo.customerName": pattern }];
  }

  const [orders, total] = await Promise.all([
    findOrders(filter, (query.page - 1) * query.limit, query.limit),
    Order.countDocuments(filter),
  ]);
  return { orders, meta: paginationMeta(query.page, query.limit, total) };
};

export const getStoreOrder = async (managerUserId: string, orderId: string) => {
  const store = await findManagerStore(managerUserId);
  return loadOrder(store._id, orderId);
};

export const updateStoreOrderStatus = async (
  managerUserId: string,
  orderId: string,
  input: UpdateOrderStatusInput,
) => {
  const store = await findActiveManagerStore(managerUserId);
  const order = await Order.findOne({ _id: orderId, store: store._id });
  if (!order) throw AppError.notFound("Order not found");

  const next = input.status;
  if (next === "cancelled") {
    if (order.orderStatus === "cancelled") {
      throw AppError.badRequest("This order is already cancelled");
    }
    await cancelOrder(order, {
      note: input.reason ? `Cancelled by store: ${input.reason}` : "Cancelled by store",
      changedBy: managerUserId,
    });
    return loadOrder(store._id, orderId);
  }

  if (!ORDER_STATUS_TRANSITIONS[order.orderStatus].includes(next)) {
    throw AppError.badRequest(
      `An order that is ${label(order.orderStatus)} cannot be changed to ${label(next)}`,
    );
  }
  if (!mayBeFulfilled(order)) {
    throw AppError.badRequest(
      "This online payment has not been verified yet, so the order cannot be prepared",
    );
  }

  // Atomic: a cancellation, payment event or second click in between makes this match nothing.
  const now = new Date();
  const updated = await Order.findOneAndUpdate(
    {
      _id: order._id,
      store: store._id,
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus,
    },
    {
      $set: { orderStatus: next, ...(next === "delivered" ? { deliveredAt: now } : {}) },
      $push: { statusHistory: { status: next, changedAt: now, changedBy: managerUserId } },
    },
  );
  if (!updated) {
    throw AppError.conflict("This order was changed in the meantime. Reload it and try again.");
  }
  return loadOrder(store._id, orderId);
};

/**
 * Records cash received for a delivered COD order. This is the only way a manager can affect a
 * payment, and every step requires `method: "cod"`: online payments change through their gateway
 * alone. The order is claimed first, so repeated requests keep the first collection time, and a
 * repeat also completes the payment record if an earlier request stopped halfway.
 */
export const collectCodPayment = async (managerUserId: string, orderId: string) => {
  const store = await findActiveManagerStore(managerUserId);
  const order = await Order.findOne({ _id: orderId, store: store._id });
  if (!order) throw AppError.notFound("Order not found");
  if (order.paymentMethod !== "cod") {
    throw AppError.badRequest(
      "Online payments are confirmed by the payment provider and cannot be changed here",
    );
  }
  if (order.orderStatus !== "delivered") {
    throw AppError.badRequest("Cash can only be confirmed after the order has been delivered");
  }
  const payment = await Payment.findOne({ order: order._id, method: "cod" });
  if (!payment) throw AppError.conflict("This order has no payment record to update");

  const claimed = await Order.findOneAndUpdate(
    {
      _id: order._id,
      store: store._id,
      paymentMethod: "cod",
      orderStatus: "delivered",
      paymentStatus: "unpaid",
    },
    { $set: { paymentStatus: "paid", paidAt: new Date() } },
    { returnDocument: "after" },
  );
  const current = claimed ?? (await Order.findById(order._id));
  if (current?.paymentStatus !== "paid") {
    throw AppError.badRequest("This payment can no longer be confirmed");
  }

  await Payment.updateOne(
    { _id: payment._id, method: "cod", status: "unpaid" },
    {
      $set: {
        status: "paid",
        paidAt: current.paidAt ?? new Date(),
        collectedBy: managerUserId,
      },
    },
  );
  return loadOrder(store._id, orderId);
};
