import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { del as blobDel, get as blobGet, put as blobPut } from "@vercel/blob";

/**
 * Object storage behind one small interface.
 *  - STORAGE_DRIVER=local       files on disk (dev / single-server)
 *  - STORAGE_DRIVER=vercel-blob Vercel Blob, private store (production on Vercel)
 *  - STORAGE_DRIVER=supabase    Supabase Storage, private bucket
 * Wardrobe keys always start with the account id: `<accountId>/<closetId>/<file>`,
 * and are only ever served through /api/files, which checks that prefix.
 * The one exception is `lens/<expiry>-<uuid>.jpg`: a single cutout the person
 * chose to search with Google Lens, served by /api/lens-photo for 10 minutes.
 */
export type StoredObject =
  | { body: Buffer; contentType: string }
  | { stream: ReadableStream<Uint8Array>; contentType: string }
  | { redirect: string };

export type PutOptions = {
  /** Delete the object automatically after about this many days (Vercel Blob only; others keep it). */
  ttlDays?: number;
};

export interface Storage {
  put(key: string, body: Buffer, contentType: string, opts?: PutOptions): Promise<void>;
  /** The bytes (or a stream of them), or a short-lived URL to redirect the browser to. */
  get(key: string): Promise<StoredObject | null>;
  remove(keys: string[]): Promise<void>;
}

class LocalStorage implements Storage {
  constructor(private root: string) {}
  private file(key: string) {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(path.resolve(this.root) + path.sep)) throw new Error("Invalid storage key");
    return p;
  }
  async put(key: string, body: Buffer) {
    const p = this.file(key);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, body);
  }
  async get(key: string) {
    try {
      const body = await fs.readFile(this.file(key));
      const contentType = key.endsWith(".webp") ? "image/webp" : key.endsWith(".jpg") ? "image/jpeg" : "application/octet-stream";
      return { body, contentType };
    } catch {
      return null;
    }
  }
  async remove(keys: string[]) {
    await Promise.all(keys.map((k) => fs.rm(this.file(k), { force: true })));
  }
}

class SupabaseStorage implements Storage {
  constructor(private url: string, private serviceKey: string, private bucket: string) {}
  private headers(extra: Record<string, string> = {}) {
    return { Authorization: `Bearer ${this.serviceKey}`, apikey: this.serviceKey, ...extra };
  }
  async put(key: string, body: Buffer, contentType: string) {
    const res = await fetch(`${this.url}/storage/v1/object/${this.bucket}/${key}`, {
      method: "POST",
      headers: this.headers({ "Content-Type": contentType, "x-upsert": "true", "Cache-Control": "31536000" }),
      body: new Uint8Array(body),
    });
    if (!res.ok) throw new Error(`Supabase upload failed (${res.status}): ${await res.text()}`);
  }
  async get(key: string) {
    const res = await fetch(`${this.url}/storage/v1/object/sign/${this.bucket}/${key}`, {
      method: "POST",
      headers: this.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ expiresIn: 3600 }),
    });
    if (!res.ok) return null;
    const { signedURL } = (await res.json()) as { signedURL: string };
    return { redirect: `${this.url}/storage/v1${signedURL}` };
  }
  async remove(keys: string[]) {
    if (!keys.length) return;
    await fetch(`${this.url}/storage/v1/object/${this.bucket}`, {
      method: "DELETE",
      headers: this.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ prefixes: keys }),
    });
  }
}

/** Private Vercel Blob store. Auth comes from BLOB_READ_WRITE_TOKEN (set when the store is connected). */
class VercelBlobStorage implements Storage {
  async put(key: string, body: Buffer, contentType: string, opts: PutOptions = {}) {
    await blobPut(key, body, {
      access: "private",
      contentType,
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 31536000,
      ...(opts.ttlDays ? { ttlDays: opts.ttlDays } : {}),
    });
  }
  async get(key: string) {
    const res = await blobGet(key, { access: "private" });
    if (!res || res.statusCode !== 200) return null;
    return { stream: res.stream, contentType: res.blob.contentType };
  }
  async remove(keys: string[]) {
    if (keys.length) await blobDel(keys);
  }
}

let instance: Storage | undefined;
export function storage(): Storage {
  if (instance) return instance;
  const driver = process.env.STORAGE_DRIVER ?? "local";
  if (driver === "vercel-blob") {
    instance = new VercelBlobStorage();
  } else if (driver === "supabase") {
    const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_BUCKET } = process.env;
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY)
      throw new Error("STORAGE_DRIVER=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
    instance = new SupabaseStorage(SUPABASE_URL.replace(/\/$/, ""), SUPABASE_SERVICE_ROLE_KEY, SUPABASE_BUCKET ?? "wardrobe");
  } else {
    instance = new LocalStorage(process.env.LOCAL_UPLOAD_DIR ?? "./.uploads");
  }
  return instance;
}

/** The stored bytes for `key`, whichever driver holds them. */
export async function readStored(key: string): Promise<Buffer | null> {
  const obj = await storage().get(key);
  if (!obj) return null;
  if ("body" in obj) return obj.body;
  if ("stream" in obj) return Buffer.from(await new Response(obj.stream).arrayBuffer());
  const res = await fetch(obj.redirect);
  return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}

export { fileUrl } from "./url";
