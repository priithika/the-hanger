import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Object storage behind one small interface.
 *  - STORAGE_DRIVER=local    files on disk (dev / single-server)
 *  - STORAGE_DRIVER=supabase Supabase Storage, private bucket (production)
 * Keys always start with the account id: `<accountId>/<closetId>/<file>`.
 * Images are only ever served through /api/files, which checks that prefix.
 */
export interface Storage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Either the bytes, or a short-lived URL the browser can be redirected to. */
  get(key: string): Promise<{ body: Buffer; contentType: string } | { redirect: string } | null>;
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
      return { body, contentType: key.endsWith(".webp") ? "image/webp" : "application/octet-stream" };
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

let instance: Storage | undefined;
export function storage(): Storage {
  if (instance) return instance;
  const driver = process.env.STORAGE_DRIVER ?? "local";
  if (driver === "supabase") {
    const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_BUCKET } = process.env;
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY)
      throw new Error("STORAGE_DRIVER=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
    instance = new SupabaseStorage(SUPABASE_URL.replace(/\/$/, ""), SUPABASE_SERVICE_ROLE_KEY, SUPABASE_BUCKET ?? "wardrobe");
  } else {
    instance = new LocalStorage(process.env.LOCAL_UPLOAD_DIR ?? "./.uploads");
  }
  return instance;
}

export { fileUrl } from "./url";
