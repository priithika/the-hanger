/**
 * Browser side of the on-device outfit finder: prepares a photo, asks the
 * worker (worker.ts) for the pieces in it and cuts each piece out of the
 * photo as a transparent product-style picture. The photo never leaves the
 * device here.
 */
import type { Category } from "@/generated/prisma/enums";
import { MODEL_INPUT, erode, featherMask, garmentForItem, pieceDetails, type Kind, type Rect } from "../garments";
import model from "./model.json";
import type { FoundGarment, FromWorker, ToWorker } from "./protocol";

/** Long side of the picture the pieces are worked out on (masks, colours). */
const WORK_SIDE = 1024;
/** Long side of a cutout. */
const CUTOUT_SIDE = 1200;
/** Cutouts above this are made smaller so an item still uploads in one request. */
const CUTOUT_MAX_BYTES = 2.5 * 1024 * 1024;

export const MODEL_MB = Math.round(model.bytes / 1e6);

export type LoadProgress = { loaded: number; total: number };

export class FinderError extends Error {
  constructor(
    message: string,
    readonly code: "unsupported" | "load" | "run" | "photo",
  ) {
    super(message);
  }
}

export type FoundPiece = {
  id: string;
  kind: Kind;
  name: string;
  category: Category;
  subcategory: string;
  colour: string;
  /** Where the piece is, as fractions of the photo. */
  box: Rect;
  /** The piece on its own, transparent around it (WebP, or PNG where the browser can't make WebP). */
  cutout: Blob;
};

// ---- the worker -------------------------------------------------------------

let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let nextRun = 1;
const runs = new Map<number, { resolve: (g: FoundGarment[]) => void; reject: (e: Error) => void }>();
const progressListeners = new Set<(p: LoadProgress) => void>();
let readyWaiter: { resolve: () => void; reject: (e: Error) => void } | null = null;

function supported() {
  return typeof Worker !== "undefined" && typeof WebAssembly !== "undefined";
}

function failAll(e: Error) {
  readyWaiter?.reject(e);
  readyWaiter = null;
  runs.forEach((r) => r.reject(e));
  runs.clear();
}

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "outfit-finder" });
  w.onmessage = (e: MessageEvent<FromWorker>) => {
    const msg = e.data;
    switch (msg.type) {
      case "progress":
        progressListeners.forEach((fn) => fn({ loaded: msg.loaded, total: msg.total }));
        break;
      case "ready":
        readyWaiter?.resolve();
        readyWaiter = null;
        break;
      case "result":
        runs.get(msg.id)?.resolve(msg.garments);
        runs.delete(msg.id);
        break;
      case "error": {
        const err = new FinderError(msg.message, msg.code);
        if (msg.code === "load") {
          readyWaiter?.reject(err);
          readyWaiter = null;
          ready = null; // try again next time
        } else if (msg.id !== undefined) {
          runs.get(msg.id)?.reject(err);
          runs.delete(msg.id);
        }
        break;
      }
    }
  };
  w.onerror = (e) => {
    e.preventDefault?.();
    failAll(new FinderError(e.message || "The clothes finder stopped.", "load"));
    w.terminate();
    worker = null;
    ready = null;
  };
  worker = w;
  return w;
}

const send = (msg: ToWorker, transfer: Transferable[] = []) => getWorker().postMessage(msg, transfer);

/**
 * Gets the clothes finder ready: downloads the model the first time (about
 * 29 MB, then cached by the browser) and starts it. Safe to call repeatedly.
 */
export function loadFinder(onProgress?: (p: LoadProgress) => void): Promise<void> {
  if (!supported()) return Promise.reject(new FinderError("This browser can't run the clothes finder.", "unsupported"));
  if (onProgress) progressListeners.add(onProgress);
  ready ??= new Promise<void>((resolve, reject) => {
    readyWaiter = { resolve, reject };
    send({ type: "load", fake: process.env.NEXT_PUBLIC_SEG_FAKE === "1" });
  });
  return ready.finally(() => {
    if (onProgress) progressListeners.delete(onProgress);
  });
}

/** Stops the worker and frees its memory (the model stays in the browser's cache). */
export function disposeFinder() {
  failAll(new FinderError("Stopped.", "run"));
  worker?.terminate();
  worker = null;
  ready = null;
}

// ---- photos -------------------------------------------------------------------

/** A decoded photo plus the work-size picture the pieces refer to. */
type Prepared = {
  source: ImageBitmap;
  width: number;
  height: number;
  workW: number;
  workH: number;
};

function canvas2d(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new FinderError("This browser can't edit photos.", "unsupported");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return { canvas: c, ctx };
}

async function decode(photo: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(photo, { imageOrientation: "from-image" });
  } catch {
    throw new FinderError("Couldn't open that photo. Try a JPEG or PNG.", "photo");
  }
}

async function analyse(photo: Blob): Promise<{ prepared: Prepared; garments: FoundGarment[] }> {
  const source = await decode(photo);
  const { width, height } = source;
  const scale = Math.min(1, WORK_SIDE / Math.max(width, height));
  const workW = Math.max(1, Math.round(width * scale));
  const workH = Math.max(1, Math.round(height * scale));

  // The model sees the photo squeezed to a square, on white where it's transparent.
  const square = canvas2d(MODEL_INPUT, MODEL_INPUT);
  square.ctx.fillStyle = "#fff";
  square.ctx.fillRect(0, 0, MODEL_INPUT, MODEL_INPUT);
  square.ctx.drawImage(source, 0, 0, MODEL_INPUT, MODEL_INPUT);
  const input = square.ctx.getImageData(0, 0, MODEL_INPUT, MODEL_INPUT).data;

  const work = canvas2d(workW, workH);
  work.ctx.fillStyle = "#fff";
  work.ctx.fillRect(0, 0, workW, workH);
  work.ctx.drawImage(source, 0, 0, workW, workH);
  const workPixels = work.ctx.getImageData(0, 0, workW, workH).data;

  await loadFinder();
  const id = nextRun++;
  const garments = await new Promise<FoundGarment[]>((resolve, reject) => {
    runs.set(id, { resolve, reject });
    send({ type: "run", id, input: input.buffer, work: workPixels.buffer, width: workW, height: workH }, [input.buffer, workPixels.buffer]);
  });
  return { prepared: { source, width, height, workW, workH }, garments };
}

const encode = (c: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => c.toBlob(resolve, type, quality));

/**
 * The piece cut out of the full-size photo: framed 4:5 with a little room
 * around it, transparent outside the piece, edges softened slightly.
 */
async function cutOut(p: Prepared, g: Pick<FoundGarment, "box" | "mask">, side = CUTOUT_SIDE): Promise<Blob> {
  const sx = p.width / p.workW;
  const sy = p.height / p.workH;
  // The piece in photo pixels, with 6% room, widened or heightened to 4:5.
  const bw = g.box.w * sx;
  const bh = g.box.h * sy;
  const pad = 0.06 * Math.max(bw, bh);
  let rw = bw + 2 * pad;
  let rh = bh + 2 * pad;
  if (rw / rh < 0.8) rw = rh * 0.8;
  else rh = rw / 0.8;
  const rx = g.box.x * sx + bw / 2 - rw / 2;
  const ry = g.box.y * sy + bh / 2 - rh / 2;

  // Don't blow small pieces up more than 2x, nor past the cutout size.
  const outH = Math.round(Math.min(side, Math.max(rh, Math.min(side / 2, rh * 2))));
  const outW = Math.round(outH * 0.8);
  const k = outH / rh; // photo px -> cutout px

  const out = canvas2d(outW, outH);
  // Only the part of the frame inside the photo (Safari draws nothing for source rects outside the image).
  const ix = Math.max(0, rx);
  const iy = Math.max(0, ry);
  const iw = Math.min(p.width, rx + rw) - ix;
  const ih = Math.min(p.height, ry + rh) - iy;
  if (iw > 0 && ih > 0) out.ctx.drawImage(p.source, ix, iy, iw, ih, (ix - rx) * k, (iy - ry) * k, iw * k, ih * k);

  // The piece's mask as alpha, scaled smoothly to the frame.
  const alpha = featherMask(erode(g.mask, g.box.w, g.box.h, 1), g.box.w, g.box.h, 2);
  const small = canvas2d(g.box.w, g.box.h);
  const img = small.ctx.createImageData(g.box.w, g.box.h);
  for (let i = 0; i < alpha.length; i++) img.data[i * 4 + 3] = alpha[i];
  small.ctx.putImageData(img, 0, 0);
  const full = canvas2d(outW, outH);
  full.ctx.drawImage(small.canvas, 0, 0, g.box.w, g.box.h, (g.box.x * sx - rx) * k, (g.box.y * sy - ry) * k, bw * k, bh * k);
  out.ctx.globalCompositeOperation = "destination-in";
  out.ctx.drawImage(full.canvas, 0, 0);

  let blob = await encode(out.canvas, "image/webp", 0.9);
  if (!blob) throw new FinderError("Couldn't make the cutout.", "photo");
  if (blob.type !== "image/webp") blob = (await encode(out.canvas, "image/png")) ?? blob; // Safari: PNG keeps the transparency
  if (blob.size > CUTOUT_MAX_BYTES && side > 500) return cutOut(p, g, Math.round(side * 0.75));
  return blob;
}

/**
 * Finds the pieces in an outfit photo and cuts each one out. Resolves with
 * an empty list when no clothes were found.
 */
export async function findPieces(photo: Blob, onProgress?: (p: LoadProgress) => void): Promise<FoundPiece[]> {
  await loadFinder(onProgress);
  const { prepared, garments } = await analyse(photo);
  try {
    const pieces: FoundPiece[] = [];
    for (const g of garments) {
      const details = pieceDetails(g.kind, g.colour.name);
      pieces.push({
        id: crypto.randomUUID(),
        kind: g.kind,
        ...details,
        colour: g.colour.name,
        box: {
          x: g.box.x / prepared.workW,
          y: g.box.y / prepared.workH,
          w: g.box.w / prepared.workW,
          h: g.box.h / prepared.workH,
        },
        cutout: await cutOut(prepared, g),
      });
    }
    return pieces;
  } finally {
    prepared.source.close();
  }
}

/**
 * Cuts a saved item out of one of its photos (the item page's "Cut out"):
 * the piece of the photo that best fits the item's category and type, or
 * null when there's none.
 */
export async function cutOutItem(
  photo: Blob,
  category: Category,
  subcategory: string,
  onProgress?: (p: LoadProgress) => void,
): Promise<Blob | null> {
  await loadFinder(onProgress);
  const { prepared, garments } = await analyse(photo);
  try {
    const g = garmentForItem(garments, category, subcategory);
    return g ? await cutOut(prepared, g) : null;
  } finally {
    prepared.source.close();
  }
}
