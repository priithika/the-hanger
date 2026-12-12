"use server";

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/lib/auth/session";
import {
  deleteOutfit, deleteWear, duplicateOutfit, listOutfits, listWears, markWorn, saveOutfit, type OutfitInput,
} from "@/server/outfits";
import { NotFoundError, ValidationError } from "@/server/errors";

type Result = { ok?: boolean; error?: string; id?: string; soft?: boolean };

async function guard(fn: () => Promise<Result>): Promise<Result> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    if (e instanceof ValidationError || e instanceof NotFoundError) return { error: e.message };
    console.error(e);
    return { error: "Something went wrong. Please try again." };
  }
}

export async function saveOutfitAction(slug: string, input: OutfitInput, outfitId?: string): Promise<Result> {
  const auth = await requireAuth();
  const res = await guard(async () => ({ id: (await saveOutfit(auth, slug, input, outfitId)).id }));
  revalidatePath(`/closet/${slug}`, "layout");
  return res;
}

export async function duplicateOutfitAction(slug: string, id: string): Promise<Result> {
  const auth = await requireAuth();
  const res = await guard(async () => ({ id: (await duplicateOutfit(auth, slug, id)).id }));
  revalidatePath(`/closet/${slug}`, "layout");
  return res;
}

export async function deleteOutfitAction(slug: string, id: string): Promise<Result> {
  const auth = await requireAuth();
  const res = await guard(() => deleteOutfit(auth, slug, id));
  revalidatePath(`/closet/${slug}`, "layout");
  return res;
}

export async function markWornAction(slug: string, outfitId: string, wornAt: string, notes: string): Promise<Result> {
  const auth = await requireAuth();
  const res = await guard(async () => ({ id: (await markWorn(auth, slug, outfitId, { wornAt, notes })).id }));
  revalidatePath(`/closet/${slug}`, "layout");
  return res;
}

export async function deleteWearAction(slug: string, wearId: string): Promise<Result> {
  const auth = await requireAuth();
  const res = await guard(async () => (await deleteWear(auth, slug, wearId), {}));
  revalidatePath(`/closet/${slug}`, "layout");
  return res;
}

export async function loadMoreOutfits(slug: string, cursor: string) {
  const auth = await requireAuth();
  return listOutfits(auth, slug, cursor);
}

export async function loadMoreWears(slug: string, cursor: string) {
  const auth = await requireAuth();
  return listWears(auth, slug, cursor);
}
