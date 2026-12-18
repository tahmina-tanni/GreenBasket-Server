import express from "express";
import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { buildRateLimiter } from "../src/app/middlewares/rateLimiter";
import { api } from "./helpers";

describe("rate limiting", () => {
  it("returns 429 with the standard error body once the limit is exceeded", async () => {
    const app = express();
    app.post(
      "/login",
      buildRateLimiter({ limit: 3, message: "Too many attempts.", skipSuccessfulRequests: true }),
      (_req, res) => {
        res.status(401).json({ success: false });
      },
    );

    for (let i = 0; i < 3; i += 1) {
      expect((await request(app).post("/login")).status).toBe(401);
    }
    const blocked = await request(app).post("/login");
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      success: false,
      message: "Too many attempts.",
      code: "RATE_LIMITED",
    });
    expect(blocked.headers["ratelimit-policy"]).toBeDefined();
  });

  it("does not count successful requests when configured", async () => {
    const app = express();
    app.post(
      "/login",
      buildRateLimiter({ limit: 1, message: "x", skipSuccessfulRequests: true }),
      (_req, res) => {
        res.status(200).json({ success: true });
      },
    );
    for (let i = 0; i < 3; i += 1) {
      expect((await request(app).post("/login")).status).toBe(200);
    }
  });

  it("is wired into the auth routes", async () => {
    const res = await api()
      .post("/api/v1/auth/login")
      .send({ email: "a@example.com", password: "Wrong1pass" });
    expect(res.headers["ratelimit-policy"]).toBeDefined();
  });
});

describe("database unavailable", () => {
  it("fails fast with 503 on database-backed routes while health stays up", async () => {
    const spy = vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(0 as never);
    try {
      const login = await api()
        .post("/api/v1/auth/login")
        .send({ email: "a@example.com", password: "Secret1pass" });
      expect(login.status).toBe(503);
      expect(login.body.code).toBe("SERVICE_UNAVAILABLE");

      const health = await api().get("/api/v1/health");
      expect(health.status).toBe(200);
      expect(health.body.data.db).toBe("disconnected");
    } finally {
      spy.mockRestore();
    }
    expect(mongoose.connection.readyState).toBe(1);
  });
});
