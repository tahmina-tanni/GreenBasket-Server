import { Request, Response } from "express";
import { requireUser } from "../../middlewares/auth";
import { sendResponse } from "../../utils/sendResponse";
import * as userService from "./user.service";

export const getMyProfile = async (req: Request, res: Response) => {
  const user = await userService.getUserById(requireUser(req).id);
  sendResponse(res, { message: "Profile retrieved", data: { user } });
};

export const updateMyProfile = async (req: Request, res: Response) => {
  const user = await userService.updateOwnProfile(requireUser(req).id, req.body);
  sendResponse(res, { message: "Profile updated", data: { user } });
};
