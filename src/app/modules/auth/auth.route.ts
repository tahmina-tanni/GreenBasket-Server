import { Router } from "express";
import { authenticate } from "../../middlewares/auth";
import { authRateLimiter } from "../../middlewares/rateLimiter";
import { validateRequest } from "../../middlewares/validateRequest";
import * as authController from "./auth.controller";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  googleLoginSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
} from "./auth.validation";

export const authRouter = Router();

authRouter.post(
  "/register",
  authRateLimiter,
  validateRequest({ body: registerSchema }),
  authController.register,
);
authRouter.post(
  "/login",
  authRateLimiter,
  validateRequest({ body: loginSchema }),
  authController.login,
);
authRouter.post(
  "/google",
  authRateLimiter,
  validateRequest({ body: googleLoginSchema }),
  authController.googleLogin,
);
authRouter.post("/refresh", authController.refresh);
authRouter.post("/logout", authController.logout);
authRouter.post("/logout-all", authenticate, authController.logoutAll);
authRouter.get("/me", authenticate, authController.me);
authRouter.post(
  "/forgot-password",
  authRateLimiter,
  validateRequest({ body: forgotPasswordSchema }),
  authController.forgotPassword,
);
authRouter.post(
  "/reset-password",
  authRateLimiter,
  validateRequest({ body: resetPasswordSchema }),
  authController.resetPassword,
);
authRouter.patch(
  "/change-password",
  authenticate,
  authRateLimiter,
  validateRequest({ body: changePasswordSchema }),
  authController.changePassword,
);
