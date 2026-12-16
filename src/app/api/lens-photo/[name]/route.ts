import { lensPhoto } from "@/server/lens-photo";

/**
 * The one cutout a person sent to Google Lens, for Google to fetch. No sign-in:
 * Google's servers ask for it. The address is unguessable and stops working
 * after 10 minutes.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  const obj = await lensPhoto(name);
  if (!obj) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  if ("redirect" in obj) return new Response(null, { status: 302, headers: { Location: obj.redirect, "Cache-Control": "no-store" } });
  const headers = { "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if ("stream" in obj) return new Response(obj.stream, { headers });
  return new Response(new Uint8Array(obj.body), { headers });
}
