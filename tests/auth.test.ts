import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";
import { Session, User } from "../src/app/models";
import {
  api,
  cookieHeader,
  cookiesFrom,
  registerPayload,
  setCookieHeaders,
  signUpAndLogin,
  VALID_PASSWORD,
} from "./helpers";

describe("POST /api/v1/auth/register", () => {
  it("creates a customer by default and never returns the password", async () => {
    const payload = registerPayload({ photoURL: "https://images.example.com/me.png" });
    const res = await api().post("/api/v1/auth/register").send(payload);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user).toMatchObject({
      name: payload.name,
      email: payload.email,
      role: "customer",
      status: "active",
      photoURL: payload.photoURL,
    });
    expect(res.body.data.user.id).toBeTypeOf("string");
    expect(res.body.data.user.password).toBeUndefined();
    expect(res.body.data.user._id).toBeUndefined();
    // Registration does not sign the user in: the client redirects to the login page.
    expect(setCookieHeaders(res)).toHaveLength(0);
  });

  it("stores a bcrypt hash, not the plain password", async () => {
    const payload = registerPayload();
    await api().post("/api/v1/auth/register").send(payload).expect(201);

    const stored = await User.findOne({ email: payload.email }).select("+password").lean();
    expect(stored?.password).toBeDefined();
    expect(stored?.password).not.toBe(payload.password);
    expect(stored?.password).toMatch(/^\$2[aby]\$\d{2}\$/);
  });

  it("allows registering as a store manager", async () => {
    const res = await api()
      .post("/api/v1/auth/register")
      .send(registerPayload({ role: "manager" }));
    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe("manager");
  });

  it("refuses self-registration as admin", async () => {
    const res = await api()
      .post("/api/v1/auth/register")
      .send(registerPayload({ role: "admin" }));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(await User.countDocuments()).toBe(0);
  });

  it("rejects a duplicate email regardless of letter case", async () => {
    const payload = registerPayload();
    await api().post("/api/v1/auth/register").send(payload).expect(201);

    const res = await api()
      .post("/api/v1/auth/register")
      .send({ ...payload, email: payload.email.toUpperCase() });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe("An account with this email already exists");
    expect(await User.countDocuments()).toBe(1);
  });

  it.each([
    ["no uppercase letter", "secret1pass", "uppercase"],
    ["no lowercase letter", "SECRET1PASS", "lowercase"],
    ["fewer than 6 characters", "Ab1", "at least 6"],
  ])("rejects a password with %s", async (_label, password, fragment) => {
    const res = await api().post("/api/v1/auth/register").send(registerPayload({ password }));
    expect(res.status).toBe(400);
    const passwordErrors = res.body.details.filter((d: { path: string }) => d.path === "password");
    expect(passwordErrors.map((d: { message: string }) => d.message).join(" ")).toContain(fragment);
  });

  it.each([
    ["an invalid email", { email: "not-an-email" }, "email"],
    ["a missing name", { name: undefined }, "name"],
    ["a non-http photo URL", { photoURL: "javascript:alert(1)" }, "photoURL"],
  ])("rejects %s", async (_label, overrides, path) => {
    const res = await api().post("/api/v1/auth/register").send(registerPayload(overrides));
    expect(res.status).toBe(400);
    expect(res.body.details.some((d: { path: string }) => d.path === path)).toBe(true);
  });

  it("rejects unknown fields such as status", async () => {
    const res = await api()
      .post("/api/v1/auth/register")
      .send(registerPayload({ status: "inactive" }));
    expect(res.status).toBe(400);
  });

  it("rejects malformed JSON with 400", async () => {
    const res = await api()
      .post("/api/v1/auth/register")
      .set("Content-Type", "application/json")
      .send('{"name": "broken"');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_JSON");
  });
});

describe("POST /api/v1/auth/login", () => {
  it("sets httpOnly access and refresh cookies and returns no tokens in the body", async () => {
    const payload = registerPayload();
    await api().post("/api/v1/auth/register").send(payload).expect(201);

    const res = await api()
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: payload.password });

    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(payload.email);
    expect(JSON.stringify(res.body)).not.toMatch(/eyJ/); // no JWT in the body

    const lines = setCookieHeaders(res);
    for (const name of ["gb_access", "gb_refresh"]) {
      const line = lines.find((cookie) => cookie.startsWith(`${name}=`));
      expect(line).toBeDefined();
      expect(line).toMatch(/HttpOnly/i);
      expect(line).toMatch(/SameSite=Lax/i);
      expect(line).toMatch(/Path=\//);
    }
    expect(res.headers["cache-control"]).toBe("no-store");

    const user = await User.findOne({ email: payload.email }).lean();
    expect(user?.lastLoginAt).toBeInstanceOf(Date);
    expect(await Session.countDocuments({ user: user?._id })).toBe(1);
  });

  it("returns the same 401 message for a wrong password and an unknown email", async () => {
    const payload = registerPayload();
    await api().post("/api/v1/auth/register").send(payload).expect(201);

    const wrongPassword = await api()
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: "Wrong1pass" });
    const unknownEmail = await api()
      .post("/api/v1/auth/login")
      .send({ email: "nobody@example.com", password: VALID_PASSWORD });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body.message).toBe("Invalid email or password");
    expect(unknownEmail.body.message).toBe(wrongPassword.body.message);
    expect(setCookieHeaders(wrongPassword)).toHaveLength(0);
  });

  it("blocks NoSQL operator injection in the credentials", async () => {
    await signUpAndLogin();
    const res = await api()
      .post("/api/v1/auth/login")
      .send({ email: { $ne: null }, password: { $ne: null } });
    expect(res.status).toBe(400);
    expect(setCookieHeaders(res)).toHaveLength(0);
  });

  it("refuses inactive accounts", async () => {
    const payload = registerPayload();
    await api().post("/api/v1/auth/register").send(payload).expect(201);
    await User.updateOne({ email: payload.email }, { status: "inactive" });

    const res = await api()
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: payload.password });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("ACCOUNT_INACTIVE");
  });
});

describe("access token validation", () => {
  it("accepts the access cookie and a Bearer header", async () => {
    const { cookies, payload } = await signUpAndLogin();

    const viaCookie = await api().get("/api/v1/auth/me").set("Cookie", cookieHeader(cookies));
    expect(viaCookie.status).toBe(200);
    expect(viaCookie.body.data.user.email).toBe(payload.email);

    const viaHeader = await api()
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${cookies.gb_access}`);
    expect(viaHeader.status).toBe(200);
  });

  it("rejects requests without a token", async () => {
    const res = await api().get("/api/v1/auth/me");
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it("rejects a tampered token", async () => {
    const { cookies } = await signUpAndLogin();
    const [header, payload, signature] = cookies.gb_access.split(".");
    const forgedPayload = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload, "base64url").toString()),
        role: "admin",
      }),
    ).toString("base64url");

    const res = await api()
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${header}.${forgedPayload}.${signature}`);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("INVALID_TOKEN");
  });

  it("rejects a token signed with another secret", async () => {
    const { user } = await signUpAndLogin();
    const forged = jwt.sign(
      { sub: user.id, sid: "000000000000000000000000", role: "admin", typ: "access" },
      "attacker-secret-attacker-secret-attacker",
      { issuer: "greenbasket-api", audience: "greenbasket-client" },
    );
    const res = await api().get("/api/v1/auth/me").set("Authorization", `Bearer ${forged}`);
    expect(res.status).toBe(401);
  });

  it("rejects an expired token with TOKEN_EXPIRED", async () => {
    const { user } = await signUpAndLogin();
    const session = await Session.findOne({ user: user.id }).lean();
    const expired = jwt.sign(
      {
        sub: user.id,
        sid: String(session?._id),
        role: "customer",
        typ: "access",
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      process.env.JWT_ACCESS_SECRET!,
      { issuer: "greenbasket-api", audience: "greenbasket-client" },
    );
    const res = await api().get("/api/v1/auth/me").set("Authorization", `Bearer ${expired}`);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("TOKEN_EXPIRED");
  });

  it("does not accept a refresh token as an access token", async () => {
    const { cookies } = await signUpAndLogin();
    const res = await api()
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${cookies.gb_refresh}`);
    expect(res.status).toBe(401);
  });

  it("rejects an existing session once the account is deactivated", async () => {
    const { cookies, user } = await signUpAndLogin();
    await User.updateOne({ _id: user.id }, { status: "inactive" });

    const res = await api().get("/api/v1/auth/me").set("Cookie", cookieHeader(cookies));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("ACCOUNT_INACTIVE");
  });
});

describe("refresh token lifecycle", () => {
  it("rotates the refresh token and issues a new access token", async () => {
    const { cookies } = await signUpAndLogin();

    const res = await api().post("/api/v1/auth/refresh").set("Cookie", cookieHeader(cookies));
    expect(res.status).toBe(200);

    const rotated = cookiesFrom(res);
    expect(rotated.gb_access).toBeDefined();
    expect(rotated.gb_refresh).toBeDefined();
    expect(rotated.gb_refresh).not.toBe(cookies.gb_refresh);

    const me = await api().get("/api/v1/auth/me").set("Cookie", cookieHeader(rotated));
    expect(me.status).toBe(200);
  });

  it("returns 401 without a refresh cookie", async () => {
    const res = await api().post("/api/v1/auth/refresh");
    expect(res.status).toBe(401);
  });

  it("tolerates a concurrent refresh with the just-rotated token", async () => {
    const { cookies } = await signUpAndLogin();
    await api().post("/api/v1/auth/refresh").set("Cookie", cookieHeader(cookies)).expect(200);

    // A second tab that still holds the previous token, a moment later.
    const second = await api().post("/api/v1/auth/refresh").set("Cookie", cookieHeader(cookies));
    expect(second.status).toBe(200);
  });

  it("revokes every session when an old refresh token is reused later (theft)", async () => {
    const { cookies, user } = await signUpAndLogin();
    const first = await api().post("/api/v1/auth/refresh").set("Cookie", cookieHeader(cookies));
    const current = cookiesFrom(first);

    // Move the rotation outside the grace window.
    await Session.updateMany({ user: user.id }, { rotatedAt: new Date(Date.now() - 60_000) });

    const reuse = await api().post("/api/v1/auth/refresh").set("Cookie", cookieHeader(cookies));
    expect(reuse.status).toBe(401);

    // The legitimate, latest tokens are now revoked too.
    const afterTheft = await api()
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookieHeader(current));
    expect(afterTheft.status).toBe(401);
    const sessions = await Session.find({ user: user.id }).lean();
    expect(sessions.every((s) => s.revokedReason === "reuse_detected")).toBe(true);
  });

  it("refuses to refresh for a deactivated account", async () => {
    const { cookies, user } = await signUpAndLogin();
    await User.updateOne({ _id: user.id }, { status: "inactive" });

    const res = await api().post("/api/v1/auth/refresh").set("Cookie", cookieHeader(cookies));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("ACCOUNT_INACTIVE");
  });
});

describe("logout", () => {
  it("revokes the session, clears cookies and invalidates the old tokens", async () => {
    const { cookies } = await signUpAndLogin();

    const res = await api().post("/api/v1/auth/logout").set("Cookie", cookieHeader(cookies));
    expect(res.status).toBe(200);
    const cleared = setCookieHeaders(res);
    expect(cleared.some((line) => /^gb_access=;.*Expires=Thu, 01 Jan 1970/i.test(line))).toBe(true);
    expect(cleared.some((line) => /^gb_refresh=;.*Expires=Thu, 01 Jan 1970/i.test(line))).toBe(
      true,
    );

    // The (still unexpired) access token no longer works because its session is revoked.
    const me = await api().get("/api/v1/auth/me").set("Cookie", cookieHeader(cookies));
    expect(me.status).toBe(401);
    expect(me.body.code).toBe("SESSION_ENDED");

    const refresh = await api().post("/api/v1/auth/refresh").set("Cookie", cookieHeader(cookies));
    expect(refresh.status).toBe(401);
  });

  it("succeeds without any session", async () => {
    const res = await api().post("/api/v1/auth/logout");
    expect(res.status).toBe(200);
  });

  it("logout-all ends every session of the user", async () => {
    const { cookies, payload } = await signUpAndLogin();
    const secondLogin = await api()
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: payload.password });
    const secondDevice = cookiesFrom(secondLogin);

    const res = await api().post("/api/v1/auth/logout-all").set("Cookie", cookieHeader(cookies));
    expect(res.status).toBe(200);
    expect(res.body.data.revokedSessions).toBe(2);

    const me = await api().get("/api/v1/auth/me").set("Cookie", cookieHeader(secondDevice));
    expect(me.status).toBe(401);
  });
});

describe("PATCH /api/v1/auth/change-password", () => {
  it("rejects a wrong current password", async () => {
    const { cookies } = await signUpAndLogin();
    const res = await api()
      .patch("/api/v1/auth/change-password")
      .set("Cookie", cookieHeader(cookies))
      .send({ currentPassword: "Wrong1pass", newPassword: "Another1pass" });
    expect(res.status).toBe(400);
  });

  it("changes the password, keeps this session and signs out other devices", async () => {
    const { cookies, payload } = await signUpAndLogin();
    const other = cookiesFrom(
      await api()
        .post("/api/v1/auth/login")
        .send({ email: payload.email, password: payload.password }),
    );

    const res = await api()
      .patch("/api/v1/auth/change-password")
      .set("Cookie", cookieHeader(cookies))
      .send({ currentPassword: payload.password, newPassword: "Another1pass" });
    expect(res.status).toBe(200);

    expect((await api().get("/api/v1/auth/me").set("Cookie", cookieHeader(cookies))).status).toBe(
      200,
    );
    expect((await api().get("/api/v1/auth/me").set("Cookie", cookieHeader(other))).status).toBe(
      401,
    );

    const oldLogin = await api()
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: payload.password });
    expect(oldLogin.status).toBe(401);
    const newLogin = await api()
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: "Another1pass" });
    expect(newLogin.status).toBe(200);
  });
});

describe("POST /api/v1/auth/forgot-password without SMTP", () => {
  it("reports that email delivery is unavailable instead of pretending to send", async () => {
    const res = await api()
      .post("/api/v1/auth/forgot-password")
      .send({ email: "someone@example.com" });
    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
  });
});
