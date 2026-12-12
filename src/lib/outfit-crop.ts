/**
 * Geometry for "pull clothes out of an outfit photo". Pure functions, shared by
 * the browser (which crops the photo) and the server (which checks the boxes).
 */

/** A piece's position in a photo, as fractions (0..1) of the photo's width and height. */
export type Box = { x: number; y: number; w: number; h: number };

/** A region of a photo in pixels. */
export type Rect = { left: number; top: number; width: number; height: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Turns a model's pixel box (corners, in an image of `width` x `height`) into a
 * Box. Accepts corners in either order, clamps them to the image, and drops
 * boxes too small to be a real piece. Fractions (all values <= 1) are accepted too.
 */
export function boxFromCorners(
  c: { x1: number; y1: number; x2: number; y2: number },
  width: number,
  height: number,
): Box | null {
  const vals = [c.x1, c.y1, c.x2, c.y2];
  if (!vals.every(Number.isFinite)) return null;
  const fractions = vals.every((v) => v >= 0 && v <= 1) && width > 1 && height > 1;
  const sx = fractions ? width : 1;
  const sy = fractions ? height : 1;
  const x1 = clamp(Math.min(c.x1, c.x2) * sx, 0, width);
  const x2 = clamp(Math.max(c.x1, c.x2) * sx, 0, width);
  const y1 = clamp(Math.min(c.y1, c.y2) * sy, 0, height);
  const y2 = clamp(Math.max(c.y1, c.y2) * sy, 0, height);
  const min = Math.max(4, 0.01 * Math.min(width, height));
  if (x2 - x1 < min || y2 - y1 < min) return null;
  return { x: x1 / width, y: y1 / height, w: (x2 - x1) / width, h: (y2 - y1) / height };
}

/** Checks a Box that came from the browser. */
export function isBox(b: unknown): b is Box {
  if (!b || typeof b !== "object") return false;
  const { x, y, w, h } = b as Record<string, unknown>;
  return [x, y, w, h].every((v) => typeof v === "number" && Number.isFinite(v)) &&
    (x as number) >= 0 && (y as number) >= 0 && (w as number) > 0 && (h as number) > 0 &&
    (x as number) + (w as number) <= 1.0001 && (y as number) + (h as number) <= 1.0001;
}

/**
 * The part of the photo to hand the image model for one piece: the piece with
 * room around it (context helps it rebuild hidden parts), at least `minShare`
 * of the photo's longer side, shaped 4:5 like the closet cards where the photo
 * allows. Never cuts into the piece itself. Covers the whole photo when the
 * crop would be most of it anyway.
 */
export function cropRect(
  box: Box,
  width: number,
  height: number,
  { pad = 0.25, minShare = 0.3, aspect = 4 / 5, wholeAbove = 0.85 } = {},
): Rect {
  const bw = box.w * width;
  const bh = box.h * height;
  const cx = (box.x + box.w / 2) * width;
  const cy = (box.y + box.h / 2) * height;
  const minSide = minShare * Math.max(width, height);

  let cw = Math.min(width, Math.max(bw * (1 + 2 * pad), minSide * aspect));
  let ch = Math.min(height, Math.max(bh * (1 + 2 * pad), minSide));
  if (cw / ch > aspect) ch = Math.min(height, cw / aspect);
  else cw = Math.min(width, ch * aspect);

  if ((cw * ch) / (width * height) > wholeAbove) return { left: 0, top: 0, width, height };

  const left = clamp(cx - cw / 2, 0, width - cw);
  const top = clamp(cy - ch / 2, 0, height - ch);
  const r = { left: Math.round(left), top: Math.round(top), width: Math.round(cw), height: Math.round(ch) };
  r.width = Math.max(1, Math.min(r.width, width - r.left));
  r.height = Math.max(1, Math.min(r.height, height - r.top));
  return r;
}
