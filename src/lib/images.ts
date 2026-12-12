import "server-only";
import { randomUUID } from "node:crypto";
import sharp, { type Metadata, type OutputInfo, type Sharp } from "sharp";
import { storage } from "@/lib/storage";
import { ValidationError } from "@/server/errors";

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
export const MAX_IMAGES_PER_ITEM = 8;
const ALLOWED = new Set(["jpeg", "png", "webp", "heif", "avif", "gif"]);

export type StoredImage = { storageKey: string; thumbKey: string; width: number; height: number };

/**
 * sharp's prebuilt libvips has no HEVC decoder (patent licensing), so iPhone
 * HEIC photos that reach the server undecoded go through libheif (WASM)
 * instead. libheif applies the photo's rotation while decoding.
 */
async function openImage(input: Buffer, meta: Metadata): Promise<Sharp> {
  if (meta.format === "heif" && meta.compression === "hevc") {
    const { default: decodeHeic } = await import("heic-decode");
    const { width, height, data } = await decodeHeic({ buffer: input });
    return sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { raw: { width, height, channels: 4 } });
  }
  return sharp(input, { failOn: "error" }).rotate();
}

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

  let full: { data: Buffer; info: OutputInfo };
  let thumb: Buffer;
  try {
    const base = await openImage(input, meta);
    [full, thumb] = await Promise.all([
      base.clone().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 84 }).toBuffer({ resolveWithObject: true }),
      base.clone().resize({ width: 600, height: 600, fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }).toBuffer(),
    ]);
  } catch (err) {
    console.error("[images] could not decode %s (%s, %d bytes)", meta.format, meta.compression ?? "-", file.size, err);
    throw new ValidationError("We couldn't read that photo. Try saving it as a JPG or PNG and add it again.");
  }

  const id = randomUUID();
  const storageKey = `${prefix}/${id}.webp`;
  const thumbKey = `${prefix}/${id}_t.webp`;
  await Promise.all([
    storage().put(storageKey, full.data, "image/webp"),
    storage().put(thumbKey, thumb, "image/webp"),
  ]);
  return { storageKey, thumbKey, width: full.info.width, height: full.info.height };
}
