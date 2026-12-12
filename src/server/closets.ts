import "server-only";
import { db } from "@/lib/db";
import type { ClosetOwner } from "@/generated/prisma/enums";
import type { AuthContext } from "@/lib/auth/session";
import { NotFoundError } from "./errors";

export const CLOSET_SLUGS = { his: "HIS", her: "HER" } as const satisfies Record<string, ClosetOwner>;
export type ClosetSlug = keyof typeof CLOSET_SLUGS;

export function isClosetSlug(s: string): s is ClosetSlug {
  return s === "his" || s === "her";
}

export function slugFor(owner: ClosetOwner): ClosetSlug {
  return owner === "HIS" ? "his" : "her";
}

export async function listClosets(auth: AuthContext) {
  return db.closet.findMany({
    where: { accountId: auth.accountId },
    orderBy: { ownerType: "asc" },
    include: {
      _count: { select: { items: { where: { deletedAt: null, archivedAt: null } } } },
    },
  });
}

/**
 * The single entry point for resolving a closet. Every closet-scoped service
 * starts here, so a request can only ever reach closets of the caller's account.
 */
export async function getCloset(auth: AuthContext, slug: string) {
  if (!isClosetSlug(slug)) throw new NotFoundError("Closet not found");
  const closet = await db.closet.findUnique({
    where: { accountId_ownerType: { accountId: auth.accountId, ownerType: CLOSET_SLUGS[slug] } },
  });
  if (!closet) throw new NotFoundError("Closet not found");
  return closet;
}

export type ClosetRef = Awaited<ReturnType<typeof getCloset>>;
