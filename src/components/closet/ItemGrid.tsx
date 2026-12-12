"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { loadMoreItems } from "@/app/closet/[slug]/actions";
import { ItemCard, type CardItem } from "./ItemCard";

export function ItemGrid({
  slug,
  initial,
  nextCursor,
  params,
}: {
  slug: string;
  initial: CardItem[];
  nextCursor: string | null;
  params: { c?: string; q?: string; archived?: boolean };
}) {
  const [items, setItems] = useState(initial);
  const [cursor, setCursor] = useState(nextCursor);
  const [pending, start] = useTransition();

  return (
    <>
      <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {items.map((item, i) => (
          <ItemCard key={item.id} item={item} index={i} href={`/closet/${slug}/items/${item.id}`} />
        ))}
      </div>
      {cursor && (
        <div className="mt-8 flex justify-center">
          <Button variant="secondary" loading={pending}
            onClick={() => start(async () => {
              const res = await loadMoreItems(slug, params, cursor);
              setItems((prev) => [...prev, ...res.items]);
              setCursor(res.nextCursor);
            })}>
            Show more
          </Button>
        </div>
      )}
    </>
  );
}
