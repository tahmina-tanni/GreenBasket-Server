import Stripe from "stripe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, createUserAndLogin, signUpAndLogin } from "./helpers";
import { asUser, catalogFixture, createProduct } from "./catalog-helpers";
import { Order, Payment, Product } from "../src/app/models";
import { env } from "../src/config";
import { assertStripeTestDatabase } from "../src/config/stripeTestDb";
import { getStripeClient } from "../src/app/modules/payment/stripe.config";

const TEST_WEBHOOK_SECRET = "whsec_test_only_signing_secret";
const TEST_SECRET_KEY = "sk_test_only_0123456789abcdef";
const DELIVERY_CHARGE = 60;
const UNIT_PRICE = 160;
const QUANTITY = 2;
const TOTAL = UNIT_PRICE * QUANTITY + DELIVERY_CHARGE;

type CheckoutData = {
  order: { id: string; orderNumber: string; total: number; paymentStatus: string };
  payment: { transactionId: string; amount: number; method: string };
  checkout: { method: string; gatewayUrl: string; sessionId: string };
};

const deliveryInfo = {
  customerName: "Test Customer",
  contactNumber: "01700000000",
  address: "12 Test Road, Dhaka",
};

const setupCart = async () => {
  const { category, manager } = await catalogFixture();
  const product = await createProduct(manager.cookies, category.id, {
    name: "Stripe Test Rice",
    price: 200,
    discountPrice: UNIT_PRICE,
    stock: 10,
    unit: "kg",
    unitQuantity: 1,
  });
  const customer = await signUpAndLogin({ role: "customer" });
  const headers = asUser(customer.cookies);
  const add = await api()
    .post("/api/v1/customer/cart")
    .set(headers)
    .send({ productId: product.id, quantity: QUANTITY });
  expect(add.status).toBe(200);
  return { product, customer, headers, add };
};

const stubStripeSessionCreate = () => {
  const session = {
    id: "cs_test_greenbasket",
    object: "checkout.session",
    url: "https://checkout.stripe.com/c/pay/cs_test_greenbasket",
    payment_status: "unpaid",
    status: "open",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  } as unknown as Stripe.Response<Stripe.Checkout.Session>;
  return vi.spyOn(getStripeClient().checkout.sessions, "create").mockResolvedValue(session);
};

const setupStripeCheckout = async (extra: Record<string, unknown> = {}) => {
  const setup = await setupCart();
  const create = stubStripeSessionCreate();
  const checkout = await api()
    .post("/api/v1/customer/orders/checkout")
    .set(setup.headers)
    .send({
      deliveryInfo,
      paymentMethod: "stripe",
      ...extra,
    });
  return { ...setup, create, checkout, data: checkout.body.data as CheckoutData };
};

const checkoutSession = (data: CheckoutData, overrides: Record<string, unknown> = {}) => ({
  id: data.checkout.sessionId,
  object: "checkout.session",
  mode: "payment",
  client_reference_id: data.payment.transactionId,
  metadata: {
    transactionId: data.payment.transactionId,
    orderNumber: data.order.orderNumber,
  },
  amount_total: Math.round(data.payment.amount * 100),
  currency: "bdt",
  payment_status: "paid",
  status: "complete",
  payment_intent: "pi_test_greenbasket",
  ...overrides,
});

const signedWebhook = (
  type: string,
  session: Record<string, unknown>,
  eventId = `evt_test_${Math.random().toString(36).slice(2)}`,
) => {
  const payload = JSON.stringify({
    id: eventId,
    object: "event",
    api_version: "2025-01-01.acacia",
    created: Math.floor(Date.now() / 1000),
    data: { object: session },
    livemode: false,
    pending_webhooks: 1,
    type,
  });
  const signer = new Stripe(TEST_SECRET_KEY, { typescript: true });
  const signature = signer.webhooks.generateTestHeaderString({
    payload,
    secret: TEST_WEBHOOK_SECRET,
  });
  return { payload, signature };
};

const postWebhook = async (payload: string, signature: string) =>
  api()
    .post("/api/v1/payments/stripe/webhook")
    .set("Content-Type", "application/json")
    .set("Stripe-Signature", signature)
    .send(payload);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Stripe Test Mode checkout", () => {
  it("creates a session from server prices and clears the cart only after a verified webhook", async () => {
    const { headers, product, create, checkout, data } = await setupStripeCheckout();
    expect(checkout.status).toBe(201);
    expect(data.checkout.method).toBe("stripe");
    expect(data.order.total).toBe(TOTAL);
    expect(data.payment.amount).toBe(TOTAL);
    expect(data.payment.method).toBe("stripe");
    expect(data.checkout.gatewayUrl).toMatch(/^https:\/\/checkout\.stripe\.com\//);

    const params = create.mock.calls[0]?.[0] as {
      line_items?: Array<{
        quantity?: number;
        price_data?: { unit_amount?: number };
      }>;
      client_reference_id?: string;
    };
    expect(params.client_reference_id).toBe(data.payment.transactionId);
    expect(
      params.line_items?.some(
        (item) => item.price_data?.unit_amount === UNIT_PRICE * 100 && item.quantity === QUANTITY,
      ),
    ).toBe(true);
    expect(
      params.line_items?.some(
        (item) => item.price_data?.unit_amount === DELIVERY_CHARGE * 100 && item.quantity === 1,
      ),
    ).toBe(true);

    expect(data.order.paymentStatus).toBe("unpaid");
    expect((await Product.findById(product.id))?.stock).toBe(10 - QUANTITY);
    let cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items).toHaveLength(1);

    const event = signedWebhook("checkout.session.completed", checkoutSession(data));
    const first = await postWebhook(event.payload, event.signature);
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe("paid");
    expect(first.body.data.alreadyProcessed).toBe(false);

    const paidPayment = await Payment.findOne({ transactionId: data.payment.transactionId });
    expect(paidPayment?.status).toBe("paid");
    const paidAt = paidPayment?.paidAt?.getTime();
    expect((await Order.findById(data.order.id))?.paymentStatus).toBe("paid");
    expect((await Product.findById(product.id))?.stock).toBe(10 - QUANTITY);
    cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items).toHaveLength(0);

    const duplicate = await postWebhook(event.payload, event.signature);
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.data.alreadyProcessed).toBe(true);
    expect(
      (await Payment.findOne({ transactionId: data.payment.transactionId }))?.paidAt?.getTime(),
    ).toBe(paidAt);
    expect(await Order.countDocuments()).toBe(1);
    expect((await Product.findById(product.id))?.stock).toBe(10 - QUANTITY);
  });

  it("reports Stripe as unavailable and creates nothing without credentials", async () => {
    const { headers } = await setupCart();
    const mutableEnv = env as unknown as { STRIPE_SECRET_KEY?: string };
    const originalKey = env.STRIPE_SECRET_KEY;
    mutableEnv.STRIPE_SECRET_KEY = "";

    try {
      const options = await api().get("/api/v1/payments/options");
      expect(options.status).toBe(200);
      expect(options.body.data.methods).toEqual({ cod: true, sslcommerz: true, stripe: false });

      const checkout = await api()
        .post("/api/v1/customer/orders/checkout")
        .set(headers)
        .send({ deliveryInfo, paymentMethod: "stripe" });
      expect(checkout.status).toBe(503);
      expect(checkout.body.message).toMatch(/not configured/i);
      expect(await Order.countDocuments()).toBe(0);
      expect(await Payment.countDocuments()).toBe(0);
    } finally {
      mutableEnv.STRIPE_SECRET_KEY = originalKey;
    }
  });

  it("rejects client-submitted amounts and does not call Stripe", async () => {
    const { headers, create } = await setupStripeCheckout({ total: 1 });
    expect(create).not.toHaveBeenCalled();
    expect(await Order.countDocuments()).toBe(0);
    expect(await Payment.countDocuments()).toBe(0);

    const cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items).toHaveLength(1);
  });
});

describe("Stripe webhook safety", () => {
  it("rejects invalid signatures and mismatched amounts without marking paid", async () => {
    const { headers, product, data } = await setupStripeCheckout();

    const badSignature = await postWebhook(
      JSON.stringify({ id: "evt_bad", object: "event", type: "checkout.session.completed" }),
      "t=1,v1=deadbeef",
    );
    expect(badSignature.status).toBe(400);

    const wrongAmount = signedWebhook(
      "checkout.session.completed",
      checkoutSession(data, { amount_total: 1 }),
    );
    const mismatch = await postWebhook(wrongAmount.payload, wrongAmount.signature);
    expect(mismatch.status).toBe(400);

    expect((await Order.findById(data.order.id))?.paymentStatus).toBe("unpaid");
    expect((await Payment.findOne({ transactionId: data.payment.transactionId }))?.status).toBe(
      "unpaid",
    );
    expect((await Product.findById(product.id))?.stock).toBe(10 - QUANTITY);
    const cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items).toHaveLength(1);
  });

  it("keeps pending sessions unpaid and does not clear the cart", async () => {
    const { headers, product, data } = await setupStripeCheckout();
    const event = signedWebhook(
      "checkout.session.completed",
      checkoutSession(data, { payment_status: "unpaid", status: "open" }),
    );
    const result = await postWebhook(event.payload, event.signature);
    expect(result.status).toBe(200);
    expect(result.body.data.status).toBe("pending");
    expect((await Order.findById(data.order.id))?.paymentStatus).toBe("unpaid");
    expect((await Product.findById(product.id))?.stock).toBe(10 - QUANTITY);
    const cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items).toHaveLength(1);
  });

  it("handles expired and cancelled sessions idempotently and restores stock once", async () => {
    const expired = await setupStripeCheckout();
    const expiredEvent = signedWebhook("checkout.session.expired", checkoutSession(expired.data));
    const first = await postWebhook(expiredEvent.payload, expiredEvent.signature);
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe("cancelled");
    expect((await Order.findById(expired.data.order.id))?.orderStatus).toBe("cancelled");
    expect((await Product.findById(expired.product.id))?.stock).toBe(10);
    const expiredCart = await api().get("/api/v1/customer/cart").set(expired.headers);
    expect(expiredCart.body.data.cart.items).toHaveLength(1);

    const duplicate = await postWebhook(expiredEvent.payload, expiredEvent.signature);
    expect(duplicate.body.data.alreadyProcessed).toBe(true);
    expect((await Product.findById(expired.product.id))?.stock).toBe(10);

    // Reuse the same cart after stock restoration; creating a second fixture in one test
    // would collide with the fixed category/store names used by catalogFixture().
    const cancelCheckout = await api()
      .post("/api/v1/customer/orders/checkout")
      .set(expired.headers)
      .send({ deliveryInfo, paymentMethod: "stripe" });
    expect(cancelCheckout.status).toBe(201);
    const cancelledData = cancelCheckout.body.data as CheckoutData;
    const cancelEvent = signedWebhook("checkout.session.canceled", checkoutSession(cancelledData));
    const second = await postWebhook(cancelEvent.payload, cancelEvent.signature);
    expect(second.body.data.status).toBe("cancelled");
    expect((await Order.findById(cancelledData.order.id))?.paymentStatus).toBe("cancelled");
    expect((await Product.findById(expired.product.id))?.stock).toBe(10);
  });

  it("records async payment failures without clearing the cart", async () => {
    const { headers, product, data } = await setupStripeCheckout();
    const event = signedWebhook(
      "checkout.session.async_payment_failed",
      checkoutSession(data, { payment_status: "unpaid" }),
    );
    const result = await postWebhook(event.payload, event.signature);
    expect(result.body.data.status).toBe("failed");
    expect((await Order.findById(data.order.id))?.paymentStatus).toBe("failed");
    expect((await Product.findById(product.id))?.stock).toBe(10);
    const cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items).toHaveLength(1);
  });
});

describe("Stripe access control", () => {
  it("requires a customer session and enforces payment ownership", async () => {
    const anonymous = await api()
      .post("/api/v1/customer/orders/checkout")
      .send({ deliveryInfo, paymentMethod: "stripe" });
    expect(anonymous.status).toBe(401);

    const manager = await createUserAndLogin("manager");
    const managerCheckout = await api()
      .post("/api/v1/customer/orders/checkout")
      .set(asUser(manager.cookies))
      .send({ deliveryInfo, paymentMethod: "stripe" });
    expect(managerCheckout.status).toBe(403);

    const { data } = await setupStripeCheckout();
    const otherCustomer = await signUpAndLogin({ role: "customer" });
    const otherStatus = await api()
      .get(`/api/v1/customer/payments/${data.payment.transactionId}`)
      .set(asUser(otherCustomer.cookies));
    expect(otherStatus.status).toBe(403);
  });
});

const stockOf = async (id: string) => (await Product.findById(id))?.stock;
const cancelOrder = (id: string, headers: Record<string, string>) =>
  api().post(`/api/v1/customer/orders/${id}/cancel`).set(headers);
const deliver = (type: string, object: Record<string, unknown>) => {
  const event = signedWebhook(type, object);
  return postWebhook(event.payload, event.signature);
};
const stubExpire = () =>
  vi
    .spyOn(getStripeClient().checkout.sessions, "expire")
    .mockResolvedValue({} as Stripe.Response<Stripe.Checkout.Session>);
const stubRefund = (status = "succeeded") =>
  vi
    .spyOn(getStripeClient().refunds, "create")
    .mockResolvedValue({ id: "re_test", status } as unknown as Stripe.Response<Stripe.Refund>);
const stateOf = async (data: CheckoutData) => ({
  order: await Order.findById(data.order.id),
  payment: await Payment.findOne({ transactionId: data.payment.transactionId }),
});

describe("Stripe concurrency", () => {
  it("restores stock once when duplicate expiry webhooks arrive together", async () => {
    const { product, data } = await setupStripeCheckout();
    const event = signedWebhook("checkout.session.expired", checkoutSession(data));
    const results = await Promise.all(
      Array.from({ length: 8 }, () => postWebhook(event.payload, event.signature)),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(await stockOf(product.id)).toBe(10);
    const { order } = await stateOf(data);
    expect(order?.statusHistory.filter((h) => h.status === "cancelled")).toHaveLength(1);
  });

  it("restores stock once when a customer cancel races an expiry webhook", async () => {
    const { product, headers, data } = await setupStripeCheckout();
    stubExpire();
    await Promise.all([
      cancelOrder(data.order.id, headers),
      cancelOrder(data.order.id, headers),
      deliver("checkout.session.expired", checkoutSession(data)),
    ]);
    expect(await stockOf(product.id)).toBe(10);
    expect((await stateOf(data)).order?.orderStatus).toBe("cancelled");
  });

  it("lets either payment or cancellation win, never both", async () => {
    const { product, headers, data } = await setupStripeCheckout();
    stubExpire();
    const refund = stubRefund();
    await Promise.all([
      cancelOrder(data.order.id, headers),
      deliver("checkout.session.completed", checkoutSession(data)),
    ]);
    const { order, payment } = await stateOf(data);
    if (order?.orderStatus === "cancelled") {
      expect(payment?.status).toBe("refunded");
      expect(refund).toHaveBeenCalledTimes(1);
      expect(await stockOf(product.id)).toBe(10);
    } else {
      expect(order?.paymentStatus).toBe("paid");
      expect(payment?.status).toBe("paid");
      expect(refund).not.toHaveBeenCalled();
      expect(await stockOf(product.id)).toBe(10 - QUANTITY);
    }
  });

  it("does not clear a newer cart when a paid webhook is redelivered", async () => {
    const { product, headers, data } = await setupStripeCheckout();
    await deliver("checkout.session.completed", checkoutSession(data));
    await api()
      .post("/api/v1/customer/cart")
      .set(headers)
      .send({ productId: product.id, quantity: 1 });
    const again = await deliver("checkout.session.completed", checkoutSession(data));
    expect(again.body.data).toMatchObject({ status: "paid", alreadyProcessed: true });
    const cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items).toHaveLength(1);
  });
});

describe("Stripe session creation failure", () => {
  it("cancels the order and restores stock once, even if the customer then cancels", async () => {
    const { product, headers } = await setupCart();
    vi.spyOn(getStripeClient().checkout.sessions, "create").mockRejectedValue(
      new Error("currency not supported"),
    );
    const checkout = await api()
      .post("/api/v1/customer/orders/checkout")
      .set(headers)
      .send({ deliveryInfo, paymentMethod: "stripe" });
    expect(checkout.status).toBe(503);
    expect(await stockOf(product.id)).toBe(10);

    const order = await Order.findOne();
    expect(order).toMatchObject({ orderStatus: "cancelled", paymentStatus: "failed" });
    expect((await Payment.findOne())?.status).toBe("failed");

    expect((await cancelOrder(String(order?._id), headers)).status).toBe(200);
    expect(await stockOf(product.id)).toBe(10);
    const cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items).toHaveLength(1);
  });
});

describe("Stripe payment after cancellation", () => {
  const cancelledCheckout = async () => {
    const setup = await setupStripeCheckout();
    const expire = stubExpire();
    expect((await cancelOrder(setup.data.order.id, setup.headers)).status).toBe(200);
    return { ...setup, expire };
  };

  it("closes the Checkout page, then refunds a late payment exactly once", async () => {
    const { product, headers, data, expire } = await cancelledCheckout();
    expect(expire).toHaveBeenCalledWith(data.checkout.sessionId);
    const refund = stubRefund();

    const first = await deliver("checkout.session.completed", checkoutSession(data));
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe("refunded");
    expect(refund.mock.calls[0]?.[0]).toMatchObject({ payment_intent: "pi_test_greenbasket" });
    expect(refund.mock.calls[0]?.[1]).toEqual({
      idempotencyKey: `greenbasket-late-refund-${data.payment.transactionId}`,
    });

    const again = await deliver("checkout.session.completed", checkoutSession(data));
    expect(again.body.data).toMatchObject({ status: "refunded", alreadyProcessed: true });
    expect(refund).toHaveBeenCalledTimes(1);

    const { order, payment } = await stateOf(data);
    expect(order).toMatchObject({ orderStatus: "cancelled", paymentStatus: "refunded" });
    expect(order?.paidAt).toBeUndefined();
    expect(payment).toMatchObject({ status: "refunded", refundStatus: "refunded" });
    expect(await stockOf(product.id)).toBe(10);
    const cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items).toHaveLength(1);
  });

  it("flags a rejected refund for manual review", async () => {
    const { data } = await cancelledCheckout();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(getStripeClient().refunds, "create").mockRejectedValue(
      new Stripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", message: "no" }),
    );
    const res = await deliver("checkout.session.completed", checkoutSession(data));
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("manual_review");
    const { order, payment } = await stateOf(data);
    expect(order).toMatchObject({ orderStatus: "cancelled", paymentStatus: "unpaid" });
    expect(payment).toMatchObject({ status: "cancelled", refundStatus: "manual_review" });
  });

  it("asks Stripe to redeliver after a temporary refund error, then completes it", async () => {
    const { data } = await cancelledCheckout();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const refund = vi
      .spyOn(getStripeClient().refunds, "create")
      .mockRejectedValueOnce(new Error("network down"));
    expect((await deliver("checkout.session.completed", checkoutSession(data))).status).toBe(503);
    expect((await stateOf(data)).payment?.refundStatus).toBe("manual_review");

    refund.mockResolvedValue({ id: "re_test", status: "succeeded" } as never);
    const retry = await deliver("checkout.session.completed", checkoutSession(data));
    expect(retry.body.data.status).toBe("refunded");
  });

  it("follows pending refunds through refund webhooks and ignores unrelated ones", async () => {
    const { data } = await cancelledCheckout();
    stubRefund("pending");
    const metadata = { transactionId: data.payment.transactionId };
    const refund = (status: string) => ({ id: "re_test", object: "refund", status, metadata });

    const late = await deliver("checkout.session.completed", checkoutSession(data));
    expect(late.body.data.status).toBe("refund_pending");
    await deliver("refund.updated", refund("succeeded"));
    expect((await stateOf(data)).payment?.refundStatus).toBe("refunded");
    await deliver("refund.updated", refund("pending"));
    expect((await stateOf(data)).payment?.refundStatus).toBe("refunded");
    await deliver("refund.failed", refund("failed"));
    const { order, payment } = await stateOf(data);
    expect(payment).toMatchObject({ status: "cancelled", refundStatus: "manual_review" });
    expect(order?.paymentStatus).toBe("cancelled");

    const other = await deliver("refund.updated", { ...refund("succeeded"), metadata: {} });
    expect(other.body.data.status).toBe("ignored");
  });
});

describe("Stripe redirects and gateway isolation", () => {
  it("uses the cancelled status the result page expects", async () => {
    const { create } = await setupStripeCheckout();
    const url = new URL(String(create.mock.calls[0]?.[0]?.cancel_url));
    expect(url.pathname).toBe("/payment/result");
    expect(url.searchParams.get("status")).toBe("cancelled");
  });

  it("does not let unsigned SSLCommerz callbacks change a Stripe payment", async () => {
    const { product, data } = await setupStripeCheckout();
    for (const path of ["fail", "cancel"]) {
      const res = await api()
        .post(`/api/v1/payments/${path}`)
        .send({ tran_id: data.payment.transactionId });
      expect(res.status).toBe(404);
    }
    expect((await stateOf(data)).order?.orderStatus).toBe("pending");
    expect(await stockOf(product.id)).toBe(10 - QUANTITY);
  });
});

describe("Stripe test database guard", () => {
  it("accepts only the exact test database name", () => {
    expect(() => assertStripeTestDatabase("greenbasket_stripe_test")).not.toThrow();
    for (const name of [
      undefined,
      "",
      "test",
      "greenbasket",
      "Greenbasket_stripe_test",
      "greenbasket_stripe_test2",
    ]) {
      expect(() => assertStripeTestDatabase(name)).toThrow(/Refusing to continue/);
    }
  });
});
