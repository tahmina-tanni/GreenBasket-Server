import { Request, Response, Router } from "express";
import { requireUser } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { IdParam, idParamSchema } from "../../utils/query";
import { sendResponse } from "../../utils/sendResponse";
import * as managerOrderService from "./order.manager.service";
import {
  managerOrdersQuerySchema,
  updateOrderStatusSchema,
  type ManagerOrdersQuery,
  type UpdateOrderStatusInput,
} from "./order.validation";

/** Mounted on the manager router; always limited to the caller's own assigned store. */
export const managerOrderRouter = Router();

const orderId = (req: Request) => (req.validated?.params as IdParam).id;

managerOrderRouter.get(
  "/",
  validateRequest({ query: managerOrdersQuerySchema }),
  async (req: Request, res: Response) => {
    const { orders, meta } = await managerOrderService.listStoreOrders(
      requireUser(req).id,
      req.validated?.query as ManagerOrdersQuery,
    );
    sendResponse(res, { message: "Orders retrieved successfully", data: { orders }, meta });
  },
);

managerOrderRouter.get(
  "/:id",
  validateRequest({ params: idParamSchema }),
  async (req: Request, res: Response) => {
    const data = await managerOrderService.getStoreOrder(requireUser(req).id, orderId(req));
    sendResponse(res, { message: "Order retrieved successfully", data });
  },
);

managerOrderRouter.patch(
  "/:id/status",
  validateRequest({ params: idParamSchema, body: updateOrderStatusSchema }),
  async (req: Request, res: Response) => {
    const data = await managerOrderService.updateStoreOrderStatus(
      requireUser(req).id,
      orderId(req),
      req.body as UpdateOrderStatusInput,
    );
    sendResponse(res, { message: "Order status updated successfully", data });
  },
);

managerOrderRouter.post(
  "/:id/collect-payment",
  validateRequest({ params: idParamSchema }),
  async (req: Request, res: Response) => {
    const data = await managerOrderService.collectCodPayment(requireUser(req).id, orderId(req));
    sendResponse(res, { message: "Cash payment recorded successfully", data });
  },
);
