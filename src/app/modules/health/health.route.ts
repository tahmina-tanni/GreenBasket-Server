import { Router } from "express";
import { getDBStatus } from "../../../config";

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "GreenBasket API is running",
    data: {
      service: "greenbasket-server",
      status: "ok",
      db: getDBStatus(),
      timestamp: new Date().toISOString(),
    },
  });
});
