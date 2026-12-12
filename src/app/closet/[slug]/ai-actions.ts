"use server";

import { requireAuth } from "@/lib/auth/session";
import { suggestFromPhoto, type Suggestion } from "@/server/ai";

/** Returns suggestions only. Nothing is saved until the person confirms the form. */
export async function analyzePhotoAction(form: FormData): Promise<{ suggestion?: Suggestion; error?: string }> {
  await requireAuth();
  const photo = form.get("photo");
  if (!(photo instanceof File) || photo.size === 0) return { error: "Add a photo first." };
  if (photo.size > 8 * 1024 * 1024) return { error: "That photo is too large to analyse." };
  const res = await suggestFromPhoto(photo);
  return "error" in res ? { error: res.error } : { suggestion: res };
}
