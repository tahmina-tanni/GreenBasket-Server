import { defineConfig } from "vitest/config";

/**
 * Unit + integration tests against an in-memory MongoDB (see tests/setup.ts).
 * Values here take precedence over .env because dotenv never overrides set variables.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/atlas/**", "node_modules/**", "dist/**"],
    setupFiles: ["tests/setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: {
      NODE_ENV: "test",
      CLIENT_URL: "http://localhost:3000,http://127.0.0.1:3000",
      MONGODB_URI: "mongodb://in-memory-server-is-used-in-tests",
      DNS_SERVERS: "",
      TRUST_PROXY: "0",
      JWT_ACCESS_SECRET: "test-access-secret-0123456789-abcdefghijklmnop",
      JWT_REFRESH_SECRET: "test-refresh-secret-0123456789-abcdefghijklmnop",
      JWT_ACCESS_EXPIRES_IN: "15m",
      JWT_REFRESH_EXPIRES_IN: "7d",
      COOKIE_SECURE: "false",
      COOKIE_SAME_SITE: "lax",
      COOKIE_DOMAIN: "",
      BCRYPT_SALT_ROUNDS: "4",
      API_RATE_LIMIT_MAX: "100000",
      AUTH_RATE_LIMIT_MAX: "100000",
      GOOGLE_CLIENT_ID: "test-client-id.apps.googleusercontent.com",
      SMTP_HOST: "",
      SMTP_USER: "",
      SMTP_PASS: "",
      MAIL_FROM: "",
      // Uploads are "not configured" unless a test file opts in (see tests/uploads-cloudinary.test.ts).
      CLOUDINARY_CLOUD_NAME: "",
      CLOUDINARY_API_KEY: "",
      CLOUDINARY_API_SECRET: "",
      SSLCOMMERZ_STORE_ID: "sandbox-store-id",
      SSLCOMMERZ_STORE_PASSWORD: "sandbox-store-password",
      SSLCOMMERZ_IS_LIVE: "false",
      SSLCOMMERZ_SUCCESS_URL: "http://localhost:3000/payment/success",
      SSLCOMMERZ_FAIL_URL: "http://localhost:3000/payment/fail",
      SSLCOMMERZ_CANCEL_URL: "http://localhost:3000/payment/cancel",
      SSLCOMMERZ_IPN_URL: "http://localhost:5000/api/v1/payments/sslcommerz/ipn",
      // Test-mode placeholders only; all Stripe API calls are mocked in tests.
      STRIPE_SECRET_KEY: "sk_test_only_0123456789abcdef",
      STRIPE_WEBHOOK_SECRET: "whsec_test_only_signing_secret",
      STRIPE_CURRENCY: "BDT",
      // The assistant is "not configured" unless a test file opts in; Gemini is always mocked.
      GEMINI_API_KEY: "",
      GEMINI_MODEL: "gemini-test-model",
      AI_RATE_LIMIT_MAX: "100000",
    },
  },
});
