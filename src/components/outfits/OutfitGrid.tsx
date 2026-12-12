"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { loadMoreOutfits } from "@/app/closet/[slug]/outfits/actions";
import { OutfitPreview, type PreviewPiece } from "./OutfitPreview";

export type OutfitCard = {
  id: string;
  name: string;
  occasion: string | null;
  createdAt: Date | string;
  canvasWidth: number;
  canvasHeight: number;
  items: (PreviewPiece & { item: PreviewPiece["item"] & { deletedAt: Date | string | null } })[];
  _count: { wears: number };
  wears: { wornAt: Date | string }[];
};

const fmt = (d: Date | string) => new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function OutfitGrid({ slug, initial, nextCursor }: { slug: string; initial: OutfitCard[]; nextCursor: string | null }) {
  const [outfits, setOutfits] = useState(initial);
  const [cursor, setCursor] = useState(nextCursor);
  const [pending, start] = useTransition();
  return (
    <>
      <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
        {outfits.map((o, i) => (
          <Link key={o.id} href={`/closet/${slug}/outfits/${o.id}`} className="group block animate-fade-up" style={{ animationDelay: `${Math.min(i, 10) * 35}ms` }}>
            <div className="overflow-hidden rounded-[var(--radius-card)] shadow-soft ring-1 ring-line/60 transition-shadow group-hover:shadow-lift">
              <OutfitPreview pieces={o.items} canvasWidth={o.canvasWidth} canvasHeight={o.canvasHeight} />
            </div>
            <div className="mt-2 px-1">
              <p className="truncate text-[14px] font-semibold text-ink">{o.name}</p>
              <p className="truncate text-[12px] text-muted">
                {[o.occasion, `${o.items.length} ${o.items.length === 1 ? "piece" : "pieces"}`].filter(Boolean).join(" · ")}
              </p>
              <p className="truncate text-[12px] text-muted">
                {o._count.wears ? `Worn ${o._count.wears}× · last ${fmt(o.wears[0].wornAt)}` : `Created ${fmt(o.createdAt)}`}
              </p>
            </div>
          </Link>
        ))}
      </div>
      {cursor && (
        <div className="mt-8 flex justify-center">
          <Button variant="secondary" loading={pending} onClick={() => start(async () => {
            const res = await loadMoreOutfits(slug, cursor);
            setOutfits((p) => [...p, ...(res.outfits as OutfitCard[])]);
            setCursor(res.nextCursor);
          })}>Show more</Button>
        </div>
      )}
    </>
  );
}
