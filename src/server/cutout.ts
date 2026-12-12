import "server-only";
import sharp from "sharp";

/** Max per-channel difference from the backdrop colour that still counts as backdrop. */
const TOL = 26;
/** Difference at which an edge pixel becomes fully opaque (between TOL and this, it fades). */
const SOFT = 72;
/** Transparent margin around the item, as a share of its larger side. */
const PAD = 0.07;
/** Item photos are shown on 4:5 cards. */
const ASPECT = 4 / 5;
const MAX_SIDE = 1600;

export type ProductShot = { data: Buffer; width: number; height: number; transparent: boolean };

/**
 * Turns a generated product photo on a plain studio backdrop into a cutout:
 * the backdrop colour (read from the border) becomes transparent, edges are
 * softened and cleaned of backdrop colour, and the item is centred on a 4:5
 * canvas with a margin, as WebP. If the border isn't one plain colour, or
 * nothing is left after removing it, the photo is kept as it is.
 */
export async function productShot(input: Buffer): Promise<ProductShot> {
  const { data: px, info } = await sharp(input).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;
  const n = w * h;

  // Backdrop colour: per-channel median of the border pixels.
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
  const median = (c: number) => {
    const v = border.map((i) => px[i * 4 + c]).sort((a, b) => a - b);
    return v[v.length >> 1];
  };
  const [br, bg, bb] = [median(0), median(1), median(2)];
  const dist = (i: number) => {
    const o = i * 4;
    return Math.max(Math.abs(px[o] - br), Math.abs(px[o + 1] - bg), Math.abs(px[o + 2] - bb));
  };

  const plain = border.filter((i) => dist(i) <= TOL).length / border.length;
  if (plain < 0.85) return keepAsIs(input);

  // Flood-fill the backdrop inwards from the border, so same-coloured parts
  // inside the item (a white collar on a white backdrop) stay opaque.
  const isBg = new Uint8Array(n);
  const stack = new Int32Array(n);
  let sp = 0;
  for (const i of border) {
    if (!isBg[i] && dist(i) <= TOL) {
      isBg[i] = 1;
      stack[sp++] = i;
    }
  }
  while (sp > 0) {
    const i = stack[--sp];
    const x = i % w;
    if (x > 0 && !isBg[i - 1] && dist(i - 1) <= TOL) { isBg[i - 1] = 1; stack[sp++] = i - 1; }
    if (x < w - 1 && !isBg[i + 1] && dist(i + 1) <= TOL) { isBg[i + 1] = 1; stack[sp++] = i + 1; }
    if (i >= w && !isBg[i - w] && dist(i - w) <= TOL) { isBg[i - w] = 1; stack[sp++] = i - w; }
    if (i < n - w && !isBg[i + w] && dist(i + w) <= TOL) { isBg[i + w] = 1; stack[sp++] = i + w; }
  }

  // Alpha: backdrop clear, edge pixels fade by how far they are from the
  // backdrop colour (anti-aliasing), with the backdrop's tint taken out.
  const rows = new Int32Array(h);
  const cols = new Int32Array(w);
  let solid = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (isBg[i]) {
      px[o + 3] = 0;
      continue;
    }
    const x = i % w;
    const y = (i - x) / w;
    const edge = (x > 0 && isBg[i - 1]) || (x < w - 1 && isBg[i + 1]) || (y > 0 && isBg[i - w]) || (y < h - 1 && isBg[i + w]);
    if (edge) {
      const a = Math.min(1, Math.max(0, (dist(i) - TOL) / (SOFT - TOL)));
      if (a < 0.04) {
        px[o + 3] = 0;
        continue;
      }
      px[o] = Math.round(Math.min(255, Math.max(0, (px[o] - (1 - a) * br) / a)));
      px[o + 1] = Math.round(Math.min(255, Math.max(0, (px[o + 1] - (1 - a) * bg) / a)));
      px[o + 2] = Math.round(Math.min(255, Math.max(0, (px[o + 2] - (1 - a) * bb) / a)));
      px[o + 3] = Math.round(a * 255);
    } else {
      px[o + 3] = 255;
      solid++;
    }
    rows[y]++;
    cols[x]++;
  }
  if (solid < n * 0.005) return keepAsIs(input);

  // Frame the item by rows/columns with real content, so a stray speck near a
  // corner doesn't stretch the frame.
  const minRun = (len: number) => Math.max(2, Math.round(len * 0.004));
  const firstLast = (counts: Int32Array, need: number) => {
    let first = -1;
    let last = -1;
    for (let k = 0; k < counts.length; k++) {
      if (counts[k] >= need) {
        if (first < 0) first = k;
        last = k;
      }
    }
    return [first, last] as const;
  };
  const [minY, maxY] = firstLast(rows, minRun(w));
  const [minX, maxX] = firstLast(cols, minRun(h));
  if (minX < 0 || minY < 0) return keepAsIs(input);

  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const margin = Math.round(Math.max(bw, bh) * PAD);
  let cw = bw + 2 * margin;
  let ch = bh + 2 * margin;
  if (cw / ch > ASPECT) ch = Math.round(cw / ASPECT);
  else cw = Math.round(ch * ASPECT);

  const clear = { r: 0, g: 0, b: 0, alpha: 0 };
  const left = Math.floor((cw - bw) / 2);
  const top = Math.floor((ch - bh) / 2);
  const placed = await sharp(px, { raw: { width: w, height: h, channels: 4 } })
    .extract({ left: minX, top: minY, width: bw, height: bh })
    .extend({ left, right: cw - bw - left, top, bottom: ch - bh - top, background: clear })
    .png()
    .toBuffer();
  const { data, info: out } = await sharp(placed)
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 88, alphaQuality: 95 })
    .toBuffer({ resolveWithObject: true });
  return { data, width: out.width, height: out.height, transparent: true };
}

async function keepAsIs(input: Buffer): Promise<ProductShot> {
  const { data, info } = await sharp(input)
    .rotate()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .webp({ quality: 88 })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, transparent: false };
}
