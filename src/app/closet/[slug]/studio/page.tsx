import { notFound } from "next/navigation";
import { requireAuth } from "@/lib/auth/session";
import { getOutfit, studioItems } from "@/server/outfits";
import { NotFoundError } from "@/server/errors";
import { Studio, type Placed, type TrayItem } from "@/components/outfits/Studio";

export const metadata = { title: "Outfit Studio" };

export default async function StudioPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ outfit?: string; add?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const auth = await requireAuth();
  const [rows, outfit] = await Promise.all([
    studioItems(auth, slug),
    sp.outfit
      ? getOutfit(auth, slug, sp.outfit).catch((e) => {
          if (e instanceof NotFoundError) notFound();
          throw e;
        })
      : null,
  ]);

  const toTray = (r: { id: string; name: string; category: TrayItem["category"]; images: { thumbKey: string; width: number; height: number }[] }): TrayItem | null =>
    r.images[0] ? { id: r.id, name: r.name, category: r.category, thumbKey: r.images[0].thumbKey, width: r.images[0].width, height: r.images[0].height } : null;

  const items = rows.map(toTray).filter((x): x is TrayItem => x !== null);
  // Pieces already in an outfit stay renderable even if archived since; deleted ones show as "unavailable".
  if (outfit) {
    for (const p of outfit.items) {
      if (!p.item.deletedAt && !items.some((i) => i.id === p.item.id)) {
        const t = toTray(p.item);
        if (t) items.push(t);
      }
    }
  }

  const placed: Placed[] = (outfit?.items ?? [])
    .filter((p) => !p.item.deletedAt)
    .map((p) => ({ key: p.id, itemId: p.item.id, x: p.positionX, y: p.positionY, w: p.width, h: p.height, r: p.rotation, z: p.zIndex }));

  return (
    <Studio
      key={outfit?.id ?? "new"}
      slug={slug}
      items={items}
      outfitId={outfit?.id}
      initialPlaced={placed}
      initialMeta={{
        name: outfit?.name ?? "",
        description: outfit?.description ?? "",
        occasion: outfit?.occasion ?? "",
        tags: outfit?.tags ?? [],
      }}
      addItemId={sp.add}
    />
  );
}
