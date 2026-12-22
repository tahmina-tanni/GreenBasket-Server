import { NextFunction, Request, Response, Router } from "express";
import multer from "multer";
import { z } from "zod";
import { env } from "../../../config";
import { AppError } from "../../errors/AppError";
import { authenticate, authorize } from "../../middlewares/auth";
import { buildRateLimiter } from "../../middlewares/rateLimiter";
import { validateRequest } from "../../middlewares/validateRequest";
import * as uploadController from "./upload.controller";
import { ALLOWED_IMAGE_TYPES, MAX_IMAGE_BYTES, isCloudinaryConfigured } from "./upload.service";

const MAX_MB = MAX_IMAGE_BYTES / (1024 * 1024);

/** Files are kept in memory (never written to disk) and streamed straight to Cloudinary. */
const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 0, parts: 2 },
  fileFilter: (_req, file, done) => {
    if ((ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.mimetype)) {
      done(null, true);
    } else {
      done(
        AppError.badRequest("Only JPG, PNG, WEBP or AVIF images can be uploaded", [
          { path: "image", message: "Unsupported file type" },
        ]),
      );
    }
  },
});

const parseSingleImage = (req: Request, res: Response, next: NextFunction) => {
  parser.single("image")(req, res, (error: unknown) => {
    if (!error) return next();
    if (error instanceof AppError) return next(error);
    if (error instanceof multer.MulterError) {
      const message =
        error.code === "LIMIT_FILE_SIZE"
          ? `Images must be ${MAX_MB} MB or smaller`
          : "Send exactly one image in the 'image' field";
      return next(AppError.badRequest(message, [{ path: "image", message }]));
    }
    return next(error);
  });
};

/** Refuse before reading the upload when the integration is not configured. */
const requireCloudinary = (_req: Request, _res: Response, next: NextFunction) => {
  if (!isCloudinaryConfigured()) {
    throw new AppError(
      503,
      "Image upload is not available right now: Cloudinary is not configured on the server.",
      "UPLOADS_NOT_CONFIGURED",
    );
  }
  next();
};

const uploadRateLimiter = buildRateLimiter({
  limit: env.NODE_ENV === "test" ? 10_000 : 30,
  windowMs: 15 * 60 * 1000,
  message: "Too many uploads. Please wait a few minutes and try again.",
});

/** /api/v1/uploads: authenticated Admin / Store Manager image uploads. */
export const uploadRouter = Router();
uploadRouter.post(
  "/image",
  authenticate,
  authorize("admin", "manager"),
  uploadRateLimiter,
  requireCloudinary,
  parseSingleImage,
  uploadController.uploadImage,
);

const discardImageSchema = z
  .object({ url: z.url({ protocol: /^https$/, message: "Must be a valid https URL" }).max(2048) })
  .strict();

/** Removes an upload that was never saved to a product, category or store. */
uploadRouter.post(
  "/discard",
  authenticate,
  authorize("admin", "manager"),
  uploadRateLimiter,
  requireCloudinary,
  validateRequest({ body: discardImageSchema }),
  uploadController.discardUploadedImage,
);
