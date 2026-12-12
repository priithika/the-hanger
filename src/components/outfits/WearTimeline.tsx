"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { loadMoreWears } from "@/app/closet/[slug]/outfits/actions";
import { OutfitPreview, type PreviewPiece } from "./OutfitPreview";

type Wear = {
  id: string;
  wornAt: Date | string;
  notes: string | null;
  outfit: { id: string; name: string; occasion: string | null; deletedAt: Date | string | null; items: PreviewPiece[] };
};

const monthKey = (d: Date) => `${d.getUTCFullYear()}-${d.getUTCMonth()}`;

export function WearTimeline({ slug, initial, nextCursor }: { slug: string; initial: Wear[]; nextCursor: string | null }) {
  const [wears, setWears] = useState(initial);
  const [cursor, setCursor] = useState(nextCursor);
  const [pending, start] = useTransition();

  const groups: { label: string; items: Wear[] }[] = [];
  for (const w of wears) {
    const d = new Date(w.wornAt);
    const label = d.toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
    const last = groups[groups.length - 1];
    if (last && monthKey(new Date(last.items[0].wornAt)) === monthKey(d)) last.items.push(w);
    else groups.push({ label, items: [w] });
  }

  return (
    <div className="space-y-8">
      {groups.map((g) => (
        <section key={g.label}>
          <h2 className="sticky top-0 z-10 -mx-4 bg-[var(--closet-bg)]/90 px-4 py-2 text-[13px] font-bold uppercase tracking-[0.18em] text-muted backdrop-blur md:top-16">
            {g.label}
          </h2>
          <ol className="relative mt-2 space-y-3 border-l border-line pl-5">
            {g.items.map((w) => {
              const d = new Date(w.wornAt);
              return (
                <li key={w.id} className="relative animate-fade-up">
                  <span className="absolute -left-[26px] top-5 size-2.5 rounded-full bg-burgundy ring-4 ring-[var(--closet-bg)]" />
                  <Link href={`/closet/${slug}/outfits/${w.outfit.id}`}
                    className="flex gap-4 rounded-[var(--radius-card)] bg-white p-3 shadow-soft transition-shadow hover:shadow-lift">
                    <OutfitPreview pieces={w.outfit.items} className="w-20 shrink-0 rounded-xl" />
                    <div className="min-w-0 py-1">
                      <p className="text-[12px] font-semibold text-muted">
                        {d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" })}
                      </p>
                      <p className="truncate text-[16px] font-semibold text-ink">{w.outfit.name}</p>
                      {w.outfit.occasion && <p className="text-[13px] text-muted">{w.outfit.occasion}</p>}
                      {w.notes && <p className="mt-1 line-clamp-2 text-[14px] text-ink/75">{w.notes}</p>}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      {cursor && (
        <div className="flex justify-center">
          <Button variant="secondary" loading={pending} onClick={() => start(async () => {
            const res = await loadMoreWears(slug, cursor);
            setWears((p) => [...p, ...(res.wears as Wear[])]);
            setCursor(res.nextCursor);
          })}>Show more</Button>
        </div>
      )}
    </div>
  );
}
