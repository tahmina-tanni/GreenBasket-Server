import express, { Router } from "express";
import { AppError } from "../../errors/AppError";
import { sendResponse } from "../../utils/sendResponse";
import * as stripeService from "./stripe.service";

/**
 * Public Stripe webhook. Mounted before the app's JSON parser so constructEvent() receives
 * the exact raw bytes Stripe signed. Signature verification replaces session authentication.
 */
export const stripeWebhookRouter = Router();

stripeWebhookRouter.post(
  "/",
  express.raw({ type: "application/json", limit: "256kb" }),
  async (req, res) => {
    const signature = req.headers["stripe-signature"];
    if (typeof signature !== "string" || !signature.trim()) {
      throw AppError.badRequest("Missing Stripe-Signature header");
    }
    if (!Buffer.isBuffer(req.body)) {
      throw AppError.badRequest("Stripe webhook requires a raw JSON body");
    }

    const event = stripeService.verifyStripeWebhookEvent(req.body, signature);
    const result = await stripeService.processStripeWebhookEvent(event);
    sendResponse(res, {
      message: result.status === "ignored" ? "Stripe event ignored" : "Stripe event processed",
      data: result,
    });
  },
);
