import "server-only";
import { z } from "zod";
import { db } from "@/lib/db";
import type { AuthContext } from "@/lib/auth/session";
import { getCloset } from "./closets";
import { NotFoundError, ValidationError } from "./errors";

export const CANVAS_W = 1000;
export const CANVAS_H = 1250;
const MAX_ITEMS = 40;

const placement = z.object({
  clothingItemId: z.string().min(1),
  positionX: z.number().finite().min(-CANVAS_W).max(CANVAS_W * 2),
  positionY: z.number().finite().min(-CANVAS_H).max(CANVAS_H * 2),
  width: z.number().finite().min(10).max(CANVAS_W * 3),
  height: z.number().finite().min(10).max(CANVAS_H * 3),
  rotation: z.number().finite().min(-360).max(360),
  zIndex: z.number().int().min(0).max(1000),
});

export const outfitInput = z.object({
  name: z.string().trim().min(1, "Give your outfit a name.").max(120),
  description: z.string().trim().max(2000).optional().transform((v) => v || null),
  occasion: z.string().trim().max(60).optional().transform((v) => v || null),
  tags: z
    .array(z.string().trim().toLowerCase().min(1).max(30))
    .max(12)
    .transform((t) => [...new Set(t)]),
  items: z.array(placement).min(1, "Add at least one piece to the canvas.").max(MAX_ITEMS),
});
export type OutfitInput = z.input<typeof outfitInput>;

/** Lightweight shape for previews: positions + thumbnail keys. */
const previewItems = {
  orderBy: { zIndex: "asc" as const },
  select: {
    id: true,
    positionX: true, positionY: true, width: true, height: true, rotation: true, zIndex: true,
    item: {
      select: {
        id: true, name: true, category: true, deletedAt: true, archivedAt: true,
        images: { where: { isPrimary: true }, take: 1, select: { thumbKey: true, storageKey: true, width: true, height: true } },
      },
    },
  },
};

export const OUTFITS_PAGE = 18;

export async function listOutfits(auth: AuthContext, slug: string, cursor?: string) {
  const closet = await getCloset(auth, slug);
  const rows = await db.outfit.findMany({
    where: { closetId: closet.id, deletedAt: null },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: OUTFITS_PAGE + 1,
    ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    include: {
      items: previewItems,
      _count: { select: { wears: true } },
      wears: { orderBy: { wornAt: "desc" }, take: 1, select: { wornAt: true } },
    },
  });
  const hasMore = rows.length > OUTFITS_PAGE;
  const outfits = rows.slice(0, OUTFITS_PAGE);
  return { outfits, nextCursor: hasMore ? outfits[outfits.length - 1].id : null };
}

export async function getOutfit(auth: AuthContext, slug: string, id: string, opts: { includeDeleted?: boolean } = {}) {
  const closet = await getCloset(auth, slug);
  const outfit = await db.outfit.findFirst({
    where: { id, closetId: closet.id, ...(opts.includeDeleted ? {} : { deletedAt: null }) },
    include: {
      items: previewItems,
      wears: { orderBy: { wornAt: "desc" } },
    },
  });
  if (!outfit) throw new NotFoundError("Outfit not found");
  return outfit;
}

/**
 * Checks every referenced item belongs to this closet and may be used.
 * New placements must be active items; items already in the outfit may stay
 * even if they were archived since (so editing never silently drops pieces).
 */
async function assertUsableItems(closetId: string, ids: string[], alreadyIn: Set<string>) {
  const unique = [...new Set(ids)];
  const found = await db.clothingItem.findMany({
    where: { id: { in: unique }, closetId },
    select: { id: true, archivedAt: true, deletedAt: true },
  });
  if (found.length !== unique.length) throw new ValidationError("Some pieces aren't in this closet.");
  for (const f of found) {
    if ((f.archivedAt || f.deletedAt) && !alreadyIn.has(f.id))
      throw new ValidationError("Archived or deleted pieces can't be added to outfits.");
  }
}

export async function saveOutfit(auth: AuthContext, slug: string, raw: OutfitInput, outfitId?: string) {
  const parsed = outfitInput.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const input = parsed.data;
  const closet = await getCloset(auth, slug);

  let existing = new Set<string>();
  if (outfitId) {
    const current = await db.outfit.findFirst({
      where: { id: outfitId, closetId: closet.id, deletedAt: null },
      select: { items: { select: { clothingItemId: true } } },
    });
    if (!current) throw new NotFoundError("Outfit not found");
    existing = new Set(current.items.map((i) => i.clothingItemId));
  }
  await assertUsableItems(closet.id, input.items.map((i) => i.clothingItemId), existing);

  const fields = {
    name: input.name,
    description: input.description,
    occasion: input.occasion,
    tags: input.tags,
    canvasWidth: CANVAS_W,
    canvasHeight: CANVAS_H,
  };
  // closetId on each placement is filled in from the parent outfit (composite FK).
  const placements = input.items;

  return db.$transaction(async (tx) => {
    if (outfitId) {
      await tx.outfitItem.deleteMany({ where: { outfitId, closetId: closet.id } });
      return tx.outfit.update({
        where: { id: outfitId },
        data: { ...fields, items: { createMany: { data: placements } } },
      });
    }
    return tx.outfit.create({
      data: { ...fields, closetId: closet.id, items: { createMany: { data: placements } } },
    });
  });
}

export async function duplicateOutfit(auth: AuthContext, slug: string, id: string) {
  const src = await getOutfit(auth, slug, id);
  const closet = await getCloset(auth, slug);
  // Pieces deleted since are left out of the copy; archived ones are kept as in the original.
  const items = src.items.filter((i) => !i.item.deletedAt);
  if (!items.length) throw new ValidationError("None of this outfit's pieces are left to copy.");
  return db.outfit.create({
    data: {
      closetId: closet.id,
      name: `${src.name} (copy)`.slice(0, 120),
      description: src.description,
      occasion: src.occasion,
      tags: src.tags,
      canvasWidth: src.canvasWidth,
      canvasHeight: src.canvasHeight,
      items: {
        createMany: {
          data: items.map((i) => ({
            clothingItemId: i.item.id,
            positionX: i.positionX, positionY: i.positionY, width: i.width, height: i.height,
            rotation: i.rotation, zIndex: i.zIndex,
          })),
        },
      },
    },
  });
}

/** Outfits with wear history are hidden (soft-deleted) so the history stays complete. */
export async function deleteOutfit(auth: AuthContext, slug: string, id: string) {
  const outfit = await getOutfit(auth, slug, id);
  if (outfit.wears.length) {
    await db.outfit.update({ where: { id: outfit.id }, data: { deletedAt: new Date() } });
    return { soft: true };
  }
  await db.outfit.delete({ where: { id: outfit.id } });
  return { soft: false };
}

/* ------------------------------ wear history ------------------------------ */

export const wearInput = z.object({
  wornAt: z.iso.date("Pick a date."),
  notes: z.string().trim().max(1000).optional().transform((v) => v || null),
});

export async function markWorn(auth: AuthContext, slug: string, outfitId: string, raw: z.input<typeof wearInput>) {
  const parsed = wearInput.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const outfit = await getOutfit(auth, slug, outfitId);
  const wornAt = new Date(`${parsed.data.wornAt}T12:00:00Z`);
  if (wornAt.getTime() > Date.now() + 864e5 * 2) throw new ValidationError("That date is in the future.");
  return db.wearEntry.create({
    data: { closetId: outfit.closetId, outfitId: outfit.id, wornAt, notes: parsed.data.notes },
  });
}

export async function deleteWear(auth: AuthContext, slug: string, wearId: string) {
  const closet = await getCloset(auth, slug);
  const res = await db.wearEntry.deleteMany({ where: { id: wearId, closetId: closet.id } });
  if (!res.count) throw new NotFoundError("Entry not found");
}

export const HISTORY_PAGE = 30;

export async function listWears(auth: AuthContext, slug: string, cursor?: string) {
  const closet = await getCloset(auth, slug);
  const rows = await db.wearEntry.findMany({
    where: { closetId: closet.id },
    orderBy: [{ wornAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    take: HISTORY_PAGE + 1,
    ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    include: {
      outfit: { select: { id: true, name: true, occasion: true, deletedAt: true, items: previewItems } },
    },
  });
  const hasMore = rows.length > HISTORY_PAGE;
  const wears = rows.slice(0, HISTORY_PAGE);
  return { wears, nextCursor: hasMore ? wears[wears.length - 1].id : null };
}

/** Active items for the studio tray, with the full-size primary image for crisp canvas rendering. */
export async function studioItems(auth: AuthContext, slug: string) {
  const closet = await getCloset(auth, slug);
  return db.clothingItem.findMany({
    where: { closetId: closet.id, deletedAt: null, archivedAt: null },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, name: true, category: true, colour: true, brand: true,
      images: { where: { isPrimary: true }, take: 1, select: { thumbKey: true, storageKey: true, width: true, height: true } },
    },
  });
}
