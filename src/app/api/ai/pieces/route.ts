import { findPieces } from "@/server/outfit-ai";
import { guardAiRequest, jsonError, photoField, readForm, spendAllowance } from "../guard";

// Finding pieces is one vision call; allow for a slow model day.
export const maxDuration = 60;

/** POST multipart { photo } -> { pieces } | { error }. Saves nothing. */
export async function POST(req: Request) {
  const auth = await guardAiRequest(req);
  if (auth instanceof Response) return auth;

  const form = await readForm(req);
  if (!form) return jsonError("Couldn't read that upload.", 400);
  const photo = photoField(form, "photo", 4 * 1024 * 1024);
  if (typeof photo === "string") return jsonError(photo, 400);

  const limited = await spendAllowance(auth, "text");
  if (limited) return limited;

  const res = await findPieces(Buffer.from(await photo.arrayBuffer()));
  if ("error" in res) return jsonError(res.error, 422);
  return Response.json({ pieces: res.pieces }, { headers: { "Cache-Control": "no-store" } });
}
