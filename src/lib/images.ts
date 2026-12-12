import "server-only";
import { randomUUID } from "node:crypto";
import sharp, { type Metadata } from "sharp";
import { storage } from "@/lib/storage";
import { ValidationError } from "@/server/errors";

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
export const MAX_IMAGES_PER_ITEM = 8;
const ALLOWED = new Set(["jpeg", "png", "webp", "heif", "avif", "gif"]);

export type StoredImage = { storageKey: string; thumbKey: string; width: number; height: number };

/**
 * Validates an upload by decoding it (not by trusting the extension or MIME
 * type), strips metadata (incl. GPS), auto-rotates, and stores a 1600px
 * display copy plus a 600px thumbnail, both WebP with alpha preserved.
 */
export async function processAndStoreImage(file: File, prefix: string): Promise<StoredImage> {
  if (file.size === 0) throw new ValidationError("One of the photos is empty.");
  if (file.size > MAX_UPLOAD_BYTES) throw new ValidationError("Photos must be under 15 MB.");
  const input = Buffer.from(await file.arrayBuffer());

  let meta: Metadata;
  try {
    meta = await sharp(input).metadata();
  } catch {
    throw new ValidationError("That file isn't a supported image.");
  }
  if (!meta.format || !ALLOWED.has(meta.format)) throw new ValidationError("Use JPG, PNG, WebP or HEIC photos.");

  const base = sharp(input, { failOn: "error" }).rotate();
  const [full, thumb] = await Promise.all([
    base.clone().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 84 }).toBuffer({ resolveWithObject: true }),
    base.clone().resize({ width: 600, height: 600, fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }).toBuffer(),
  ]);

  const id = randomUUID();
  const storageKey = `${prefix}/${id}.webp`;
  const thumbKey = `${prefix}/${id}_t.webp`;
  await Promise.all([
    storage().put(storageKey, full.data, "image/webp"),
    storage().put(thumbKey, thumb, "image/webp"),
  ]);
  return { storageKey, thumbKey, width: full.info.width, height: full.info.height };
}
