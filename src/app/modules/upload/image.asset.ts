import { env } from "../../../config";

/** Images uploaded before folders were split per store; still recognised and cleaned up. */
const LEGACY_FOLDER = "greenbasket/products";
const STORES_FOLDER = "greenbasket/stores";
/** Images uploaded by administrators (category pictures, store logos, ...). */
export const PLATFORM_FOLDER = "greenbasket/platform";

/** Each store's images live in their own folder, so ownership is visible in the public id. */
export const storeFolder = (storeId: string) => `${STORES_FOLDER}/${storeId}`;

/** An uploaded image as stored in MongoDB: the secure delivery URL and its Cloudinary id. */
export interface ImageAsset {
  url: string;
  publicId: string;
}

export type ImageOwner =
  { kind: "store"; storeId: string } | { kind: "platform" } | { kind: "legacy" };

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
  const publicId = path.replace(/\.[a-z0-9]+$/i, "");
  if (!/^[A-Za-z0-9_\-/]+$/.test(publicId)) return null;
  return ownerOfPublicId(publicId) ? publicId : null;
};

const ownerOfPublicId = (publicId: string): ImageOwner | null => {
  const store = publicId.match(/^greenbasket\/stores\/([a-f0-9]{24})\/[^/]+$/);
  if (store) return { kind: "store", storeId: store[1] };
  if (publicId.startsWith(`${PLATFORM_FOLDER}/`)) return { kind: "platform" };
  if (publicId.startsWith(`${LEGACY_FOLDER}/`)) return { kind: "legacy" };
  return null;
};

/** Who uploaded this image, or null when this server did not upload it. */
export const imageOwner = (url: string): ImageOwner | null => {
  const publicId = ownedPublicId(url);
  return publicId ? ownerOfPublicId(publicId) : null;
};

/**
 * The URL + public id pairs saved next to the plain URLs. They are always derived from the
 * URL on the server: a public id sent by a browser is never accepted.
 */
export const toImageAssets = (urls: string[]): ImageAsset[] =>
  urls.flatMap((url) => {
    const publicId = ownedPublicId(url);
    return publicId ? [{ url, publicId }] : [];
  });

export const toPublicId = (url: string | null | undefined): string | undefined =>
  (url && ownedPublicId(url)) || undefined;
