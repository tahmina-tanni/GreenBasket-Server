import { v2 as cloudinary } from "cloudinary";
import { env } from "../../../config";
import { AppError } from "../../errors/AppError";
import { Category } from "../category/category.model";
import { Order } from "../order/order.model";
import { Product } from "../product/product.model";
import { Store } from "../store/store.model";
import { describeCloudinaryError } from "./cloudinaryError";
import { imageOwner, ownedPublicId } from "./image.asset";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 60_000;

export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"] as const;
export type AllowedImageType = (typeof ALLOWED_IMAGE_TYPES)[number];

/** Credentials are read from the server environment only and never sent to the client. */
export const isCloudinaryConfigured = () =>
  Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);

let sdkConfigured = false;

const ensureConfigured = () => {
  if (!isCloudinaryConfigured()) {
    throw AppError.serviceUnavailable(
      "Image upload is not available right now: Cloudinary is not configured on the server.",
    );
  }
  if (!sdkConfigured) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    sdkConfigured = true;
  }
};

/**
 * Identifies the image format from the file's leading bytes ("magic numbers"). The
 * browser-declared MIME type and file name are not trusted.
 */
export const detectImageType = (buffer: Buffer): AllowedImageType | null => {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("ascii");
    if (brand === "avif" || brand === "avis") return "image/avif";
  }
  return null;
};

export interface UploadedImage {
  url: string;
  publicId: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
}

/** Uploads a validated image. `folder` always comes from the server (see image.asset.ts). */
export const uploadImageBuffer = (buffer: Buffer, folder: string): Promise<UploadedImage> => {
  ensureConfigured();

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: "image",
        unique_filename: true,
        overwrite: false,
        timeout: UPLOAD_TIMEOUT_MS,
        allowed_formats: ["jpg", "png", "webp", "avif"],
        // Stored at most 1200px on the long side; delivered in the best format for the browser.
        transformation: [{ width: 1200, height: 1200, crop: "limit" }],
      },
      (error, result) => {
        if (error || !result) {
          // The client gets a generic message. The log gets Cloudinary's status and reason,
          // with keys, secrets, the cloud name, signatures and URLs removed.
          const failure = error
            ? describeCloudinaryError(error, [
                env.CLOUDINARY_API_SECRET,
                env.CLOUDINARY_API_KEY,
                env.CLOUDINARY_CLOUD_NAME,
              ])
            : null;
          console.error(
            failure
              ? `[upload] Cloudinary upload failed: ${failure.httpCode ?? "no status"} ${failure.name}: ${failure.message}`
              : "[upload] Cloudinary upload failed: no result",
          );
          reject(new AppError(502, "Image upload failed. Please try again.", "UPLOAD_FAILED"));
          return;
        }
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
          width: result.width,
          height: result.height,
          format: result.format,
          bytes: result.bytes,
        });
      },
    );
    stream.end(buffer);
  });
};

/**
 * A store's records may reference its own uploads, older uploads and external https images,
 * but never an image uploaded by another store or by an administrator.
 */
export const assertStoreMayUse = (
  urls: (string | null | undefined)[],
  storeId: string,
  path: string,
) => {
  const foreign = urls.some((url) => {
    const owner = url ? imageOwner(url) : null;
    return owner?.kind === "platform" || (owner?.kind === "store" && owner.storeId !== storeId);
  });
  if (foreign) {
    throw AppError.badRequest("This image belongs to another store. Upload your own image.", [
      { path, message: "Image belongs to another store" },
    ]);
  }
};

/** Which of these URLs are still shown somewhere: products, categories, stores, past orders. */
const urlsInUse = async (urls: string[]): Promise<Set<string>> => {
  const among = { $in: urls };
  const used = await Promise.all([
    Product.find({ images: among }).distinct("images"),
    Category.find({ image: among }).distinct("image"),
    Store.find({ logo: among }).distinct("logo"),
    Store.find({ coverImage: among }).distinct("coverImage"),
    // Orders keep a snapshot of the product image, so order history must not lose it.
    Order.find({ "items.image": among }).distinct("items.image"),
  ]);
  return new Set(used.flat().map(String));
};

const destroyImages = async (publicIds: string[]) => {
  ensureConfigured();
  const results = await Promise.allSettled(
    publicIds.map((id) => cloudinary.uploader.destroy(id, { resource_type: "image" })),
  );
  return results.filter((result) => result.status === "rejected").length;
};

/**
 * Best-effort cleanup after an image is replaced or its record is deleted. Only images
 * uploaded by this server are deleted, and only when nothing else still uses them.
 * Failures are logged and never fail the request that already succeeded.
 */
export const releaseImages = async (urls: (string | null | undefined)[]): Promise<string[]> => {
  if (!isCloudinaryConfigured()) return [];

  const candidates = [...new Set(urls)].flatMap((url) => {
    const publicId = url ? ownedPublicId(url) : null;
    return url && publicId ? [{ url, publicId }] : [];
  });
  if (candidates.length === 0) return [];

  try {
    const used = await urlsInUse(candidates.map((c) => c.url));
    const deletable = candidates.filter((c) => !used.has(c.url)).map((c) => c.publicId);
    if (deletable.length === 0) return [];
    const failed = await destroyImages(deletable);
    if (failed > 0) {
      console.error(`[upload] ${failed} image(s) could not be deleted from Cloudinary`);
    }
    return deletable;
  } catch {
    console.error("[upload] Image cleanup skipped: the cleanup could not be completed");
    return [];
  }
};

/**
 * Deletes an image that was uploaded but not saved anywhere (the form was cancelled or the
 * picture was swapped before saving). A manager may only discard their own store's uploads.
 */
export const discardImage = async (url: string, storeId: string | null): Promise<void> => {
  const publicId = ownedPublicId(url);
  const owner = imageOwner(url);
  const allowed =
    publicId !== null &&
    (storeId === null || (owner?.kind === "store" && owner.storeId === storeId));
  if (!allowed) throw AppError.notFound("Image not found");

  if ((await urlsInUse([url])).size > 0) {
    throw new AppError(409, "This image is still in use and was not deleted.", "IMAGE_IN_USE");
  }
  if ((await destroyImages([publicId])) > 0) {
    console.error("[upload] A discarded image could not be deleted from Cloudinary");
    throw new AppError(502, "The image could not be deleted. Please try again.", "DELETE_FAILED");
  }
};
