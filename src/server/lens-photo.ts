import "server-only";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { appUrl } from "@/lib/app-url";
import { storage } from "@/lib/storage";

/**
 * "Search with Google Lens": Google Lens takes a picture by its web address
 * (lens.google.com/uploadbyurl), and a web page may not post the picture to
 * it directly. So one cutout the person chose is kept for a few minutes at an
 * unguessable address that Google fetches once, and then stops being served.
 * Nothing is sent to Google until the person taps the button.
 */

const PREFIX = "lens/";
export const LENS_PHOTO_TTL_MS = 10 * 60 * 1000;
const NAME = /^(\d{13})-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jpg$/;

/** The cutout on white with a small margin, as Lens reads best, at most 1000 px. */
export async function lensJpeg(photo: Buffer): Promise<Buffer> {
  const fitted = await sharp(photo)
    .rotate()
    .resize({ width: 920, height: 920, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .toBuffer({ resolveWithObject: true });
  const margin = Math.round(Math.max(fitted.info.width, fitted.info.height) * 0.04);
  return sharp(fitted.data)
    .extend({ top: margin, bottom: margin, left: margin, right: margin, background: "#ffffff" })
    .jpeg({ quality: 86 })
    .toBuffer();
}

/** Keeps the cutout for Google to fetch and returns the Google Lens address that searches it. */
export async function lensLink(photo: Buffer, now = Date.now()): Promise<string> {
  const jpeg = await lensJpeg(photo);
  const name = `${now + LENS_PHOTO_TTL_MS}-${randomUUID()}.jpg`;
  // Blob deletes it within a day or two; it's only served for 10 minutes anyway.
  await storage().put(PREFIX + name, jpeg, "image/jpeg", { ttlDays: 1 });
  const photoUrl = `${appUrl()}/api/lens-photo/${name}`;
  return `https://lens.google.com/uploadbyurl?${new URLSearchParams({ url: photoUrl, hl: "en" })}`;
}

/** The kept cutout while it's still being served, else null (and it's deleted once it's past its time). */
export async function lensPhoto(name: string, now = Date.now()) {
  const m = NAME.exec(name);
  if (!m) return null;
  if (Number(m[1]) <= now) {
    await storage().remove([PREFIX + name]).catch(() => {});
    return null;
  }
  return storage().get(PREFIX + name);
}
