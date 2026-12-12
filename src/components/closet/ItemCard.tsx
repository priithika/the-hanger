import Link from "next/link";
import { fileUrl } from "@/lib/storage/url";

export type CardItem = {
  id: string;
  name: string;
  brand: string | null;
  images: { thumbKey: string }[];
};

export function ItemCard({ item, href, index = 0 }: { item: CardItem; href: string; index?: number }) {
  const img = item.images[0];
  return (
    <Link href={href} className="group block animate-fade-up" style={{ animationDelay: `${Math.min(index, 12) * 30}ms` }}>
      <div className="relative aspect-[4/5] overflow-hidden rounded-[var(--radius-card)] bg-white shadow-soft transition-shadow duration-300 group-hover:shadow-lift">
        {img ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={fileUrl(img.thumbKey)} alt={item.name} loading="lazy" decoding="async"
            className="absolute inset-0 size-full object-contain p-3 transition-transform duration-500 ease-[var(--ease-soft)] group-hover:scale-[1.03]" />
        ) : null}
      </div>
      <div className="mt-2 px-1">
        <p className="truncate text-[14px] font-semibold text-ink">{item.name}</p>
        {item.brand && <p className="truncate text-[12px] text-muted">{item.brand}</p>}
      </div>
    </Link>
  );
}
