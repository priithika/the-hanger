/**
 * Clothes in a photo, from the on-device clothes model's answer. Pure
 * functions (no DOM, no model), shared by the browser's outfit finder worker,
 * the item page and the tests.
 *
 * The model (SegFormer-B2 trained on the ATR clothes dataset) gives every pixel
 * of a photo one of 18 labels. This file turns those labels into wardrobe
 * pieces: which labels make a piece, which blobs of pixels belong to it, where
 * it sits in the photo and what colour it mostly is.
 */
import type { Category } from "@/generated/prisma/enums";

export const LABELS = [
  "Background", "Hat", "Hair", "Sunglasses", "Upper-clothes", "Skirt", "Pants", "Dress", "Belt",
  "Left-shoe", "Right-shoe", "Face", "Left-leg", "Right-leg", "Left-arm", "Right-arm", "Bag", "Scarf",
] as const;
export const NUM_LABELS = LABELS.length;

/** The model's input: the photo squeezed to 512x512, ImageNet-normalised (its preprocessor_config.json). */
export const MODEL_INPUT = 512;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

export type Kind = "coat" | "top" | "dress" | "skirt" | "trousers" | "shoes" | "bag" | "hat" | "scarf" | "belt" | "sunglasses";

type KindInfo = {
  labels: readonly number[];
  category: Category;
  subcategory: string;
  noun: string;
  /** Smallest share of the person's pixels that still counts as this piece (filters stray pixels). */
  minShare: number;
  /**
   * How far (times the biggest blob's longer side) another blob of this kind can
   * be and still be part of the piece: the other shoe can be a stride away, the
   * other half of a top split by a bag strap is close by.
   */
  reach?: number;
};

export const KINDS: Record<Kind, KindInfo> = {
  // No label of its own: parts the model calls top, dress or skirt (see joinGarments).
  coat: { labels: [], category: "OUTERWEAR", subcategory: "Coat", noun: "coat", minShare: 0.03 },
  top: { labels: [4], category: "TOPS", subcategory: "", noun: "top", minShare: 0.03 },
  dress: { labels: [7], category: "DRESSES", subcategory: "", noun: "dress", minShare: 0.03 },
  skirt: { labels: [5], category: "BOTTOMS", subcategory: "Skirt", noun: "skirt", minShare: 0.02 },
  trousers: { labels: [6], category: "BOTTOMS", subcategory: "Trousers", noun: "trousers", minShare: 0.03 },
  shoes: { labels: [9, 10], category: "FOOTWEAR", subcategory: "", noun: "shoes", minShare: 0.005, reach: 2.5 },
  bag: { labels: [16], category: "ACCESSORIES", subcategory: "Bag", noun: "bag", minShare: 0.008 },
  hat: { labels: [1], category: "ACCESSORIES", subcategory: "Hat", noun: "hat", minShare: 0.005 },
  scarf: { labels: [17], category: "ACCESSORIES", subcategory: "Scarf", noun: "scarf", minShare: 0.008 },
  belt: { labels: [8], category: "ACCESSORIES", subcategory: "Belt", noun: "belt", minShare: 0.002 },
  sunglasses: { labels: [3], category: "ACCESSORIES", subcategory: "Sunglasses", noun: "sunglasses", minShare: 0.001, reach: 1.5 },
};

/** Most prominent first: the order pieces are offered in. */
export const KIND_ORDER: readonly Kind[] = ["coat", "top", "dress", "skirt", "trousers", "shoes", "bag", "hat", "scarf", "belt", "sunglasses"];

/** A rectangle in pixels. */
export type Rect = { x: number; y: number; w: number; h: number };

export type Garment = {
  kind: Kind;
  /** Tight box around the piece, in pixels of the label map. */
  box: Rect;
  /** box.w x box.h values, 1 where the piece is. */
  mask: Uint8Array;
  /** Pixels in the piece. */
  area: number;
};

/** RGBA pixels of the photo squeezed to size x size (from a canvas) to the model's 1x3xHxW input. */
export function toInputTensor(rgba: Uint8ClampedArray | Uint8Array, size = MODEL_INPUT): Float32Array {
  const n = size * size;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    out[i] = (rgba[p] / 255 - MEAN[0]) / STD[0];
    out[n + i] = (rgba[p + 1] / 255 - MEAN[1]) / STD[1];
    out[2 * n + i] = (rgba[p + 2] / 255 - MEAN[2]) / STD[2];
  }
  return out;
}

/**
 * The label of every pixel of a width x height picture, from the model's class
 * scores (classes x h x w, a quarter of the input size). The scores are scaled
 * up smoothly (bilinear, half-pixel centres like the model's own upsampling)
 * and each pixel takes its best label. Scaling scores rather than labels keeps
 * the edges smooth instead of blocky.
 */
export function labelsFromLogits(
  logits: ArrayLike<number>,
  classes: number,
  h: number,
  w: number,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(width * height);
  const plane = h * w;
  const x0s = new Int32Array(width);
  const x1s = new Int32Array(width);
  const fxs = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const sx = Math.min(w - 1, Math.max(0, (x + 0.5) * (w / width) - 0.5));
    const x0 = Math.floor(sx);
    x0s[x] = x0;
    x1s[x] = Math.min(w - 1, x0 + 1);
    fxs[x] = sx - x0;
  }
  for (let y = 0; y < height; y++) {
    const sy = Math.min(h - 1, Math.max(0, (y + 0.5) * (h / height) - 0.5));
    const y0 = Math.floor(sy);
    const r0 = y0 * w;
    const r1 = Math.min(h - 1, y0 + 1) * w;
    const fy = sy - y0;
    for (let x = 0; x < width; x++) {
      const fx = fxs[x];
      const a = r0 + x0s[x];
      const b = r0 + x1s[x];
      const c = r1 + x0s[x];
      const d = r1 + x1s[x];
      const wa = (1 - fx) * (1 - fy);
      const wb = fx * (1 - fy);
      const wc = (1 - fx) * fy;
      const wd = fx * fy;
      let best = 0;
      let bestScore = -Infinity;
      for (let k = 0, o = 0; k < classes; k++, o += plane) {
        const s = logits[o + a] * wa + logits[o + b] * wb + logits[o + c] * wc + logits[o + d] * wd;
        if (s > bestScore) {
          bestScore = s;
          best = k;
        }
      }
      out[y * width + x] = best;
    }
  }
  return out;
}

/** Kinds the model mixes up: a small blob of one inside the other is the other's (e.g. "dress" pixels in a skirt). */
const CONFUSABLE: Partial<Record<Kind, Kind[]>> = {
  dress: ["skirt", "top"],
  skirt: ["dress", "trousers"],
  top: ["dress", "scarf"],
  trousers: ["skirt"],
  scarf: ["top"],
};

/**
 * The pieces in a label map, most prominent kind first. Each piece is the
 * biggest blob of its labels plus nearby blobs of a fair size (the other shoe,
 * a top split by a bag strap); specks and far-off blobs (someone in the
 * background) are left out, and so is a kind with too few pixels to be real.
 * A small blob the model labelled as a look-alike kind, lying mostly against a
 * much bigger piece, joins that piece instead of leaving a hole in it.
 */
export function findGarments(labels: Uint8Array, width: number, height: number): Garment[] {
  const n = width * height;
  const kindOf = new Int8Array(256).fill(-1);
  KIND_ORDER.forEach((k, i) => KINDS[k].labels.forEach((l) => (kindOf[l] = i)));

  let person = 0;
  for (let i = 0; i < n; i++) if (labels[i] !== 0) person++;
  if (person < n * 0.005) return [];
  const minPixels = Math.max(64, Math.round(n * 0.0004));
  // Thinner than this is a sliver, not part of a piece (see trimSlivers).
  const sliver = Math.max(1, Math.round(Math.min(width, height) / 160));

  // Connected blobs (4-neighbour) of each kind, by flood fill.
  const comp = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  type Blob = { kind: number; area: number; x0: number; y0: number; x1: number; y1: number };
  const blobs: Blob[] = [];
  for (let start = 0; start < n; start++) {
    if (comp[start] !== -1) continue;
    const kind = kindOf[labels[start]];
    if (kind < 0) continue;
    const id = blobs.length;
    let sp = 0;
    stack[sp++] = start;
    comp[start] = id;
    const b: Blob = { kind, area: 0, x0: width, y0: height, x1: -1, y1: -1 };
    while (sp > 0) {
      const p = stack[--sp];
      b.area++;
      const x = p % width;
      const y = (p - x) / width;
      if (x < b.x0) b.x0 = x;
      if (x > b.x1) b.x1 = x;
      if (y < b.y0) b.y0 = y;
      if (y > b.y1) b.y1 = y;
      if (x > 0 && comp[p - 1] === -1 && kindOf[labels[p - 1]] === kind) { comp[p - 1] = id; stack[sp++] = p - 1; }
      if (x < width - 1 && comp[p + 1] === -1 && kindOf[labels[p + 1]] === kind) { comp[p + 1] = id; stack[sp++] = p + 1; }
      if (y > 0 && comp[p - width] === -1 && kindOf[labels[p - width]] === kind) { comp[p - width] = id; stack[sp++] = p - width; }
      if (y < height - 1 && comp[p + width] === -1 && kindOf[labels[p + width]] === kind) { comp[p + width] = id; stack[sp++] = p + width; }
    }
    blobs.push(b);
  }

  // Each blob's outline length, and how much of it it shares with each other blob.
  const nb = blobs.length;
  const perimeter = new Int32Array(nb);
  const shared = new Map<number, number>();
  const touch = (a: number, b: number) => {
    if (a >= 0) perimeter[a]++;
    if (b >= 0) perimeter[b]++;
    if (a >= 0 && b >= 0) {
      shared.set(a * nb + b, (shared.get(a * nb + b) ?? 0) + 1);
      shared.set(b * nb + a, (shared.get(b * nb + a) ?? 0) + 1);
    }
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const a = comp[p];
      if (x === 0 || x === width - 1) if (a >= 0) perimeter[a]++;
      if (y === 0 || y === height - 1) if (a >= 0) perimeter[a]++;
      if (x < width - 1 && comp[p + 1] !== a) touch(a, comp[p + 1]);
      if (y < height - 1 && comp[p + width] !== a) touch(a, comp[p + width]);
    }
  }
  const neighbours: Map<number, number>[] = Array.from({ length: nb }, () => new Map());
  shared.forEach((len, key) => neighbours[Math.floor(key / nb)].set(key % nb, len));

  // Groups of blobs (union-find): look-alike blobs join the piece they sit in.
  const parent = Int32Array.from({ length: nb }, (_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  const groupArea = Float64Array.from(blobs, (b) => b.area);
  const groupKind = Int8Array.from(blobs, (b) => b.kind);
  [...blobs.keys()].sort((a, b) => blobs[a].area - blobs[b].area).forEach((i) => {
    const me = root(i);
    let best = -1;
    let bestLen = 0;
    neighbours[i].forEach((len, j) => {
      if (root(j) !== me && len > bestLen) {
        best = j;
        bestLen = len;
      }
    });
    if (best < 0) return;
    const host = root(best);
    const lookAlike = CONFUSABLE[KIND_ORDER[groupKind[me]]]?.includes(KIND_ORDER[groupKind[host]]);
    if (lookAlike && groupArea[me] <= 0.3 * groupArea[host] && bestLen >= 0.4 * perimeter[i]) {
      parent[me] = host;
      groupArea[host] += groupArea[me];
    }
  });

  type Group = { id: number; kind: number; area: number; x0: number; y0: number; x1: number; y1: number };
  const groups = new Map<number, Group>();
  blobs.forEach((b, i) => {
    const r = root(i);
    const g = groups.get(r);
    if (!g) groups.set(r, { id: r, kind: groupKind[r], area: b.area, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 });
    else {
      g.area += b.area;
      g.x0 = Math.min(g.x0, b.x0);
      g.y0 = Math.min(g.y0, b.y0);
      g.x1 = Math.max(g.x1, b.x1);
      g.y1 = Math.max(g.y1, b.y1);
    }
  });

  const gap = (a: Group, b: Group) => Math.max(0, a.x0 - b.x1, b.x0 - a.x1, a.y0 - b.y1, b.y0 - a.y1);
  // Which kind each kept group went to (-1: left out). A piece's mask takes only
  // its own groups, even where another piece's pixels sit inside its box.
  const keptAs = new Int8Array(nb).fill(-1);
  const out: Garment[] = [];

  KIND_ORDER.forEach((kind, k) => {
    const mine = [...groups.values()].filter((g) => g.kind === k).sort((a, b) => b.area - a.area);
    if (!mine.length) return;
    const main = mine[0];
    const reach = (KINDS[kind].reach ?? 0.5) * Math.max(main.x1 - main.x0 + 1, main.y1 - main.y0 + 1);
    const kept = mine.filter((g, i) => i === 0 || (g.area >= Math.max(minPixels, 0.12 * main.area) && gap(g, main) <= reach));
    const area = kept.reduce((s, g) => s + g.area, 0);
    if (area < minPixels || area < KINDS[kind].minShare * person) return;

    kept.forEach((g) => (keptAs[g.id] = k));
    const x0 = Math.min(...kept.map((g) => g.x0));
    const y0 = Math.min(...kept.map((g) => g.y0));
    const box = { x: x0, y: y0, w: Math.max(...kept.map((g) => g.x1)) - x0 + 1, h: Math.max(...kept.map((g) => g.y1)) - y0 + 1 };
    const mask = new Uint8Array(box.w * box.h);
    for (let y = 0; y < box.h; y++) {
      const row = (box.y + y) * width + box.x;
      for (let x = 0; x < box.w; x++) {
        const c = comp[row + x];
        if (c >= 0 && keptAs[root(c)] === k) mask[y * box.w + x] = 1;
      }
    }
    const filled = fillSmallHoles(mask, box.w, box.h, Math.max(16, 0.02 * area));
    out.push(trimSlivers({ kind: kind as Kind, box, mask, area: area + filled }, sliver));
  });
  return out;
}

/**
 * Drops thin slivers from a piece: the model sometimes gives a narrow band
 * along another piece's edge (an arm, a leg) the piece's label, which would
 * stretch its box and leave a thin line in its cutout. A morphological
 * opening removes parts thinner than about 2r+1 pixels, and the box shrinks
 * to what's left. A piece that is mostly thin (straps, sunglasses) stays as it is.
 */
export function trimSlivers(g: Garment, r: number): Garment {
  if (r <= 0) return g;
  const { w, h } = g.box;
  const opened = openMask(g.mask, w, h, r);
  let area = 0;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!opened[y * w + x]) continue;
      area++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (area < 0.4 * g.area) return g;
  const box = { x: g.box.x + x0, y: g.box.y + y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  const mask = new Uint8Array(box.w * box.h);
  for (let y = 0; y < box.h; y++) mask.set(opened.subarray((y0 + y) * w + x0, (y0 + y) * w + x1 + 1), y * box.w);
  return { kind: g.kind, box, mask, area };
}

/** Morphological opening with a (2r+1)^2 square: erode, then grow back what survived. */
export function openMask(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const sums = boxSums(erode(mask, w, h, r), w, h, r);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = sums[i] > 0.5 && mask[i] ? 1 : 0;
  return out;
}

/**
 * Fills enclosed gaps in a 0/1 mask smaller than maxArea (stray pixels the
 * model got wrong inside a piece). Bigger gaps, and anything open to the
 * outside (e.g. between an arm and the body), stay. Returns pixels filled.
 */
export function fillSmallHoles(mask: Uint8Array, w: number, h: number, maxArea: number): number {
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let filled = 0;
  for (let start = 0; start < w * h; start++) {
    if (mask[start] || seen[start]) continue;
    let sp = 0;
    stack[sp++] = start;
    seen[start] = 1;
    const region: number[] = [];
    let open = false;
    while (sp > 0) {
      const p = stack[--sp];
      region.push(p);
      const x = p % w;
      const y = (p - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) open = true;
      const next = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of next) {
        if (q >= 0 && !mask[q] && !seen[q]) {
          seen[q] = 1;
          stack[sp++] = q;
        }
      }
    }
    if (!open && region.length <= maxArea) {
      region.forEach((p) => (mask[p] = 1));
      filled += region.length;
    }
  }
  return filled;
}

/** One piece made of several (e.g. a two-tone dress the model saw as a top and a skirt). */
export function mergeGarments(kind: Kind, parts: Garment[]): Garment {
  if (parts.length === 1) return { ...parts[0], kind };
  const x0 = Math.min(...parts.map((g) => g.box.x));
  const y0 = Math.min(...parts.map((g) => g.box.y));
  const box = {
    x: x0,
    y: y0,
    w: Math.max(...parts.map((g) => g.box.x + g.box.w)) - x0,
    h: Math.max(...parts.map((g) => g.box.y + g.box.h)) - y0,
  };
  const mask = new Uint8Array(box.w * box.h);
  let area = 0;
  for (const g of parts) {
    for (let y = 0; y < g.box.h; y++) {
      for (let x = 0; x < g.box.w; x++) {
        if (!g.mask[y * g.box.w + x]) continue;
        const i = (g.box.y - y0 + y) * box.w + (g.box.x - x0 + x);
        if (!mask[i]) {
          mask[i] = 1;
          area++;
        }
      }
    }
  }
  return { kind, box, mask, area };
}

/** Kinds the model gives to parts of one long garment: a coat's body and its skirt-like lower half. */
const PARTS_OF_ONE: readonly Kind[] = ["top", "dress", "skirt"];
/** Largest colourDistance between parts of one garment (the same fabric in light and shade). */
const SAME_COLOUR = 12;

/**
 * Joins pieces that are really one garment. The model has no label for coats:
 * a long coat comes back as a top over a dress or a skirt, all in the coat's
 * colour. Parts of one colour that meet along a good stretch become one piece:
 * a coat when trousers are worn too, else a dress. A top and a skirt in one
 * colour with no dress part may be a set, so they stay apart. `rgba` is the
 * photo at the label map's size.
 */
export function joinGarments(garments: Garment[], rgba: Uint8ClampedArray | Uint8Array, width: number): Garment[] {
  const parts = garments.filter((g) => PARTS_OF_ONE.includes(g.kind));
  if (parts.length < 2) return garments;
  const height = rgba.length / 4 / width;
  const r = Math.max(2, Math.round(Math.min(width, height) / 150));
  const colours = parts.map((g) => mainColour(rgba, width, g));
  // A belt between the parts (a belted coat or dress) counts as part of the upper one.
  const belt = garments.find((g) => g.kind === "belt");
  const bridge = (g: Garment) => (belt && sharedBorder(g, belt, r) >= 0.25 * belt.box.w ? belt : undefined);

  const parent = parts.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      if (colourDistance(colours[i], colours[j]) > SAME_COLOUR) continue;
      const border = Math.max(sharedBorder(parts[i], parts[j], r, bridge(parts[i])), sharedBorder(parts[j], parts[i], r, bridge(parts[j])));
      if (border < 0.4 * Math.min(parts[i].box.w, parts[j].box.w)) continue;
      parent[root(j)] = root(i);
    }
  }

  const trousers = garments.some((g) => g.kind === "trousers");
  const groups = new Map<number, Garment[]>();
  parts.forEach((g, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), g]));
  const joined: Garment[] = [];
  const used = new Set<Garment>();
  groups.forEach((group) => {
    if (group.length < 2) return;
    const kind: Kind | null = trousers ? "coat" : group.some((g) => g.kind === "dress") ? "dress" : null;
    if (!kind) return;
    group.forEach((g) => used.add(g));
    joined.push(mergeGarments(kind, group));
  });
  if (!joined.length) return garments;
  return [...joined, ...garments.filter((g) => !used.has(g))].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
}

/**
 * About how long a border two pieces share is, in pixels: b's pixels within
 * r of a, per pixel of r (0 when they don't meet). A bridge piece (a belt
 * between them) counts as part of a.
 */
export function sharedBorder(a: Garment, b: Garment, r: number, bridge?: Garment): number {
  const ax1 = a.box.x + a.box.w;
  const ay1 = a.box.y + a.box.h;
  const bx1 = b.box.x + b.box.w;
  const by1 = b.box.y + b.box.h;
  const x0 = Math.min(a.box.x, b.box.x);
  const y0 = Math.min(a.box.y, b.box.y);
  const w = Math.max(ax1, bx1) - x0;
  const h = Math.max(ay1, by1) - y0;
  const gapX = Math.max(a.box.x - bx1, b.box.x - ax1);
  const gapY = Math.max(a.box.y - by1, b.box.y - ay1);
  if (!bridge && (gapX > r || gapY > r)) return 0;
  const inA = new Uint8Array(w * h);
  const paste = (g: Garment) => {
    for (let y = 0; y < g.box.h; y++) {
      const ty = g.box.y - y0 + y;
      if (ty < 0 || ty >= h) continue;
      for (let x = 0; x < g.box.w; x++) {
        const tx = g.box.x - x0 + x;
        if (tx >= 0 && tx < w && g.mask[y * g.box.w + x]) inA[ty * w + tx] = 1;
      }
    }
  };
  paste(a);
  if (bridge) paste(bridge);
  const near = boxSums(inA, w, h, r);
  let count = 0;
  for (let y = 0; y < b.box.h; y++) {
    const row = (b.box.y - y0 + y) * w + b.box.x - x0;
    for (let x = 0; x < b.box.w; x++) if (b.mask[y * b.box.w + x] && near[row + x] > 0.5) count++;
  }
  return count / r;
}

/**
 * The piece that a saved item most likely is, among the pieces found in one of
 * its photos (for "Make product photo" on the item page).
 */
export function garmentForItem(garments: Garment[], category: Category, subcategory = ""): Garment | null {
  const of = (k: Kind) => garments.find((g) => g.kind === k);
  const largest = (ks: Kind[]) =>
    garments.filter((g) => ks.includes(g.kind)).sort((a, b) => b.area - a.area)[0] ?? null;
  const sub = subcategory.toLowerCase();
  switch (category) {
    case "TOPS":
      return of("top") ?? of("coat") ?? largest(["dress"]);
    case "OUTERWEAR":
      return of("coat") ?? of("top") ?? largest(["dress"]);
    case "DRESSES": {
      const parts = (["dress", "top", "skirt"] as Kind[]).map(of).filter((g): g is Garment => !!g);
      if (!parts.length) return of("coat") ?? null;
      const dress = of("dress");
      const total = parts.reduce((s, g) => s + g.area, 0);
      return dress && dress.area >= 0.6 * total ? dress : mergeGarments("dress", parts);
    }
    case "BOTTOMS":
      if (/skirt/.test(sub)) return of("skirt") ?? largest(["trousers"]);
      if (/jean|trouser|pant|short|chino|legging|jogger/.test(sub)) return of("trousers") ?? largest(["skirt"]);
      return largest(["skirt", "trousers"]);
    case "FOOTWEAR":
      return of("shoes") ?? null;
    case "ACCESSORIES": {
      const hint: [RegExp, Kind][] = [
        [/hat|cap|beanie|beret/, "hat"],
        [/bag|tote|clutch|purse|backpack|handbag/, "bag"],
        [/scarf|shawl|stole/, "scarf"],
        [/belt/, "belt"],
        [/glasses|shades/, "sunglasses"],
      ];
      const k = hint.find(([re]) => re.test(sub))?.[1];
      return (k && of(k)) || largest(["bag", "hat", "scarf", "belt", "sunglasses"]);
    }
    default:
      return largest([...KIND_ORDER]);
  }
}

/** Shrinks a 0/1 mask by r pixels (a pixel stays only if its whole (2r+1)^2 square is inside). */
export function erode(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return mask.slice();
  const full = (2 * r + 1) * (2 * r + 1);
  const sums = boxSums(mask, w, h, r);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = sums[i] >= full - 0.5 ? 1 : 0;
  return out;
}

/** A 0/1 mask as alpha (0-255) with its edges softened by a box blur of `radius` pixels. */
export function featherMask(mask: Uint8Array, w: number, h: number, radius: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  if (radius <= 0) {
    for (let i = 0; i < out.length; i++) out[i] = mask[i] ? 255 : 0;
    return out;
  }
  const sums = boxSums(mask, w, h, radius);
  const scale = 255 / ((2 * radius + 1) * (2 * radius + 1));
  for (let i = 0; i < out.length; i++) out[i] = Math.round(sums[i] * scale);
  return out;
}

/** Sum of each pixel's (2r+1)^2 neighbourhood (outside the mask counts as 0), in two running-sum passes. */
function boxSums(mask: Uint8Array, w: number, h: number, r: number): Float32Array {
  const rows = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let s = 0;
    for (let x = 0; x <= Math.min(r, w - 1); x++) s += mask[o + x];
    for (let x = 0; x < w; x++) {
      rows[o + x] = s;
      if (x + r + 1 < w) s += mask[o + x + r + 1];
      if (x - r >= 0) s -= mask[o + x - r];
    }
  }
  const out = new Float32Array(w * h);
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = 0; y <= Math.min(r, h - 1); y++) s += rows[y * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s;
      if (y + r + 1 < h) s += rows[(y + r + 1) * w + x];
      if (y - r >= 0) s -= rows[(y - r) * w + x];
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Colour names

export type Lab = [number, number, number];

/** Plain colour names for clothes (British spelling), with a typical sRGB shade of each. */
const PALETTE: [string, string][] = [
  ["Navy", "#1f2a44"], ["Blue", "#2f5da8"], ["Light blue", "#9cc3e6"], ["Denim", "#5b7fa6"],
  ["Teal", "#1f7a7a"], ["Mint", "#a8dcc5"], ["Green", "#3c8d4f"], ["Sage", "#9caf88"],
  ["Olive", "#6b6b3a"], ["Khaki", "#a39a6b"], ["Forest green", "#2e4b36"],
  ["Purple", "#5e3a7a"], ["Lilac", "#c3a6d6"], ["Burgundy", "#6d1f33"], ["Red", "#c0282d"],
  ["Pink", "#e68aa8"], ["Fuchsia", "#c21e73"], ["Blush", "#f2c9c9"], ["Coral", "#f07c64"],
  ["Orange", "#e2762a"], ["Rust", "#a4472a"], ["Mustard", "#d4a62a"], ["Yellow", "#f2d74a"],
  ["Cream", "#f1e6d0"], ["Beige", "#d9c4a3"], ["Camel", "#b98a55"], ["Brown", "#6e4a2e"],
  ["Dark brown", "#3f2a1e"], ["Taupe", "#8b7d72"],
];

const hexToRgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

export function rgbToLab(r: number, g: number, b: number): Lab {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const R = lin(r);
  const G = lin(g);
  const B = lin(b);
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (841 / 108) * t + 4 / 29);
  const fx = f((R * 0.4124564 + G * 0.3575761 + B * 0.1804375) / 0.95047);
  const fy = f(R * 0.2126729 + G * 0.7151522 + B * 0.072175);
  const fz = f((R * 0.0193339 + G * 0.119192 + B * 0.9503041) / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const PALETTE_LAB = PALETTE.map(([name, hex]) => ({ name, lab: rgbToLab(...hexToRgb(hex)) }));

/** The plain name of one colour. Greys by lightness; other colours by the nearest named shade. */
export function colourName(lab: Lab): string {
  const [L, a, b] = lab;
  if (Math.hypot(a, b) < 8) {
    if (L >= 78) return "White";
    if (L >= 58) return "Light grey";
    if (L >= 38) return "Grey";
    if (L >= 22) return "Charcoal";
    return "Black";
  }
  let best = PALETTE_LAB[0];
  let bestD = Infinity;
  for (const p of PALETTE_LAB) {
    // Lightness counts for less: the same fabric is lighter in the sun than in shade.
    const d = (0.6 * (L - p.lab[0])) ** 2 + (a - p.lab[1]) ** 2 + (b - p.lab[2]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best.name;
}

export type ColourGuess = { name: string; hex: string };

/**
 * The colour of a piece in words: its main colour, or two colours ("Navy &
 * white") when a second, clearly different one covers a good part of it.
 * Samples the piece away from its edges, groups the samples into three shades
 * (k-means in Lab) and names the biggest groups. `rgba` is the photo at the
 * label map's size.
 */
export function garmentColour(rgba: Uint8ClampedArray | Uint8Array, width: number, g: Garment): ColourGuess {
  const shades = colourGroups(rgba, width, g);
  if (!shades) return { name: "", hex: "#000000" };
  const { clusters, samples, rgbs } = shades;
  const meanHex = (members: number[]) => {
    const sum = [0, 0, 0];
    members.forEach((i) => rgbs[i].forEach((v, c) => (sum[c] += v)));
    return "#" + sum.map((v) => Math.round(v / members.length).toString(16).padStart(2, "0")).join("");
  };
  const [first, second] = clusters;
  const name1 = colourName(first.centre);
  let name = name1;
  if (second && second.members.length >= 0.3 * samples.length) {
    const dL = Math.abs(first.centre[0] - second.centre[0]);
    const dAB = Math.hypot(first.centre[1] - second.centre[1], first.centre[2] - second.centre[2]);
    const name2 = colourName(second.centre);
    if ((dAB >= 30 || dL >= 45) && name2 !== name1) name = `${name1} & ${name2.toLowerCase()}`;
  }
  return { name, hex: meanHex(first.members) };
}

/** A piece's main colour (its biggest group of shades), in Lab. */
function mainColour(rgba: Uint8ClampedArray | Uint8Array, width: number, g: Garment): Lab | null {
  return colourGroups(rgba, width, g)?.clusters[0].centre ?? null;
}

/** How different two colours look. Lightness counts half: the same fabric is lighter in the light. */
export function colourDistance(a: Lab | null, b: Lab | null): number {
  if (!a || !b) return Infinity;
  return Math.hypot(0.5 * (a[0] - b[0]), a[1] - b[1], a[2] - b[2]);
}

/** Samples a piece away from its edges and groups the samples into up to three shades, biggest first. */
function colourGroups(rgba: Uint8ClampedArray | Uint8Array, width: number, g: Garment) {
  const inner = erode(g.mask, g.box.w, g.box.h, 2);
  let count = 0;
  for (let i = 0; i < inner.length; i++) count += inner[i];
  const mask = count >= 50 ? inner : g.mask;
  if (count < 50) count = g.area;

  const step = Math.max(1, Math.floor(count / 3000));
  const samples: Lab[] = [];
  const rgbs: [number, number, number][] = [];
  let seen = 0;
  for (let y = 0; y < g.box.h; y++) {
    for (let x = 0; x < g.box.w; x++) {
      if (!mask[y * g.box.w + x]) continue;
      if (seen++ % step) continue;
      const p = ((g.box.y + y) * width + g.box.x + x) * 4;
      rgbs.push([rgba[p], rgba[p + 1], rgba[p + 2]]);
      samples.push(rgbToLab(rgba[p], rgba[p + 1], rgba[p + 2]));
    }
  }
  if (!samples.length) return null;

  const clusters = kmeans(samples, Math.min(3, samples.length));
  clusters.sort((a, b) => b.members.length - a.members.length);
  return { clusters, samples, rgbs };
}

function kmeans(points: Lab[], k: number): { centre: Lab; members: number[] }[] {
  // Deterministic start: points spread over the range of lightness.
  const byL = points.map((p, i) => [p[0], i] as const).sort((a, b) => a[0] - b[0]);
  let centres: Lab[] = Array.from({ length: k }, (_, j) => [...points[byL[Math.floor(((j + 0.5) / k) * byL.length)][1]]] as Lab);
  let assign = new Int32Array(points.length);
  for (let iter = 0; iter < 10; iter++) {
    const next = new Int32Array(points.length);
    points.forEach((p, i) => {
      let best = 0;
      let bestD = Infinity;
      centres.forEach((c, j) => {
        const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = j;
        }
      });
      next[i] = best;
    });
    centres = centres.map((c, j) => {
      const sum = [0, 0, 0];
      let m = 0;
      points.forEach((p, i) => {
        if (next[i] !== j) return;
        sum[0] += p[0];
        sum[1] += p[1];
        sum[2] += p[2];
        m++;
      });
      return m ? ([sum[0] / m, sum[1] / m, sum[2] / m] as Lab) : c;
    });
    const same = next.every((v, i) => v === assign[i]);
    assign = next;
    if (same && iter > 0) break;
  }
  return centres.map((centre, j) => ({ centre, members: [...assign.keys()].filter((i) => assign[i] === j) }));
}

/** A first name for a piece, e.g. "Navy & white top". The person checks and edits it before saving. */
export function pieceDetails(kind: Kind, colour: string): { name: string; category: Category; subcategory: string } {
  const info = KINDS[kind];
  let { noun, subcategory } = info;
  // Blue trousers are mostly jeans.
  if (kind === "trousers" && /^(denim|blue|light blue)\b/i.test(colour)) {
    noun = "jeans";
    subcategory = "Jeans";
  }
  const name = colour ? `${colour} ${noun}` : noun[0].toUpperCase() + noun.slice(1);
  return { name, category: info.category, subcategory };
}
