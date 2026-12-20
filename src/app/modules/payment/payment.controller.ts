import { Request, Response } from "express";
import { requireUser } from "../../middlewares/auth";
import { sendResponse } from "../../utils/sendResponse";
import { env } from "../../../config";
import * as paymentService from "./payment.service";
import { isStripeConfigured } from "./stripe.config";
import type { GatewayCallbackPayload } from "./payment.validation";

const callbackBody = (req: Request) => req.body as GatewayCallbackPayload;
const params = (req: Request) => req.validated?.params as { transactionId: string };

/** Only booleans are returned: no keys, URLs, or gateway configuration values are exposed. */
export const options = (_req: Request, res: Response) => {
  sendResponse(res, {
    message: "Payment options retrieved successfully",
    data: {
      methods: {
        cod: true,
        sslcommerz: Boolean(env.SSLCOMMERZ_STORE_ID && env.SSLCOMMERZ_STORE_PASSWORD),
        stripe: isStripeConfigured(),
      },
    },
  });
};

export const success = async (req: Request, res: Response) => {
  const result = await paymentService.markPaidFromGateway(callbackBody(req));
  const verified = "verified" in result && result.verified === true;
  const status = verified ? 200 : 400;
  sendResponse(res, {
    statusCode: status,
    message: verified ? "Payment verified successfully" : "Payment verification did not succeed",
    data: {
      verified,
      alreadyProcessed: Boolean("alreadyProcessed" in result && result.alreadyProcessed),
      orderStatus: result.order.orderStatus,
      paymentStatus: result.order.paymentStatus,
      orderNumber: result.order.orderNumber,
      transactionId: result.payment.transactionId,
      reason: "reason" in result ? (result.reason ?? null) : null,
    },
  });
};

export const fail = async (req: Request, res: Response) => {
  const result = await paymentService.markFailedFromGateway(callbackBody(req));
  sendResponse(res, {
    message: "Payment failure recorded",
    data: {
      orderNumber: result.order.orderNumber,
      transactionId: result.payment.transactionId,
      paymentStatus: result.payment.status,
      orderStatus: result.order.orderStatus,
      alreadyProcessed: Boolean("alreadyProcessed" in result && result.alreadyProcessed),
    },
  });
};

export const cancel = async (req: Request, res: Response) => {
  const result = await paymentService.markCancelledFromGateway(callbackBody(req));
  sendResponse(res, {
    message: "Payment cancellation recorded",
    data: {
      orderNumber: result.order.orderNumber,
      transactionId: result.payment.transactionId,
      paymentStatus: result.payment.status,
      orderStatus: result.order.orderStatus,
      alreadyProcessed: Boolean("alreadyProcessed" in result && result.alreadyProcessed),
    },
  });
};

export const ipn = async (req: Request, res: Response) => {
  const body = callbackBody(req);
  const status = String(body.status || "").toUpperCase();
  if (["VALID", "VALIDATED"].includes(status) && body.tran_id && body.val_id) {
    await paymentService.markPaidFromGateway(body);
  } else if (status === "FAILED" && body.tran_id) {
    await paymentService.markFailedFromGateway(body);
  } else if (status === "CANCELLED" && body.tran_id) {
    await paymentService.markCancelledFromGateway(body);
  }
  sendResponse(res, { message: "IPN acknowledged" });
};

const browserRedirect = (res: Response, path: string, payload: Record<string, unknown>) => {
  const base =
    (Array.isArray(env.CLIENT_URL) ? env.CLIENT_URL[0] : env.CLIENT_URL) || "http://localhost:3000";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(payload)) {
    if (value !== undefined && value !== null) params.set(key, String(value));
  }
  res.redirect(302, `${base}${path}?${params.toString()}`);
};

export const browserSuccess = async (req: Request, res: Response) => {
  try {
    const result = await paymentService.markPaidFromGateway(
      req.query as unknown as GatewayCallbackPayload,
    );
    browserRedirect(res, "/payment/result", {
      status: "verified" in result && result.verified ? "success" : "failed",
      tran_id: result.payment.transactionId,
      order: result.order.orderNumber,
    });
  } catch {
    browserRedirect(res, "/payment/result", { status: "failed", error: "verification_error" });
  }
};

export const browserFail = async (req: Request, res: Response) => {
  try {
    const result = await paymentService.markFailedFromGateway(
      req.query as unknown as GatewayCallbackPayload,
    );
    browserRedirect(res, "/payment/result", {
      status: "failed",
      tran_id: result.payment.transactionId,
      order: result.order.orderNumber,
    });
  } catch {
    browserRedirect(res, "/payment/result", { status: "failed", error: "invalid_callback" });
  }
};

export const browserCancel = async (req: Request, res: Response) => {
  try {
    const result = await paymentService.markCancelledFromGateway(
      req.query as unknown as GatewayCallbackPayload,
    );
    browserRedirect(res, "/payment/result", {
      status: "cancelled",
      tran_id: result.payment.transactionId,
      order: result.order.orderNumber,
    });
  } catch {
    browserRedirect(res, "/payment/result", { status: "cancelled", error: "invalid_callback" });
  }
};

export const myPayment = async (req: Request, res: Response) => {
  const result = await paymentService.getPaymentByTransactionForClient(
    params(req).transactionId,
    requireUser(req).id,
  );
  sendResponse(res, {
    message: "Payment retrieved successfully",
    data: {
      payment: {
        id: String(result.payment._id),
        transactionId: result.payment.transactionId,
        status: result.payment.status,
        amount: result.payment.amount,
        orderNumber: result.payment.orderNumber,
        failureReason: result.payment.failureReason ?? null,
        paidAt: result.payment.paidAt ?? null,
        refundStatus: result.payment.refundStatus ?? null,
      },
      order: {
        id: String(result.order._id),
        orderNumber: result.order.orderNumber,
        orderStatus: result.order.orderStatus,
        paymentStatus: result.order.paymentStatus,
        total: result.order.total,
        paidAt: result.order.paidAt ?? null,
      },
    },
  });
};
