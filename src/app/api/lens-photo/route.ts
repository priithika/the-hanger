import { lensLink } from "@/server/lens-photo";
import { guardRequest, jsonError, jsonOk, photoField, readForm } from "@/server/route-guard";

/**
 * POST multipart { photo: one piece's cutout } -> { lens: Google Lens address
 * that searches it }. The browser opens that address in a new tab.
 */
export async function POST(req: Request) {
  const auth = await guardRequest(req, "lens-photo");
  if (auth instanceof Response) return auth;

  const form = await readForm(req);
  if (!form) return jsonError("Couldn't read that upload.", 400);
  const photo = photoField(form, "photo", 4 * 1024 * 1024);
  if (typeof photo === "string") return jsonError(photo, 400);

  try {
    return jsonOk({ lens: await lensLink(Buffer.from(await photo.arrayBuffer())) });
  } catch (e) {
    console.error("[lens-photo] couldn't prepare the cutout", e);
    return jsonError("Couldn't get this piece ready for Google Lens. Try again.", 500);
  }
}
