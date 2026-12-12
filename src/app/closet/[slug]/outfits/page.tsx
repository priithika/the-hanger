import Link from "next/link";
import { requireAuth } from "@/lib/auth/session";
import { listOutfits } from "@/server/outfits";
import { OutfitGrid } from "@/components/outfits/OutfitGrid";
import { OutfitTabs } from "@/components/outfits/OutfitTabs";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconPlus } from "@/components/ui/icons";

export const metadata = { title: "Saved outfits" };

export default async function OutfitsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const auth = await requireAuth();
  const page = await listOutfits(auth, slug);
  return (
    <main className="pt-safe mx-auto max-w-6xl px-4 md:px-6">
      <div className="mt-6 flex items-end justify-between gap-4 md:mt-10">
        <h1 className="font-script text-[34px] leading-none text-burgundy md:text-[42px]">outfits</h1>
        <Link href={`/closet/${slug}/studio`} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-burgundy px-4 text-[14px] font-semibold text-ivory shadow-soft">
          <IconPlus className="size-4" /> New
        </Link>
      </div>
      <div className="mt-5"><OutfitTabs slug={slug} active="saved" /></div>
      <section className="mt-6">
        {page.outfits.length ? (
          <OutfitGrid slug={slug} initial={page.outfits} nextCursor={page.nextCursor} />
        ) : (
          <EmptyState title="no outfits yet" body="Put pieces together in the studio and save your favourite looks here."
            action={<Link href={`/closet/${slug}/studio`} className="inline-flex h-11 items-center rounded-full bg-burgundy px-5 font-semibold text-ivory shadow-soft">Open the studio</Link>} />
        )}
      </section>
    </main>
  );
}
