import { NextFunction, Request, Response, Router } from "express";
import type { RateLimitInfo } from "express-rate-limit";
import { env } from "../../../config";
import { AppError } from "../../errors/AppError";
import { buildRateLimiter } from "../../middlewares/rateLimiter";
import { validateRequest } from "../../middlewares/validateRequest";
import { sendResponse } from "../../utils/sendResponse";
import * as assistantService from "./assistant.service";
import { ChatInput, MAX_MESSAGE_LENGTH, chatSchema } from "./assistant.validation";
import { isAssistantConfigured } from "./gemini.client";

const requireAssistant = (_req: Request, _res: Response, next: NextFunction) => {
  if (!isAssistantConfigured()) {
    throw new AppError(
      503,
      "The grocery assistant is not available right now: it is not configured on the server.",
      "ASSISTANT_NOT_CONFIGURED",
    );
  }
  next();
};

/** Every answer costs a paid or quota-limited API call, so the limit is per customer. */
const chatLimiter = buildRateLimiter({
  limit: env.AI_RATE_LIMIT_MAX,
  message: "You have reached the assistant's message limit. Please try again in a few minutes.",
  perUser: true,
});

const getStatus = (_req: Request, res: Response) => {
  sendResponse(res, {
    message: "Assistant status retrieved successfully",
    data: {
      available: isAssistantConfigured(),
      maxMessageLength: MAX_MESSAGE_LENGTH,
      messageLimit: env.AI_RATE_LIMIT_MAX,
      windowMinutes: env.API_RATE_LIMIT_WINDOW_MINUTES,
    },
  });
};

const postChat = async (req: Request, res: Response) => {
  const answer = await assistantService.chat(req.body as ChatInput);
  const { rateLimit } = req as Request & { rateLimit?: RateLimitInfo };
  sendResponse(res, {
    message: "Assistant replied successfully",
    data: { ...answer, remainingMessages: rateLimit?.remaining ?? null },
  });
};

/** Mounted at /api/v1/customer/assistant; the customer router requires a customer session. */
export const customerAssistantRouter = Router();
customerAssistantRouter.get("/status", getStatus);
customerAssistantRouter.post(
  "/chat",
  requireAssistant,
  validateRequest({ body: chatSchema }),
  chatLimiter,
  postChat,
);
