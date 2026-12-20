import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, createUserAndLogin, signUpAndLogin } from "./helpers";
import { asUser, catalogFixture, createCategory, createProduct } from "./catalog-helpers";
import { Order, Payment, Product } from "../src/app/models";

const customerHeaders = async () => {
  const customer = await signUpAndLogin({ role: "customer" });
  return { customer, headers: asUser(customer.cookies) };
};

describe("customer cart", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("requires a customer session", async () => {
    const { manager } = await (async () => {
      const admin = await createUserAndLogin("admin");
      const manager = await createUserAndLogin("manager");
      return { admin, manager };
    })();
    expect(manager).toBeTruthy();
    const anon = await api().get("/api/v1/customer/cart");
    expect(anon.status).toBe(401);

    const managerRes = await api().get("/api/v1/customer/cart").set(asUser(manager.cookies));
    expect(managerRes.status).toBe(403);
  });

  it("adds, updates, removes and clears items with server-calculated summary", async () => {
    const admin = await createUserAndLogin("admin");
    const category = await createCategory(admin.cookies, "Cart Fruits");
    const manager = await createUserAndLogin("manager");
    const storeRes = await api().post("/api/v1/admin/stores").set(asUser(admin.cookies)).send({
      name: "Cart Store",
      address: "1 Road",
      city: "Dhaka",
      deliveryCharge: 50,
      manager: manager.user.id,
    });
    expect(storeRes.status).toBe(201);
    const product = await createProduct(manager.cookies, category.id, {
      name: "Cart Apples",
      price: 100,
      discountPrice: 80,
      stock: 10,
    });

    const { headers } = await customerHeaders();
    const add = await api()
      .post("/api/v1/customer/cart")
      .set(headers)
      .send({ productId: product.id, quantity: 2 });
    expect(add.status).toBe(200);
    expect(add.body.data.cart.summary.total).toBe(210); // 160 + 50
    expect(add.body.data.cart.summary.discount).toBe(40);
    expect(add.body.data.cart.items[0].product.price).toBe(100);

    const update = await api()
      .patch(`/api/v1/customer/cart/${product.id}`)
      .set(headers)
      .send({ quantity: 3 });
    expect(update.status).toBe(200);
    expect(update.body.data.cart.summary.total).toBe(290); // 240 + 50

    const removed = await api().delete(`/api/v1/customer/cart/${product.id}`).set(headers);
    expect(removed.status).toBe(200);
    expect(removed.body.data.cart.items).toHaveLength(0);
    expect(removed.body.data.cart.summary.total).toBe(0);
  });

  it("rejects tampered quantities, invalid ids and cross-store carts", async () => {
    const { admin, category, manager } = await catalogFixture();
    const store2Manager = await createUserAndLogin("manager");
    const store2 = await api().post("/api/v1/admin/stores").set(asUser(admin.cookies)).send({
      name: "Second Store",
      address: "2 Road",
      city: "Dhaka",
      deliveryCharge: 40,
      manager: store2Manager.user.id,
    });
    expect(store2.status).toBe(201);
    const p1 = await createProduct(manager.cookies, category.id, {
      name: "Milk One",
      price: 100,
      stock: 10,
    });
    const p2 = await createProduct(store2Manager.cookies, category.id, {
      name: "Milk Two",
      price: 100,
      stock: 10,
    });

    const { headers } = await customerHeaders();
    expect(
      (
        await api()
          .post("/api/v1/customer/cart")
          .set(headers)
          .send({ productId: "bad", quantity: 1 })
      ).status,
    ).toBe(400);
    expect(
      (
        await api()
          .post("/api/v1/customer/cart")
          .set(headers)
          .send({ productId: p1.id, quantity: 0 })
      ).status,
    ).toBe(400);
    expect(
      (
        await api()
          .post("/api/v1/customer/cart")
          .set(headers)
          .send({ productId: p1.id, quantity: 99 })
      ).status,
    ).toBe(400);
    expect(
      (
        await api()
          .post("/api/v1/customer/cart")
          .set(headers)
          .send({ productId: p1.id, quantity: 2 })
      ).status,
    ).toBe(200);
    const cross = await api()
      .post("/api/v1/customer/cart")
      .set(headers)
      .send({ productId: p2.id, quantity: 1 });
    expect(cross.status).toBe(409);
    expect(cross.body.message).toMatch(/another store/i);
  });

  it("rejects stock changes after an item was added", async () => {
    const { category, manager } = await catalogFixture();
    const product = await createProduct(manager.cookies, category.id, {
      name: "Stock Milk",
      price: 100,
      stock: 5,
    });
    const { headers } = await customerHeaders();
    await api()
      .post("/api/v1/customer/cart")
      .set(headers)
      .send({ productId: product.id, quantity: 3 });
    await Product.updateOne({ _id: product.id }, { $set: { stock: 1 } });
    const cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items[0].available).toBe(false);
    expect(cart.body.data.cart.summary.hasIssues).toBe(true);

    const checkout = await api()
      .post("/api/v1/customer/orders/checkout")
      .set(headers)
      .send({
        deliveryInfo: {
          customerName: "Test Customer",
          contactNumber: "01700000000",
          address: "12 Test Road, Dhaka",
        },
        paymentMethod: "cod",
      });
    expect(checkout.status).toBe(400);
  });
});

describe("checkout and orders", () => {
  it("creates a COD order with snapshots, decrements stock and clears the cart", async () => {
    const { category, manager } = await catalogFixture();
    const product = await createProduct(manager.cookies, category.id, {
      name: "Order Rice",
      price: 200,
      discountPrice: 160,
      stock: 10,
      unit: "kg",
      unitQuantity: 1,
    });
    const { headers } = await customerHeaders();
    await api()
      .post("/api/v1/customer/cart")
      .set(headers)
      .send({ productId: product.id, quantity: 2 });

    const checkout = await api()
      .post("/api/v1/customer/orders/checkout")
      .set(headers)
      .send({
        deliveryInfo: {
          customerName: "Test Customer",
          contactNumber: "01700000000",
          address: "12 Test Road, Dhaka",
        },
        paymentMethod: "cod",
      });
    if (checkout.status !== 201) console.log("COD checkout failed", checkout.body);
    expect(checkout.status).toBe(201);
    expect(checkout.body.data.order.total).toBe(380); // 320 + 60 delivery
    expect(checkout.body.data.order.paymentStatus).toBe("unpaid");
    expect(checkout.body.data.order.items[0].unitPrice).toBe(160);
    const orderId = checkout.body.data.order.id;

    expect((await Product.findById(product.id))?.stock).toBe(8);
    const cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items).toHaveLength(0);

    const list = await api().get("/api/v1/customer/orders").set(headers);
    expect(list.status).toBe(200);
    expect(list.body.data.orders[0].orderNumber).toMatch(/^GB-/);

    const detail = await api().get(`/api/v1/customer/orders/${orderId}`).set(headers);
    expect(detail.status).toBe(200);

    const cancel = await api().post(`/api/v1/customer/orders/${orderId}/cancel`).set(headers);
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.order.orderStatus).toBe("cancelled");
    expect((await Product.findById(product.id))?.stock).toBe(10);

    const cancelAgain = await api().post(`/api/v1/customer/orders/${orderId}/cancel`).set(headers);
    expect(cancelAgain.status).toBe(200);
    expect(cancelAgain.body.data.order.orderStatus).toBe("cancelled");
  });

  it("enforces order ownership", async () => {
    const { category, manager } = await catalogFixture();
    const product = await createProduct(manager.cookies, category.id, {
      name: "Ownership Milk",
      price: 100,
      stock: 5,
    });
    const a = await customerHeaders();
    const b = await customerHeaders();
    await api()
      .post("/api/v1/customer/cart")
      .set(a.headers)
      .send({ productId: product.id, quantity: 1 });
    const checkout = await api()
      .post("/api/v1/customer/orders/checkout")
      .set(a.headers)
      .send({
        deliveryInfo: {
          customerName: "Customer A",
          contactNumber: "01700000000",
          address: "12 Road, Dhaka",
        },
        paymentMethod: "cod",
      });
    const id = checkout.body.data.order.id;
    expect((await api().get(`/api/v1/customer/orders/${id}`).set(b.headers)).status).toBe(404);
    expect((await api().post(`/api/v1/customer/orders/${id}/cancel`).set(b.headers)).status).toBe(
      404,
    );
  });

  it("returns 503 for SSLCommerz without credentials and never fakes success", async () => {
    const { category, manager } = await catalogFixture();
    const product = await createProduct(manager.cookies, category.id, {
      name: "Online Milk",
      price: 100,
      stock: 5,
    });
    const { headers } = await customerHeaders();
    await api()
      .post("/api/v1/customer/cart")
      .set(headers)
      .send({ productId: product.id, quantity: 1 });

    const { env } = await import("../src/config");
    // Temporarily blank credentials by mutating the validated env object (module singleton).
    const mutableEnv = env as unknown as { SSLCOMMERZ_STORE_ID?: string };
    const originalId = env.SSLCOMMERZ_STORE_ID;
    mutableEnv.SSLCOMMERZ_STORE_ID = "";
    const checkout = await api()
      .post("/api/v1/customer/orders/checkout")
      .set(headers)
      .send({
        deliveryInfo: {
          customerName: "Test Customer",
          contactNumber: "01700000000",
          address: "12 Test Road, Dhaka",
        },
        paymentMethod: "sslcommerz",
      });
    mutableEnv.SSLCOMMERZ_STORE_ID = originalId;
    expect(checkout.status).toBe(503);
    expect(checkout.body.message).toMatch(/not configured/i);
    expect(await Order.countDocuments()).toBe(0);
    expect(await Payment.countDocuments()).toBe(0);
  });
});

describe("SSLCommerz callbacks", () => {
  it("verifies server-side, is idempotent and clears the cart only after verified success", async () => {
    const { category, manager } = await catalogFixture();
    const product = await createProduct(manager.cookies, category.id, {
      name: "Gateway Milk",
      price: 100,
      stock: 5,
    });
    const { headers } = await customerHeaders();
    await api()
      .post("/api/v1/customer/cart")
      .set(headers)
      .send({ productId: product.id, quantity: 1 });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: "SUCCESS",
          GatewayPageURL: "https://sandbox.sslcommerz.com/gateway",
        }),
      }),
    );

    const checkout = await api()
      .post("/api/v1/customer/orders/checkout")
      .set(headers)
      .send({
        deliveryInfo: {
          customerName: "Test Customer",
          contactNumber: "01700000000",
          address: "12 Test Road, Dhaka",
        },
        paymentMethod: "sslcommerz",
      });
    expect(checkout.status).toBe(201);
    const payment = checkout.body.data.payment;
    const order = checkout.body.data.order;

    // A frontend redirect alone never marks paid.
    expect(order.paymentStatus).toBe("unpaid");
    let cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items).toHaveLength(1);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: "VALID",
          tran_id: payment.transactionId,
          amount: order.total,
          currency: "BDT",
        }),
      }),
    );
    const successPayload = {
      tran_id: payment.transactionId,
      val_id: "VAL123",
      amount: String(order.total),
      currency: "BDT",
    };
    const first = await api().post("/api/v1/payments/success").send(successPayload);
    expect(first.status).toBe(200);
    expect(first.body.data.verified).toBe(true);

    // Duplicate callback is idempotent and does not double-process.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: "VALID",
          tran_id: payment.transactionId,
          amount: order.total,
          currency: "BDT",
        }),
      }),
    );
    const second = await api().post("/api/v1/payments/success").send(successPayload);
    expect(second.status).toBe(200);
    expect(second.body.data.alreadyProcessed).toBe(true);

    const dbOrder = await Order.findById(order.id);
    expect(dbOrder?.paymentStatus).toBe("paid");
    const dbPayment = await Payment.findOne({ transactionId: payment.transactionId });
    expect(dbPayment?.status).toBe("paid");

    cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items).toHaveLength(0);
  });

  it("does not mark paid when verification fails or amount mismatches", async () => {
    const { category, manager } = await catalogFixture();
    const product = await createProduct(manager.cookies, category.id, {
      name: "Fail Milk",
      price: 100,
      stock: 5,
    });
    const { headers } = await customerHeaders();
    await api()
      .post("/api/v1/customer/cart")
      .set(headers)
      .send({ productId: product.id, quantity: 1 });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: "SUCCESS",
          GatewayPageURL: "https://sandbox.sslcommerz.com/gateway",
        }),
      }),
    );
    const checkout = await api()
      .post("/api/v1/customer/orders/checkout")
      .set(headers)
      .send({
        deliveryInfo: {
          customerName: "Test Customer",
          contactNumber: "01700000000",
          address: "12 Test Road, Dhaka",
        },
        paymentMethod: "sslcommerz",
      });
    const payment = checkout.body.data.payment;
    const order = checkout.body.data.order;

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: "VALID",
          tran_id: payment.transactionId,
          amount: 1,
          currency: "BDT",
        }),
      }),
    );
    const res = await api()
      .post("/api/v1/payments/success")
      .send({ tran_id: payment.transactionId, val_id: "BAD", amount: "1" });
    expect(res.status).toBe(400);
    expect(res.body.data.verified).toBe(false);
    expect((await Order.findById(order.id))?.paymentStatus).toBe("failed");
    const cart = await api().get("/api/v1/customer/cart").set(headers);
    expect(cart.body.data.cart.items).toHaveLength(1);
  });

  it("restores stock once when the session cannot be created and the customer then cancels", async () => {
    const { category, manager } = await catalogFixture();
    const product = await createProduct(manager.cookies, category.id, {
      name: "Gateway Down Milk",
      price: 100,
      stock: 5,
    });
    const { headers } = await customerHeaders();
    await api()
      .post("/api/v1/customer/cart")
      .set(headers)
      .send({ productId: product.id, quantity: 2 });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: "FAILED" }) }),
    );
    const checkout = await api()
      .post("/api/v1/customer/orders/checkout")
      .set(headers)
      .send({
        deliveryInfo: {
          customerName: "Test Customer",
          contactNumber: "01700000000",
          address: "12 Test Road, Dhaka",
        },
        paymentMethod: "sslcommerz",
      });
    expect(checkout.status).toBe(503);
    const order = await Order.findOne();
    expect(order).toMatchObject({ orderStatus: "pending", paymentStatus: "failed" });

    const cancel = await api().post(`/api/v1/customer/orders/${order?._id}/cancel`).set(headers);
    expect(cancel.status).toBe(200);
    expect((await Product.findById(product.id))?.stock).toBe(5);
  });
});
