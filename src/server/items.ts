import "server-only";
import { z } from "zod";
import { db } from "@/lib/db";
import type { AuthContext } from "@/lib/auth/session";
import { processAndStoreImage, MAX_IMAGES_PER_ITEM, type StoredImage } from "@/lib/images";
import { storage } from "@/lib/storage";
import { Category } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import { getCloset } from "./closets";
import { NotFoundError, ValidationError } from "./errors";

const opt = z.string().trim().max(120).optional().transform((v) => (v ? v : null));

export const itemInput = z.object({
  name: z.string().trim().min(1, "Give it a name.").max(120),
  category: z.enum(Category),
  subcategory: opt,
  colour: opt,
  brand: opt,
  size: opt,
  season: opt,
  occasion: opt,
  style: opt,
  description: z.string().trim().max(2000).optional().transform((v) => (v ? v : null)),
});
export type ItemInput = z.infer<typeof itemInput>;

export const PAGE_SIZE = 24;

const galleryImage = { where: { isPrimary: true }, take: 1, select: { thumbKey: true, width: true, height: true } } as const;

export async function listItems(
  auth: AuthContext,
  slug: string,
  opts: { category?: Category; q?: string; cursor?: string; archived?: boolean } = {},
) {
  const closet = await getCloset(auth, slug);
  const q = opts.q?.trim();
  const where: Prisma.ClothingItemWhereInput = {
    closetId: closet.id,
    deletedAt: null,
    archivedAt: opts.archived ? { not: null } : null,
    ...(opts.category && { category: opts.category }),
    ...(q && {
      OR: ["name", "brand", "colour", "subcategory", "style", "occasion", "season", "description"].map((f) => ({
        [f]: { contains: q, mode: "insensitive" as const },
      })),
    }),
  };
  const rows = await db.clothingItem.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE_SIZE + 1,
    ...(opts.cursor && { cursor: { id: opts.cursor }, skip: 1 }),
    select: { id: true, name: true, category: true, brand: true, colour: true, archivedAt: true, images: galleryImage },
  });
  const hasMore = rows.length > PAGE_SIZE;
  const items = rows.slice(0, PAGE_SIZE);
  return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
}

export async function closetStats(auth: AuthContext, slug: string) {
  const closet = await getCloset(auth, slug);
  const [total, byCategory, outfits, wears] = await Promise.all([
    db.clothingItem.count({ where: { closetId: closet.id, deletedAt: null, archivedAt: null } }),
    db.clothingItem.groupBy({
      by: ["category"],
      where: { closetId: closet.id, deletedAt: null, archivedAt: null },
      _count: true,
    }),
    db.outfit.count({ where: { closetId: closet.id, deletedAt: null } }),
    db.wearEntry.count({ where: { closetId: closet.id } }),
  ]);
  return {
    total,
    outfits,
    wears,
    byCategory: Object.fromEntries(byCategory.map((r) => [r.category, r._count])) as Partial<Record<Category, number>>,
  };
}

/** Fetch one item, scoped to the closet. Items from the other closet are "not found". */
export async function getItem(auth: AuthContext, slug: string, id: string) {
  const closet = await getCloset(auth, slug);
  const item = await db.clothingItem.findFirst({
    where: { id, closetId: closet.id, deletedAt: null },
    include: {
      images: { orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }] },
      _count: { select: { outfitItems: true } },
    },
  });
  if (!item) throw new NotFoundError("Item not found");
  return item;
}

async function storeAll(files: File[], prefix: string) {
  const stored: StoredImage[] = [];
  try {
    for (const f of files) stored.push(await processAndStoreImage(f, prefix));
  } catch (e) {
    await storage().remove(stored.flatMap((s) => [s.storageKey, s.thumbKey]));
    throw e;
  }
  return stored;
}

export async function createItem(auth: AuthContext, slug: string, input: ItemInput, files: File[], primaryIndex = 0) {
  const closet = await getCloset(auth, slug);
  if (files.length === 0) throw new ValidationError("Add at least one photo.");
  if (files.length > MAX_IMAGES_PER_ITEM) throw new ValidationError(`Up to ${MAX_IMAGES_PER_ITEM} photos per item.`);
  const primary = Math.min(Math.max(0, primaryIndex), files.length - 1);
  const stored = await storeAll(files, `${auth.accountId}/${closet.id}`);
  try {
    return await db.clothingItem.create({
      data: {
        ...input,
        closetId: closet.id,
        images: { create: stored.map((s, i) => ({ ...s, isPrimary: i === primary, sortOrder: i })) },
      },
    });
  } catch (e) {
    await storage().remove(stored.flatMap((s) => [s.storageKey, s.thumbKey]));
    throw e;
  }
}

export async function updateItem(auth: AuthContext, slug: string, id: string, input: ItemInput) {
  const item = await getItem(auth, slug, id);
  return db.clothingItem.update({ where: { id: item.id }, data: input });
}

export async function addImages(auth: AuthContext, slug: string, id: string, files: File[]) {
  const item = await getItem(auth, slug, id);
  if (!files.length) return;
  if (item.images.length + files.length > MAX_IMAGES_PER_ITEM)
    throw new ValidationError(`Up to ${MAX_IMAGES_PER_ITEM} photos per item.`);
  const stored = await storeAll(files, `${auth.accountId}/${item.closetId}`);
  const start = Math.max(0, ...item.images.map((i) => i.sortOrder)) + 1;
  await db.clothingImage.createMany({
    data: stored.map((s, i) => ({ ...s, clothingItemId: item.id, sortOrder: start + i, isPrimary: false })),
  });
}

/** Adds one photo in front of the others and makes it the main photo (e.g. a generated product photo). */
export async function addPrimaryImage(auth: AuthContext, slug: string, id: string, file: File) {
  const item = await getItem(auth, slug, id);
  if (item.images.length + 1 > MAX_IMAGES_PER_ITEM)
    throw new ValidationError(`Up to ${MAX_IMAGES_PER_ITEM} photos per item. Remove one first.`);
  const [stored] = await storeAll([file], `${auth.accountId}/${item.closetId}`);
  const first = Math.min(1, ...item.images.map((i) => i.sortOrder)) - 1;
  try {
    const [, created] = await db.$transaction([
      db.clothingImage.updateMany({ where: { clothingItemId: item.id }, data: { isPrimary: false } }),
      db.clothingImage.create({ data: { ...stored, clothingItemId: item.id, sortOrder: first, isPrimary: true } }),
    ]);
    return created;
  } catch (e) {
    await storage().remove([stored.storageKey, stored.thumbKey]);
    throw e;
  }
}

export async function setPrimaryImage(auth: AuthContext, slug: string, id: string, imageId: string) {
  const item = await getItem(auth, slug, id);
  if (!item.images.some((i) => i.id === imageId)) throw new NotFoundError("Photo not found");
  await db.$transaction([
    db.clothingImage.updateMany({ where: { clothingItemId: item.id }, data: { isPrimary: false } }),
    db.clothingImage.update({ where: { id: imageId }, data: { isPrimary: true } }),
  ]);
}

export async function removeImage(auth: AuthContext, slug: string, id: string, imageId: string) {
  const item = await getItem(auth, slug, id);
  const img = item.images.find((i) => i.id === imageId);
  if (!img) throw new NotFoundError("Photo not found");
  if (item.images.length === 1) throw new ValidationError("An item needs at least one photo.");
  await db.$transaction(async (tx) => {
    await tx.clothingImage.delete({ where: { id: img.id } });
    if (img.isPrimary) {
      const next = item.images.find((i) => i.id !== img.id)!;
      await tx.clothingImage.update({ where: { id: next.id }, data: { isPrimary: true } });
    }
  });
  await storage().remove([img.storageKey, img.thumbKey]);
}

export async function setArchived(auth: AuthContext, slug: string, id: string, archived: boolean) {
  const item = await getItem(auth, slug, id);
  return db.clothingItem.update({ where: { id: item.id }, data: { archivedAt: archived ? new Date() : null } });
}

/**
 * Deletes an item. If any outfit (and therefore possibly wear history) uses it,
 * it is soft-deleted so those records stay intact; otherwise it and its photos
 * are removed for good.
 */
export async function deleteItem(auth: AuthContext, slug: string, id: string) {
  const item = await getItem(auth, slug, id);
  if (item._count.outfitItems > 0) {
    await db.clothingItem.update({ where: { id: item.id }, data: { deletedAt: new Date() } });
    return { soft: true };
  }
  await db.clothingItem.delete({ where: { id: item.id } });
  await storage().remove(item.images.flatMap((i) => [i.storageKey, i.thumbKey]));
  return { soft: false };
}
