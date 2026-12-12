import { pieceInput, renderPiece } from "@/server/outfit-ai";
import { guardAiRequest, jsonError, photoField, readForm, spendAllowance } from "../guard";

// One image-model call (usually 10-30 s) plus the cutout.
export const maxDuration = 60;

/**
 * POST multipart { photo: the piece cropped from the outfit photo, piece: JSON }
 * -> the product photo as image/webp (X-Cutout: 1 when the background was
 * removed), or { error }. Saves nothing: the browser keeps the result until
 * the person saves the item.
 */
export async function POST(req: Request) {
  const auth = await guardAiRequest(req);
  if (auth instanceof Response) return auth;

  const form = await readForm(req);
  if (!form) return jsonError("Couldn't read that upload.", 400);
  const photo = photoField(form, "photo", 4 * 1024 * 1024);
  if (typeof photo === "string") return jsonError(photo, 400);
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("piece") ?? ""));
  } catch {
    return jsonError("Missing piece details.", 400);
  }
  const piece = pieceInput.safeParse(raw);
  if (!piece.success) return jsonError("Missing piece details.", 400);

  const limited = await spendAllowance(auth, "image");
  if (limited) return limited;

  const res = await renderPiece(Buffer.from(await photo.arrayBuffer()), piece.data);
  if ("error" in res) return jsonError(res.error, 502);
  return new Response(new Uint8Array(res.image), {
    headers: { "Content-Type": "image/webp", "Cache-Control": "no-store", "X-Cutout": res.transparent ? "1" : "0" },
  });
}
