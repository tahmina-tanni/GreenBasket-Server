import { PipelineStage, Types } from "mongoose";
import { containsInsensitive, paginationMeta } from "../../utils/query";
import { Category } from "../category/category.model";
import { ORDER_STATUSES, PAYMENT_STATUSES } from "../order/order.constant";
import type {
  OrderStatus,
  PaymentCurrency,
  PaymentMethod,
  PaymentStatus,
} from "../order/order.constant";
import { Order } from "../order/order.model";
import { Payment } from "../payment/payment.model";
import { Product } from "../product/product.model";
import { findManagerStore } from "../store/store.service";
import { Store } from "../store/store.model";
import { User } from "../user/user.model";
import type { AdminOrdersQuery, AdminTransactionsQuery } from "./analytics.validation";

/** GreenBasket operates in Bangladesh, so a sales "day" is a Dhaka day. */
const TIMEZONE = "Asia/Dhaka";
const DAY_MS = 24 * 60 * 60 * 1000;
const REVENUE_DAYS = 14;
const RECENT_LIMIT = 6;

/** `{}` for the whole platform (admin), `{ store }` for one store, `{ customer }` for one customer. */
type Scope = { store?: Types.ObjectId; customer?: Types.ObjectId };

/**
 * Revenue is money that was received and kept: payments the server itself marked paid after
 * verification, without any refund attached. Unpaid, failed, cancelled and refunded payments
 * never match.
 */
const REVENUE_FILTER = { status: "paid", refundStatus: null } as const;

const money = (value: number) => Math.round(value * 100) / 100;
const dayLabel = new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE });

type CountRow<K> = { _id: K; count: number };

const countUsers = async () => {
  const rows = await User.aggregate<CountRow<{ role: string; status: string }>>([
    { $group: { _id: { role: "$role", status: "$status" }, count: { $sum: 1 } } },
  ]);
  const total = (match: (id: { role: string; status: string }) => boolean) =>
    rows.filter((row) => match(row._id)).reduce((sum, row) => sum + row.count, 0);
  return {
    total: total(() => true),
    customers: total((id) => id.role === "customer"),
    managers: total((id) => id.role === "manager"),
    admins: total((id) => id.role === "admin"),
    inactive: total((id) => id.status !== "active"),
  };
};

const countStores = async () => {
  const [row] = await Store.aggregate<{ total: number; active: number; unassigned: number }>([
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        active: { $sum: { $cond: [{ $eq: ["$status", "active"] }, 1, 0] } },
        unassigned: { $sum: { $cond: [{ $ifNull: ["$manager", false] }, 0, 1] } },
      },
    },
  ]);
  return { total: row?.total ?? 0, active: row?.active ?? 0, unassigned: row?.unassigned ?? 0 };
};

const countCategories = async () => {
  const [row] = await Category.aggregate<{ total: number; active: number }>([
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        active: { $sum: { $cond: ["$isActive", 1, 0] } },
      },
    },
  ]);
  return { total: row?.total ?? 0, active: row?.active ?? 0 };
};

/** Stock figures cover active products only: a hidden product does not need restocking. */
const countProducts = async (scope: Scope) => {
  const sumWhen = (condition: unknown) => ({
    $sum: { $cond: [{ $and: ["$isActive", condition] }, 1, 0] },
  });
  const [row] = await Product.aggregate<{
    total: number;
    active: number;
    lowStock: number;
    outOfStock: number;
  }>([
    { $match: scope },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        active: sumWhen(true),
        outOfStock: sumWhen({ $lte: ["$stock", 0] }),
        lowStock: sumWhen({
          $and: [{ $gt: ["$stock", 0] }, { $lte: ["$stock", "$lowStockThreshold"] }],
        }),
      },
    },
  ]);
  return {
    total: row?.total ?? 0,
    active: row?.active ?? 0,
    lowStock: row?.lowStock ?? 0,
    outOfStock: row?.outOfStock ?? 0,
  };
};

const countOrders = async (scope: Scope) => {
  const rows = await Order.aggregate<CountRow<OrderStatus>>([
    { $match: scope },
    { $group: { _id: "$orderStatus", count: { $sum: 1 } } },
  ]);
  const counts = new Map(rows.map((row) => [row._id, row.count]));
  return {
    total: rows.reduce((sum, row) => sum + row.count, 0),
    byStatus: ORDER_STATUSES.map((status) => ({ status, count: counts.get(status) ?? 0 })),
  };
};

const countPayments = async (scope: Scope) => {
  const rows = await Payment.aggregate<CountRow<PaymentStatus>>([
    { $match: scope },
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);
  const counts = new Map(rows.map((row) => [row._id, row.count]));
  return {
    total: rows.reduce((sum, row) => sum + row.count, 0),
    byStatus: PAYMENT_STATUSES.map((status) => ({ status, count: counts.get(status) ?? 0 })),
  };
};

/** Amounts in different currencies are never added together. */
const revenueTotals = async (scope: Scope) => {
  const rows = await Payment.aggregate<{
    _id: PaymentCurrency;
    amount: number;
    payments: number;
  }>([
    { $match: { ...scope, ...REVENUE_FILTER } },
    { $group: { _id: "$currency", amount: { $sum: "$amount" }, payments: { $sum: 1 } } },
    { $sort: { amount: -1 } },
  ]);
  return rows.map((row) => ({
    currency: row._id,
    amount: money(row.amount),
    payments: row.payments,
  }));
};

/** One row per day for the last two weeks, including days without sales. */
const dailyRevenue = async (scope: Scope, currency: PaymentCurrency, now: Date) => {
  const days = Array.from({ length: REVENUE_DAYS }, (_, index) =>
    dayLabel.format(new Date(now.getTime() - (REVENUE_DAYS - 1 - index) * DAY_MS)),
  );
  const rows = await Payment.aggregate<{ _id: string; amount: number; payments: number }>([
    {
      $match: {
        ...scope,
        ...REVENUE_FILTER,
        currency,
        paidAt: { $gte: new Date(now.getTime() - REVENUE_DAYS * DAY_MS) },
      },
    },
    {
      $group: {
        _id: { $dateToString: { date: "$paidAt", format: "%Y-%m-%d", timezone: TIMEZONE } },
        amount: { $sum: "$amount" },
        payments: { $sum: 1 },
      },
    },
  ]);
  const byDay = new Map(rows.map((row) => [row._id, row]));
  return {
    currency,
    days: days.map((date) => ({
      date,
      amount: money(byDay.get(date)?.amount ?? 0),
      payments: byDay.get(date)?.payments ?? 0,
    })),
  };
};

const namedRef = (ref: unknown) =>
  ref && typeof ref === "object" && "name" in ref
    ? { id: String((ref as { _id?: unknown })._id), name: String(ref.name) }
    : null;

/**
 * Order rows for overviews and order lists carry what those need and nothing more: the customer's name, but never
 * their phone number, address or email.
 */
export const findOrders = async (filter: Record<string, unknown>, skip: number, limit: number) => {
  const orders = await Order.aggregate<{
    _id: Types.ObjectId;
    orderNumber: string;
    customerName?: string;
    storeId: Types.ObjectId;
    storeName?: string;
    currency?: PaymentCurrency;
    itemCount: number;
    total: number;
    orderStatus: OrderStatus;
    paymentStatus: PaymentStatus;
    paymentMethod: PaymentMethod;
    createdAt: Date;
  }>([
    { $match: filter },
    { $sort: { createdAt: -1, _id: -1 } },
    { $skip: skip },
    { $limit: limit },
    {
      $lookup: {
        from: Store.collection.name,
        localField: "store",
        foreignField: "_id",
        pipeline: [{ $project: { name: 1 } }],
        as: "storeDoc",
      },
    },
    {
      $lookup: {
        from: Payment.collection.name,
        localField: "_id",
        foreignField: "order",
        pipeline: [{ $sort: { createdAt: -1 } }, { $limit: 1 }, { $project: { currency: 1 } }],
        as: "paymentDoc",
      },
    },
    {
      $project: {
        orderNumber: 1,
        customerName: "$deliveryInfo.customerName",
        storeId: "$store",
        storeName: { $first: "$storeDoc.name" },
        currency: { $first: "$paymentDoc.currency" },
        itemCount: { $sum: "$items.quantity" },
        total: 1,
        orderStatus: 1,
        paymentStatus: 1,
        paymentMethod: 1,
        createdAt: 1,
      },
    },
  ] satisfies PipelineStage[]);

  return orders.map((order) => ({
    id: String(order._id),
    orderNumber: order.orderNumber,
    customerName: order.customerName ?? "Customer",
    store: order.storeName ? { id: String(order.storeId), name: order.storeName } : null,
    itemCount: order.itemCount,
    total: order.total,
    currency: order.currency ?? "BDT",
    orderStatus: order.orderStatus,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    createdAt: order.createdAt,
  }));
};

const findTransactions = async (filter: Record<string, unknown>, skip: number, limit: number) => {
  const payments = await Payment.find(filter)
    .select(
      "orderNumber transactionId amount currency method status refundStatus paidAt createdAt customer store",
    )
    .sort({ createdAt: -1, _id: -1 })
    .skip(skip)
    .limit(limit)
    .populate("customer", "name")
    .populate("store", "name")
    .lean();

  return payments.map((payment) => ({
    id: String(payment._id),
    transactionId: payment.transactionId,
    orderNumber: payment.orderNumber,
    customerName: namedRef(payment.customer)?.name ?? "Customer",
    store: namedRef(payment.store),
    amount: payment.amount,
    currency: payment.currency,
    method: payment.method,
    status: payment.status,
    refundStatus: payment.refundStatus ?? null,
    paidAt: payment.paidAt ?? null,
    createdAt: payment.createdAt,
  }));
};

const salesOverview = async (scope: Scope, now: Date) => {
  const [products, orders, payments, revenue, recentOrders, recentTransactions] = await Promise.all(
    [
      countProducts(scope),
      countOrders(scope),
      countPayments(scope),
      revenueTotals(scope),
      findOrders(scope, 0, RECENT_LIMIT),
      findTransactions(scope, 0, RECENT_LIMIT),
    ],
  );
  return {
    products,
    orders,
    payments,
    revenue: {
      totals: revenue,
      daily: await dailyRevenue(scope, revenue[0]?.currency ?? "BDT", now),
    },
    recentOrders,
    recentTransactions,
  };
};

export const getAdminOverview = async (now = new Date()) => {
  const [users, stores, categories, sales] = await Promise.all([
    countUsers(),
    countStores(),
    countCategories(),
    salesOverview({}, now),
  ]);
  return { users, stores, categories, ...sales };
};

/** The manager's store comes from their session, so no other store's figures are reachable. */
export const getManagerOverview = async (managerUserId: string, now = new Date()) => {
  const store = await findManagerStore(managerUserId);
  return {
    store: { id: String(store._id), name: store.name, status: store.status },
    ...(await salesOverview({ store: store._id }, now)),
  };
};

/**
 * A customer's own order figures, counted over every order they placed. Orders between placing and
 * delivery count as pending.
 */
export const getCustomerOverview = async (customerId: string) => {
  const scope = { customer: new Types.ObjectId(customerId) };
  const [orders, recentOrders] = await Promise.all([
    countOrders(scope),
    findOrders(scope, 0, RECENT_LIMIT),
  ]);
  const count = (status: OrderStatus) =>
    orders.byStatus.find((row) => row.status === status)?.count ?? 0;
  const delivered = count("delivered");
  const cancelled = count("cancelled");
  return {
    orders: {
      ...orders,
      pending: orders.total - delivered - cancelled,
      delivered,
      cancelled,
    },
    recentOrders,
  };
};

export const listOrdersForAdmin = async (query: AdminOrdersQuery) => {
  const filter: Record<string, unknown> = {};
  if (query.status) filter.orderStatus = query.status;
  if (query.paymentStatus) filter.paymentStatus = query.paymentStatus;
  if (query.paymentMethod) filter.paymentMethod = query.paymentMethod;
  if (query.store) filter.store = new Types.ObjectId(query.store);
  if (query.search) filter.orderNumber = containsInsensitive(query.search);

  const [orders, total] = await Promise.all([
    findOrders(filter, (query.page - 1) * query.limit, query.limit),
    Order.countDocuments(filter),
  ]);
  return { orders, meta: paginationMeta(query.page, query.limit, total) };
};

export const listTransactionsForAdmin = async (query: AdminTransactionsQuery) => {
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.method) filter.method = query.method;
  if (query.store) filter.store = new Types.ObjectId(query.store);
  if (query.search) {
    const pattern = containsInsensitive(query.search);
    filter.$or = [{ transactionId: pattern }, { orderNumber: pattern }];
  }

  const [transactions, total] = await Promise.all([
    findTransactions(filter, (query.page - 1) * query.limit, query.limit),
    Payment.countDocuments(filter),
  ]);
  return { transactions, meta: paginationMeta(query.page, query.limit, total) };
};
