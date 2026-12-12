"use server";

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/lib/auth/session";
import { MAX_IMAGES_PER_ITEM } from "@/lib/images";
import { readStored } from "@/lib/storage";
import { suggestFromPhoto, type Suggestion } from "@/server/ai";
import { AI_LIMIT_MESSAGE, takeAiAllowance } from "@/server/ai-quota";
import { NotFoundError, ValidationError } from "@/server/errors";
import { addPrimaryImage, getItem } from "@/server/items";
import { renderPiece } from "@/server/outfit-ai";

/** Returns suggestions only. Nothing is saved until the person confirms the form. */
export async function analyzePhotoAction(form: FormData): Promise<{ suggestion?: Suggestion; error?: string }> {
  const auth = await requireAuth();
  const photo = form.get("photo");
  if (!(photo instanceof File) || photo.size === 0) return { error: "Add a photo first." };
  if (photo.size > 8 * 1024 * 1024) return { error: "That photo is too large to analyse." };
  if (!(await takeAiAllowance(auth.accountId, "text"))) return { error: AI_LIMIT_MESSAGE };
  const res = await suggestFromPhoto(photo);
  return "error" in res ? { error: res.error } : { suggestion: res };
}

const PALE = /white|cream|ivory|beige|ecru|nude|champagne|stone|oatmeal|pale|light (grey|gray|pink|blue)|pastel/i;

/**
 * Makes a clean product photo of a saved item from one of its photos (e.g. a
 * photo of someone wearing it) and puts it in front as the main photo. The
 * original photo stays on the item.
 */
export async function productPhotoAction(slug: string, id: string, imageId: string): Promise<{ ok?: boolean; error?: string }> {
  const auth = await requireAuth();
  try {
    const item = await getItem(auth, slug, id);
    const img = item.images.find((i) => i.id === imageId);
    if (!img) return { error: "Photo not found." };
    if (item.images.length >= MAX_IMAGES_PER_ITEM) return { error: `Up to ${MAX_IMAGES_PER_ITEM} photos per item. Remove one first.` };
    const bytes = await readStored(img.storageKey);
    if (!bytes) return { error: "Couldn't open that photo." };
    if (!(await takeAiAllowance(auth.accountId, "image"))) return { error: AI_LIMIT_MESSAGE };

    const res = await renderPiece(bytes, {
      name: item.name.slice(0, 80),
      category: item.category,
      subcategory: (item.subcategory ?? "").slice(0, 60),
      colour: (item.colour ?? "").slice(0, 60),
      description: (item.description ?? "").slice(0, 300),
      light: PALE.test(item.colour ?? ""),
    });
    if ("error" in res) return { error: res.error };

    await addPrimaryImage(auth, slug, id, new File([new Uint8Array(res.image)], "product-photo.webp", { type: "image/webp" }));
    revalidatePath(`/closet/${slug}`, "layout");
    return { ok: true };
  } catch (e) {
    if (e instanceof NotFoundError || e instanceof ValidationError) return { error: e.message };
    console.error("[ai] product photo failed", e);
    return { error: "Something went wrong. Please try again." };
  }
}
