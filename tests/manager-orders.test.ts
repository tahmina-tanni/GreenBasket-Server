import Stripe from "stripe";
import { Types } from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Order, Payment, Product, Store, User } from "../src/app/models";
import {
  ORDER_STATUSES,
  ORDER_STATUS_TRANSITIONS,
  type OrderStatus,
} from "../src/app/modules/order/order.constant";
import { getStripeClient } from "../src/app/modules/payment/stripe.config";
import { processStripeWebhookEvent } from "../src/app/modules/payment/stripe.service";
import {
  Cookies,
  asUser,
  catalogFixture,
  createManagerWithStore,
  createProduct,
} from "./catalog-helpers";
import { api, createUserAndLogin } from "./helpers";

const ORDERS = "/api/v1/manager/orders";
const STOCK = 10;
const QUANTITY = 2;
const PRICE = 160;
const TOTAL = PRICE * QUANTITY + 60;
const deliveryInfo = {
  customerName: "Ann Buyer",
  contactNumber: "01712345678",
  address: "House 9, Garden Lane, Dhaka",
};

type Manager = { cookies: Cookies };

const list = (manager: Manager, query = "") =>
  api().get(`${ORDERS}${query}`).set(asUser(manager.cookies));
const view = (manager: Manager, id: string) =>
  api().get(`${ORDERS}/${id}`).set(asUser(manager.cookies));
const setStatus = (manager: Manager, id: string, status: string, extra: object = {}) =>
  api()
    .patch(`${ORDERS}/${id}/status`)
    .set(asUser(manager.cookies))
    .send({ status, ...extra });
const collect = (manager: Manager, id: string) =>
  api().post(`${ORDERS}/${id}/collect-payment`).set(asUser(manager.cookies));

const shop = async () => {
  const { admin, category, manager } = await catalogFixture();
  const product = await createProduct(manager.cookies, category.id, { price: PRICE, stock: STOCK });
  const customer = await createUserAndLogin("customer");
  return { admin, category, manager, product, customer };
};
type Shop = Awaited<ReturnType<typeof shop>>;

const placeOrder = async ({ customer, product }: Shop, paymentMethod: "cod" | "stripe" = "cod") => {
  await api()
    .post("/api/v1/customer/cart")
    .set(asUser(customer.cookies))
    .send({ productId: product.id, quantity: QUANTITY });
  if (paymentMethod === "stripe") {
    vi.spyOn(getStripeClient().checkout.sessions, "create").mockResolvedValue({
      id: "cs_test_manager",
      url: "https://checkout.stripe.com/c/pay/cs_test_manager",
    } as unknown as Stripe.Response<Stripe.Checkout.Session>);
  }
  const res = await api()
    .post("/api/v1/customer/orders/checkout")
    .set(asUser(customer.cookies))
    .send({ deliveryInfo, paymentMethod });
  expect(res.status).toBe(201);
  return res.body.data.order.id as string;
};

/** What the signed Stripe webhook does once its signature has been verified. */
const stripeEvent = async (orderId: string, type: string) => {
  const payment = await Payment.findOne({ order: orderId }).orFail();
  return processStripeWebhookEvent({
    type,
    livemode: false,
    data: {
      object: {
        id: "cs_test_manager",
        client_reference_id: payment.transactionId,
        metadata: { transactionId: payment.transactionId, orderNumber: payment.orderNumber },
        amount_total: Math.round(payment.amount * 100),
        currency: payment.currency.toLowerCase(),
        payment_status: "paid",
        payment_intent: "pi_test_manager",
      },
    },
  } as unknown as Stripe.Event);
};

const stockOf = async (id: string) => (await Product.findById(id).orFail()).stock;
const deliver = async (manager: Manager, id: string) => {
  for (const status of ["confirmed", "processing", "out_for_delivery", "delivered"]) {
    expect((await setStatus(manager, id, status)).status).toBe(200);
  }
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Manager order access", () => {
  it("is refused to guests, customers, admins and managers without a store", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    const lonely = await createUserAndLogin("manager");
    const calls = [
      (cookies?: Cookies) =>
        api()
          .get(ORDERS)
          .set(cookies ? asUser(cookies) : {}),
      (cookies?: Cookies) =>
        api()
          .get(`${ORDERS}/${id}`)
          .set(cookies ? asUser(cookies) : {}),
      (cookies?: Cookies) =>
        api()
          .patch(`${ORDERS}/${id}/status`)
          .set(cookies ? asUser(cookies) : {})
          .send({ status: "confirmed" }),
      (cookies?: Cookies) =>
        api()
          .post(`${ORDERS}/${id}/collect-payment`)
          .set(cookies ? asUser(cookies) : {}),
    ];
    for (const call of calls) {
      expect((await call()).status).toBe(401);
      for (const user of [setup.customer, setup.admin, lonely]) {
        expect((await call(user.cookies)).status).toBe(403);
      }
    }
    expect((await Order.findById(id).orFail()).orderStatus).toBe("pending");
  });

  it("hides another store's orders and refuses to change them", async () => {
    const setup = await shop();
    const rival = await createManagerWithStore(setup.admin.cookies, { name: "Rival Store" });
    const id = await placeOrder(setup);
    await Order.updateOne({ _id: id }, { orderStatus: "delivered" });
    const before = await Order.findById(id).lean();

    const listed = await list(rival);
    expect(listed.body.data.orders).toEqual([]);
    expect(listed.body.meta.total).toBe(0);
    // A store cannot be chosen by the caller either.
    expect((await list(rival, `?store=${setup.manager.store.id}`)).status).toBe(400);

    const missing = await view(rival, String(new Types.ObjectId()));
    for (const res of [
      await view(rival, id),
      await setStatus(rival, id, "confirmed"),
      await setStatus(rival, id, "cancelled"),
      await collect(rival, id),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body.message).toBe(missing.body.message);
    }
    expect(await Order.findById(id).lean()).toEqual(before);
    expect((await Payment.findOne({ order: id }).orFail()).status).toBe("unpaid");
  });

  it("lets a manager of an inactive store read but not change orders", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    await Store.updateOne({ _id: setup.manager.store.id }, { status: "inactive" });
    expect((await list(setup.manager)).status).toBe(200);
    expect((await view(setup.manager, id)).status).toBe(200);
    expect((await setStatus(setup.manager, id, "confirmed")).status).toBe(403);
    await Order.updateOne({ _id: id }, { orderStatus: "delivered" });
    expect((await collect(setup.manager, id)).status).toBe(403);
  });
});

describe("GET /manager/orders", () => {
  it("filters, searches and paginates without exposing contact details", async () => {
    const setup = await shop();
    const first = await placeOrder(setup);
    const second = await placeOrder(setup);
    const third = await placeOrder(setup);
    await setStatus(setup.manager, first, "confirmed");
    await Order.updateOne({ _id: second }, { "deliveryInfo.customerName": "Zed (VIP)" });

    const all = await list(setup.manager);
    expect(all.body.data.orders.map((order: { id: string }) => order.id)).toEqual([
      third,
      second,
      first,
    ]);
    expect(all.body.data.orders[0]).toMatchObject({
      customerName: "Ann Buyer",
      total: TOTAL,
      itemCount: QUANTITY,
      orderStatus: "pending",
      paymentStatus: "unpaid",
      paymentMethod: "cod",
    });
    const text = JSON.stringify(all.body);
    expect(text).not.toContain(deliveryInfo.contactNumber);
    expect(text).not.toContain(deliveryInfo.address);

    const ids = async (query: string) =>
      (await list(setup.manager, query)).body.data.orders.map((order: { id: string }) => order.id);
    expect(await ids("?status=confirmed")).toEqual([first]);
    expect(await ids("?paymentStatus=paid")).toEqual([]);
    expect(await ids("?paymentMethod=stripe")).toEqual([]);
    expect(await ids("?search=zed%20(vip)")).toEqual([second]);
    expect(await ids("?search=.*")).toEqual([]);
    const { orderNumber } = await Order.findById(third).orFail();
    expect(await ids(`?search=${orderNumber.toLowerCase()}`)).toEqual([third]);
    expect(await ids("?page=2&limit=2")).toEqual([first]);
    expect((await list(setup.manager, "?limit=2")).body.meta).toMatchObject({
      total: 3,
      totalPages: 2,
    });

    for (const query of ["?status=shipped", "?page=0", "?limit=500", "?status[$ne]=pending"]) {
      expect((await list(setup.manager, query)).status).toBe(400);
    }
  });

  it("shows the order with delivery details and the actions allowed next", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    const { order, payment, actions } = (await view(setup.manager, id)).body.data;
    expect(order).toMatchObject({ id, deliveryInfo, total: TOTAL, orderStatus: "pending" });
    expect(order.items).toHaveLength(1);
    expect(order).not.toHaveProperty("customer");
    expect(payment).toMatchObject({ amount: TOTAL, method: "cod", status: "unpaid", paidAt: null });
    expect(actions).toEqual({ nextStatuses: ["confirmed", "cancelled"], canCollectPayment: false });
    expect((await view(setup.manager, "not-an-id")).status).toBe(400);
  });
});

describe("PATCH /manager/orders/:id/status", () => {
  it("moves a COD order step by step to delivered and records each step", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    await deliver(setup.manager, id);

    const order = await Order.findById(id).orFail();
    expect(order.orderStatus).toBe("delivered");
    expect(order.deliveredAt).toBeInstanceOf(Date);
    expect(order.statusHistory.map((entry) => entry.status)).toEqual([
      "pending",
      "confirmed",
      "processing",
      "out_for_delivery",
      "delivered",
    ]);
    expect(
      order.statusHistory
        .slice(1)
        .every((entry) => String(entry.changedBy) === setup.manager.user.id),
    ).toBe(true);
    // Delivering never marks the money as received, and stock stays reserved.
    expect(order.paymentStatus).toBe("unpaid");
    expect((await Payment.findOne({ order: id }).orFail()).status).toBe("unpaid");
    expect(await stockOf(setup.product.id)).toBe(STOCK - QUANTITY);
  });

  it("accepts exactly the allowed transitions", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    const targets = ORDER_STATUSES.filter(
      (status) => status !== "pending" && status !== "cancelled",
    );
    for (const from of ORDER_STATUSES) {
      for (const to of targets) {
        await Order.updateOne({ _id: id }, { orderStatus: from });
        const allowed = ORDER_STATUS_TRANSITIONS[from].includes(to);
        const res = await setStatus(setup.manager, id, to);
        expect([from, to, res.status]).toEqual([from, to, allowed ? 200 : 400]);
        expect((await Order.findById(id).orFail()).orderStatus).toBe(allowed ? to : from);
      }
    }
    expect(ORDER_STATUS_TRANSITIONS.processing).toContain("ready_for_delivery");
    expect(ORDER_STATUS_TRANSITIONS.ready_for_delivery).toEqual(["out_for_delivery"]);
  });

  it("rejects unknown statuses and any attempt to send payment fields", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    for (const body of [
      {},
      { status: "pending" },
      { status: "shipped" },
      { status: { $ne: "pending" } },
      { status: "confirmed", paymentStatus: "paid" },
      { status: "confirmed", paidAt: new Date().toISOString() },
      { status: "confirmed", reason: "Only for cancelling" },
      { status: "cancelled", reason: "x".repeat(201) },
    ]) {
      const res = await api()
        .patch(`${ORDERS}/${id}/status`)
        .set(asUser(setup.manager.cookies))
        .send(body);
      expect(res.status).toBe(400);
    }
    const order = await Order.findById(id).orFail();
    expect([order.orderStatus, order.paymentStatus]).toEqual(["pending", "unpaid"]);
  });

  it("applies a repeated click once", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    const results = await Promise.all(
      [1, 2, 3].map(() => setStatus(setup.manager, id, "confirmed")),
    );
    expect(results.filter((res) => res.status === 200)).toHaveLength(1);
    expect(results.every((res) => [200, 400, 409].includes(res.status))).toBe(true);
    const order = await Order.findById(id).orFail();
    expect(order.statusHistory.filter((entry) => entry.status === "confirmed")).toHaveLength(1);
  });
});

describe("Cancelling as a manager", () => {
  it("cancels once, returns stock and tells the customer why", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    expect(await stockOf(setup.product.id)).toBe(STOCK - QUANTITY);
    const res = await setStatus(setup.manager, id, "cancelled", { reason: "Bananas spoiled" });
    expect(res.status).toBe(200);
    expect(res.body.data.order.orderStatus).toBe("cancelled");
    expect(res.body.data.payment.status).toBe("cancelled");
    expect(res.body.data.actions).toEqual({ nextStatuses: [], canCollectPayment: false });
    expect(await stockOf(setup.product.id)).toBe(STOCK);

    expect((await setStatus(setup.manager, id, "cancelled")).status).toBe(400);
    expect(await stockOf(setup.product.id)).toBe(STOCK);

    const seen = await api()
      .get(`/api/v1/customer/orders/${id}`)
      .set(asUser(setup.customer.cookies));
    expect(seen.body.data.order.statusHistory.at(-1)).toMatchObject({
      status: "cancelled",
      note: "Cancelled by store: Bananas spoiled",
    });
  });

  it("is only possible before delivery starts", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    const blocked: OrderStatus[] = ["ready_for_delivery", "out_for_delivery", "delivered"];
    for (const from of blocked) {
      await Order.updateOne({ _id: id }, { orderStatus: from });
      expect((await setStatus(setup.manager, id, "cancelled")).status).toBe(400);
      expect((await Order.findById(id).orFail()).orderStatus).toBe(from);
    }
    expect(await stockOf(setup.product.id)).toBe(STOCK - QUANTITY);
  });

  it("returns stock once when customer and manager cancel together", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    await Promise.all([
      setStatus(setup.manager, id, "cancelled"),
      api().post(`/api/v1/customer/orders/${id}/cancel`).set(asUser(setup.customer.cookies)),
    ]);
    const order = await Order.findById(id).orFail();
    expect(order.orderStatus).toBe("cancelled");
    expect(order.statusHistory.filter((entry) => entry.status === "cancelled")).toHaveLength(1);
    expect(await stockOf(setup.product.id)).toBe(STOCK);
  });

  it("keeps a customer cancellation and a manager confirmation consistent", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    await Promise.all([
      setStatus(setup.manager, id, "confirmed"),
      api().post(`/api/v1/customer/orders/${id}/cancel`).set(asUser(setup.customer.cookies)),
    ]);
    const order = await Order.findById(id).orFail();
    const cancelled = order.orderStatus === "cancelled";
    expect(["confirmed", "cancelled"]).toContain(order.orderStatus);
    expect(await stockOf(setup.product.id)).toBe(cancelled ? STOCK : STOCK - QUANTITY);
  });
});

describe("POST /manager/orders/:id/collect-payment", () => {
  it("is refused until the COD order is delivered", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    for (const status of ORDER_STATUSES.filter((value) => value !== "delivered")) {
      await Order.updateOne({ _id: id }, { orderStatus: status });
      expect((await collect(setup.manager, id)).status).toBe(400);
    }
    expect((await Order.findById(id).orFail()).paymentStatus).toBe("unpaid");
    expect((await Payment.findOne({ order: id }).orFail()).status).toBe("unpaid");
  });

  it("records the time, transaction and collector, and counts as revenue", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    await deliver(setup.manager, id);
    expect((await view(setup.manager, id)).body.data.actions.canCollectPayment).toBe(true);

    const started = Date.now();
    const res = await collect(setup.manager, id);
    expect(res.status).toBe(200);
    const payment = await Payment.findOne({ order: id }).orFail();
    const order = await Order.findById(id).orFail();
    expect([order.paymentStatus, payment.status]).toEqual(["paid", "paid"]);
    expect(payment.paidAt!.getTime()).toBeGreaterThanOrEqual(started);
    expect(order.paidAt).toEqual(payment.paidAt);
    expect(String(payment.collectedBy)).toBe(setup.manager.user.id);
    expect(res.body.data.payment).toMatchObject({
      transactionId: payment.transactionId,
      amount: TOTAL,
      status: "paid",
      collectedBy: (await User.findById(setup.manager.user.id).orFail()).name,
    });
    expect(res.body.data.actions).toEqual({ nextStatuses: [], canCollectPayment: false });

    const { overview } = (
      await api().get("/api/v1/manager/overview").set(asUser(setup.manager.cookies))
    ).body.data;
    expect(overview.revenue.totals).toEqual([{ currency: "BDT", amount: TOTAL, payments: 1 }]);
  });

  it("keeps the first collection time when repeated", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    await deliver(setup.manager, id);
    await Promise.all([1, 2, 3].map(() => collect(setup.manager, id)));
    const first = await Payment.findOne({ order: id }).orFail();
    expect(first.status).toBe("paid");
    expect((await collect(setup.manager, id)).status).toBe(200);
    expect((await Payment.findOne({ order: id }).orFail()).paidAt).toEqual(first.paidAt);
    expect(await Payment.countDocuments({ order: id })).toBe(1);
  });

  it("finishes the payment record when an earlier request stopped halfway", async () => {
    const setup = await shop();
    const id = await placeOrder(setup);
    await deliver(setup.manager, id);
    const paidAt = new Date("2026-12-01T10:00:00Z");
    await Order.updateOne({ _id: id }, { paymentStatus: "paid", paidAt });
    expect((await collect(setup.manager, id)).status).toBe(200);
    const payment = await Payment.findOne({ order: id }).orFail();
    expect([payment.status, payment.paidAt]).toEqual(["paid", paidAt]);
  });
});

describe("Stripe orders", () => {
  it("cannot be prepared or marked paid by a manager before Stripe verifies the payment", async () => {
    const setup = await shop();
    const id = await placeOrder(setup, "stripe");
    const actions = (await view(setup.manager, id)).body.data.actions;
    expect(actions).toEqual({ nextStatuses: ["cancelled"], canCollectPayment: false });

    for (const status of ORDER_STATUSES) {
      await Order.updateOne({ _id: id }, { orderStatus: status });
      expect((await collect(setup.manager, id)).status).toBe(400);
    }
    await Order.updateOne({ _id: id }, { orderStatus: "pending" });
    const res = await setStatus(setup.manager, id, "confirmed");
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/not been verified/);
    const order = await Order.findById(id).orFail();
    expect([order.orderStatus, order.paymentStatus]).toEqual(["pending", "unpaid"]);
    expect((await Payment.findOne({ order: id }).orFail()).status).toBe("unpaid");
  });

  it("progress after the verified webhook without touching its payment record", async () => {
    const setup = await shop();
    const id = await placeOrder(setup, "stripe");
    await stripeEvent(id, "checkout.session.completed");
    const verified = await Payment.findOne({ order: id }).lean();
    expect(verified?.status).toBe("paid");

    expect((await view(setup.manager, id)).body.data.actions.nextStatuses).toEqual(["confirmed"]);
    expect((await setStatus(setup.manager, id, "cancelled")).status).toBe(400);
    await deliver(setup.manager, id);
    expect((await collect(setup.manager, id)).status).toBe(400);
    expect(await Payment.findOne({ order: id }).lean()).toEqual(verified);
    expect((await Order.findById(id).orFail()).paymentStatus).toBe("paid");

    // A late failure event still cannot downgrade the verified payment.
    await stripeEvent(id, "checkout.session.expired");
    expect((await Order.findById(id).orFail()).paymentStatus).toBe("paid");
  });

  it("never lets a manager override a failed or refunded payment", async () => {
    const setup = await shop();
    const id = await placeOrder(setup, "stripe");
    for (const status of ["failed", "cancelled", "refunded"] as const) {
      await Order.updateOne({ _id: id }, { orderStatus: "delivered", paymentStatus: status });
      await Payment.updateOne({ order: id }, { status });
      expect((await collect(setup.manager, id)).status).toBe(400);
      await Order.updateOne({ _id: id }, { orderStatus: "pending" });
      expect((await setStatus(setup.manager, id, "confirmed")).status).toBe(400);
      expect((await Payment.findOne({ order: id }).orFail()).status).toBe(status);
      expect((await Order.findById(id).orFail()).paymentStatus).toBe(status);
    }
  });

  it("closes the Checkout page when the store cancels, and refunds a late payment", async () => {
    const setup = await shop();
    const id = await placeOrder(setup, "stripe");
    const expire = vi
      .spyOn(getStripeClient().checkout.sessions, "expire")
      .mockResolvedValue({} as Stripe.Response<Stripe.Checkout.Session>);
    const refund = vi
      .spyOn(getStripeClient().refunds, "create")
      .mockResolvedValue({ id: "re_test", status: "succeeded" } as Stripe.Response<Stripe.Refund>);
    expect((await setStatus(setup.manager, id, "cancelled")).status).toBe(200);
    expect(expire).toHaveBeenCalledWith("cs_test_manager");
    expect(await stockOf(setup.product.id)).toBe(STOCK);

    await stripeEvent(id, "checkout.session.completed");
    expect(refund).toHaveBeenCalledTimes(1);
    const order = await Order.findById(id).orFail();
    expect([order.orderStatus, order.paymentStatus]).toEqual(["cancelled", "refunded"]);
  });
});
