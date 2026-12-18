import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { User } from "../../src/app/models";
import { configureDNS, env } from "../../src/config";

const TEST_DB = "greenbasket_integration_test";
const app = createApp();

const cookiesFrom = (res: request.Response) =>
  ((res.headers["set-cookie"] as unknown as string[] | undefined) ?? [])
    .map((line) => line.split(";")[0])
    .filter((pair) => !pair.endsWith("="))
    .join("; ");

describe("MongoDB Atlas integration", () => {
  beforeAll(async () => {
    configureDNS();
    await mongoose.connect(env.MONGODB_URI, { dbName: TEST_DB, serverSelectionTimeoutMS: 20_000 });
    await Promise.all(mongoose.modelNames().map((name) => mongoose.model(name).syncIndexes()));
  });

  afterAll(async () => {
    const db = mongoose.connection.db;
    if (mongoose.connection.readyState === 1 && db?.databaseName === TEST_DB) {
      // Least-privilege Atlas users (readWrite) may drop collections but not databases;
      // MongoDB removes the database once its last collection is gone.
      const collections = await db.listCollections({}, { nameOnly: true }).toArray();
      await Promise.all(collections.map(({ name }) => db.dropCollection(name)));
    }
    await mongoose.disconnect();
  });

  it("connects to the Atlas cluster using the isolated test database", async () => {
    expect(mongoose.connection.readyState).toBe(1);
    expect(mongoose.connection.db?.databaseName).toBe(TEST_DB);
    const ping = await mongoose.connection.db!.admin().ping();
    expect(ping.ok).toBe(1);
  });

  it("creates every model's indexes on Atlas", async () => {
    for (const name of mongoose.modelNames()) {
      const indexes = await mongoose.model(name).listIndexes();
      expect(indexes.length, name).toBeGreaterThan(1);
    }
    const sessionTtl = (await mongoose.model("Session").listIndexes()).find(
      (index) => index.key.expiresAt === 1,
    );
    expect(sessionTtl?.expireAfterSeconds).toBe(0);
  });

  it("runs the full auth lifecycle against Atlas", async () => {
    const email = `atlas.${Date.now()}@example.com`;
    const password = "Secret1pass";

    const register = await request(app)
      .post("/api/v1/auth/register")
      .send({ name: "Atlas Tester", email, password, role: "manager" });
    expect(register.status).toBe(201);

    const stored = await User.findOne({ email }).select("+password").lean();
    expect(stored?.password).toMatch(/^\$2[aby]\$/);

    const duplicate = await request(app)
      .post("/api/v1/auth/register")
      .send({ name: "Atlas Tester", email, password });
    expect(duplicate.status).toBe(409);

    const login = await request(app).post("/api/v1/auth/login").send({ email, password });
    expect(login.status).toBe(200);
    const cookie = cookiesFrom(login);

    expect((await request(app).get("/api/v1/auth/me").set("Cookie", cookie)).status).toBe(200);
    expect((await request(app).get("/api/v1/manager").set("Cookie", cookie)).status).toBe(200);
    expect((await request(app).get("/api/v1/admin").set("Cookie", cookie)).status).toBe(403);

    const refresh = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie);
    expect(refresh.status).toBe(200);
    const rotated = cookiesFrom(refresh);

    const logout = await request(app).post("/api/v1/auth/logout").set("Cookie", rotated);
    expect(logout.status).toBe(200);
    expect((await request(app).get("/api/v1/auth/me").set("Cookie", rotated)).status).toBe(401);
  });

  it("enforces the unique email index at the database level", async () => {
    const email = `unique.${Date.now()}@example.com`;
    await User.create({ name: "One", email, password: "Secret1pass" });
    await expect(
      User.create({ name: "Two", email, password: "Secret1pass" }),
    ).rejects.toMatchObject({
      code: 11000,
    });
  });
});
