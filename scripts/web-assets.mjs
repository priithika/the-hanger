// Puts the on-device clothes model in public/ before `next build`, so the app
// serves it from its own origin with a long cache instead of every phone
// fetching it from Hugging Face. The file is pinned to one commit and checked
// against its SHA-256, so a changed or broken download never ships.
//
// On Vercel a failed download fails the build. Elsewhere (offline dev
// machines, CI without network) it only warns: the browser then falls back to
// the pinned Hugging Face URL, and tests use the fake finder.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const model = JSON.parse(await readFile(path.join(root, "src/lib/outfit-finder/model.json"), "utf8"));
const target = path.join(root, "public", model.path);

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function existing() {
  try {
    const bytes = await readFile(target);
    return bytes.length === model.bytes && sha256(bytes) === model.sha256;
  } catch {
    return false;
  }
}

async function download() {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(model.source, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length !== model.bytes) throw new Error(`got ${bytes.length} bytes, expected ${model.bytes}`);
      const hash = sha256(bytes);
      if (hash !== model.sha256) throw new Error(`SHA-256 mismatch (${hash})`);
      return bytes;
    } catch (e) {
      lastError = e;
      console.warn(`[web-assets] model download attempt ${attempt} failed: ${e instanceof Error ? e.message : e}`);
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
  throw lastError;
}

if (await existing()) {
  console.log(`[web-assets] model ready: public${model.path}`);
} else {
  try {
    const bytes = await download();
    await mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.tmp`;
    await writeFile(tmp, bytes);
    await rename(tmp, target);
    console.log(`[web-assets] model downloaded: public${model.path} (${(bytes.length / 1e6).toFixed(1)} MB)`);
  } catch (e) {
    await rm(target, { force: true });
    const message = `[web-assets] could not fetch the clothes model: ${e instanceof Error ? e.message : e}`;
    if (process.env.VERCEL) {
      console.error(message);
      process.exit(1);
    }
    console.warn(`${message}\n[web-assets] continuing without it: the browser will load it from Hugging Face.`);
  }
}
