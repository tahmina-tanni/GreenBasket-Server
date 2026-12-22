import cookieParser from "cookie-parser";
import express, { Request } from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { env } from "../src/config";
import {
  signVisitorIp,
  verifiedVisitorIp,
  VISITOR_IP_HEADER,
  VISITOR_SIGNATURE_HEADER,
} from "../src/app/middlewares/clientIdentity";
import { buildRateLimiter } from "../src/app/middlewares/rateLimiter";
import { ACCESS_COOKIE, signAccessToken } from "../src/app/modules/auth/token.service";

const SECRET = "visitor-secret-for-tests-0123456789-abcdef";
/** The client app's proxy, as the hosting platform reports it in X-Forwarded-For. */
const PROXY_IP = "203.0.113.10";
const saved = { VISITOR_IP_SECRET: env.VISITOR_IP_SECRET };

beforeEach(() => Object.assign(env, { VISITOR_IP_SECRET: SECRET }));
afterEach(() => Object.assign(env, saved));

const now = () => Math.floor(Date.now() / 1000);
const signed = (ip: string, secret = SECRET, timestamp = now()) => ({
  [VISITOR_IP_HEADER]: ip,
  [VISITOR_SIGNATURE_HEADER]: signVisitorIp(ip, timestamp, secret),
});
/** A request forwarded by the client app: the platform sets X-Forwarded-For to the proxy. */
const viaProxy = (headers: Record<string, string> = {}) => ({
  "x-forwarded-for": PROXY_IP,
  ...headers,
});
const fakeReq = (headers: Record<string, string | string[]>) => ({ headers }) as unknown as Request;
const accountCookie = (userId: string) =>
  `${ACCESS_COOKIE}=${signAccessToken({ sub: userId, sid: `sid-${userId}`, role: "customer" })}`;

/** A tiny app with one limiter, mounted like the real ones (behind one trusted proxy). */
const limitedApp = (key: "ip" | "account", limit = 2, failOnly = false) => {
  const app = express();
  app.set("trust proxy", 1);
  app.use(cookieParser());
  app.use(
    buildRateLimiter({
      limit,
      key,
      skipSuccessfulRequests: failOnly,
      message: "Too many requests. Please try again later.",
    }),
  );
  app.get("/ping", (_req, res) => res.json({ ok: true }));
  app.post("/login", (_req, res) => res.status(401).json({ ok: false }));
  return app;
};

const statuses = async (count: number, send: (i: number) => Promise<{ status: number }>) => {
  const result: number[] = [];
  for (let i = 0; i < count; i++) result.push((await send(i)).status);
  return result;
};

describe("verifiedVisitorIp: only a valid, fresh signature is believed", () => {
  it("accepts a correctly signed IPv4 and IPv6 address", () => {
    expect(verifiedVisitorIp(fakeReq(signed("198.51.100.7")))).toBe("198.51.100.7");
    expect(verifiedVisitorIp(fakeReq(signed("2001:db8::42")))).toBe("2001:db8::42");
  });

  it("ignores everything when no secret is configured", () => {
    Object.assign(env, { VISITOR_IP_SECRET: undefined });
    expect(verifiedVisitorIp(fakeReq(signed("198.51.100.7")))).toBeNull();
  });

  it("rejects missing, unsigned, forged, tampered and malformed headers", () => {
    const good = signed("198.51.100.7");
    const [ts, mac] = good[VISITOR_SIGNATURE_HEADER].split(".");
    const cases: Record<string, string | string[]>[] = [
      {},
      { [VISITOR_IP_HEADER]: "198.51.100.7" },
      signed("198.51.100.7", "a-different-secret-that-is-long-enough-000"),
      { ...good, [VISITOR_IP_HEADER]: "198.51.100.8" },
      { ...good, [VISITOR_SIGNATURE_HEADER]: `${Number(ts) + 1}.${mac}` },
      { ...good, [VISITOR_SIGNATURE_HEADER]: mac },
      { ...good, [VISITOR_SIGNATURE_HEADER]: `${ts}.${mac}x` },
      { ...signed("not-an-ip") },
      { ...good, [VISITOR_IP_HEADER]: ["198.51.100.7", "198.51.100.9"] },
    ];
    for (const headers of cases) expect(verifiedVisitorIp(fakeReq(headers))).toBeNull();
  });

  it("rejects signatures older or newer than five minutes", () => {
    expect(verifiedVisitorIp(fakeReq(signed("198.51.100.7", SECRET, now() - 301)))).toBeNull();
    expect(verifiedVisitorIp(fakeReq(signed("198.51.100.7", SECRET, now() + 301)))).toBeNull();
    expect(verifiedVisitorIp(fakeReq(signed("198.51.100.7", SECRET, now() - 290)))).toBe(
      "198.51.100.7",
    );
  });
});

describe("serverless proxy: many visitors arrive from one proxy address", () => {
  it("without the secret, every proxied visitor shares one budget (the old behavior)", async () => {
    Object.assign(env, { VISITOR_IP_SECRET: undefined });
    const app = limitedApp("ip");
    const result = await statuses(3, (i) =>
      request(app)
        .get("/ping")
        .set(viaProxy(signed(`198.51.100.${i + 1}`))),
    );
    expect(result).toEqual([200, 200, 429]);
  });

  it("with signed visitor IPs, each visitor has their own budget", async () => {
    const app = limitedApp("ip");
    const alice = () =>
      request(app)
        .get("/ping")
        .set(viaProxy(signed("198.51.100.1")));
    const bob = () =>
      request(app)
        .get("/ping")
        .set(viaProxy(signed("198.51.100.2")));

    expect(await statuses(3, alice)).toEqual([200, 200, 429]);
    expect((await bob()).status).toBe(200);
    const blocked = await alice();
    expect(blocked.body).toEqual({
      success: false,
      message: "Too many requests. Please try again later.",
      code: "RATE_LIMITED",
    });
  });

  it("IPv6 visitors are grouped by /56, so rotating addresses in one network does not help", async () => {
    const app = limitedApp("ip");
    const result = await statuses(3, (i) =>
      request(app)
        .get("/ping")
        .set(viaProxy(signed(`2001:db8:0:1::${i + 1}`))),
    );
    expect(result).toEqual([200, 200, 429]);
  });
});

describe("spoofed headers cannot open new budgets", () => {
  it("unsigned visitor-IP headers are ignored", async () => {
    const app = limitedApp("ip");
    const result = await statuses(3, (i) =>
      request(app)
        .get("/ping")
        .set(viaProxy({ [VISITOR_IP_HEADER]: `198.51.100.${i + 1}` })),
    );
    expect(result).toEqual([200, 200, 429]);
  });

  it("signatures made with another secret are ignored", async () => {
    const app = limitedApp("ip");
    const result = await statuses(3, (i) =>
      request(app)
        .get("/ping")
        .set(viaProxy(signed(`198.51.100.${i + 1}`, "attacker-guess-secret-0123456789-abcdef"))),
    );
    expect(result).toEqual([200, 200, 429]);
  });

  it("extra X-Forwarded-For entries added by the caller are ignored", async () => {
    const app = limitedApp("ip");
    const result = await statuses(3, (i) =>
      request(app)
        .get("/ping")
        .set("x-forwarded-for", `198.51.100.${i + 1}, ${PROXY_IP}`),
    );
    expect(result).toEqual([200, 200, 429]);
  });
});

describe("signed-in accounts are counted per account", () => {
  it("two accounts behind the same visitor IP have separate budgets", async () => {
    const app = limitedApp("account");
    const as = (user: string) => () =>
      request(app)
        .get("/ping")
        .set(viaProxy(signed("198.51.100.1")))
        .set("Cookie", accountCookie(user));

    expect(await statuses(3, as("user-a"))).toEqual([200, 200, 429]);
    expect(await statuses(2, as("user-b"))).toEqual([200, 200]);
  });

  it("made-up, forged and expired tokens fall back to the visitor's IP budget", async () => {
    const app = limitedApp("account");
    const forged = jwt.sign(
      { sub: "user-x", sid: "s", role: "customer", typ: "access" },
      "not-the-real-secret-0123456789-abcdefghij",
    );
    const expired = jwt.sign(
      { sub: "user-y", sid: "s", role: "customer", typ: "access", exp: now() - 60 },
      env.JWT_ACCESS_SECRET,
    );
    const tokens = [`made-up-${Math.random()}`, forged, expired];
    const result = await statuses(3, (i) =>
      request(app)
        .get("/ping")
        .set(viaProxy(signed("198.51.100.1")))
        .set("Cookie", `${ACCESS_COOKIE}=${tokens[i]}`),
    );
    expect(result).toEqual([200, 200, 429]);
  });

  it("credential endpoints count per visitor IP, even with different valid accounts", async () => {
    const app = limitedApp("ip", 2, true);
    const result = await statuses(3, (i) =>
      request(app)
        .post("/login")
        .set(viaProxy(signed("198.51.100.1")))
        .set("Cookie", accountCookie(`user-${i}`)),
    );
    expect(result).toEqual([401, 401, 429]);
  });
});
