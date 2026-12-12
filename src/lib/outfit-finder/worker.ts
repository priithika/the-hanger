/**
 * Web worker that finds the clothes in a photo on the device: it loads the
 * clothes model once (cached by the browser after the first download), runs
 * it on a photo and turns its per-pixel labels into pieces. Nothing leaves the
 * device. Running here keeps the page responsive while the model works.
 */
import * as ort from "onnxruntime-web/wasm";
import { MODEL_INPUT, findGarments, garmentColour, joinGarments, labelsFromLogits, toInputTensor } from "../garments";
import { fakeLabels } from "./fake";
import model from "./model.json";
import type { FoundGarment, FromWorker, ToWorker } from "./protocol";

const scope = self as unknown as {
  location: Location;
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  addEventListener(type: "message", listener: (e: MessageEvent<ToWorker>) => void): void;
};

const post = (message: FromWorker, transfer?: Transferable[]) => scope.postMessage(message, transfer);

const CACHE = "hanger-models-v1";
/** The cache key: always the app's own copy, wherever the bytes came from. */
const cacheKey = () => new URL(model.path, scope.location.origin).href;

let fake = false;
let session: Promise<ort.InferenceSession> | null = null;

async function openCache(): Promise<Cache | null> {
  try {
    return typeof caches === "undefined" ? null : await caches.open(CACHE);
  } catch {
    return null; // private browsing modes can refuse storage
  }
}

async function checksumOk(bytes: Uint8Array): Promise<boolean> {
  if (!crypto?.subtle) return true; // size is still checked
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("") === model.sha256;
}

/** Reads a download, reporting progress about every 1%. */
async function readWithProgress(res: Response): Promise<Uint8Array> {
  const total = model.bytes;
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(await res.arrayBuffer());
  let buf = new Uint8Array(total);
  let got = 0;
  let reported = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > buf.length) {
      const bigger = new Uint8Array(Math.max(buf.length * 2, got + value.length));
      bigger.set(buf.subarray(0, got));
      buf = bigger;
    }
    buf.set(value, got);
    got += value.length;
    if (got - reported >= total / 100 || got >= total) {
      reported = got;
      post({ type: "progress", loaded: Math.min(got, total), total });
    }
  }
  return got === buf.length ? buf : buf.slice(0, got);
}

/** The model's bytes: from the cache, else the app's own copy, else the pinned upstream file. */
async function modelBytes(skipCache: boolean): Promise<{ bytes: Uint8Array; fromCache: boolean }> {
  const cache = await openCache();
  if (cache && !skipCache) {
    const hit = await cache.match(cacheKey()).catch(() => undefined);
    if (hit) {
      const bytes = new Uint8Array(await hit.arrayBuffer());
      if (bytes.length === model.bytes) return { bytes, fromCache: true };
      await cache.delete(cacheKey()).catch(() => false);
    }
  }

  let lastError: unknown = new Error("no source");
  for (const url of [cacheKey(), model.source]) {
    try {
      const res = await fetch(url, { credentials: "omit" });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      const bytes = await readWithProgress(res);
      if (bytes.length !== model.bytes || !(await checksumOk(bytes))) throw new Error(`corrupt download from ${url}`);
      if (cache) {
        await cache
          .put(cacheKey(), new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { "Content-Type": "application/octet-stream" } }))
          .catch(() => undefined); // storage full: works, just downloads again next time
      }
      return { bytes, fromCache: false };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

async function createSession(): Promise<ort.InferenceSession> {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  const options: ort.InferenceSession.SessionOptions = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
  const first = await modelBytes(false);
  try {
    return await ort.InferenceSession.create(first.bytes, options);
  } catch (e) {
    if (!first.fromCache) throw e;
    // A cached copy that no longer loads: fetch it again once.
    const fresh = await modelBytes(true);
    return ort.InferenceSession.create(fresh.bytes, options);
  }
}

function load(): Promise<ort.InferenceSession> {
  session ??= createSession().catch((e) => {
    session = null; // let the next attempt start over
    throw e;
  });
  return session;
}

async function labelPhoto(msg: Extract<ToWorker, { type: "run" }>, work: Uint8ClampedArray): Promise<Uint8Array> {
  if (fake) return fakeLabels(work, msg.width, msg.height);
  const s = await load();
  const input = new ort.Tensor("float32", toInputTensor(new Uint8ClampedArray(msg.input), MODEL_INPUT), [1, 3, MODEL_INPUT, MODEL_INPUT]);
  const out = await s.run({ [s.inputNames[0]]: input });
  const logits = out[s.outputNames[0]];
  const [, classes, h, w] = logits.dims;
  const labels = labelsFromLogits(logits.data as Float32Array, classes, h, w, msg.width, msg.height);
  input.dispose();
  logits.dispose();
  return labels;
}

scope.addEventListener("message", async (e) => {
  const msg = e.data;
  if (msg.type === "load") {
    fake = msg.fake;
    try {
      if (!fake) await load();
      post({ type: "ready" });
    } catch (err) {
      console.error("[outfit-finder] model failed to load", err);
      post({ type: "error", code: "load", message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (msg.type === "run") {
    try {
      const work = new Uint8ClampedArray(msg.work);
      const labels = await labelPhoto(msg, work);
      const garments: FoundGarment[] = joinGarments(findGarments(labels, msg.width, msg.height), work, msg.width).map((g) => ({
        ...g,
        colour: garmentColour(work, msg.width, g),
      }));
      post({ type: "result", id: msg.id, garments }, garments.map((g) => g.mask.buffer as ArrayBuffer));
    } catch (err) {
      console.error("[outfit-finder] run failed", err);
      post({ type: "error", id: msg.id, code: "run", message: err instanceof Error ? err.message : String(err) });
    }
  }
});
