import { v2 as cloudinary } from "cloudinary";
import { env } from "../../../config";
import { AppError } from "../../errors/AppError";
import { Product } from "../product/product.model";

export const PRODUCT_IMAGE_FOLDER = "greenbasket/products";
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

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

export const uploadProductImage = (buffer: Buffer): Promise<UploadedImage> => {
  ensureConfigured();

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: PRODUCT_IMAGE_FOLDER,
        resource_type: "image",
        unique_filename: true,
        overwrite: false,
        allowed_formats: ["jpg", "png", "webp", "avif"],
        // Stored at most 1200px on the long side; delivered in the best format for the browser.
        transformation: [{ width: 1200, height: 1200, crop: "limit" }],
      },
      (error, result) => {
        if (error || !result) {
          // The provider's error text may include account details, so it is not forwarded.
          console.error("[upload] Cloudinary upload failed:", error?.http_code ?? "no result");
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
 * The Cloudinary public id of an image this server uploaded, or null for any other URL
 * (other accounts, other folders, other hosts), which must never be deleted.
 */
export const ownedPublicId = (url: string): string | null => {
  const cloud = env.CLOUDINARY_CLOUD_NAME;
  if (!cloud) return null;
  const prefix = `https://res.cloudinary.com/${cloud}/image/upload/`;
  if (!url.startsWith(prefix)) return null;

  const path = url
    .slice(prefix.length)
    .split(/[?#]/)[0]
    .replace(/^v\d+\//, "");
  if (!path.startsWith(`${PRODUCT_IMAGE_FOLDER}/`)) return null;
  const publicId = path.replace(/\.[a-z0-9]+$/i, "");
  return /^[A-Za-z0-9_\-/]+$/.test(publicId) ? publicId : null;
};

/**
 * Best-effort cleanup after a product's images are replaced or the product is deleted.
 * Only images uploaded by this server are deleted, and only when no other product still
 * uses them. Failures are logged and never fail the request that already succeeded.
 */
export const releaseImages = async (urls: string[]): Promise<string[]> => {
  if (urls.length === 0 || !isCloudinaryConfigured()) return [];

  const candidates = [...new Set(urls)]
    .map((url) => ({ url, publicId: ownedPublicId(url) }))
    .filter((c): c is { url: string; publicId: string } => c.publicId !== null);
  if (candidates.length === 0) return [];

  const stillUsed = new Set(
    (await Product.find({ images: { $in: candidates.map((c) => c.url) } }).distinct("images")).map(
      String,
    ),
  );
  const deletable = candidates.filter((c) => !stillUsed.has(c.url));
  if (deletable.length === 0) return [];

  try {
    ensureConfigured();
    const results = await Promise.allSettled(
      deletable.map((c) => cloudinary.uploader.destroy(c.publicId, { resource_type: "image" })),
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed > 0)
      console.error(`[upload] ${failed} image(s) could not be deleted from Cloudinary`);
  } catch {
    console.error("[upload] Image cleanup skipped: Cloudinary is unavailable");
  }
  return deletable.map((c) => c.publicId);
};
