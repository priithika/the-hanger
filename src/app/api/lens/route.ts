import { takeAiAllowance } from "@/server/ai-quota";
import { LENS_LIMIT_MESSAGE, findOnline, lensAvailable } from "@/server/lens";
import { guardRequest, jsonError, jsonOk, photoField, readForm } from "@/server/route-guard";

// Upload plus one Google Lens search through SerpApi: usually 3-10 s.
export const maxDuration = 60;

/**
 * POST multipart { photo: one piece's cutout } -> { matches } (shop listings
 * that look like it) or { error }. Saves nothing: the person picks a match,
 * or none, and saves the item themselves.
 */
export async function POST(req: Request) {
  const auth = await guardRequest(req, "lens");
  if (auth instanceof Response) return auth;
  if (!lensAvailable()) return jsonError("Online search isn't set up yet.", 404);

  const form = await readForm(req);
  if (!form) return jsonError("Couldn't read that upload.", 400);
  const photo = photoField(form, "photo", 4 * 1024 * 1024);
  if (typeof photo === "string") return jsonError(photo, 400);

  if (!(await takeAiAllowance(auth.accountId, "image"))) return jsonError(LENS_LIMIT_MESSAGE, 429);

  const res = await findOnline(Buffer.from(await photo.arrayBuffer()));
  if ("error" in res) return jsonError(res.error, 502);
  return jsonOk(res);
}
