import { getAuth } from "@/lib/auth/session";
import { storage } from "@/lib/storage";

/** Serves wardrobe photos. Only the account that owns the key prefix may read it. */
export async function GET(_req: Request, ctx: { params: Promise<{ key: string[] }> }) {
  const auth = await getAuth();
  if (!auth) return new Response("Unauthorized", { status: 401 });
  const { key: parts } = await ctx.params;
  if (parts.some((p) => p === ".." || p === "." || p === "")) return new Response("Not found", { status: 404 });
  if (parts[0] !== auth.accountId) return new Response("Not found", { status: 404 });

  const obj = await storage().get(parts.join("/"));
  if (!obj) return new Response("Not found", { status: 404 });
  if ("redirect" in obj) {
    return new Response(null, { status: 302, headers: { Location: obj.redirect, "Cache-Control": "private, max-age=3000" } });
  }
  // Keys are random per upload and never rewritten, so the browser may keep them for good.
  const headers = {
    "Content-Type": obj.contentType,
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  };
  if ("stream" in obj) return new Response(obj.stream, { headers });
  return new Response(new Uint8Array(obj.body), { headers });
}
