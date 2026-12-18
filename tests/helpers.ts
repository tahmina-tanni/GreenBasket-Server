import request, { Response } from "supertest";
import { createApp } from "../src/app";
import { User } from "../src/app/models";
import { UserRole } from "../src/app/modules/user/user.constant";

export const app = createApp();
export const api = () => request(app);

export const VALID_PASSWORD = "Secret1pass";

let counter = 0;
export const uniqueEmail = (prefix = "user") => `${prefix}.${Date.now()}.${++counter}@example.com`;

type RegisterPayload = { name: string; email: string; password: string } & Record<string, unknown>;

export const registerPayload = (overrides: Record<string, unknown> = {}): RegisterPayload => ({
  name: "Test User",
  email: uniqueEmail(),
  password: VALID_PASSWORD,
  ...overrides,
});

/** Returns the raw Set-Cookie header lines. */
export const setCookieHeaders = (res: Response): string[] => {
  const header = res.headers["set-cookie"] as unknown;
  if (!header) return [];
  return Array.isArray(header) ? (header as string[]) : [String(header)];
};

/** Returns `name=value` pairs that can be sent back in a Cookie header (cleared cookies excluded). */
export const cookiesFrom = (res: Response): Record<string, string> => {
  const cookies: Record<string, string> = {};
  for (const line of setCookieHeaders(res)) {
    const [pair] = line.split(";");
    const index = pair.indexOf("=");
    const name = pair.slice(0, index).trim();
    const value = pair.slice(index + 1).trim();
    if (value) cookies[name] = value;
  }
  return cookies;
};

export const cookieHeader = (cookies: Record<string, string>) =>
  Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");

/** Registers a user via the API and signs them in. Returns the session cookies. */
export const signUpAndLogin = async (overrides: Record<string, unknown> = {}) => {
  const payload = registerPayload(overrides);
  const registered = await api().post("/api/v1/auth/register").send(payload);
  if (registered.status !== 201) {
    throw new Error(`Register failed: ${registered.status} ${JSON.stringify(registered.body)}`);
  }
  const login = await api()
    .post("/api/v1/auth/login")
    .send({ email: payload.email, password: payload.password });
  if (login.status !== 200) {
    throw new Error(`Login failed: ${login.status}`);
  }
  return { payload, cookies: cookiesFrom(login), user: login.body.data.user as { id: string } };
};

/** Creates a user of any role (including admin) directly in the database, then signs in. */
export const createUserAndLogin = async (role: UserRole) => {
  const email = uniqueEmail(role);
  await User.create({ name: `${role} user`, email, password: VALID_PASSWORD, role });
  const login = await api().post("/api/v1/auth/login").send({ email, password: VALID_PASSWORD });
  return { email, cookies: cookiesFrom(login), user: login.body.data.user as { id: string } };
};
