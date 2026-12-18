import { describe, expect, it } from "vitest";
import { User } from "../src/app/models";
import { api, cookieHeader, signUpAndLogin } from "./helpers";

describe("/api/v1/users/me", () => {
  it("requires authentication", async () => {
    expect((await api().get("/api/v1/users/me")).status).toBe(401);
    expect((await api().patch("/api/v1/users/me").send({ name: "X Y" })).status).toBe(401);
  });

  it("returns the caller's own profile without private fields", async () => {
    const { cookies, payload } = await signUpAndLogin();
    const res = await api().get("/api/v1/users/me").set("Cookie", cookieHeader(cookies));
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(payload.email);
    expect(res.body.data.user.password).toBeUndefined();
    expect(res.body.data.user.passwordResetTokenHash).toBeUndefined();
  });

  it("updates name, phone, address and photo", async () => {
    const { cookies } = await signUpAndLogin();
    const res = await api().patch("/api/v1/users/me").set("Cookie", cookieHeader(cookies)).send({
      name: "  Updated Name ",
      phone: "+880 1711-000000",
      address: "House 4, Road 2, Dhanmondi, Dhaka",
      photoURL: "https://images.example.com/new.png",
    });
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({
      name: "Updated Name",
      phone: "+880 1711-000000",
      address: "House 4, Road 2, Dhanmondi, Dhaka",
      photoURL: "https://images.example.com/new.png",
    });
  });

  it("clears a field when given an empty string", async () => {
    const { cookies, user } = await signUpAndLogin();
    const cookie = cookieHeader(cookies);
    await api()
      .patch("/api/v1/users/me")
      .set("Cookie", cookie)
      .send({ phone: "01711000000" })
      .expect(200);

    const res = await api().patch("/api/v1/users/me").set("Cookie", cookie).send({ phone: "" });
    expect(res.status).toBe(200);
    expect(res.body.data.user.phone).toBeUndefined();
    expect((await User.findById(user.id).lean())?.phone).toBeUndefined();
  });

  it.each([
    ["role escalation", { role: "admin" }],
    ["status change", { status: "active" }],
    ["email change", { email: "new@example.com" }],
    ["an invalid photo URL", { photoURL: "ftp://example.com/a.png" }],
    ["an invalid phone", { phone: "call me" }],
    ["an empty body", {}],
  ])("rejects %s", async (_label, body) => {
    const { cookies, user } = await signUpAndLogin();
    const res = await api()
      .patch("/api/v1/users/me")
      .set("Cookie", cookieHeader(cookies))
      .send(body);
    expect(res.status).toBe(400);
    const stored = await User.findById(user.id).lean();
    expect(stored?.role).toBe("customer");
  });
});
