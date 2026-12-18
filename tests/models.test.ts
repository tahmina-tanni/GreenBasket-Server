import mongoose, { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { Cart, Category, Order, Payment, Product, Session, Store, User } from "../src/app/models";
import { generateOrderNumber } from "../src/app/modules/order/order.model";

const oid = () => new Types.ObjectId();

const indexNames = async (model: mongoose.Model<never>) =>
  (await model.listIndexes()).map((index) => JSON.stringify(index.key));

const productBase = () => ({
  store: oid(),
  category: oid(),
  createdBy: oid(),
  name: "Organic Bananas",
  description: "Sweet organic bananas from local farms.",
  images: ["https://images.example.com/banana.jpg"],
  unit: "dozen" as const,
  unitQuantity: 1,
  price: 120,
  stock: 40,
});

/** Overrides may hold deliberately invalid values, hence the cast. */
const productInput = (overrides: Record<string, unknown> = {}) =>
  ({ ...productBase(), ...overrides }) as ReturnType<typeof productBase>;

const orderBase = () => ({
  customer: oid(),
  store: oid(),
  items: [
    {
      product: oid(),
      name: "Organic Bananas",
      image: "https://images.example.com/banana.jpg",
      unit: "dozen" as const,
      unitQuantity: 1,
      price: 120,
      discountPrice: 100,
      unitPrice: 100,
      quantity: 2,
      lineTotal: 200,
    },
  ],
  deliveryInfo: { customerName: "Rahim", contactNumber: "01711000000", address: "Road 1, Dhaka" },
  subtotal: 240,
  discount: 40,
  deliveryCharge: 60,
  total: 260,
  paymentMethod: "cod" as const,
});

const orderInput = (overrides: Record<string, unknown> = {}) =>
  ({ ...orderBase(), ...overrides }) as ReturnType<typeof orderBase>;

describe("User model", () => {
  it("lower-cases email, defaults role/status, hashes the password and compares it", async () => {
    const user = await User.create({
      name: "Model User",
      email: "MiXeD@Example.com",
      password: "Secret1pass",
    });
    expect(user.email).toBe("mixed@example.com");
    expect(user.role).toBe("customer");
    expect(user.status).toBe("active");
    expect(user.password).not.toBe("Secret1pass");
    expect(await user.comparePassword("Secret1pass")).toBe(true);
    expect(await user.comparePassword("secret1pass")).toBe(false);
    expect(user.toJSON()).not.toHaveProperty("password");
  });

  it("enforces a unique email at the database level", async () => {
    await User.create({ name: "One", email: "dup@example.com", password: "Secret1pass" });
    await expect(
      User.create({ name: "Two", email: "dup@example.com", password: "Secret1pass" }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it("requires a password for credential accounts but not for Google accounts", async () => {
    await expect(User.create({ name: "No Pass", email: "nopass@example.com" })).rejects.toThrow(
      /Password is required/,
    );
    const google = await User.create({
      name: "Google",
      email: "g@example.com",
      authProviders: ["google"],
      googleId: "gid",
    });
    expect(google.id).toBeDefined();
  });

  it("rejects unknown roles", async () => {
    await expect(
      User.create({
        name: "Bad",
        email: "bad@example.com",
        password: "Secret1pass",
        role: "superuser" as never,
      }),
    ).rejects.toThrow();
  });

  it("does not re-hash an unchanged password on save", async () => {
    const user = await User.create({
      name: "Stable",
      email: "stable@example.com",
      password: "Secret1pass",
    });
    const withPassword = await User.findById(user.id).select("+password");
    const hash = withPassword!.password;
    withPassword!.name = "Renamed";
    await withPassword!.save();
    expect((await User.findById(user.id).select("+password").lean())?.password).toBe(hash);
  });
});

describe("Store model", () => {
  it("generates a slug and allows one store per manager", async () => {
    const manager = oid();
    const store = await Store.create({
      name: "Fresh Mart Uttara",
      address: "Sector 7",
      city: "Dhaka",
      manager,
    });
    expect(store.slug).toBe("fresh-mart-uttara");
    expect(store.status).toBe("active");

    await expect(
      Store.create({ name: "Second Store", address: "Sector 9", city: "Dhaka", manager }),
    ).rejects.toMatchObject({ code: 11000 });
    // Several stores may be unassigned.
    await Store.create({ name: "Unassigned A", address: "A", city: "Dhaka" });
    await Store.create({ name: "Unassigned B", address: "B", city: "Dhaka" });
  });
});

describe("Category model", () => {
  it("enforces case-insensitive unique names", async () => {
    const category = await Category.create({ name: "Fresh Fruits" });
    expect(category.slug).toBe("fresh-fruits");
    await expect(
      Category.create({ name: "fresh fruits", slug: "fresh-fruits-2" }),
    ).rejects.toMatchObject({
      code: 11000,
    });
  });
});

describe("Product model", () => {
  it("computes final price, discount percent and availability", async () => {
    const product = await Product.create(
      productInput({ discountPrice: 90, stock: 5, lowStockThreshold: 10 }),
    );
    expect(product.slug).toBe("organic-bananas");
    expect(product.get("finalPrice")).toBe(90);
    expect(product.get("discountPercent")).toBe(25);
    expect(product.get("availability")).toBe("low_stock");

    product.stock = 0;
    expect(product.get("availability")).toBe("out_of_stock");
    const json = product.toJSON() as unknown as Record<string, unknown>;
    expect(json).toHaveProperty("finalPrice", 90);
  });

  it.each([
    ["a discount equal to the price", { discountPrice: 120 }],
    ["negative stock", { stock: -1 }],
    ["fractional stock", { stock: 1.5 }],
    ["no images", { images: [] }],
    ["an unknown unit", { unit: "barrel" }],
    ["a zero price", { price: 0 }],
  ])("rejects %s", async (_label, overrides) => {
    await expect(Product.create(productInput(overrides))).rejects.toThrow();
  });

  it("enforces unique slugs within a store only", async () => {
    const store = oid();
    await Product.create(productInput({ store }));
    await expect(Product.create(productInput({ store }))).rejects.toMatchObject({ code: 11000 });
    await Product.create(productInput({ store: oid() }));
  });
});

describe("Cart model", () => {
  it("allows one cart per user and no duplicate products", async () => {
    const user = oid();
    const product = oid();
    await Cart.create({ user, items: [{ product, store: oid(), quantity: 2 }] as never });
    await expect(Cart.create({ user })).rejects.toMatchObject({ code: 11000 });

    await expect(
      Cart.create({
        user: oid(),
        items: [
          { product, store: oid(), quantity: 1 },
          { product, store: oid(), quantity: 1 },
        ] as never,
      }),
    ).rejects.toThrow(/only appear once/);
  });

  it("bounds item quantities", async () => {
    await expect(
      Cart.create({ user: oid(), items: [{ product: oid(), store: oid(), quantity: 0 }] as never }),
    ).rejects.toThrow();
    await expect(
      Cart.create({
        user: oid(),
        items: [{ product: oid(), store: oid(), quantity: 51 }] as never,
      }),
    ).rejects.toThrow();
  });
});

describe("Order model", () => {
  it("generates an order number, defaults statuses and records history", async () => {
    const order = await Order.create(orderInput());
    expect(order.orderNumber).toMatch(/^GB-\d{8}-[0-9A-F]{6}$/);
    expect(order.orderStatus).toBe("pending");
    expect(order.paymentStatus).toBe("unpaid");
    expect(order.statusHistory).toHaveLength(1);
    expect(order.statusHistory[0].status).toBe("pending");
  });

  it("rejects totals that do not add up", async () => {
    await expect(Order.create(orderInput({ total: 999 }))).rejects.toThrow(/Total must equal/);
  });

  it("rejects orders without items and unknown statuses", async () => {
    await expect(Order.create(orderInput({ items: [] }))).rejects.toThrow();
    await expect(Order.create(orderInput({ orderStatus: "shipped" }))).rejects.toThrow();
  });

  it("enforces unique order numbers", async () => {
    const orderNumber = generateOrderNumber();
    await Order.create(orderInput({ orderNumber }));
    await expect(Order.create(orderInput({ orderNumber }))).rejects.toMatchObject({ code: 11000 });
  });
});

describe("Payment model", () => {
  it("enforces unique transaction ids and stamps paidAt when paid", async () => {
    const base = {
      order: oid(),
      orderNumber: "GB-20261218-ABC123",
      customer: oid(),
      store: oid(),
      amount: 260,
      method: "sslcommerz" as const,
    };
    const payment = await Payment.create({
      ...base,
      transactionId: "TXN-1",
      status: "paid" as const,
    });
    expect(payment.paidAt).toBeInstanceOf(Date);
    expect(payment.currency).toBe("BDT");

    await expect(Payment.create({ ...base, transactionId: "TXN-1" })).rejects.toMatchObject({
      code: 11000,
    });
  });
});

describe("indexes", () => {
  it("declares the expected indexes", async () => {
    expect(await indexNames(User as never)).toEqual(
      expect.arrayContaining([
        '{"email":1}',
        '{"googleId":1}',
        '{"role":1,"status":1,"createdAt":-1}',
      ]),
    );
    expect(await indexNames(Session as never)).toEqual(
      expect.arrayContaining(['{"refreshTokenHash":1}', '{"expiresAt":1}']),
    );
    expect(await indexNames(Product as never)).toEqual(
      expect.arrayContaining(['{"store":1,"slug":1}', '{"_fts":"text","_ftsx":1}']),
    );
    expect(await indexNames(Order as never)).toEqual(
      expect.arrayContaining(['{"orderNumber":1}', '{"store":1,"orderStatus":1,"createdAt":-1}']),
    );
    expect(await indexNames(Payment as never)).toEqual(
      expect.arrayContaining(['{"transactionId":1}']),
    );
    expect(await indexNames(Cart as never)).toEqual(expect.arrayContaining(['{"user":1}']));

    const sessionTtl = (await Session.listIndexes()).find((index) => index.key.expiresAt === 1);
    expect(sessionTtl?.expireAfterSeconds).toBe(0);
  });
});
