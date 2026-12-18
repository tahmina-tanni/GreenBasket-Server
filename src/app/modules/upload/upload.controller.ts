import { Request, Response } from "express";
import { AppError } from "../../errors/AppError";
import { requireUser } from "../../middlewares/auth";
import { sendResponse } from "../../utils/sendResponse";
import { findActiveManagerStore } from "../store/store.service";
import { detectImageType, uploadProductImage } from "./upload.service";

export const uploadImage = async (req: Request, res: Response) => {
  const user = requireUser(req);
  // Managers upload product photos for their own store, so they need an active store.
  if (user.role === "manager") {
    await findActiveManagerStore(user.id);
  }

  const file = req.file;
  if (!file || file.size === 0) {
    throw AppError.badRequest("Choose an image file to upload", [
      { path: "image", message: "An image file is required" },
    ]);
  }

  // The declared type passed multer's filter; the actual bytes must agree.
  const detected = detectImageType(file.buffer);
  if (!detected) {
    throw AppError.badRequest("The file is not a valid JPG, PNG, WEBP or AVIF image", [
      { path: "image", message: "Unsupported or corrupted image" },
    ]);
  }

  const image = await uploadProductImage(file.buffer);
  sendResponse(res, { statusCode: 201, message: "Image uploaded successfully", data: { image } });
};
