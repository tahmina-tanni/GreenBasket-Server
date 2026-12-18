import { Router } from "express";
import { getDBStatus } from "../../../config";

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.status(200).json({
    success: true,
    message: "GreenBasket API is running",
    data: {
      service: "greenbasket-server",
      version: "v1",
      status: "ok",
      db: getDBStatus(),
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
  });
});
