import cookieParser from "cookie-parser";
import cors from "cors";
import express, { Application } from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config";
import { errorHandler } from "./app/middlewares/errorHandler";
import { notFound } from "./app/middlewares/notFound";
import { router } from "./app/routes";

export const createApp = (): Application => {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.CLIENT_URL,
      credentials: true,
    }),
  );
  app.use(cookieParser());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  if (env.NODE_ENV !== "test") {
    app.use(morgan("dev"));
  }

  app.get("/", (_req, res) => {
    res.status(200).json({
      success: true,
      message: "Welcome to GreenBasket API",
      data: {
        service: "greenbasket-server",
        docs: "/api/v1/health",
      },
    });
  });

  app.use("/api/v1", router);

  app.use(notFound);
  app.use(errorHandler);

  return app;
};
