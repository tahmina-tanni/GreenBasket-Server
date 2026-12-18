import { describe, expect, it } from "vitest";
import { Category } from "../src/app/models";
import {
  asUser,
  catalogFixture,
  createAdmin,
  createCategory,
  createProduct,
} from "./catalog-helpers";
import { api, createUserAndLogin, signUpAndLogin } from "./helpers";

describe("Category management (admin only)", () => {
  it("creates, lists, updates and deletes categories", async () => {
    const admin = await createAdmin();

    const created = await api()
      .post("/api/v1/admin/categories")
      .set(asUser(admin.cookies))
      .send({ name: "Dairy & Eggs", description: "Milk, cheese and farm eggs" });
    expect(created.status).toBe(201);
    const category = created.body.data.category;
    expect(category).toMatchObject({ name: "Dairy & Eggs", slug: "dairy-eggs", isActive: true });

    const renamed = await api()
      .patch(`/api/v1/admin/categories/${category.id}`)
      .set(asUser(admin.cookies))
      .send({ name: "Dairy", description: "" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.category).toMatchObject({
      name: "Dairy",
      slug: "dairy",
      description: null,
    });

    const list = await api().get("/api/v1/admin/categories").set(asUser(admin.cookies));
    expect(list.body.data.categories).toHaveLength(1);
    expect(list.body.data.categories[0].productCount).toBe(0);

    const removed = await api()
      .delete(`/api/v1/admin/categories/${category.id}`)
      .set(asUser(admin.cookies));
    expect(removed.status).toBe(200);
    expect(await Category.countDocuments()).toBe(0);
  });

  it("rejects duplicate names case-insensitively", async () => {
    const admin = await createAdmin();
    await createCategory(admin.cookies, "Vegetables");
    const dup = await api()
      .post("/api/v1/admin/categories")
      .set(asUser(admin.cookies))
      .send({ name: "vegetables" });
    expect(dup.status).toBe(409);

    const other = await createCategory(admin.cookies, "Fruits");
    const renameClash = await api()
      .patch(`/api/v1/admin/categories/${other.id}`)
      .set(asUser(admin.cookies))
      .send({ name: "VEGETABLES" });
    expect(renameClash.status).toBe(409);
  });

  it("validates names, image URLs, unknown keys and ids", async () => {
    const admin = await createAdmin();
    const cases = [
      { name: "A" },
      { name: "x".repeat(61) },
      { name: "Bakery", image: "javascript:alert(1)" },
      { name: "Bakery", slug: "client-chosen" },
      {},
    ];
    for (const body of cases) {
      const res = await api()
        .post("/api/v1/admin/categories")
        .set(asUser(admin.cookies))
        .send(body);
      expect(res.status).toBe(400);
    }
    const badId = await api()
      .patch("/api/v1/admin/categories/xyz")
      .set(asUser(admin.cookies))
      .send({ name: "Bakery" });
    expect(badId.status).toBe(400);

    const missing = await api()
      .delete("/api/v1/admin/categories/64b7f0c2a1b2c3d4e5f60718")
      .set(asUser(admin.cookies));
    expect(missing.status).toBe(404);
  });

  it("refuses to delete a category that products use, but allows deactivating it", async () => {
    const { admin, category, manager } = await catalogFixture();
    await createProduct(manager.cookies, category.id);

    const blocked = await api()
      .delete(`/api/v1/admin/categories/${category.id}`)
      .set(asUser(admin.cookies));
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("CATEGORY_IN_USE");
    expect(await Category.countDocuments()).toBe(1);

    const deactivated = await api()
      .patch(`/api/v1/admin/categories/${category.id}`)
      .set(asUser(admin.cookies))
      .send({ isActive: false });
    expect(deactivated.status).toBe(200);

    // Deactivated categories and their products disappear from the shop.
    expect((await api().get("/api/v1/categories")).body.data.categories).toHaveLength(0);
    expect((await api().get("/api/v1/products")).body.data.products).toHaveLength(0);
  });

  it("blocks guests, customers and managers", async () => {
    const body = { name: "Snacks" };
    expect((await api().post("/api/v1/admin/categories").send(body)).status).toBe(401);

    const customer = await signUpAndLogin();
    const manager = await createUserAndLogin("manager");
    for (const cookies of [customer.cookies, manager.cookies]) {
      const res = await api().post("/api/v1/admin/categories").set(asUser(cookies)).send(body);
      expect(res.status).toBe(403);
    }
    expect(await Category.countDocuments()).toBe(0);
  });
});

describe("Public categories", () => {
  it("lists active categories with visible product counts and resolves slugs", async () => {
    const { admin, category, manager } = await catalogFixture();
    await createProduct(manager.cookies, category.id, { name: "Red Apples" });
    await createProduct(manager.cookies, category.id, { name: "Hidden Pears", isActive: false });
    await createCategory(admin.cookies, "Bakery", { isActive: false });

    const list = await api().get("/api/v1/categories");
    expect(list.status).toBe(200);
    expect(list.body.data.categories).toHaveLength(1);
    expect(list.body.data.categories[0]).toMatchObject({ slug: "fresh-fruits", productCount: 1 });

    const bySlug = await api().get("/api/v1/categories/fresh-fruits");
    expect(bySlug.status).toBe(200);
    expect(bySlug.body.data.category.id).toBe(category.id);

    expect((await api().get(`/api/v1/categories/${category.id}`)).status).toBe(200);
    expect((await api().get("/api/v1/categories/bakery")).status).toBe(404);
    expect((await api().get("/api/v1/categories/$where")).status).toBe(400);
  });
});
