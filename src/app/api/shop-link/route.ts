import { guardRequest, jsonError, jsonOk } from "@/server/route-guard";
import { lookUpShopLink } from "@/server/shop-link";

// One shop page (a few redirects at most) and no photo download: usually 1-4 s.
export const maxDuration = 30;

/**
 * POST JSON { link: pasted text } -> { listing, read } with the product's
 * name, price, brand and photo address as the shop's page gives them, or
 * { error } when it isn't a usable link. Saves nothing.
 */
export async function POST(req: Request) {
  const auth = await guardRequest(req, "shop-link");
  if (auth instanceof Response) return auth;

  let link: unknown;
  try {
    ({ link } = (await req.json()) as { link?: unknown });
  } catch {
    return jsonError("Couldn't read that link.", 400);
  }
  if (typeof link !== "string" || !link.trim() || link.length > 4000) return jsonError("Paste a link first.", 400);

  const res = await lookUpShopLink(link);
  if ("error" in res) return jsonError(res.error, 400);
  return jsonOk(res);
}
