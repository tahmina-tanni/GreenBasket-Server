import { describe, expect, it, vi } from "vitest";
import { AppError } from "../src/app/errors/AppError";
import { User } from "../src/app/models";
import { api, cookieHeader, cookiesFrom, registerPayload } from "./helpers";

/**
 * Google's token verification needs real Google-signed ID tokens, so the verifier is
 * replaced here; everything after verification (account creation, linking, sessions) is real.
 * The real verifier is exercised in google-verifier.test.ts.
 */
const verifyMock = vi.hoisted(() => vi.fn());
vi.mock("../src/app/modules/auth/google.service", () => ({
  verifyGoogleIdToken: verifyMock,
  isGoogleAuthConfigured: () => true,
}));

const CREDENTIAL = "header.payload.signature-from-google-identity-services";

describe("POST /api/v1/auth/google", () => {
  // Every test sets its own verifier result explicitly.

  it("creates a new Google account with the chosen role and signs it in", async () => {
    verifyMock.mockResolvedValue({
      googleId: "google-sub-1",
      email: "new.google@example.com",
      name: "Google Person",
      picture: "https://lh3.googleusercontent.com/a/photo",
    });

    const res = await api()
      .post("/api/v1/auth/google")
      .send({ credential: CREDENTIAL, role: "manager" });
    expect(res.status).toBe(201);
    expect(res.body.data.isNewUser).toBe(true);
    expect(res.body.data.user).toMatchObject({ email: "new.google@example.com", role: "manager" });

    const stored = await User.findOne({ email: "new.google@example.com" })
      .select("+password")
      .lean();
    expect(stored?.authProviders).toEqual(["google"]);
    expect(stored?.password).toBeUndefined();

    const me = await api()
      .get("/api/v1/auth/me")
      .set("Cookie", cookieHeader(cookiesFrom(res)));
    expect(me.status).toBe(200);
  });

  it("links Google to an existing email account without changing its role", async () => {
    const payload = registerPayload({ role: "manager" });
    await api().post("/api/v1/auth/register").send(payload).expect(201);
    verifyMock.mockResolvedValue({
      googleId: "google-sub-2",
      email: payload.email,
      name: "Someone",
    });

    const res = await api()
      .post("/api/v1/auth/google")
      .send({ credential: CREDENTIAL, role: "customer" });
    expect(res.status).toBe(200);
    expect(res.body.data.isNewUser).toBe(false);
    expect(res.body.data.user.role).toBe("manager");

    const stored = await User.findOne({ email: payload.email }).lean();
    expect(stored?.googleId).toBe("google-sub-2");
    expect(stored?.authProviders).toEqual(["credentials", "google"]);
    // Password login keeps working.
    const login = await api()
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: payload.password });
    expect(login.status).toBe(200);
  });

  it("cannot be used to become an admin", async () => {
    verifyMock.mockResolvedValue({ googleId: "g3", email: "x@example.com", name: "X Person" });
    const res = await api()
      .post("/api/v1/auth/google")
      .send({ credential: CREDENTIAL, role: "admin" });
    expect(res.status).toBe(400);
  });

  it("refuses inactive accounts", async () => {
    await User.create({
      name: "Inactive",
      email: "inactive@example.com",
      role: "customer",
      status: "inactive",
      authProviders: ["google"],
      googleId: "g4",
    });
    verifyMock.mockResolvedValue({
      googleId: "g4",
      email: "inactive@example.com",
      name: "Inactive",
    });

    const res = await api().post("/api/v1/auth/google").send({ credential: CREDENTIAL });
    expect(res.status).toBe(403);
  });

  it("returns the verifier's 401 for an invalid Google token", async () => {
    verifyMock.mockImplementation(async () => {
      throw new AppError(401, "Google sign-in failed. Please try again.", "GOOGLE_TOKEN_INVALID");
    });
    const res = await api().post("/api/v1/auth/google").send({ credential: CREDENTIAL });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("GOOGLE_TOKEN_INVALID");
  });

  it("Google-only accounts cannot sign in with a password", async () => {
    verifyMock.mockResolvedValue({
      googleId: "g5",
      email: "only.google@example.com",
      name: "Only Google",
    });
    await api().post("/api/v1/auth/google").send({ credential: CREDENTIAL }).expect(201);

    const res = await api()
      .post("/api/v1/auth/login")
      .send({ email: "only.google@example.com", password: "Anything1" });
    expect(res.status).toBe(401);
  });
});
