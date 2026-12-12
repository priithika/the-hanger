"use server";

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/lib/auth/session";
import {
  addImages, createItem, deleteItem, itemInput, removeImage, setArchived, setPrimaryImage, updateItem,
} from "@/server/items";
import { NotFoundError, ValidationError } from "@/server/errors";

export type ActionResult = { ok?: boolean; error?: string; id?: string; soft?: boolean };

async function guard<T>(fn: () => Promise<T>): Promise<ActionResult & { data?: T }> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof ValidationError || e instanceof NotFoundError) return { error: e.message };
    console.error(e);
    return { error: "Something went wrong. Please try again." };
  }
}

function fields(form: FormData) {
  const raw = Object.fromEntries(
    ["name", "category", "subcategory", "colour", "brand", "size", "season", "occasion", "style", "description"].map((k) => [
      k,
      typeof form.get(k) === "string" ? (form.get(k) as string) : undefined,
    ]),
  );
  const parsed = itemInput.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  return parsed.data;
}

const photos = (form: FormData) => form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);

export async function createItemAction(slug: string, form: FormData): Promise<ActionResult> {
  const auth = await requireAuth();
  const res = await guard(() => createItem(auth, slug, fields(form), photos(form), Number(form.get("primary") ?? 0)));
  if (res.data) revalidatePath(`/closet/${slug}`);
  return { ok: res.ok, error: res.error, id: res.data?.id };
}

export async function updateItemAction(slug: string, id: string, form: FormData): Promise<ActionResult> {
  const auth = await requireAuth();
  const res = await guard(() => updateItem(auth, slug, id, fields(form)));
  revalidatePath(`/closet/${slug}`, "layout");
  return { ok: res.ok, error: res.error };
}

export async function addImagesAction(slug: string, id: string, form: FormData): Promise<ActionResult> {
  const auth = await requireAuth();
  const res = await guard(() => addImages(auth, slug, id, photos(form)));
  revalidatePath(`/closet/${slug}`, "layout");
  return { ok: res.ok, error: res.error };
}

export async function setPrimaryAction(slug: string, id: string, imageId: string): Promise<ActionResult> {
  const auth = await requireAuth();
  const res = await guard(() => setPrimaryImage(auth, slug, id, imageId));
  revalidatePath(`/closet/${slug}`, "layout");
  return { ok: res.ok, error: res.error };
}

export async function removeImageAction(slug: string, id: string, imageId: string): Promise<ActionResult> {
  const auth = await requireAuth();
  const res = await guard(() => removeImage(auth, slug, id, imageId));
  revalidatePath(`/closet/${slug}`, "layout");
  return { ok: res.ok, error: res.error };
}

export async function archiveAction(slug: string, id: string, archived: boolean): Promise<ActionResult> {
  const auth = await requireAuth();
  const res = await guard(() => setArchived(auth, slug, id, archived));
  revalidatePath(`/closet/${slug}`, "layout");
  return { ok: res.ok, error: res.error };
}

export async function deleteItemAction(slug: string, id: string): Promise<ActionResult> {
  const auth = await requireAuth();
  const res = await guard(() => deleteItem(auth, slug, id));
  revalidatePath(`/closet/${slug}`, "layout");
  return { ok: res.ok, error: res.error, soft: res.data?.soft };
}
