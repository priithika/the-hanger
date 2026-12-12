/**
 * Browser-side photo preparation: decode (including iPhone HEIC photos, which
 * most desktop browsers can't open), downscale and re-encode before upload, so
 * uploads stay small (≈300 KB) and every server can read them.
 */

const HEIC_TYPE = /^image\/hei[cf](-sequence)?$/i;
const HEIC_EXT = /\.hei[cf]$/i;
// ISO-BMFF major brands used by HEIC/HEIF stills and sequences.
const HEIC_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"]);

export async function isHeic(file: Blob & { name?: string }): Promise<boolean> {
  if (HEIC_TYPE.test(file.type) || (file.name && HEIC_EXT.test(file.name))) return true;
  try {
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const text = (from: number, to: number) => String.fromCharCode(...head.slice(from, to));
    return text(4, 8) === "ftyp" && HEIC_BRANDS.has(text(8, 12));
  } catch {
    return false;
  }
}

async function decode(file: File, heic: boolean): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    // Native decoding failed (e.g. HEIC outside Safari).
  }
  if (!heic) return null;
  try {
    // ~3 MB decoder, only downloaded when someone actually picks a HEIC photo.
    const { heicTo } = await import("heic-to/csp");
    return await heicTo({ blob: file, type: "bitmap" });
  } catch {
    return null;
  }
}

const encode = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

const EXT: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };

export async function compressImage(file: File, maxSide = 1600, quality = 0.85): Promise<File> {
  if (file.type === "image/gif") return file;
  const heic = await isHeic(file);
  if (!heic && !file.type.startsWith("image/")) return file;

  const bitmap = await decode(file, heic);
  if (!bitmap) return file; // the server decodes it, or explains what's wrong

  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  let blob = await encode(canvas, "image/webp", quality);
  if (blob && blob.type !== "image/webp") {
    // Safari can't encode WebP and hands back PNG. Keep PNG where transparency may
    // matter (cut-outs); photos become JPEG.
    const mayHaveAlpha = !heic && /png|webp|avif|gif/i.test(file.type);
    if (!mayHaveAlpha) blob = (await encode(canvas, "image/jpeg", quality)) ?? blob;
  }
  if (!blob) return file;
  // An already-small JPEG/PNG can stay as it is; HEIC is always converted.
  if (!heic && blob.size >= file.size) return file;

  const base = file.name.replace(/\.[^.]+$/, "") || "photo";
  return new File([blob], `${base}.${EXT[blob.type] ?? "img"}`, { type: blob.type });
}

/** Server actions accept 4 MB per request (Vercel's hard cap is 4.5 MB). */
export const MAX_REQUEST_BYTES = 4 * 1024 * 1024 - 64 * 1024;

export const totalBytes = (files: Blob[]) => files.reduce((sum, f) => sum + f.size, 0);
