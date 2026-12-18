import { describe, expect, it } from "vitest";
import { Store } from "../src/app/models";
import { asUser, createAdmin, createManagerWithStore, storePayload } from "./catalog-helpers";
import { api, createUserAndLogin, signUpAndLogin } from "./helpers";

describe("Store management (admin)", () => {
  it("lets an admin create, list, view and update stores", async () => {
    const admin = await createAdmin();

    const created = await api()
      .post("/api/v1/admin/stores")
      .set(asUser(admin.cookies))
      .send(storePayload({ name: "Fresh Mart Uttara", phone: "+880 1711-000000" }));
    expect(created.status).toBe(201);
    const store = created.body.data.store;
    expect(store).toMatchObject({
      name: "Fresh Mart Uttara",
      slug: "fresh-mart-uttara",
      status: "active",
      deliveryCharge: 60,
      manager: null,
    });

    const list = await api().get("/api/v1/admin/stores").set(asUser(admin.cookies));
    expect(list.status).toBe(200);
    expect(list.body.meta).toMatchObject({ page: 1, total: 1 });

    const updated = await api()
      .patch(`/api/v1/admin/stores/${store.id}`)
      .set(asUser(admin.cookies))
      .send({ name: "Fresh Mart Banani", deliveryCharge: 80, status: "inactive" });
    expect(updated.status).toBe(200);
    expect(updated.body.data.store).toMatchObject({
      name: "Fresh Mart Banani",
      slug: "fresh-mart-banani",
      deliveryCharge: 80,
      status: "inactive",
    });

    const one = await api().get(`/api/v1/admin/stores/${store.id}`).set(asUser(admin.cookies));
    expect(one.body.data.store.status).toBe("inactive");
  });

  it("gives stores with the same name distinct slugs", async () => {
    const admin = await createAdmin();
    const first = await api()
      .post("/api/v1/admin/stores")
      .set(asUser(admin.cookies))
      .send(storePayload({ name: "Daily Basket" }));
    const second = await api()
      .post("/api/v1/admin/stores")
      .set(asUser(admin.cookies))
      .send(storePayload({ name: "Daily Basket" }));
    expect(first.body.data.store.slug).toBe("daily-basket");
    expect(second.body.data.store.slug).toBe("daily-basket-2");
  });

  it("assigns only active Store Managers, one store each", async () => {
    const admin = await createAdmin();
    const customer = await createUserAndLogin("customer");
    const { user: manager } = await createManagerWithStore(admin.cookies);

    const notManager = await api()
      .post("/api/v1/admin/stores")
      .set(asUser(admin.cookies))
      .send(storePayload({ manager: customer.user.id }));
    expect(notManager.status).toBe(400);

    const alreadyAssigned = await api()
      .post("/api/v1/admin/stores")
      .set(asUser(admin.cookies))
      .send(storePayload({ manager: manager.id }));
    expect(alreadyAssigned.status).toBe(409);

    const missing = await api()
      .post("/api/v1/admin/stores")
      .set(asUser(admin.cookies))
      .send(storePayload({ manager: "64b7f0c2a1b2c3d4e5f60718" }));
    expect(missing.status).toBe(400);

    const managers = await api()
      .get("/api/v1/admin/stores/assignable-managers")
      .set(asUser(admin.cookies));
    expect(managers.status).toBe(200);
    expect(managers.body.data.managers).toHaveLength(1);
    expect(managers.body.data.managers[0].store).not.toBeNull();
  });

  it("can unassign and reassign a manager", async () => {
    const admin = await createAdmin();
    const { user: manager, store } = await createManagerWithStore(admin.cookies);

    const unassign = await api()
      .patch(`/api/v1/admin/stores/${store.id}`)
      .set(asUser(admin.cookies))
      .send({ manager: null });
    expect(unassign.status).toBe(200);
    expect(unassign.body.data.store.manager).toBeNull();

    const other = await api()
      .post("/api/v1/admin/stores")
      .set(asUser(admin.cookies))
      .send(storePayload({ manager: manager.id }));
    expect(other.status).toBe(201);
  });

  it("rejects invalid payloads, invalid ids and unknown stores", async () => {
    const admin = await createAdmin();
    const bad = await api()
      .post("/api/v1/admin/stores")
      .set(asUser(admin.cookies))
      .send({ name: "X", address: "1", city: "", deliveryCharge: -5, logo: "http://x.com/a.png" });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("VALIDATION_ERROR");
    const paths = bad.body.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(
      expect.arrayContaining(["name", "address", "city", "deliveryCharge", "logo"]),
    );

    const unknownKey = await api()
      .post("/api/v1/admin/stores")
      .set(asUser(admin.cookies))
      .send({ ...storePayload(), slug: "chosen-by-client" });
    expect(unknownKey.status).toBe(400);

    const badId = await api().get("/api/v1/admin/stores/not-an-id").set(asUser(admin.cookies));
    expect(badId.status).toBe(400);

    const unknown = await api()
      .patch("/api/v1/admin/stores/64b7f0c2a1b2c3d4e5f60718")
      .set(asUser(admin.cookies))
      .send({ city: "Chattogram" });
    expect(unknown.status).toBe(404);
  });

  it("blocks guests, customers and managers from admin store routes", async () => {
    expect((await api().get("/api/v1/admin/stores")).status).toBe(401);

    const customer = await signUpAndLogin();
    const asCustomer = await api()
      .post("/api/v1/admin/stores")
      .set(asUser(customer.cookies))
      .send(storePayload());
    expect(asCustomer.status).toBe(403);

    const manager = await createUserAndLogin("manager");
    const asManager = await api().get("/api/v1/admin/stores").set(asUser(manager.cookies));
    expect(asManager.status).toBe(403);
    expect(await Store.countDocuments()).toBe(0);
  });
});

describe("Store access (manager)", () => {
  it("returns only the manager's own store, resolved from the session", async () => {
    const admin = await createAdmin();
    const a = await createManagerWithStore(admin.cookies, { name: "Store A" });
    await createManagerWithStore(admin.cookies, { name: "Store B" });

    const mine = await api().get("/api/v1/manager/store").set(asUser(a.cookies));
    expect(mine.status).toBe(200);
    expect(mine.body.data.store.name).toBe("Store A");
  });

  it("lets a manager edit contact details but not ownership, status or pricing", async () => {
    const admin = await createAdmin();
    const a = await createManagerWithStore(admin.cookies, { name: "Store A" });
    const b = await createManagerWithStore(admin.cookies, { name: "Store B" });

    const ok = await api()
      .patch("/api/v1/manager/store")
      .set(asUser(a.cookies))
      .send({ description: "Neighbourhood grocer since 1998.", phone: "01711000000" });
    expect(ok.status).toBe(200);
    expect(ok.body.data.store.description).toBe("Neighbourhood grocer since 1998.");
    expect(ok.body.data.store.city).toBe("Dhaka"); // unsent fields are kept

    for (const body of [
      { manager: b.user.id },
      { status: "inactive" },
      { deliveryCharge: 0 },
      { name: "Renamed" },
    ]) {
      const res = await api().patch("/api/v1/manager/store").set(asUser(a.cookies)).send(body);
      expect(res.status).toBe(400);
    }

    const storeB = await Store.findById(b.store.id).lean();
    expect(String(storeB?.manager)).toBe(b.user.id);
  });

  it("reports a clear error for a manager with no store, and blocks other roles", async () => {
    const lonely = await createUserAndLogin("manager");
    const res = await api().get("/api/v1/manager/store").set(asUser(lonely.cookies));
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/no store is assigned/i);

    const customer = await signUpAndLogin();
    expect((await api().get("/api/v1/manager/store").set(asUser(customer.cookies))).status).toBe(
      403,
    );
  });
});

describe("Public store directory", () => {
  it("lists active stores only and never exposes the manager", async () => {
    const admin = await createAdmin();
    const active = await createManagerWithStore(admin.cookies, { name: "Open Store" });
    await createManagerWithStore(admin.cookies, { name: "Closed Store", status: "inactive" });

    const list = await api().get("/api/v1/stores");
    expect(list.status).toBe(200);
    expect(list.body.data.stores).toHaveLength(1);
    expect(list.body.data.stores[0]).not.toHaveProperty("manager");
    expect(JSON.stringify(list.body)).not.toContain(active.email);

    const one = await api().get(`/api/v1/stores/${active.store.id}`);
    expect(one.status).toBe(200);
    expect(one.body.data.store).not.toHaveProperty("manager");

    const search = await api().get("/api/v1/stores").query({ search: "open" });
    expect(search.body.data.stores).toHaveLength(1);
  });

  it("hides inactive stores and validates ids", async () => {
    const admin = await createAdmin();
    const closed = await createManagerWithStore(admin.cookies, { status: "inactive" });
    expect((await api().get(`/api/v1/stores/${closed.store.id}`)).status).toBe(404);
    expect((await api().get("/api/v1/stores/123")).status).toBe(400);
  });
});
