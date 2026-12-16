import "server-only";
import { lookup } from "node:dns/promises";

/**
 * Fetching pages and photos from addresses people paste in (a shop's product
 * page and its photo). Only public https hosts are reached, every redirect is
 * checked again, and nothing larger than the caller allows is read.
 */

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

/** An https address on a named host (no IP literals, local names, passwords or odd ports), before any DNS lookup. */
export function httpsAddress(raw: string): URL | null {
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
  return url;
}

/** Only public https hosts: no IP literals, local names or addresses inside a private network. */
export async function safeUrl(raw: string): Promise<URL | null> {
  const url = httpsAddress(raw);
  if (!url) return null;
  try {
    const addrs = await lookup(url.hostname, { all: true, verbatim: true });
    if (!addrs.length || addrs.some((a) => privateAddress(a.address))) return null;
  } catch {
    return null;
  }
  return url;
}

export type Fetched =
  | { ok: true; url: URL; body: Buffer; contentType: string }
  | { ok: false; reason: "address" | "status" | "type" | "size" | "network"; status?: number };

type Options = {
  accept: string;
  /** Whether the answer's Content-Type is what the caller wants. */
  wants: (contentType: string) => boolean;
  maxBytes: number;
  /** Keep the first maxBytes of a longer answer (pages) instead of refusing it (photos). */
  truncate?: boolean;
  timeoutMs?: number;
  maxRedirects?: number;
};

const USER_AGENT = "Mozilla/5.0 (compatible; TheHangerLinkPreview/1.0)";

/** GET a public https address, following redirects only to other public https addresses. */
export async function fetchPublic(raw: string, o: Options): Promise<Fetched> {
  const signal = AbortSignal.timeout(o.timeoutMs ?? 10_000);
  // Some shops set a cookie on the first hop and expect it back on the next one.
  const cookies = new Map<string, Map<string, string>>();
  let url = await safeUrl(raw);
  try {
    for (let hop = 0; url && hop <= (o.maxRedirects ?? 3); hop++) {
      const jar = cookies.get(url.host);
      const res = await fetch(url, {
        redirect: "manual",
        signal,
        headers: {
          Accept: o.accept,
          "Accept-Language": "en-IN,en;q=0.9",
          "User-Agent": USER_AGENT,
          ...(jar?.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
        },
      });
      for (const c of res.headers.getSetCookie()) {
        const [pair] = c.split(";");
        const eq = pair.indexOf("=");
        if (eq <= 0) continue;
        if (!cookies.has(url.host)) cookies.set(url.host, new Map());
        cookies.get(url.host)!.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
      if (res.status >= 300 && res.status < 400) {
        const next = res.headers.get("location");
        await res.body?.cancel();
        url = next ? await safeUrl(new URL(next, url).href) : null;
        continue;
      }
      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
      if (!res.ok) {
        await res.body?.cancel();
        return { ok: false, reason: "status", status: res.status };
      }
      if (!o.wants(contentType)) {
        await res.body?.cancel();
        return { ok: false, reason: "type", status: res.status };
      }
      if (!o.truncate && Number(res.headers.get("content-length") ?? 0) > o.maxBytes) {
        await res.body?.cancel();
        return { ok: false, reason: "size" };
      }
      const body = await readCapped(res, o.maxBytes, Boolean(o.truncate));
      return body ? { ok: true, url, body, contentType } : { ok: false, reason: "size" };
    }
    return { ok: false, reason: "address" };
  } catch {
    return { ok: false, reason: "network" };
  }
}

async function readCapped(res: Response, max: number, truncate: boolean): Promise<Buffer | null> {
  const reader = res.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      if (!truncate) return null;
      chunks.push(value.subarray(0, value.length - (size - max)));
      break;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** A public photo's bytes, or null when it isn't one or can't be had. */
export async function fetchImage(raw: string): Promise<Buffer | null> {
  const res = await fetchPublic(raw, {
    // No AVIF asked for: shops' image servers then send WebP or JPEG (AVIF still works if sent).
    accept: "image/webp,image/jpeg,image/png,image/*;q=0.8",
    wants: (t) => t.startsWith("image/"),
    maxBytes: MAX_IMAGE_BYTES,
  });
  return res.ok ? res.body : null;
}
