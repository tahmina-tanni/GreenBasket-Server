import { describe, expect, it } from "vitest";
import { Product, Store } from "../src/app/models";
import {
  asUser,
  catalogFixture,
  createCategory,
  createManagerWithStore,
  createProduct,
  productPayload,
} from "./catalog-helpers";
import { api, createUserAndLogin, signUpAndLogin } from "./helpers";

const ID = "64b7f0c2a1b2c3d4e5f60718";

describe("Product management (Store Manager)", () => {
  it("creates a product in the manager's own store with server-calculated fields", async () => {
    const { category, manager } = await catalogFixture();

    const res = await api()
      .post("/api/v1/manager/products")
      .set(asUser(manager.cookies))
      .send(productPayload(category.id, { price: 120, discountPrice: 90, stock: 5 }));
    expect(res.status).toBe(201);
    const product = res.body.data.product;
    expect(product).toMatchObject({
      name: "Organic Bananas",
      slug: "organic-bananas",
      price: 120,
      discountPrice: 90,
      finalPrice: 90,
      discountPercent: 25,
      hasDiscount: true,
      availability: "low_stock",
      isActive: true,
      isFeatured: false,
      category: { id: category.id, slug: "fresh-fruits" },
      store: { id: manager.store.id, name: "Green Valley Grocers" },
    });
    expect(product).not.toHaveProperty("createdBy");

    const saved = await Product.findById(product.id).lean();
    expect(String(saved?.createdBy)).toBe(manager.user.id);
  });

  it("never trusts client-supplied store, creator or calculated fields", async () => {
    const { admin, category, manager } = await catalogFixture();
    const other = await createManagerWithStore(admin.cookies, { name: "Other Store" });

    for (const extra of [
      { store: other.store.id },
      { createdBy: other.user.id },
      { finalPrice: 1 },
      { discountPercent: 99 },
      { slug: "custom" },
    ]) {
      const res = await api()
        .post("/api/v1/manager/products")
        .set(asUser(manager.cookies))
        .send({ ...productPayload(category.id), ...extra });
      expect(res.status).toBe(400);
    }
    expect(await Product.countDocuments()).toBe(0);
  });

  it("reads, updates and deletes own products, and lists them including hidden ones", async () => {
    const { category, manager } = await catalogFixture();
    const product = await createProduct(manager.cookies, category.id);
    await createProduct(manager.cookies, category.id, { name: "Draft Item", isActive: false });

    const list = await api().get("/api/v1/manager/products").set(asUser(manager.cookies));
    expect(list.status).toBe(200);
    expect(list.body.meta.total).toBe(2);

    const hidden = await api()
      .get("/api/v1/manager/products")
      .query({ isActive: "false" })
      .set(asUser(manager.cookies));
    expect(hidden.body.data.products.map((p: { name: string }) => p.name)).toEqual(["Draft Item"]);

    const one = await api()
      .get(`/api/v1/manager/products/${product.id}`)
      .set(asUser(manager.cookies));
    expect(one.status).toBe(200);

    const updated = await api()
      .patch(`/api/v1/manager/products/${product.id}`)
      .set(asUser(manager.cookies))
      .send({ name: "Organic Cavendish Bananas", price: 150, discountPrice: 100, stock: 0 });
    expect(updated.status).toBe(200);
    expect(updated.body.data.product).toMatchObject({
      slug: "organic-cavendish-bananas",
      finalPrice: 100,
      discountPercent: 33,
      availability: "out_of_stock",
    });

    const cleared = await api()
      .patch(`/api/v1/manager/products/${product.id}`)
      .set(asUser(manager.cookies))
      .send({ discountPrice: null });
    expect(cleared.body.data.product).toMatchObject({
      discountPrice: null,
      finalPrice: 150,
      discountPercent: 0,
      hasDiscount: false,
    });

    const removed = await api()
      .delete(`/api/v1/manager/products/${product.id}`)
      .set(asUser(manager.cookies));
    expect(removed.status).toBe(200);
    expect(await Product.exists({ _id: product.id })).toBeNull();
  });

  it("blocks every form of cross-store access", async () => {
    const { admin, category, manager } = await catalogFixture();
    const intruder = await createManagerWithStore(admin.cookies, { name: "Intruder Mart" });
    const product = await createProduct(manager.cookies, category.id);

    const read = await api()
      .get(`/api/v1/manager/products/${product.id}`)
      .set(asUser(intruder.cookies));
    expect(read.status).toBe(404);

    const update = await api()
      .patch(`/api/v1/manager/products/${product.id}`)
      .set(asUser(intruder.cookies))
      .send({ price: 1 });
    expect(update.status).toBe(404);

    const del = await api()
      .delete(`/api/v1/manager/products/${product.id}`)
      .set(asUser(intruder.cookies));
    expect(del.status).toBe(404);

    const list = await api().get("/api/v1/manager/products").set(asUser(intruder.cookies));
    expect(list.body.data.products).toHaveLength(0);

    const filtered = await api()
      .get("/api/v1/manager/products")
      .query({ store: manager.store.id })
      .set(asUser(intruder.cookies));
    expect(filtered.status).toBe(400); // `store` is not an accepted filter here

    const intact = await Product.findById(product.id).lean();
    expect(intact?.price).toBe(120);
  });

  it("requires an assigned, active store", async () => {
    const { admin, category, manager } = await catalogFixture();
    const unassigned = await createUserAndLogin("manager");
    const res = await api()
      .post("/api/v1/manager/products")
      .set(asUser(unassigned.cookies))
      .send(productPayload(category.id));
    expect(res.status).toBe(403);

    await api()
      .patch(`/api/v1/admin/stores/${manager.store.id}`)
      .set(asUser(admin.cookies))
      .send({ status: "inactive" });
    const inactive = await api()
      .post("/api/v1/manager/products")
      .set(asUser(manager.cookies))
      .send(productPayload(category.id));
    expect(inactive.status).toBe(403);
    expect(inactive.body.message).toMatch(/inactive/i);
  });

  it("requires an existing, active category", async () => {
    const { admin, manager } = await catalogFixture();
    const missing = await api()
      .post("/api/v1/manager/products")
      .set(asUser(manager.cookies))
      .send(productPayload(ID));
    expect(missing.status).toBe(400);

    const inactive = await createCategory(admin.cookies, "Seasonal", { isActive: false });
    const res = await api()
      .post("/api/v1/manager/products")
      .set(asUser(manager.cookies))
      .send(productPayload(inactive.id));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/not active/i);
  });

  it("blocks guests, customers and admins from manager product routes", async () => {
    const { admin, category } = await catalogFixture();
    const body = productPayload(category.id);
    expect((await api().post("/api/v1/manager/products").send(body)).status).toBe(401);

    const customer = await signUpAndLogin();
    for (const cookies of [customer.cookies, admin.cookies]) {
      const res = await api().post("/api/v1/manager/products").set(asUser(cookies)).send(body);
      expect(res.status).toBe(403);
    }
  });
});

describe("Product validation", () => {
  it.each([
    ["discount equal to price", { price: 100, discountPrice: 100 }, "discountPrice"],
    ["discount above price", { price: 100, discountPrice: 150 }, "discountPrice"],
    ["zero price", { price: 0 }, "price"],
    ["negative price", { price: -5 }, "price"],
    ["price with 3 decimals", { price: 10.555 }, "price"],
    ["negative stock", { stock: -1 }, "stock"],
    ["fractional stock", { stock: 2.5 }, "stock"],
    ["non-numeric stock", { stock: "lots" }, "stock"],
    ["no images", { images: [] }, "images"],
    [
      "too many images",
      { images: Array.from({ length: 7 }, (_, i) => `https://x.com/${i}.jpg`) },
      "images",
    ],
    ["insecure image URL", { images: ["http://x.com/a.jpg"] }, "images.0"],
    ["unknown unit", { unit: "barrel" }, "unit"],
    ["short description", { description: "Too short" }, "description"],
    ["invalid category id", { category: "abc" }, "category"],
  ])("rejects %s", async (_label, overrides, path) => {
    const { category, manager } = await catalogFixture();
    const res = await api()
      .post("/api/v1/manager/products")
      .set(asUser(manager.cookies))
      .send(productPayload(category.id, overrides));
    expect(res.status).toBe(400);
    expect(res.body.details.map((d: { path: string }) => d.path)).toContain(path);
  });

  it("checks the discount against the stored price on partial updates", async () => {
    const { category, manager } = await catalogFixture();
    const product = await createProduct(manager.cookies, category.id, {
      price: 200,
      discountPrice: 150,
    });

    const priceBelowDiscount = await api()
      .patch(`/api/v1/manager/products/${product.id}`)
      .set(asUser(manager.cookies))
      .send({ price: 120 });
    expect(priceBelowDiscount.status).toBe(400);

    const discountAbovePrice = await api()
      .patch(`/api/v1/manager/products/${product.id}`)
      .set(asUser(manager.cookies))
      .send({ discountPrice: 250 });
    expect(discountAbovePrice.status).toBe(400);

    const empty = await api()
      .patch(`/api/v1/manager/products/${product.id}`)
      .set(asUser(manager.cookies))
      .send({});
    expect(empty.status).toBe(400);

    const stored = await Product.findById(product.id).lean();
    expect(stored).toMatchObject({ price: 200, discountPrice: 150, finalPrice: 150 });
  });

  it("rejects invalid and unknown product ids", async () => {
    const { manager } = await catalogFixture();
    expect(
      (await api().get("/api/v1/manager/products/nope").set(asUser(manager.cookies))).status,
    ).toBe(400);
    expect(
      (
        await api()
          .patch(`/api/v1/manager/products/${ID}`)
          .set(asUser(manager.cookies))
          .send({ stock: 1 })
      ).status,
    ).toBe(404);
    expect((await api().get("/api/v1/products/{$ne:null}")).status).toBe(400);
    expect((await api().get(`/api/v1/products/${ID}`)).status).toBe(404);
  });

  it("keeps slugs unique within a store", async () => {
    const { admin, category, manager } = await catalogFixture();
    const a = await createProduct(manager.cookies, category.id, { name: "Fresh Milk" });
    const b = await createProduct(manager.cookies, category.id, { name: "Fresh Milk" });
    expect([a.slug, b.slug]).toEqual(["fresh-milk", "fresh-milk-2"]);

    const other = await createManagerWithStore(admin.cookies);
    const c = await createProduct(other.cookies, category.id, { name: "Fresh Milk" });
    expect(c.slug).toBe("fresh-milk");
  });
});

describe("Public product details", () => {
  it("returns full details with store and category, without internal fields", async () => {
    const { category, manager } = await catalogFixture();
    const product = await createProduct(manager.cookies, category.id, { discountPrice: 99 });

    const res = await api().get(`/api/v1/products/${product.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.product).toMatchObject({
      id: product.id,
      description: expect.any(String),
      unit: "dozen",
      price: 120,
      discountPrice: 99,
      availability: "in_stock",
      store: { name: "Green Valley Grocers", city: "Dhaka", deliveryCharge: 60 },
      category: { name: "Fresh Fruits" },
    });
    for (const hidden of ["createdBy", "isActive", "lowStockThreshold", "__v", "_id"]) {
      expect(res.body.data.product).not.toHaveProperty(hidden);
    }
  });

  it("hides inactive products and products of inactive stores", async () => {
    const { category, manager } = await catalogFixture();
    const hidden = await createProduct(manager.cookies, category.id, { isActive: false });
    expect((await api().get(`/api/v1/products/${hidden.id}`)).status).toBe(404);

    const visible = await createProduct(manager.cookies, category.id, { name: "Visible" });
    await Store.updateOne({ _id: manager.store.id }, { status: "inactive" });
    expect((await api().get(`/api/v1/products/${visible.id}`)).status).toBe(404);
  });
});
