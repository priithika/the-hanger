import { notFound } from "next/navigation";
import { requireAuth } from "@/lib/auth/session";
import { getOutfit } from "@/server/outfits";
import { NotFoundError } from "@/server/errors";
import { OutfitDetail } from "@/components/outfits/OutfitDetail";

export default async function OutfitPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const { slug, id } = await params;
  const { saved } = await searchParams;
  const auth = await requireAuth();
  // Deleted outfits stay reachable from wear history (read-only).
  const outfit = await getOutfit(auth, slug, id, { includeDeleted: true }).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  return (
    <OutfitDetail
      slug={slug}
      justSaved={saved === "1"}
      outfit={{
        id: outfit.id,
        name: outfit.name,
        description: outfit.description,
        occasion: outfit.occasion,
        tags: outfit.tags,
        deleted: Boolean(outfit.deletedAt),
        createdAt: outfit.createdAt.toISOString(),
        canvasWidth: outfit.canvasWidth,
        canvasHeight: outfit.canvasHeight,
        items: outfit.items.map((p) => ({
          ...p,
          item: { ...p.item, deletedAt: p.item.deletedAt?.toISOString() ?? null, archivedAt: p.item.archivedAt?.toISOString() ?? null },
        })),
        wears: outfit.wears.map((w) => ({ id: w.id, wornAt: w.wornAt.toISOString(), notes: w.notes })),
      }}
    />
  );
}
