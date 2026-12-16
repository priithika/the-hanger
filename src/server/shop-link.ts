import "server-only";
import sharp from "sharp";
import { firstLink, nameFromLink, nameFromTitle, type ShopListing } from "@/lib/shop-listing";
import { fetchImage, fetchPublic, httpsAddress } from "@/server/safe-fetch";

/**
 * "Paste shop link": reads a product page the person found (usually through
 * Google Lens) the way chat apps make link previews, from the page's own
 * Open Graph tags and schema.org Product data. Free: no search service.
 * Shops that refuse to answer still leave the link, so it can be saved.
 */

const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const TRACKING = /^(utm_\w+|gclid|gbraid|wbraid|fbclid|igshid|srsltid|mc_[ce]id|ref_?|_branch_match_id|si)$/i;

export type PageFacts = { title?: string; image?: string; price?: string; brand?: string; site?: string; canonical?: string };

// ---- reading a page ------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…", reg: "®", trade: "™", copy: "©", rupee: "₹" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const clean = (v: unknown, max: number) =>
  typeof v === "string" ? decodeEntities(v).replace(/\s+/g, " ").trim().slice(0, max) : "";

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const body = tag.replace(/^<\w+/, "").replace(/\/?>$/, "");
  for (const m of body.matchAll(/([^\s=/<>"']+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return out;
}

function httpsUrl(v: unknown, base: URL): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = decodeEntities(v).trim();
  if (!s || s.length > 2048 || s.startsWith("data:")) return undefined;
  try {
    const u = new URL(s, base);
    if (u.protocol === "http:") u.protocol = "https:";
    return u.protocol === "https:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** A price as a number: 1999, "1999.00", "1,999", "₹ 1,999.50", "19,99". */
export function priceNumber(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 && v < 1e9 ? v : undefined;
  if (typeof v !== "string") return undefined;
  let s = v.replace(/[^\d.,]/g, "");
  if (!/\d/.test(s)) return undefined;
  if (s.includes(",") && s.includes(".")) s = s.replace(/,/g, "");
  else if (s.includes(",")) s = /,\d{2}$/.test(s) && !/,\d{3}/.test(s) ? s.replace(",", ".") : s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) && n > 0 && n < 1e9 ? n : undefined;
}

export function formatPrice(amount: number, currency?: string): string {
  const code = currency?.trim().toUpperCase();
  if (code && /^[A-Z]{3}$/.test(code)) {
    try {
      const digits = Number.isInteger(amount) ? 0 : 2;
      return new Intl.NumberFormat("en-IN", { style: "currency", currency: code, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
    } catch {
      // Not a currency Intl knows: fall through.
    }
  }
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(amount);
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const typeIs = (node: Json, ...types: string[]) => list(node["@type"]).some((t) => typeof t === "string" && types.includes(t.replace(/^.*[/#:]/, "")));

/** schema.org Product objects anywhere in a JSON-LD block (top level, @graph, mainEntity, arrays). */
function products(root: unknown): Json[] {
  const found: Json[] = [];
  let seen = 0;
  const walk = (v: unknown, depth: number) => {
    if (depth > 8 || ++seen > 4000) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    if (!isObj(v)) return;
    if (typeIs(v, "Product", "ProductGroup", "IndividualProduct", "ProductModel")) found.push(v);
    for (const [k, x] of Object.entries(v)) if (k !== "@context" && typeof x === "object") walk(x, depth + 1);
  };
  walk(root, 0);
  return found;
}

function imageOf(v: unknown, base: URL): string | undefined {
  for (const x of list(v)) {
    const url = typeof x === "string" ? httpsUrl(x, base) : isObj(x) ? httpsUrl(x.contentUrl ?? x.url, base) : undefined;
    if (url) return url;
  }
  return undefined;
}

function offerPrice(offers: unknown): { amount: number; currency?: string } | undefined {
  for (const o of list(offers)) {
    if (!isObj(o)) continue;
    const spec = list(o.priceSpecification).find(isObj);
    const amount = priceNumber(o.price) ?? priceNumber(o.lowPrice) ?? priceNumber(spec?.price);
    const currency = [o.priceCurrency, spec?.priceCurrency].find((c): c is string => typeof c === "string");
    if (amount !== undefined) return { amount, currency };
    const inner = offerPrice(o.offers);
    if (inner) return inner;
  }
  return undefined;
}

function fromJsonLd(html: string, base: URL): PageFacts {
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    const text = m[1].replace(/^\s*(?:<!--|<!\[CDATA\[)/, "").replace(/(?:-->|\]\]>)\s*$/, "");
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      try {
        // Raw line breaks inside strings are a common mistake; they're only ever whitespace here.
        data = JSON.parse(text.replace(/[\u0000-\u001f]+/g, " "));
      } catch {
        continue;
      }
    }
    for (const p of products(data)) {
      const variants = list(p.hasVariant).filter(isObj);
      const price = offerPrice(p.offers) ?? variants.map((v) => offerPrice(v.offers)).find(Boolean);
      const brand = list(p.brand).map((b) => (isObj(b) ? b.name : b)).find((b) => typeof b === "string" && b.trim());
      const facts: PageFacts = {
        title: clean(p.name, 300) || undefined,
        image: imageOf(p.image, base) ?? variants.map((v) => imageOf(v.image, base)).find(Boolean),
        price: price && formatPrice(price.amount, price.currency),
        brand: clean(brand, 80) || undefined,
      };
      if (facts.title || facts.image) return facts;
    }
  }
  return {};
}

/** The product's name, photo, price, brand and shop from a page's HTML. */
export function parseProductPage(html: string, pageUrl: URL): PageFacts {
  const meta = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const a = attributes(tag);
    const key = (a.property ?? a.name ?? a.itemprop)?.toLowerCase();
    const value = a.content;
    if (key && value !== undefined && !meta.has(key)) meta.set(key, value);
  }
  const links = new Map<string, string>();
  for (const [tag] of html.matchAll(/<link\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const a = attributes(tag);
    for (const rel of (a.rel ?? "").toLowerCase().split(/\s+/)) if (rel && a.href && !links.has(rel)) links.set(rel, a.href);
  }
  const m = (...keys: string[]) => keys.map((k) => meta.get(k)).find((v) => v && v.trim());
  const ld = fromJsonLd(html, pageUrl);

  const metaAmount = priceNumber(m("product:price:amount", "og:price:amount", "price"));
  const metaPrice = metaAmount !== undefined ? formatPrice(metaAmount, m("product:price:currency", "og:price:currency", "pricecurrency")) : undefined;
  const titleTag = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];

  return {
    title: ld.title ?? (clean(m("og:title", "twitter:title", "title") ?? titleTag, 300) || undefined),
    image: ld.image ?? httpsUrl(m("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src", "image"), pageUrl) ?? httpsUrl(links.get("image_src"), pageUrl),
    price: ld.price ?? metaPrice,
    brand: ld.brand ?? (clean(m("product:brand", "og:brand", "brand"), 80) || undefined),
    site: clean(m("og:site_name", "application-name"), 80) || undefined,
    canonical: httpsUrl(links.get("canonical") ?? m("og:url"), pageUrl),
  };
}

function decodeHtml(body: Buffer, contentType: string): string {
  const head = body.subarray(0, 4096).toString("latin1");
  const charset = contentType.match(/charset=["']?([\w-]+)/i)?.[1] ?? head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

/** The link without tracking parameters or the #fragment. */
export function tidyLink(url: URL): string {
  const u = new URL(url.href);
  u.hash = "";
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  return u.href;
}

const siteOf = (host: string) => host.replace(/^(www|m|shop)\./, "");
/** The same shop: one host is the other or a sub-domain of it (amazon.in, www.amazon.in). */
const sameShop = (a: string, b: string) => {
  const [x, y] = [siteOf(a), siteOf(b)];
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
};

// ---- looking up a pasted link ------------------------------------------------------------

export type LookUp = { listing: ShopListing; read: boolean } | { error: string };

/** Reads the product page behind pasted text. `read` is false when the shop wouldn't answer. */
export async function lookUpShopLink(text: string): Promise<LookUp> {
  const raw = firstLink(text);
  if (!raw) return { error: "That doesn't look like a link. Copy the shop page's address and paste it here." };
  const start = httpsAddress(raw);
  if (!start) return { error: "That link can't be used. Copy the shop page's https:// address." };
  // fetchPublic checks the address points at the public internet before going there.

  const page = await fetchPublic(start.href, {
    accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
    wants: (t) => t.includes("html"),
    maxBytes: MAX_PAGE_BYTES,
    truncate: true,
    maxRedirects: 5,
    timeoutMs: 12_000,
  });
  if (!page.ok) {
    console.warn("[shop-link] couldn't read %s: %s %s", start.host, page.reason, page.status ?? "");
    return { listing: { link: tidyLink(start), source: siteOf(start.hostname), name: nameFromLink(start.href) }, read: false };
  }

  const facts = parseProductPage(decodeHtml(page.body, page.contentType), page.url);
  // A "robot check" or bare home page is not the product: keep only the link then.
  const title = facts.title && !notProductTitle(facts.title, facts.site, page.url.hostname) ? facts.title : undefined;
  if (!title && !facts.image) {
    console.warn("[shop-link] no product on %s", page.url.host);
    return { listing: { link: tidyLink(start), source: facts.site ?? siteOf(start.hostname), name: nameFromLink(start.href) }, read: false };
  }
  const canonical = facts.canonical ? new URL(facts.canonical) : null;
  const link = canonical && sameShop(canonical.hostname, page.url.hostname) ? canonical : page.url;
  const listing: ShopListing = {
    link: tidyLink(link),
    source: facts.site ?? siteOf(page.url.hostname),
    title,
    name: title ? nameFromTitle(title) : nameFromLink(link.href),
    price: facts.price,
    brand: facts.brand,
    image: facts.image,
  };
  return { listing, read: true };
}

/** A page title that names no product: a bot check, an error, or just the shop. */
export function notProductTitle(title: string, site: string | undefined, host: string): boolean {
  const plain = (v: string) => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const t = plain(title);
  if (!t) return true;
  if (/^(access denied|just a moment|attention required|robot check|are you a (human|robot)|captcha|security check|verify(ing)? you|page not found|not found|forbidden|error|sorry|oops)\b/.test(t)) return true;
  const shop = host.replace(/^(www\d?|m)\./, "");
  return [site, shop, shop.split(".")[0]].some((n) => n && plain(n) === t);
}

// ---- the shop's photo, when the item is saved ------------------------------------------

const MIN_IMAGE_SIDE = 300;

/**
 * The shop's photo of a product, ready to store as the item's main photo, or
 * null when it can't be had (shops often refuse; then the cutout stays the
 * main photo).
 */
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return "?";
  }
};

export async function shopPhoto(url: string): Promise<File | null> {
  if (url.length > 2048) return null;
  try {
    const bytes = await fetchImage(url);
    if (!bytes) {
      console.warn("[shop-link] couldn't fetch the shop photo from %s", hostOf(url));
      return null;
    }
    const meta = await sharp(bytes).metadata();
    // sharp calls AVIF "heif" (compressed with AV1). HEIC (HEVC) can't be decoded here.
    const avif = meta.format === "heif" && meta.compression === "av1";
    const usable = avif || ["jpeg", "png", "webp", "gif"].includes(meta.format ?? "");
    if (!usable || !meta.width || !meta.height || Math.min(meta.width, meta.height) < MIN_IMAGE_SIDE) {
      console.warn("[shop-link] shop photo from %s not usable: %s %s %sx%s", hostOf(url), meta.format, meta.compression ?? "", meta.width, meta.height);
      return null;
    }
    return new File([new Uint8Array(bytes)], "shop-photo", { type: avif ? "image/avif" : `image/${meta.format}` });
  } catch (e) {
    console.warn("[shop-link] couldn't fetch the shop photo", e instanceof Error ? e.message : e);
    return null;
  }
}
