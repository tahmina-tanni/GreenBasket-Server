import { describe, expect, it } from "vitest";
import { stripDangerousKeys } from "../src/app/middlewares/sanitizeInput";
import { api } from "./helpers";

describe("HTTP hardening", () => {
  it("sets Helmet security headers and hides the framework", async () => {
    const res = await api().get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBeDefined();
    expect(res.headers["strict-transport-security"]).toBeDefined();
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("allows credentialed CORS only for configured client origins", async () => {
    const allowed = await api().get("/api/v1/health").set("Origin", "http://localhost:3000");
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    expect(allowed.headers["access-control-allow-credentials"]).toBe("true");

    const blocked = await api().get("/api/v1/health").set("Origin", "https://evil.example.com");
    expect(blocked.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("answers CORS preflight for allowed origins", async () => {
    const res = await api()
      .options("/api/v1/auth/login")
      .set("Origin", "http://127.0.0.1:3000")
      .set("Access-Control-Request-Method", "POST");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe("http://127.0.0.1:3000");
  });

  it("returns a JSON 404 for unknown routes", async () => {
    const res = await api().get("/api/v1/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, code: "NOT_FOUND" });
  });

  it("rejects oversized bodies with 413", async () => {
    const res = await api()
      .post("/api/v1/auth/login")
      .send({ email: "a@example.com", password: "x".repeat(200_000) });
    expect(res.status).toBe(413);
  });

  it("reports health with database status", async () => {
    const res = await api().get("/api/v1/health");
    expect(res.body.data).toMatchObject({ status: "ok", db: "connected", version: "v1" });
  });
});

describe("stripDangerousKeys", () => {
  it("removes Mongo operators, dotted paths and prototype keys at any depth", () => {
    const input = JSON.parse(
      '{"email":{"$ne":null},"a.b":1,"__proto__":{"admin":true},"nested":{"list":[{"$where":"1"},{"ok":2}]},"keep":"yes"}',
    );
    expect(stripDangerousKeys(input)).toEqual({
      email: {},
      nested: { list: [{}, { ok: 2 }] },
      keep: "yes",
    });
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });

  it("leaves primitives untouched", () => {
    expect(stripDangerousKeys("text")).toBe("text");
    expect(stripDangerousKeys(5)).toBe(5);
    expect(stripDangerousKeys(null)).toBe(null);
  });
});
