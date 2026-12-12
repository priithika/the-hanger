import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import sharp from "sharp";

/**
 * "Find it online": looks for shop listings of one piece with Google Lens,
 * through SerpApi (SERPAPI_API_KEY). Only the piece's cutout is sent, never
 * the whole photo. The person picks a match (or none) before anything is
 * saved; see productImage() for how a picked match's photo is fetched.
 *
 * SerpApi's free plan has 250 searches a month.
 */

export type LensMatch = {
  title: string;
  /** The shop, e.g. "Myntra". */
  source: string;
  link: string;
  price?: string;
  inStock?: boolean;
  thumbnail: string;
  /** Signed summary of the match; createItemAction only accepts matches signed here. */
  token: string;
};

type MatchClaims = { image: string; link: string; exp: number };

const SERPAPI = "https://serpapi.com";
const MAX_MATCHES = 8;
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

function fakeLens() {
  return process.env.LENS_FAKE === "1" && process.env.VERCEL !== "1";
}

export function lensAvailable() {
  return Boolean(process.env.SERPAPI_API_KEY) || fakeLens();
}

export const LENS_LIMIT_MESSAGE = "That's today's online search limit for this account. It resets at midnight UTC.";

// ---- signed matches -------------------------------------------------------------

function tokenKey(): Buffer {
  // Derived from the SerpApi key, so there's no extra secret to manage. A new key
  // only invalidates matches found in the last two hours.
  const base = process.env.SERPAPI_API_KEY || (fakeLens() ? "local-fake-lens" : "");
  if (!base) throw new Error("SERPAPI_API_KEY is not set");
  return createHash("sha256").update(`hanger-lens-match:${base}`).digest();
}

export function signMatch(claims: Omit<MatchClaims, "exp">, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...claims, exp: now + TOKEN_TTL_MS })).toString("base64url");
  const mac = createHmac("sha256", tokenKey()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function verifyMatch(token: string, now = Date.now()): MatchClaims | null {
  if (token.length > 8192) return null;
  const [body, mac, extra] = token.split(".");
  if (!body || !mac || extra !== undefined) return null;
  let key: Buffer;
  try {
    key = tokenKey();
  } catch {
    return null;
  }
  const expected = createHmac("sha256", key).update(body).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as MatchClaims;
    if (typeof claims.image !== "string" || typeof claims.link !== "string" || typeof claims.exp !== "number") return null;
    return claims.exp > now ? claims : null;
  } catch {
    return null;
  }
}

// ---- search -----------------------------------------------------------------------

type SerpMatch = {
  title?: unknown;
  link?: unknown;
  source?: unknown;
  price?: { value?: unknown; extracted_value?: unknown; currency?: unknown };
  in_stock?: unknown;
  thumbnail?: unknown;
  image?: unknown;
};

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

function httpsUrl(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 2048) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/** A match before signing: what the person sees, plus the full-size photo to fetch if they pick it. */
export type RawMatch = Omit<LensMatch, "token"> & { image: string };

/** The useful shop matches from a SerpApi Google Lens answer: priced listings first. */
export function parseMatches(body: unknown): RawMatch[] {
  const list = (body as { visual_matches?: unknown })?.visual_matches;
  if (!Array.isArray(list)) return [];
  const out: RawMatch[] = [];
  for (const m of list as SerpMatch[]) {
    const title = text(m.title, 200);
    const link = httpsUrl(m.link);
    const thumbnail = httpsUrl(m.thumbnail);
    if (!title || !link || !thumbnail) continue;
    const price = text(m.price?.value, 40);
    out.push({
      title,
      source: text(m.source, 80) || new URL(link).hostname.replace(/^www\./, ""),
      link,
      price: price || undefined,
      inStock: typeof m.in_stock === "boolean" ? m.in_stock : undefined,
      thumbnail,
      image: httpsUrl(m.image) ?? thumbnail,
    });
  }
  // Stable: priced listings first, otherwise Google's order.
  return out
    .map((m, i) => [m, i] as const)
    .sort(([a, i], [b, j]) => Number(Boolean(b.price)) - Number(Boolean(a.price)) || i - j)
    .map(([m]) => m)
    .slice(0, MAX_MATCHES);
}

/** The cutout on white as a JPEG under SerpApi's 500 KB upload limit. */
async function lensJpeg(photo: Buffer): Promise<Buffer> {
  for (const [side, quality] of [[800, 85], [640, 75], [480, 70]] as const) {
    const jpeg = await sharp(photo)
      .rotate()
      .resize({ width: side, height: side, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality })
      .toBuffer();
    if (jpeg.length < 480 * 1024) return jpeg;
  }
  throw new Error("cutout too large for Lens upload");
}

function friendlyLensError(status: number, message: string): string {
  console.error("[lens] SerpApi error (status %d): %s", status, message.slice(0, 300));
  if (/run out of searches|plan.*(limit|exceeded)|searches per (month|hour)/i.test(message) || status === 429) {
    return "Online search has used up its searches for now. Try again later.";
  }
  if (status === 401 || /invalid api key/i.test(message)) return "Online search isn't set up right. Check the SerpApi key in Vercel.";
  return "Online search isn't working right now. Try again in a moment.";
}

export async function findOnline(photo: Buffer): Promise<{ matches: LensMatch[] } | { error: string }> {
  if (!lensAvailable()) return { error: "Online search isn't set up yet." };
  let jpeg: Buffer;
  try {
    jpeg = await lensJpeg(photo);
  } catch {
    return { error: "That file isn't a supported image." };
  }

  let raw: RawMatch[];
  if (fakeLens()) {
    raw = parseMatches(FAKE_ANSWER);
  } else {
    const key = process.env.SERPAPI_API_KEY!;
    try {
      // 1. Upload the cutout (SerpApi keeps it for 10 minutes).
      const upload = new FormData();
      upload.append("api_key", key);
      upload.append("image", new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" }), "piece.jpg");
      const up = await fetch(`${SERPAPI}/image`, { method: "POST", body: upload, signal: AbortSignal.timeout(20_000) });
      const upBody = (await up.json().catch(() => ({}))) as { image_id?: unknown; error?: unknown };
      if (!up.ok || typeof upBody.image_id !== "string") {
        return { error: friendlyLensError(up.status, String(upBody.error ?? "upload failed")) };
      }

      // 2. Search Google Lens for listings that look like it.
      const q = new URLSearchParams({
        engine: "google_lens",
        type: "visual_matches",
        image_id: upBody.image_id,
        hl: "en",
        country: process.env.LENS_COUNTRY ?? "in",
        api_key: key,
      });
      const res = await fetch(`${SERPAPI}/search.json?${q}`, { signal: AbortSignal.timeout(40_000) });
      const body = (await res.json().catch(() => ({}))) as { error?: unknown };
      if (!res.ok || body.error) {
        // SerpApi answers "no results" as an error too.
        if (/hasn't returned any results/i.test(String(body.error ?? ""))) return { matches: [] };
        return { error: friendlyLensError(res.status, String(body.error ?? `HTTP ${res.status}`)) };
      }
      raw = parseMatches(body);
    } catch (e) {
      console.error("[lens] request failed", e);
      return { error: "Couldn't reach online search. Try again in a moment." };
    }
  }

  return { matches: raw.map(({ image, ...m }) => ({ ...m, token: signMatch({ image, link: m.link }) })) };
}

// ---- fetching a picked match's photo ------------------------------------------------

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MIN_IMAGE_SIDE = 300;

/** Loopback, private, link-local, carrier-grade NAT, multicast and other non-public addresses. */
export function privateAddress(ip: string): boolean {
  const v4 = ip.replace(/^::ffff:/i, "");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) {
    const [a, b] = v4.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  const v6 = ip.toLowerCase();
  return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || /^ff/.test(v6);
}

/** Only public https hosts: no IP literals, local names or addresses inside a private network. */
export async function safeUrl(raw: string): Promise<URL | null> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null;
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":")) return null;
  if (/(^|\.)(localhost|local|internal|lan|home|intranet)$/.test(host)) return null;
  try {
    const { lookup } = await import("node:dns/promises");
    const addrs = await lookup(host, { all: true, verbatim: true });
    if (!addrs.length || addrs.some((a) => privateAddress(a.address))) return null;
  } catch {
    return null;
  }
  return url;
}

async function fetchImage(raw: string): Promise<Buffer | null> {
  let url = await safeUrl(raw);
  for (let hop = 0; url && hop <= 3; hop++) {
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      headers: { Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8", "User-Agent": "Mozilla/5.0 (compatible; TheHanger/1.0)" },
    });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      await res.body?.cancel();
      url = next ? await safeUrl(new URL(next, url).href) : null;
      continue;
    }
    if (!res.ok || !(res.headers.get("content-type") ?? "").toLowerCase().startsWith("image/")) {
      await res.body?.cancel();
      return null;
    }
    if (Number(res.headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES) {
      await res.body?.cancel();
      return null;
    }
    const reader = res.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_IMAGE_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }
  return null;
}

/**
 * The shop's photo of a picked match, ready to store as the item's main
 * photo, or null when it can't be had (sites often refuse; then the cutout
 * stays the main photo). Only matches signed by findOnline are fetched.
 */
export async function productImage(token: string): Promise<{ file: File | null; link: string } | null> {
  const claims = verifyMatch(token);
  if (!claims) return null;
  if (fakeLens()) return { file: await fakeProductPhoto(claims.image), link: claims.link };
  try {
    const bytes = await fetchImage(claims.image);
    if (!bytes) return { file: null, link: claims.link };
    const meta = await sharp(bytes).metadata();
    const usable = ["jpeg", "png", "webp", "avif", "gif"].includes(meta.format ?? "");
    if (!usable || !meta.width || !meta.height || Math.min(meta.width, meta.height) < MIN_IMAGE_SIDE) return { file: null, link: claims.link };
    return { file: new File([new Uint8Array(bytes)], "shop-photo", { type: `image/${meta.format ?? "jpeg"}` }), link: claims.link };
  } catch (e) {
    console.warn("[lens] couldn't fetch the shop photo", e instanceof Error ? e.message : e);
    return { file: null, link: claims.link };
  }
}

// ---- fake mode (LENS_FAKE=1, local tests only) -----------------------------------

const FAKE_ANSWER = {
  visual_matches: [
    { title: "Similar look without a price", link: "https://shop.example/look", source: "Look Book", thumbnail: "https://shop.example/look.jpg" },
    {
      title: "Relaxed navy cotton top",
      link: "https://shop.example/navy-top",
      source: "Example Shop",
      price: { value: "₹1,299", extracted_value: 1299, currency: "₹" },
      in_stock: true,
      thumbnail: "https://shop.example/navy-top-thumb.jpg",
      image: "https://shop.example/fake-product.png",
    },
    {
      title: "A photo the shop won't share",
      link: "https://shop.example/blocked",
      source: "Blocked Shop",
      price: { value: "₹999" },
      thumbnail: "https://shop.example/blocked-thumb.jpg",
      image: "https://shop.example/fake-blocked.png",
    },
  ],
};

async function fakeProductPhoto(image: string): Promise<File | null> {
  if (image.includes("blocked")) return null;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="800" height="1000" fill="#ffffff"/><path d="M250 150 h300 l120 150 l-80 60 l-40 -50 v640 h-400 v-640 l-40 50 l-80 -60 z" fill="#1f2a44"/></svg>`;
  return new File([new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer())], "shop-photo.png", { type: "image/png" });
}
