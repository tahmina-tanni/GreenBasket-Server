import { defineConfig } from "vitest/config";

/**
 * Integration tests against the real MongoDB Atlas cluster from .env (MONGODB_URI, DNS_SERVERS).
 * They use a separate database (greenbasket_integration_test) that is dropped afterwards.
 * Run with: npm run test:atlas
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/atlas/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    env: {
      NODE_ENV: "test",
      COOKIE_SECURE: "false",
      COOKIE_SAME_SITE: "lax",
      COOKIE_DOMAIN: "",
      BCRYPT_SALT_ROUNDS: "4",
      API_RATE_LIMIT_MAX: "100000",
      AUTH_RATE_LIMIT_MAX: "100000",
    },
  },
});
