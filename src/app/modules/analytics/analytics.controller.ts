import { Request, Response } from "express";
import { requireUser } from "../../middlewares/auth";
import { sendResponse } from "../../utils/sendResponse";
import * as analyticsService from "./analytics.service";
import type { AdminOrdersQuery, AdminTransactionsQuery } from "./analytics.validation";

export const adminOverview = async (_req: Request, res: Response) => {
  const overview = await analyticsService.getAdminOverview();
  sendResponse(res, { message: "Overview retrieved successfully", data: { overview } });
};

export const managerOverview = async (req: Request, res: Response) => {
  const overview = await analyticsService.getManagerOverview(requireUser(req).id);
  sendResponse(res, { message: "Store overview retrieved successfully", data: { overview } });
};

export const customerOverview = async (req: Request, res: Response) => {
  const overview = await analyticsService.getCustomerOverview(requireUser(req).id);
  sendResponse(res, { message: "Overview retrieved successfully", data: { overview } });
};

export const adminListOrders = async (req: Request, res: Response) => {
  const { orders, meta } = await analyticsService.listOrdersForAdmin(
    req.validated?.query as AdminOrdersQuery,
  );
  sendResponse(res, { message: "Orders retrieved successfully", data: { orders }, meta });
};

export const adminListTransactions = async (req: Request, res: Response) => {
  const { transactions, meta } = await analyticsService.listTransactionsForAdmin(
    req.validated?.query as AdminTransactionsQuery,
  );
  sendResponse(res, {
    message: "Transactions retrieved successfully",
    data: { transactions },
    meta,
  });
};
