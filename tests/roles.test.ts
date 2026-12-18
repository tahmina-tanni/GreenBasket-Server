import { describe, expect, it } from "vitest";
import { Store, User } from "../src/app/models";
import { api, cookieHeader, createUserAndLogin } from "./helpers";

const GROUPS = ["/api/v1/admin", "/api/v1/manager", "/api/v1/customer"] as const;

describe("role-based authorization", () => {
  it.each(GROUPS)("%s requires authentication", async (path) => {
    const res = await api().get(path);
    expect(res.status).toBe(401);
  });

  it("customer can only reach the customer group", async () => {
    const { cookies } = await createUserAndLogin("customer");
    const cookie = cookieHeader(cookies);

    const own = await api().get("/api/v1/customer").set("Cookie", cookie);
    expect(own.status).toBe(200);
    expect(own.body.data).toEqual({ role: "customer", scope: "customer" });

    expect((await api().get("/api/v1/admin").set("Cookie", cookie)).status).toBe(403);
    expect((await api().get("/api/v1/manager").set("Cookie", cookie)).status).toBe(403);
  });

  it("manager can only reach the manager group and sees only their own store", async () => {
    const { cookies, user } = await createUserAndLogin("manager");
    const cookie = cookieHeader(cookies);

    const unassigned = await api().get("/api/v1/manager").set("Cookie", cookie);
    expect(unassigned.status).toBe(200);
    expect(unassigned.body.data.store).toBeNull();

    const otherManager = await User.create({
      name: "Other Manager",
      email: "other.manager@example.com",
      password: "Secret1pass",
      role: "manager",
    });
    await Store.create({
      name: "Other Store",
      address: "1 Other Road",
      city: "Dhaka",
      manager: otherManager._id,
    });
    await Store.create({
      name: "Green Corner",
      address: "12 Lake Road",
      city: "Dhaka",
      manager: user.id,
    });

    const assigned = await api().get("/api/v1/manager").set("Cookie", cookie);
    expect(assigned.body.data.store).toMatchObject({ name: "Green Corner", slug: "green-corner" });

    expect((await api().get("/api/v1/admin").set("Cookie", cookie)).status).toBe(403);
    expect((await api().get("/api/v1/customer").set("Cookie", cookie)).status).toBe(403);
  });

  it("admin can reach the admin group only", async () => {
    const { cookies } = await createUserAndLogin("admin");
    const cookie = cookieHeader(cookies);

    const res = await api().get("/api/v1/admin").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.data.scope).toBe("platform");
    expect((await api().get("/api/v1/customer").set("Cookie", cookie)).status).toBe(403);
  });

  it("reads the role from the database, not from the token", async () => {
    const { cookies, user } = await createUserAndLogin("customer");
    const cookie = cookieHeader(cookies);

    await User.updateOne({ _id: user.id }, { role: "manager" });
    expect((await api().get("/api/v1/customer").set("Cookie", cookie)).status).toBe(403);
    expect((await api().get("/api/v1/manager").set("Cookie", cookie)).status).toBe(200);
  });
});
