import Link from "next/link";
import { AddItemForm } from "@/components/closet/AddItemForm";
import { OutfitExtractor } from "@/components/closet/OutfitExtractor";
import { IconBack, IconSparkle } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { aiAvailable } from "@/server/ai";
import { lensAvailable } from "@/server/lens";

export const metadata = { title: "Add clothing" };

// Saving a piece picked from "Find it online" fetches the shop's photo first.
export const maxDuration = 60;

export default async function AddPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ mode?: string }>;
}) {
  const { slug } = await params;
  const { mode } = await searchParams;
  const outfit = mode === "outfit";
  const tab = (active: boolean) =>
    cn("flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full text-[14px] font-semibold transition",
      active ? "bg-white text-burgundy shadow-soft" : "text-muted hover:text-burgundy");

  return (
    <main className="pt-safe mx-auto max-w-xl px-4 md:px-6">
      <div className="flex items-center gap-2 pt-4 md:pt-8">
        <Link href={`/closet/${slug}`} aria-label="Back" className="-ml-2 grid size-10 place-items-center rounded-full text-burgundy hover:bg-[var(--accent-soft)]">
          <IconBack className="size-6" />
        </Link>
        <h1 className="font-script text-[28px] text-burgundy">add a piece</h1>
      </div>
      <p className="mb-5 mt-1 text-[15px] text-muted">Adding to {slug} closet.</p>

      <nav aria-label="How to add" className="mb-6 flex gap-1 rounded-full bg-[var(--accent-soft)] p-1">
        <Link href={`/closet/${slug}/add`} replace className={tab(!outfit)} aria-current={!outfit ? "page" : undefined}>
          One item
        </Link>
        <Link href={`/closet/${slug}/add?mode=outfit`} replace className={tab(outfit)} aria-current={outfit ? "page" : undefined}>
          <IconSparkle className="size-4" /> From an outfit photo
        </Link>
      </nav>

      {outfit ? <OutfitExtractor slug={slug} lens={lensAvailable()} /> : <AddItemForm slug={slug} aiEnabled={aiAvailable()} />}
    </main>
  );
}
