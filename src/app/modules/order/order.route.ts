import { Request, Response, Router } from "express";
import { validateRequest } from "../../middlewares/validateRequest";
import { requireUser } from "../../middlewares/auth";
import { sendResponse } from "../../utils/sendResponse";
import * as orderService from "./order.service";
import {
  checkoutSchema,
  listOrdersQuerySchema,
  orderIdParamSchema,
  type CheckoutInput,
} from "./order.validation";

/** Mounted at /api/v1/customer/orders (customer-authenticated). */
export const customerOrderRouter = Router();

customerOrderRouter.post(
  "/checkout",
  validateRequest({ body: checkoutSchema }),
  async (req: Request, res: Response) => {
    const user = requireUser(req);
    const result = await orderService.checkout(user.id, req.body as CheckoutInput, {
      customerEmail: user.email,
    });
    sendResponse(res, { statusCode: 201, message: "Order placed successfully", data: result });
  },
);

customerOrderRouter.get(
  "/",
  validateRequest({ query: listOrdersQuerySchema }),
  async (req: Request, res: Response) => {
    const query = req.validated?.query as { page: number; limit: number };
    const result = await orderService.listMyOrders(requireUser(req).id, query);
    sendResponse(res, {
      message: "Orders retrieved successfully",
      data: { orders: result.orders },
      meta: result.meta,
    });
  },
);

customerOrderRouter.get(
  "/:id",
  validateRequest({ params: orderIdParamSchema }),
  async (req: Request, res: Response) => {
    const id = (req.validated?.params as { id: string }).id;
    const result = await orderService.getMyOrder(requireUser(req).id, id);
    sendResponse(res, { message: "Order retrieved successfully", data: result });
  },
);

customerOrderRouter.post(
  "/:id/cancel",
  validateRequest({ params: orderIdParamSchema }),
  async (req: Request, res: Response) => {
    const id = (req.validated?.params as { id: string }).id;
    const result = await orderService.cancelMyOrder(requireUser(req).id, id);
    sendResponse(res, { message: "Order cancelled successfully", data: result });
  },
);
