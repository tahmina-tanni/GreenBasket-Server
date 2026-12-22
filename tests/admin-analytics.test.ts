import { Types } from "mongoose";
import { beforeEach, describe, expect, it } from "vitest";
import { Order, Payment, Product, User } from "../src/app/models";
import type {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  RefundStatus,
} from "../src/app/modules/order/order.constant";
import {
  Cookies,
  asUser,
  catalogFixture,
  createCategory,
  createManagerWithStore,
  createProduct,
} from "./catalog-helpers";
import { VALID_PASSWORD, api, createUserAndLogin } from "./helpers";

const get = (cookies: Cookies, path: string) => api().get(`/api/v1${path}`).set(asUser(cookies));

const PHONE = "01712345678";
const ADDRESS = "House 9, Secret Lane";
const DAY_MS = 24 * 60 * 60 * 1000;
let sequence = 0;

interface Sale {
  store: string;
  customer: string;
  total: number;
  orderStatus?: OrderStatus;
  status?: PaymentStatus;
  refundStatus?: RefundStatus;
  method?: PaymentMethod;
  currency?: "BDT" | "USD";
  paidAt?: Date;
}

/** Writes an order with its payment directly, in any state. */
const sell = async (sale: Sale) => {
  const { total, method = "stripe", status = "unpaid" } = sale;
  const order = await Order.create({
    customer: sale.customer,
    store: sale.store,
    items: [
      {
        product: new Types.ObjectId(),
        name: "Apples",
        image: "https://images.example.com/a.jpg",
        unit: "kg",
        unitQuantity: 1,
        price: total,
        unitPrice: total,
        quantity: 2,
        lineTotal: total,
      },
    ],
    deliveryInfo: { customerName: "Ann Buyer", contactNumber: PHONE, address: ADDRESS },
    subtotal: total,
    total,
    paymentMethod: method,
    paymentStatus: status,
    orderStatus: sale.orderStatus ?? "pending",
  });
  await Payment.create({
    order: order._id,
    orderNumber: order.orderNumber,
    customer: sale.customer,
    store: sale.store,
    transactionId: `TX-${++sequence}`,
    amount: total,
    currency: sale.currency ?? "BDT",
    method,
    status,
    refundStatus: sale.refundStatus,
    paidAt: sale.paidAt,
  });
  return order;
};

const marketplace = async () => {
  const { admin, category, manager } = await catalogFixture();
  const rival = await createManagerWithStore(admin.cookies, { name: "Rival Store" });
  const customer = await createUserAndLogin("customer");
  const own = { store: manager.store.id, customer: customer.user.id };
  const other = { store: rival.store.id, customer: customer.user.id };

  await sell({ ...own, total: 500, status: "paid", orderStatus: "confirmed" });
  await sell({ ...own, total: 250.5, status: "paid", orderStatus: "delivered" });
  await sell({ ...own, total: 1000, status: "unpaid" });
  await sell({ ...own, total: 2000, status: "failed", orderStatus: "cancelled" });
  await sell({ ...own, total: 4000, status: "cancelled", orderStatus: "cancelled" });
  await sell({ ...own, total: 8000, status: "refunded", orderStatus: "cancelled" });
  // Money that arrived for a cancelled order and is waiting to be returned.
  await sell({ ...own, total: 16000, status: "paid", refundStatus: "pending" });
  await sell({ ...own, total: 32000, status: "paid", refundStatus: "manual_review" });
  await sell({ ...other, total: 70, status: "paid", orderStatus: "processing" });
  await sell({ ...other, total: 12, status: "paid", currency: "USD" });
  return { admin, category, manager, rival, customer };
};

describe("Dashboard access", () => {
  it("is refused to guests, customers and the wrong role", async () => {
    const { admin, manager } = await catalogFixture();
    const customer = await createUserAndLogin("customer");
    for (const path of [
      "/admin/overview",
      "/admin/orders",
      "/admin/transactions",
      "/admin/products",
      "/admin/managers",
    ]) {
      expect((await api().get(`/api/v1${path}`)).status).toBe(401);
      expect((await get(customer.cookies, path)).status).toBe(403);
      expect((await get(manager.cookies, path)).status).toBe(403);
      const allowed = await get(admin.cookies, path);
      expect(allowed.status).toBe(200);
      expect(allowed.headers["cache-control"]).toBe("no-store");
    }
    expect((await get(customer.cookies, "/manager/overview")).status).toBe(403);
    expect((await get(admin.cookies, "/manager/overview")).status).toBe(403);
    const lonely = await createUserAndLogin("manager");
    expect((await get(lonely.cookies, "/manager/overview")).status).toBe(403);
  });
});

describe("GET /admin/overview", () => {
  it("returns zeroes for an empty marketplace", async () => {
    const admin = await createUserAndLogin("admin");
    const { overview } = (await get(admin.cookies, "/admin/overview")).body.data;
    expect(overview).toMatchObject({
      users: { total: 1, admins: 1, customers: 0 },
      stores: { total: 0 },
      products: { total: 0 },
      orders: { total: 0 },
      revenue: { totals: [], daily: { currency: "BDT" } },
      recentOrders: [],
      recentTransactions: [],
    });
    expect(overview.revenue.daily.days).toHaveLength(14);
  });

  it("counts only verified, kept payments as revenue and matches the records", async () => {
    const { admin } = await marketplace();
    const { overview } = (await get(admin.cookies, "/admin/overview")).body.data;

    expect(overview.revenue.totals).toEqual([
      { currency: "BDT", amount: 820.5, payments: 3 },
      { currency: "USD", amount: 12, payments: 1 },
    ]);
    const daily = overview.revenue.daily.days as { amount: number; payments: number }[];
    expect(daily.at(-1)).toMatchObject({ amount: 820.5, payments: 3 });
    expect(daily.reduce((sum, day) => sum + day.amount, 0)).toBe(820.5);

    // The pipelines agree with a plain count over the stored records.
    const [orders, payments] = await Promise.all([Order.find().lean(), Payment.find().lean()]);
    expect(overview.orders.total).toBe(orders.length);
    for (const row of overview.orders.byStatus as { status: string; count: number }[]) {
      expect(row.count).toBe(orders.filter((o) => o.orderStatus === row.status).length);
    }
    expect(overview.payments.total).toBe(payments.length);
    for (const row of overview.payments.byStatus as { status: string; count: number }[]) {
      expect(row.count).toBe(payments.filter((p) => p.status === row.status).length);
    }
    expect(overview.users).toEqual({
      total: 4,
      customers: 1,
      managers: 2,
      admins: 1,
      inactive: 0,
    });
    expect(overview.stores).toEqual({ total: 2, active: 2, unassigned: 0 });
  });

  it("puts a sale on its Dhaka calendar day and leaves older sales out of the chart", async () => {
    const { admin, manager } = await catalogFixture();
    const base = { store: manager.store.id, customer: manager.user.id, status: "paid" as const };
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(
      new Date(Date.now() - 2 * DAY_MS),
    );
    // 00:30 in Dhaka is still the previous day in UTC.
    await sell({ ...base, total: 40, paidAt: new Date(`${day}T00:30:00+06:00`) });
    await sell({ ...base, total: 900, paidAt: new Date(Date.now() - 40 * DAY_MS) });

    const { revenue } = (await get(admin.cookies, "/admin/overview")).body.data.overview;
    expect(revenue.totals[0].amount).toBe(940);
    expect(revenue.daily.days.filter((d: { amount: number }) => d.amount > 0)).toEqual([
      { date: day, amount: 40, payments: 1 },
    ]);
  });

  it("counts product availability for active products", async () => {
    const { admin, category, manager } = await catalogFixture();
    await createProduct(manager.cookies, category.id, { name: "Plenty", stock: 50 });
    await createProduct(manager.cookies, category.id, { name: "Few", stock: 3 });
    await createProduct(manager.cookies, category.id, { name: "None", stock: 0 });
    await createProduct(manager.cookies, category.id, { name: "Off", stock: 0, isActive: false });
    const { overview } = (await get(admin.cookies, "/admin/overview")).body.data;
    expect(overview.products).toEqual({ total: 4, active: 3, lowStock: 1, outOfStock: 1 });
  });

  it("exposes no contact details of customers", async () => {
    const { admin, customer, manager } = await marketplace();
    for (const res of [
      await get(admin.cookies, "/admin/overview"),
      await get(admin.cookies, "/admin/orders"),
      await get(admin.cookies, "/admin/transactions"),
      await get(manager.cookies, "/manager/overview"),
    ]) {
      const text = JSON.stringify(res.body);
      expect(res.status).toBe(200);
      for (const secret of [PHONE, ADDRESS, customer.email]) expect(text).not.toContain(secret);
    }
  });
});

describe("GET /manager/overview", () => {
  it("covers the manager's own store only", async () => {
    const { manager, rival } = await marketplace();
    const own = (await get(manager.cookies, "/manager/overview")).body.data.overview;
    expect(own.store.id).toBe(manager.store.id);
    expect(own.orders.total).toBe(8);
    expect(own.revenue.totals).toEqual([{ currency: "BDT", amount: 750.5, payments: 2 }]);
    expect(
      own.recentOrders.every((o: { store: { id: string } }) => o.store.id === manager.store.id),
    ).toBe(true);
    expect(own).not.toHaveProperty("users");

    const theirs = (await get(rival.cookies, "/manager/overview")).body.data.overview;
    expect(theirs.orders.total).toBe(2);

    // A store id in the query cannot widen the scope.
    const forged = await get(manager.cookies, `/manager/overview?store=${rival.store.id}`);
    expect(forged.body.data.overview.store.id).toBe(manager.store.id);
  });
});

describe("Admin lists", () => {
  let data: Awaited<ReturnType<typeof marketplace>>;
  beforeEach(async () => {
    data = await marketplace();
  });

  it("filters, searches and paginates orders", async () => {
    const { cookies } = data.admin;
    const page = await get(cookies, "/admin/orders?limit=4&page=2");
    expect(page.body.meta).toEqual({ page: 2, limit: 4, total: 10, totalPages: 3 });
    expect(page.body.data.orders).toHaveLength(4);
    expect(page.body.data.orders[0]).toMatchObject({
      customerName: "Ann Buyer",
      itemCount: 2,
      currency: "BDT",
    });

    const total = async (query: string) =>
      (await get(cookies, `/admin/orders?${query}`)).body.meta.total;
    expect(await total("status=cancelled")).toBe(3);
    expect(await total("paymentStatus=paid")).toBe(6);
    expect(await total("paymentMethod=cod")).toBe(0);
    expect(await total(`store=${data.rival.store.id}`)).toBe(2);
    const { orderNumber } = page.body.data.orders[0];
    expect(await total(`search=${orderNumber.toLowerCase()}`)).toBe(1);
    expect(await total("search=.*")).toBe(0);
    expect((await get(cookies, "/admin/orders?status=lost")).status).toBe(400);
    expect((await get(cookies, "/admin/orders?unknown=1")).status).toBe(400);
  });

  it("filters, searches and paginates transactions", async () => {
    const { cookies } = data.admin;
    const list = await get(cookies, "/admin/transactions?status=paid&limit=3");
    expect(list.body.meta.total).toBe(6);
    expect(list.body.data.transactions).toHaveLength(3);
    const [first] = list.body.data.transactions;
    expect(first).toMatchObject({ status: "paid", customerName: "customer user" });
    expect(first).not.toHaveProperty("gatewayValidationId");
    const found = await get(cookies, `/admin/transactions?search=${first.transactionId}`);
    expect(found.body.data.transactions.map((t: { id: string }) => t.id)).toContain(first.id);
    expect((await get(cookies, "/admin/transactions?method=cash")).status).toBe(400);
  });

  it("lists every store's products with their visibility", async () => {
    const { admin, category, manager, rival } = data;
    await createProduct(manager.cookies, category.id, { name: "Apples" });
    await createProduct(rival.cookies, category.id, { name: "Pears", isActive: false });
    const all = await get(admin.cookies, "/admin/products?sort=name_asc");
    expect(
      all.body.data.products.map((p: { name: string; isVisible: boolean }) => [
        p.name,
        p.isVisible,
      ]),
    ).toEqual([
      ["Apples", true],
      ["Pears", false],
    ]);
    const hidden = await get(
      admin.cookies,
      `/admin/products?isActive=false&store=${rival.store.id}`,
    );
    expect(hidden.body.meta.total).toBe(1);
    expect(await Product.countDocuments()).toBe(2);
  });

  it("paginates categories only when a page is requested", async () => {
    const { cookies } = data.admin;
    await createCategory(cookies, "Bakery");
    await createCategory(cookies, "Dairy");
    const paged = await get(cookies, "/admin/categories?page=2&limit=2");
    expect(paged.body.data.categories.map((c: { name: string }) => c.name)).toEqual([
      "Fresh Fruits",
    ]);
    expect(paged.body.meta).toMatchObject({ total: 3, totalPages: 2 });
    const all = await get(cookies, "/admin/categories");
    expect(all.body.data.categories).toHaveLength(3);
    expect(all.body.meta).toBeUndefined();
  });
});

describe("Store manager accounts", () => {
  const setStatus = (cookies: Cookies, id: string, status: string) =>
    api().patch(`/api/v1/admin/managers/${id}/status`).set(asUser(cookies)).send({ status });

  it("lists managers with their store", async () => {
    const { admin, manager } = await catalogFixture();
    await createUserAndLogin("manager");
    const res = await get(admin.cookies, "/admin/managers");
    expect(res.body.meta.total).toBe(2);
    const assigned = res.body.data.managers.find((m: { id: string }) => m.id === manager.user.id);
    expect(assigned.store).toMatchObject({ id: manager.store.id, name: "Green Valley Grocers" });
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
    const search = await get(
      admin.cookies,
      `/admin/managers?search=${encodeURIComponent(manager.email)}`,
    );
    expect(search.body.meta.total).toBe(1);
  });

  it("signs a deactivated manager out at once and can activate them again", async () => {
    const { admin, manager } = await catalogFixture();
    expect((await setStatus(admin.cookies, manager.user.id, "inactive")).status).toBe(200);
    expect((await get(manager.cookies, "/manager/overview")).status).toBe(401);
    const login = () =>
      api().post("/api/v1/auth/login").send({ email: manager.email, password: VALID_PASSWORD });
    expect((await login()).status).toBe(403);
    expect((await setStatus(admin.cookies, manager.user.id, "active")).status).toBe(200);
    expect((await login()).status).toBe(200);
  });

  it("cannot change customers or admins, and is admin-only", async () => {
    const { admin, manager } = await catalogFixture();
    const customer = await createUserAndLogin("customer");
    for (const id of [customer.user.id, admin.user.id]) {
      expect((await setStatus(admin.cookies, id, "inactive")).status).toBe(404);
    }
    expect(await User.countDocuments({ status: "inactive" })).toBe(0);
    expect((await setStatus(admin.cookies, manager.user.id, "banned")).status).toBe(400);
    expect((await setStatus(manager.cookies, manager.user.id, "inactive")).status).toBe(403);
  });
});

describe("GET /customer/overview", () => {
  it("counts every own order by status and nothing of other customers", async () => {
    const { manager } = await catalogFixture();
    const customer = await createUserAndLogin("customer");
    const other = await createUserAndLogin("customer");
    const mine = { store: manager.store.id, customer: customer.user.id };
    // More than the 50 orders a customer's order list page can return.
    for (let index = 0; index < 52; index++) await sell({ ...mine, total: 10 });
    await sell({ ...mine, total: 10, orderStatus: "processing" });
    await sell({ ...mine, total: 10, orderStatus: "delivered", status: "paid" });
    await sell({ ...mine, total: 10, orderStatus: "cancelled", status: "cancelled" });
    await sell({ store: manager.store.id, customer: other.user.id, total: 99 });

    const res = await get(customer.cookies, "/customer/overview");
    expect(res.status).toBe(200);
    const { orders, recentOrders } = res.body.data.overview;
    expect(orders).toMatchObject({ total: 55, pending: 53, delivered: 1, cancelled: 1 });
    expect(orders.byStatus.find((row: { status: string }) => row.status === "pending").count).toBe(
      52,
    );
    expect(recentOrders).toHaveLength(6);
    expect(recentOrders.every((row: { total: number }) => row.total === 10)).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain(PHONE);

    const empty = await get(other.cookies, "/customer/overview");
    expect(empty.body.data.overview.orders.total).toBe(1);
  });

  it("is refused to guests, managers and admins", async () => {
    const { admin, manager } = await catalogFixture();
    expect((await api().get("/api/v1/customer/overview")).status).toBe(401);
    expect((await get(manager.cookies, "/customer/overview")).status).toBe(403);
    expect((await get(admin.cookies, "/customer/overview")).status).toBe(403);
  });
});
