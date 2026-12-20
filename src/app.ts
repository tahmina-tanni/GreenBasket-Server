import cookieParser from "cookie-parser";
import cors, { CorsOptions } from "cors";
import express, { Application } from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config";
// Register every model so Mongoose builds all indexes and populate() can resolve refs.
import "./app/models";
import { errorHandler } from "./app/middlewares/errorHandler";
import { notFound } from "./app/middlewares/notFound";
import { requireDatabase } from "./app/middlewares/requireDatabase";
import { apiRateLimiter } from "./app/middlewares/rateLimiter";
import { sanitizeInput } from "./app/middlewares/sanitizeInput";
import { stripeWebhookRouter } from "./app/modules/payment/stripe.route";
import { router } from "./app/routes";

const corsOptions: CorsOptions = {
  origin: (origin, callback) => {
    // Requests without an Origin header (server-to-server, the Next.js rewrite proxy,
    // payment gateway callbacks, curl) are not subject to CORS.
    if (!origin || env.CLIENT_URL.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(null, false);
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  maxAge: 600,
};

export const createApp = (): Application => {
  const app = express();

  if (env.TRUST_PROXY > 0) {
    // Needed for correct client IPs (rate limiting) and secure cookies behind a proxy.
    app.set("trust proxy", env.TRUST_PROXY);
  }

  app.use(helmet());
  app.use(cors(corsOptions));
  app.use(cookieParser());

  // Stripe verifies the exact bytes it sent, so this endpoint must be mounted before
  // express.json()/sanitizeInput. It answers requests itself and never reaches the main router.
  app.use("/api/v1/payments/stripe/webhook", apiRateLimiter, requireDatabase, stripeWebhookRouter);

  app.use(express.json({ limit: "100kb" }));
  app.use(express.urlencoded({ extended: true, limit: "100kb" }));
  app.use(sanitizeInput);

  if (env.NODE_ENV !== "test") {
    // Method, path, status and timing only; no bodies, cookies or auth headers.
    app.use(morgan(env.NODE_ENV === "production" ? "tiny" : "dev"));
  }

  app.get("/", (_req, res) => {
    res.status(200).json({
      success: true,
      message: "Welcome to GreenBasket API",
      data: {
        service: "greenbasket-server",
        version: "v1",
        docs: "/api/v1/health",
      },
    });
  });

  app.use("/api/v1", apiRateLimiter, router);

  app.use(notFound);
  app.use(errorHandler);

  return app;
};
