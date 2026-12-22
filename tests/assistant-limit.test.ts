import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "../src/config";

const saved = { AI_RATE_LIMIT_MAX: env.AI_RATE_LIMIT_MAX, GEMINI_API_KEY: env.GEMINI_API_KEY };

beforeAll(() => {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"reply":"Hi","productRefs":[]}' }] } }],
        }),
      ),
    ),
  );
});
afterAll(() => {
  Object.assign(env, saved);
  vi.unstubAllGlobals();
});

describe("Assistant usage limit", () => {
  it("is counted per customer and does not count rejected messages", async () => {
    // The limiter reads its limit when the routes are built, so the app loads only now.
    Object.assign(env, { AI_RATE_LIMIT_MAX: 2, GEMINI_API_KEY: "test-gemini-key-value" });
    const { api, createUserAndLogin } = await import("./helpers");
    const { asUser } = await import("./catalog-helpers");

    const first = await createUserAndLogin("customer");
    const second = await createUserAndLogin("customer");
    const ask = (cookies: Record<string, string>, message: string) =>
      api().post("/api/v1/customer/assistant/chat").set(asUser(cookies)).send({ message });

    expect((await ask(first.cookies, "")).status).toBe(400);
    expect((await ask(first.cookies, "Hi")).body.data.remainingMessages).toBe(1);
    expect((await ask(first.cookies, "Hi")).body.data.remainingMessages).toBe(0);
    const blocked = await ask(first.cookies, "Hi");
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe("RATE_LIMITED");
    expect(blocked.headers["retry-after"]).toBeDefined();

    expect((await ask(second.cookies, "Hi")).status).toBe(200);
  });
});
