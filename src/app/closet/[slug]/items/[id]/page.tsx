import { notFound } from "next/navigation";
import { requireAuth } from "@/lib/auth/session";
import { getItem } from "@/server/items";
import { NotFoundError } from "@/server/errors";
import { ItemDetail } from "@/components/closet/ItemDetail";
import { imageMode } from "@/server/ai-gateway";

// "Make product photo" runs an image model from this page's server action.
export const maxDuration = 60;

export default async function ItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ added?: string }>;
}) {
  const { slug, id } = await params;
  const { added } = await searchParams;
  const auth = await requireAuth();
  const item = await getItem(auth, slug, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });

  return (
    <ItemDetail
      slug={slug}
      justAdded={added === "1"}
      aiImages={imageMode() !== null}
      item={{
        id: item.id,
        name: item.name,
        category: item.category,
        subcategory: item.subcategory ?? "",
        colour: item.colour ?? "",
        brand: item.brand ?? "",
        size: item.size ?? "",
        season: item.season ?? "",
        occasion: item.occasion ?? "",
        style: item.style ?? "",
        description: item.description ?? "",
        archived: Boolean(item.archivedAt),
        createdAt: item.createdAt.toISOString(),
        outfitCount: item._count.outfitItems,
        images: item.images.map((i) => ({ id: i.id, key: i.storageKey, thumbKey: i.thumbKey, isPrimary: i.isPrimary })),
      }}
    />
  );
}
