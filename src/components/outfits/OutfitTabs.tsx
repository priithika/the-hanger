import Link from "next/link";
import { cn } from "@/lib/cn";

export function OutfitTabs({ slug, active }: { slug: string; active: "saved" | "history" }) {
  const tab = (on: boolean) =>
    cn("rounded-full px-4 py-2 text-[14px] font-semibold transition-colors", on ? "bg-burgundy text-ivory" : "text-muted hover:text-burgundy");
  return (
    <nav className="inline-flex rounded-full bg-white p-1 ring-1 ring-line" aria-label="Outfits">
      <Link href={`/closet/${slug}/outfits`} className={tab(active === "saved")}>Saved</Link>
      <Link href={`/closet/${slug}/history`} className={tab(active === "history")}>Worn</Link>
    </nav>
  );
}
