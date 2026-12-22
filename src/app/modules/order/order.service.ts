import { Types } from "mongoose";
import { randomBytes } from "node:crypto";
import { AppError } from "../../errors/AppError";
import { paginationMeta } from "../../utils/query";
import { Cart } from "../cart/cart.model";
import { Category } from "../category/category.model";
import { Product } from "../product/product.model";
import { Store } from "../store/store.model";
import { Payment } from "../payment/payment.model";
import { Order, generateOrderNumber, type OrderDocument } from "./order.model";
import { releaseOrderStock } from "./order.stock";
import { ORDER_STATUSES, ORDER_STATUS_TRANSITIONS } from "./order.constant";
import type { CheckoutInput } from "./order.validation";
import type { PaymentDocument } from "../payment/payment.model";
import type { ProductUnit } from "../product/product.model";

type StoreRef = {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  city?: string;
  address?: string;
  phone?: string;
  status?: string;
  deliveryCharge?: number;
};

type ProductRef = {
  _id: Types.ObjectId;
  store: Types.ObjectId;
  category: Types.ObjectId;
  name: string;
  images?: string[];
  unit: ProductUnit;
  unitQuantity: number;
  price: number;
  discountPrice?: number;
  finalPrice: number;
  stock: number;
  isActive: boolean;
};

export type OrderLike = {
  _id: Types.ObjectId;
  orderNumber: string;
  customer: Types.ObjectId;
  store: Types.ObjectId | StoreRef;
  items: Array<{
    product: Types.ObjectId;
    name: string;
    image: string;
    unit: string;
    unitQuantity: number;
    price: number;
    discountPrice?: number;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }>;
  deliveryInfo: { customerName: string; contactNumber: string; address: string };
  subtotal: number;
  discount: number;
  deliveryCharge: number;
  total: number;
  paymentMethod: string;
  paymentStatus: string;
  orderStatus: string;
  statusHistory: Array<{ status: string; note?: string; changedAt: Date }>;
  paidAt?: Date | null;
  deliveredAt?: Date | null;
  cancelledAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type PaymentLike = {
  _id: Types.ObjectId;
  transactionId: string;
  orderNumber: string;
  amount: number;
  currency: string;
  method: string;
  status: string;
  gatewayValidationId?: string | null;
  bankTransactionId?: string | null;
  refundStatus?: string | null;
  failureReason?: string | null;
  paidAt?: Date | null;
  createdAt: Date;
};

const roundMoney = (value: number) => Math.round(value * 100) / 100;

const makeTransactionId = () => `GBTXN${Date.now()}${randomBytes(4).toString("hex").toUpperCase()}`;

const isPopulatedStore = (value: Types.ObjectId | StoreRef): value is StoreRef =>
  typeof value === "object" && value !== null && "name" in value;

export const toOrder = (order: OrderLike) => ({
  id: String(order._id),
  orderNumber: order.orderNumber,
  customer: String(order.customer),
  store: isPopulatedStore(order.store)
    ? {
        id: String(order.store._id),
        name: order.store.name,
        slug: order.store.slug,
        city: order.store.city ?? null,
        phone: order.store.phone ?? null,
      }
    : { id: String((order.store as Types.ObjectId)?._id ?? order.store) },
  items: (order.items || []).map((item) => ({
    productId: String(item.product),
    name: item.name,
    image: item.image,
    unit: item.unit,
    unitQuantity: item.unitQuantity,
    price: item.price,
    discountPrice: item.discountPrice ?? null,
    unitPrice: item.unitPrice,
    quantity: item.quantity,
    lineTotal: item.lineTotal,
  })),
  deliveryInfo: order.deliveryInfo,
  subtotal: order.subtotal,
  discount: order.discount,
  deliveryCharge: order.deliveryCharge,
  total: order.total,
  paymentMethod: order.paymentMethod,
  paymentStatus: order.paymentStatus,
  orderStatus: order.orderStatus,
  statusHistory: (order.statusHistory || []).map((h) => ({
    status: h.status,
    note: h.note ?? null,
    changedAt: h.changedAt,
  })),
  paidAt: order.paidAt ?? null,
  deliveredAt: order.deliveredAt ?? null,
  cancelledAt: order.cancelledAt ?? null,
  createdAt: order.createdAt,
  updatedAt: order.updatedAt,
});

const shapePayment = (payment: PaymentLike) => ({
  id: String(payment._id),
  transactionId: payment.transactionId,
  orderNumber: payment.orderNumber,
  amount: payment.amount,
  currency: payment.currency,
  method: payment.method,
  status: payment.status,
  gatewayValidationId: payment.gatewayValidationId ?? null,
  bankTransactionId: payment.bankTransactionId ?? null,
  failureReason: payment.failureReason ?? null,
  refundStatus: payment.refundStatus ?? null,
  paidAt: payment.paidAt ?? null,
  createdAt: payment.createdAt,
});

async function loadAuthoritativeCart(userId: string) {
  const cart = await Cart.findOne({ user: userId });
  if (!cart || cart.items.length === 0) {
    throw AppError.badRequest("Your cart is empty");
  }

  const productIds = cart.items.map((i) => i.product);
  const products = await Product.find({ _id: { $in: productIds } })
    .select(
      "store category name images unit unitQuantity price discountPrice finalPrice stock isActive",
    )
    .lean<ProductRef[]>();
  const byId = new Map(products.map((p) => [String(p._id), p]));

  const storeIds = [...new Set(cart.items.map((i) => String(i.store)))];
  if (storeIds.length !== 1) {
    throw AppError.badRequest(
      "Your cart contains items from multiple stores. Please keep one store per order.",
    );
  }
  const store = await Store.findById(storeIds[0])
    .select("name slug city address phone status deliveryCharge")
    .lean<StoreRef>();
  if (!store) throw AppError.badRequest("The store for this cart no longer exists");
  if (store.status !== "active")
    throw AppError.badRequest("The store for this cart is currently unavailable");

  const items: Array<{
    product: Types.ObjectId;
    name: string;
    image: string;
    unit: ProductUnit;
    unitQuantity: number;
    price: number;
    discountPrice?: number;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }> = [];

  for (const item of cart.items) {
    const product = byId.get(String(item.product));
    if (!product)
      throw AppError.badRequest(
        "A product in your cart no longer exists. Please review your cart.",
      );
    if (!product.isActive) throw AppError.badRequest(`"${product.name}" is no longer available.`);
    if (String(product.store) !== String(store._id)) {
      throw AppError.badRequest(
        "Your cart contains items from multiple stores. Please review your cart.",
      );
    }
    const category = await Category.findById(product.category)
      .select("isActive")
      .lean<{ isActive: boolean }>();
    if (!category || category.isActive !== true) {
      throw AppError.badRequest(`"${product.name}" is no longer available.`);
    }
    if (product.stock < item.quantity) {
      throw AppError.badRequest(
        `Only ${product.stock} unit(s) of "${product.name}" are available.`,
      );
    }

    const unitPrice = roundMoney(Number(product.finalPrice));
    const regularPrice = roundMoney(Number(product.price));
    const lineTotal = roundMoney(unitPrice * item.quantity);
    items.push({
      product: product._id,
      name: product.name,
      image: product.images?.[0] || "",
      unit: product.unit,
      unitQuantity: product.unitQuantity,
      price: regularPrice,
      discountPrice: product.discountPrice ?? undefined,
      unitPrice,
      quantity: item.quantity,
      lineTotal,
    });
  }

  const subtotal = roundMoney(items.reduce((sum, i) => sum + roundMoney(i.price * i.quantity), 0));
  const totalDiscount = roundMoney(
    items.reduce((sum, i) => sum + roundMoney(Math.max(0, i.price - i.unitPrice) * i.quantity), 0),
  );
  const deliveryCharge = roundMoney(Number(store.deliveryCharge || 0));
  const total = roundMoney(subtotal - totalDiscount + deliveryCharge);

  return { cart, store, items, subtotal, discount: totalDiscount, deliveryCharge, total };
}

async function decrementStock(
  items: Array<{ product: Types.ObjectId; quantity: number; name: string }>,
) {
  const decremented: Array<{ product: Types.ObjectId; quantity: number }> = [];
  for (const item of items) {
    const updated = await Product.findOneAndUpdate(
      { _id: item.product, isActive: true, stock: { $gte: item.quantity } },
      { $inc: { stock: -item.quantity } },
      { new: true },
    ).select("_id");
    if (!updated) {
      // rollback
      await Promise.all(
        decremented.map((d) =>
          Product.updateOne({ _id: d.product }, { $inc: { stock: d.quantity } }),
        ),
      );
      throw AppError.conflict(
        `"${item.name}" does not have enough stock available. Please review your cart.`,
      );
    }
    decremented.push({ product: item.product, quantity: item.quantity });
  }
}

async function restoreStock(items: Array<{ product: Types.ObjectId | string; quantity: number }>) {
  await Promise.all(
    items.map((item) =>
      Product.updateOne({ _id: item.product }, { $inc: { stock: item.quantity } }),
    ),
  );
}

import { ensureSSLCommerzConfigured, initiateSSLCommerzSession } from "../payment/payment.helpers";
import { ensureStripeConfigured, getStripeCurrency } from "../payment/stripe.config";
import {
  expireStripeCheckoutSession,
  initiateStripeCheckoutSession,
  markStripeUnpaid,
} from "../payment/stripe.service";

export const checkout = async (
  userId: string,
  input: CheckoutInput,
  context: { customerEmail: string },
) => {
  const prepared = await loadAuthoritativeCart(userId);
  if (input.paymentMethod === "sslcommerz") ensureSSLCommerzConfigured();
  if (input.paymentMethod === "stripe") ensureStripeConfigured();
  const transactionId = makeTransactionId();
  const orderNumber = generateOrderNumber();

  await decrementStock(
    prepared.items.map((i) => ({ product: i.product, quantity: i.quantity, name: i.name })),
  );

  let order: OrderDocument;
  let payment: PaymentDocument;
  try {
    order = await Order.create({
      orderNumber,
      customer: userId,
      store: prepared.store._id,
      items: prepared.items,
      deliveryInfo: {
        customerName: input.deliveryInfo.customerName,
        contactNumber: input.deliveryInfo.contactNumber,
        address: input.deliveryInfo.address,
      },
      subtotal: prepared.subtotal,
      discount: prepared.discount,
      deliveryCharge: prepared.deliveryCharge,
      total: prepared.total,
      paymentMethod: input.paymentMethod,
      paymentStatus: "unpaid",
      orderStatus: "pending",
      statusHistory: [{ status: "pending", changedAt: new Date(), note: "Order placed" }],
    });

    payment = await Payment.create({
      order: order._id,
      orderNumber: order.orderNumber,
      customer: userId,
      store: prepared.store._id,
      transactionId,
      amount: prepared.total,
      currency: input.paymentMethod === "stripe" ? getStripeCurrency() : "BDT",
      method: input.paymentMethod,
      status: "unpaid",
    });
  } catch (error) {
    await restoreStock(prepared.items.map((i) => ({ product: i.product, quantity: i.quantity })));
    throw error;
  }

  if (input.paymentMethod === "cod") {
    await Cart.updateOne({ user: userId }, { $set: { items: [] } });
    const populated = await Order.findById(order._id)
      .populate("store", "name slug city phone")
      .lean();
    return {
      order: toOrder(populated as unknown as OrderLike),
      payment: shapePayment(payment as unknown as PaymentLike),
      checkout: { method: "cod", nextAction: "none" as const },
    };
  }

  // SSLCommerz
  if (input.paymentMethod === "sslcommerz") {
    try {
      const session = await initiateSSLCommerzSession({
        transactionId,
        total: prepared.total,
        customerName: input.deliveryInfo.customerName,
        customerEmail: context.customerEmail,
        customerPhone: input.deliveryInfo.contactNumber,
        customerAddress: input.deliveryInfo.address,
        productName:
          prepared.items
            .map((i) => i.name)
            .slice(0, 3)
            .join(", ") || "GreenBasket order",
        storeName: prepared.store.name,
      });

      const populated = await Order.findById(order._id)
        .populate("store", "name slug city phone")
        .lean();
      return {
        order: toOrder(populated as unknown as OrderLike),
        payment: shapePayment(payment as unknown as PaymentLike),
        checkout: {
          method: "sslcommerz" as const,
          nextAction: "redirect" as const,
          gatewayUrl: session.gatewayUrl,
        },
      };
    } catch (error) {
      // keep order+payment as unpaid/failed-init marker? safer to mark failed and restore stock.
      await Payment.updateOne(
        { _id: payment._id, status: "unpaid" },
        { $set: { status: "failed", failureReason: "Failed to initiate payment session" } },
      );
      await Order.updateOne(
        { _id: order._id, paymentStatus: "unpaid" },
        { $set: { paymentStatus: "failed" } },
      );
      await releaseOrderStock(order._id);
      throw error;
    }
  }

  // Stripe Test Mode. Line-item prices come from the authoritative cart loaded above.
  try {
    const session = await initiateStripeCheckoutSession({
      transactionId,
      orderNumber,
      deliveryCharge: prepared.deliveryCharge,
      customerEmail: context.customerEmail,
      items: prepared.items.map((item) => ({
        name: item.name,
        description: `${item.quantity} × ${item.unitQuantity} ${item.unit}`,
        quantity: item.quantity,
        unitAmount: Math.round(item.unitPrice * 100),
      })),
    });
    // Kept so the hosted page can be closed if the customer cancels the order.
    await Payment.updateOne(
      { _id: payment._id },
      { $set: { gatewayValidationId: session.sessionId } },
    );

    const populated = await Order.findById(order._id)
      .populate("store", "name slug city phone")
      .lean();
    return {
      order: toOrder(populated as unknown as OrderLike),
      payment: shapePayment(payment as unknown as PaymentLike),
      checkout: {
        method: "stripe" as const,
        nextAction: "redirect" as const,
        gatewayUrl: session.gatewayUrl,
        sessionId: session.sessionId,
        expiresAt: session.expiresAt,
      },
    };
  } catch (error) {
    // No Checkout page exists, so the order can never be paid: cancel it and release stock once.
    await markStripeUnpaid(transactionId, "failed", "Failed to initiate Stripe Checkout session");
    throw error;
  }
};

export const listMyOrders = async (userId: string, query: { page: number; limit: number }) => {
  const filter = { customer: userId };
  const [orders, total] = await Promise.all([
    Order.find(filter)
      .populate("store", "name slug city phone")
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Order.countDocuments(filter),
  ]);
  return {
    orders: (orders as unknown as OrderLike[]).map(toOrder),
    meta: paginationMeta(query.page, query.limit, total),
  };
};

export const getMyOrder = async (userId: string, orderId: string) => {
  const order = await Order.findOne({ _id: orderId, customer: userId })
    .populate("store", "name slug city phone address")
    .lean();
  if (!order) throw AppError.notFound("Order not found");
  const payment = await Payment.findOne({ order: order._id }).sort({ createdAt: -1 }).lean();
  return {
    order: toOrder(order as unknown as OrderLike),
    payment: payment ? shapePayment(payment as unknown as PaymentLike) : null,
  };
};

/**
 * The one cancellation path for customers and store managers: allowed before delivery starts and
 * only while unpaid. Returns reserved stock once and closes an open Stripe Checkout page.
 */
export const cancelOrder = async (
  order: OrderDocument,
  by: { note: string; changedBy?: string },
): Promise<void> => {
  const allowed = ORDER_STATUS_TRANSITIONS[
    order.orderStatus as keyof typeof ORDER_STATUS_TRANSITIONS
  ] as readonly string[] | undefined;
  if (!allowed || !allowed.includes("cancelled")) {
    throw AppError.badRequest("This order can no longer be cancelled");
  }
  if (order.paymentStatus === "paid") {
    throw AppError.badRequest("Paid orders cannot be cancelled from here");
  }

  // Atomic: a concurrent payment, cancellation or status change lets only one update win.
  const now = new Date();
  const cancelled = await Order.findOneAndUpdate(
    {
      _id: order._id,
      orderStatus: {
        $in: ORDER_STATUSES.filter((s) => ORDER_STATUS_TRANSITIONS[s].includes("cancelled")),
      },
      paymentStatus: { $ne: "paid" },
    },
    {
      $set: { orderStatus: "cancelled", cancelledAt: now },
      $push: {
        statusHistory: { status: "cancelled", changedAt: now, ...by },
      },
    },
    { returnDocument: "after" },
  );

  if (cancelled) {
    await releaseOrderStock(order._id);
    await Payment.updateMany(
      { order: order._id, status: "unpaid" },
      { $set: { status: "cancelled", failureReason: by.note } },
    );
    if (order.paymentMethod === "stripe") await expireStripeCheckoutSession(order._id);
  } else {
    const current = await Order.findById(order._id).select("orderStatus paymentStatus").lean();
    if (current?.orderStatus !== "cancelled") {
      throw AppError.badRequest(
        current?.paymentStatus === "paid"
          ? "Paid orders cannot be cancelled from here"
          : "This order can no longer be cancelled",
      );
    }
  }
};

export const cancelMyOrder = async (userId: string, orderId: string) => {
  const order = await Order.findOne({ _id: orderId, customer: userId });
  if (!order) throw AppError.notFound("Order not found");

  if (order.orderStatus === "cancelled") {
    const populated = await Order.findById(order._id)
      .populate("store", "name slug city phone")
      .lean();
    const payment = await Payment.findOne({ order: order._id }).sort({ createdAt: -1 }).lean();
    return {
      order: toOrder(populated as unknown as OrderLike),
      payment: payment ? shapePayment(payment as unknown as PaymentLike) : null,
    };
  }

  await cancelOrder(order, { note: "Cancelled by customer" });

  const populated = await Order.findById(order._id)
    .populate("store", "name slug city phone")
    .lean();
  const payment = await Payment.findOne({ order: order._id }).sort({ createdAt: -1 }).lean();
  return {
    order: toOrder(populated as unknown as OrderLike),
    payment: payment ? shapePayment(payment as unknown as PaymentLike) : null,
  };
};
