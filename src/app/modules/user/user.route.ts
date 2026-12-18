import { Router } from "express";
import { authenticate } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import * as userController from "./user.controller";
import { updateProfileSchema } from "./user.validation";

export const userRouter = Router();

userRouter.use(authenticate);

userRouter.get("/me", userController.getMyProfile);
userRouter.patch(
  "/me",
  validateRequest({ body: updateProfileSchema }),
  userController.updateMyProfile,
);
