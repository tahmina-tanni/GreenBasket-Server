import { Request, Response } from "express";
import { AppError } from "../../errors/AppError";
import { requireUser } from "../../middlewares/auth";
import { sendResponse } from "../../utils/sendResponse";
import { findActiveManagerStore } from "../store/store.service";
import { PLATFORM_FOLDER, storeFolder } from "./image.asset";
import { detectImageType, discardImage, uploadImageBuffer } from "./upload.service";

/** The caller's own store id, or null for administrators. Never taken from the request. */
const callerStoreId = async (req: Request): Promise<string | null> => {
  const user = requireUser(req);
  if (user.role !== "manager") return null;
  return String((await findActiveManagerStore(user.id))._id);
};

export const uploadImage = async (req: Request, res: Response) => {
  // Managers upload photos for their own store, so they need an active store.
  const storeId = await callerStoreId(req);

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

  const image = await uploadImageBuffer(
    file.buffer,
    storeId ? storeFolder(storeId) : PLATFORM_FOLDER,
  );
  sendResponse(res, { statusCode: 201, message: "Image uploaded successfully", data: { image } });
};

export const discardUploadedImage = async (req: Request, res: Response) => {
  const { url } = req.body as { url: string };
  await discardImage(url, await callerStoreId(req));
  sendResponse(res, { message: "Image deleted successfully" });
};
