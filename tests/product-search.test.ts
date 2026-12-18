import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  asUser,
  createAdmin,
  createCategory,
  createManagerWithStore,
  createProduct,
} from "./catalog-helpers";
import { api } from "./helpers";

type Listed = { name: string; finalPrice: number; discountPercent: number };

const names = (body: { data: { products: Listed[] } }) => body.data.products.map((p) => p.name);

/**
 * Catalogue used by every test (finalPrice in brackets):
 *   Fruits / Store A: Apple (200), Banana 100→80 (80), Mango 300→210 (210), Hidden Kiwi (inactive)
 *   Dairy  / Store B: Milk (90, out of stock), Yogurt (60, low stock), Cheese 500→450 (450, featured)
 *   Closed store: Ghost Grapes (store inactive)
 */
let ctx: {
  fruits: { id: string; slug: string };
  dairy: { id: string; slug: string };
  storeA: { id: string };
  storeB: { id: string };
};

beforeEach(async () => {
  const admin = await createAdmin();
  const fruits = await createCategory(admin.cookies, "Fruits");
  const dairy = await createCategory(admin.cookies, "Dairy");
  const a = await createManagerWithStore(admin.cookies, { name: "Store A" });
  const b = await createManagerWithStore(admin.cookies, { name: "Store B" });
  const closed = await createManagerWithStore(admin.cookies, { name: "Closed Store" });

  const add = (m: typeof a, category: string, name: string, extra: Record<string, unknown>) =>
    createProduct(m.cookies, category, { name, ...extra });

  await add(a, fruits.id, "Apple", {
    price: 200,
    description: "Crisp red apples from the northern hills.",
  });
  await add(a, fruits.id, "Banana", { price: 100, discountPrice: 80 });
  await add(a, fruits.id, "Mango", { price: 300, discountPrice: 210, isFeatured: true });
  await add(a, fruits.id, "Hidden Kiwi", { price: 50, isActive: false });
  await add(b, dairy.id, "Milk", { price: 90, stock: 0 });
  await add(b, dairy.id, "Yogurt", { price: 60, stock: 3 });
  await add(b, dairy.id, "Cheese", { price: 500, discountPrice: 450, isFeatured: true });
  await add(closed, fruits.id, "Ghost Grapes", { price: 70 });
  await api()
    .patch(`/api/v1/admin/stores/${closed.store.id}`)
    .set(asUser(admin.cookies))
    .send({ status: "inactive" });

  ctx = { fruits, dairy, storeA: a.store, storeB: b.store };
});

const list = (query: Record<string, unknown> = {}) => api().get("/api/v1/products").query(query);

describe("Public product listing", () => {
  it("lists only active products of active stores, newest first", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body.meta).toMatchObject({ page: 1, limit: 12, total: 6, totalPages: 1 });
    expect(names(res.body)).toEqual(["Cheese", "Yogurt", "Milk", "Mango", "Banana", "Apple"]);
    expect(names(res.body)).not.toContain("Hidden Kiwi");
    expect(names(res.body)).not.toContain("Ghost Grapes");
  });

  it("searches names and descriptions case-insensitively, treating input literally", async () => {
    expect(names((await list({ search: "APPLE" })).body)).toEqual(["Apple"]);
    expect(names((await list({ search: "northern hills" })).body)).toEqual(["Apple"]);
    const none = await list({ search: "durian" });
    expect(none.status).toBe(200);
    expect(none.body.data.products).toEqual([]);
    expect(none.body.meta.total).toBe(0);
    // Regex metacharacters are escaped, not executed.
    expect((await list({ search: ".*" })).body.data.products).toEqual([]);
    expect((await list({ search: "(a+)+$" })).status).toBe(200);
  });

  it("filters by category id or slug, and by store", async () => {
    expect(names((await list({ category: ctx.dairy.slug, sort: "name_asc" })).body)).toEqual([
      "Cheese",
      "Milk",
      "Yogurt",
    ]);
    expect((await list({ category: ctx.fruits.id })).body.meta.total).toBe(3);
    expect((await list({ category: "no-such-category" })).body.meta.total).toBe(0);
    expect((await list({ store: ctx.storeB.id })).body.meta.total).toBe(3);

    const storeRoute = await api().get(`/api/v1/stores/${ctx.storeA.id}/products`);
    expect(storeRoute.status).toBe(200);
    expect(storeRoute.body.data.store.name).toBe("Store A");
    expect(storeRoute.body.meta.total).toBe(3);
  });

  it("filters by effective price range", async () => {
    // Banana's regular price is 100 but it sells for 80, so it is inside 50-90.
    expect(names((await list({ minPrice: 50, maxPrice: 90, sort: "price_asc" })).body)).toEqual([
      "Yogurt",
      "Banana",
      "Milk",
    ]);
    expect(names((await list({ minPrice: 400 })).body)).toEqual(["Cheese"]);
    const inverted = await list({ minPrice: 100, maxPrice: 10 });
    expect(inverted.status).toBe(400);
    expect(inverted.body.details[0].path).toBe("minPrice");
  });

  it("filters by availability, discount and featured flags", async () => {
    expect(names((await list({ availability: "out_of_stock" })).body)).toEqual(["Milk"]);
    expect(names((await list({ availability: "low_stock" })).body)).toEqual(["Yogurt"]);
    expect((await list({ availability: "available" })).body.meta.total).toBe(5);
    expect((await list({ inStock: "true" })).body.meta.total).toBe(5);
    expect((await list({ availability: "in_stock" })).body.meta.total).toBe(4);
    expect(names((await list({ discounted: "true", sort: "name_asc" })).body)).toEqual([
      "Banana",
      "Cheese",
      "Mango",
    ]);
    expect(names((await list({ featured: "true", sort: "name_asc" })).body)).toEqual([
      "Cheese",
      "Mango",
    ]);
    // Filters combine.
    expect(
      names((await list({ category: "fruits", discounted: "true", maxPrice: 100 })).body),
    ).toEqual(["Banana"]);
  });

  it("sorts by price, name and discount", async () => {
    expect(names((await list({ sort: "price_asc" })).body)).toEqual([
      "Yogurt",
      "Banana",
      "Milk",
      "Apple",
      "Mango",
      "Cheese",
    ]);
    expect(names((await list({ sort: "price_desc" })).body)[0]).toBe("Cheese");
    expect(names((await list({ sort: "name_desc" })).body)[0]).toBe("Yogurt");
    const byDiscount = (await list({ sort: "discount_desc", discounted: "true" })).body.data
      .products as Listed[];
    expect(byDiscount.map((p) => p.discountPercent)).toEqual([30, 20, 10]);
  });

  it("paginates with stable ordering", async () => {
    const page1 = await list({ limit: 4, page: 1, sort: "name_asc" });
    const page2 = await list({ limit: 4, page: 2, sort: "name_asc" });
    expect(page1.body.meta).toMatchObject({ page: 1, limit: 4, total: 6, totalPages: 2 });
    expect(names(page1.body)).toEqual(["Apple", "Banana", "Cheese", "Mango"]);
    expect(names(page2.body)).toEqual(["Milk", "Yogurt"]);
    const beyond = await list({ limit: 4, page: 9 });
    expect(beyond.body.data.products).toEqual([]);
  });

  it("rejects invalid or injected query values", async () => {
    for (const query of [
      { page: 0 },
      { limit: 500 },
      { sort: "random" },
      { minPrice: -1 },
      { availability: "maybe" },
      { discounted: "yes" },
      { store: "abc" },
      { "price[$gt]": 0 },
      { category: "$where" },
      { search: "x".repeat(101) },
    ]) {
      const res = await list(query);
      expect(res.status, JSON.stringify(query)).toBe(400);
    }
  });

  it("returns 404 for the products of an inactive store", async () => {
    const stores = await api().get("/api/v1/stores");
    expect(stores.body.data.stores).toHaveLength(2);
    const res = await api().get("/api/v1/stores/64b7f0c2a1b2c3d4e5f60718/products");
    expect(res.status).toBe(404);
  });
});

describe("Home page highlights", () => {
  it("returns featured products", async () => {
    const res = await api().get("/api/v1/products/featured");
    expect(res.status).toBe(200);
    expect(res.body.data.products.map((p: Listed) => p.name).sort()).toEqual(["Cheese", "Mango"]);
  });

  it("returns special offers, biggest discount first, with a limit", async () => {
    const res = await api().get("/api/v1/products/offers").query({ limit: 2 });
    expect(res.status).toBe(200);
    expect(res.body.data.products.map((p: Listed) => p.name)).toEqual(["Mango", "Banana"]);
    expect((await api().get("/api/v1/products/offers").query({ limit: 100 })).status).toBe(400);
  });

  it("sets a short public cache header on catalogue responses", async () => {
    const res = await api().get("/api/v1/products/featured");
    expect(res.headers["cache-control"]).toMatch(/public, max-age=30/);
  });
});

describe("Catalogue caching of errors", () => {
  it("keeps the public cache header on every successful catalogue route", async () => {
    for (const path of [
      "/api/v1/products",
      "/api/v1/products/offers",
      "/api/v1/categories",
      "/api/v1/stores",
    ]) {
      const res = await api().get(path);
      expect(res.status, path).toBe(200);
      expect(res.headers["cache-control"], path).toBe(
        "public, max-age=30, stale-while-revalidate=60",
      );
    }
  });

  it("marks catalogue 400, 404 and unknown-route responses as no-store", async () => {
    const responses = [
      await api().get("/api/v1/products").query({ sort: "bogus" }), // 400 validation
      await api().get("/api/v1/products/not-an-id"), // 400 invalid id
      await api().get("/api/v1/products/64b7f0c2a1b2c3d4e5f60718"), // 404 missing product
      await api().get("/api/v1/categories/no-such-category"), // 404 missing category
      await api().get("/api/v1/stores/64b7f0c2a1b2c3d4e5f60718/products"), // 404 inactive store
      await api().get("/api/v1/products/a/b/c"), // 404 unknown route under the catalogue
    ];
    expect(responses.map((r) => r.status)).toEqual([400, 400, 404, 404, 404, 404]);
    responses.forEach((res, index) => {
      expect(res.headers["cache-control"], `response #${index}`).toBe("no-store");
    });
    expect(responses[5].body).toEqual({
      success: false,
      message: "API route not found",
      code: "NOT_FOUND",
    });
  });

  it("marks catalogue 503 responses as no-store while the database is down", async () => {
    const spy = vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(0 as never);
    try {
      const res = await api().get("/api/v1/products");
      expect(res.status).toBe(503);
      expect(res.headers["cache-control"]).toBe("no-store");
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps no-store on private routes", async () => {
    const res = await api().get("/api/v1/manager/products");
    expect(res.status).toBe(401);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});
