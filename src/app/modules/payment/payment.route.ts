import { Router } from "express";
import { validateRequest } from "../../middlewares/validateRequest";
import * as paymentController from "./payment.controller";
import { gatewayCallbackSchema, transactionParamSchema } from "./payment.validation";

/** Gateway callbacks are public: they are authenticated by server-side gateway validation. */
export const paymentRouter = Router();
paymentRouter.get("/options", paymentController.options);

paymentRouter.post(
  "/success",
  validateRequest({ body: gatewayCallbackSchema }),
  paymentController.success,
);
paymentRouter.post(
  "/fail",
  validateRequest({ body: gatewayCallbackSchema }),
  paymentController.fail,
);
paymentRouter.post(
  "/cancel",
  validateRequest({ body: gatewayCallbackSchema }),
  paymentController.cancel,
);
paymentRouter.post("/ipn", validateRequest({ body: gatewayCallbackSchema }), paymentController.ipn);

/** Browser redirects from SSLCommerz use GET with the same fields as query parameters. */
paymentRouter.get("/success", paymentController.browserSuccess);
paymentRouter.get("/fail", paymentController.browserFail);
paymentRouter.get("/cancel", paymentController.browserCancel);

/** Mounted at /api/v1/customer/payments; requires a customer session. */
export const customerPaymentRouter = Router();
customerPaymentRouter.get(
  "/:transactionId",
  validateRequest({ params: transactionParamSchema }),
  paymentController.myPayment,
);
