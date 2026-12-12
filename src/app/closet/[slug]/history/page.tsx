import Link from "next/link";
import { requireAuth } from "@/lib/auth/session";
import { listWears } from "@/server/outfits";
import { OutfitTabs } from "@/components/outfits/OutfitTabs";
import { WearTimeline } from "@/components/outfits/WearTimeline";
import { EmptyState } from "@/components/ui/EmptyState";

export const metadata = { title: "Wear history" };

export default async function HistoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const auth = await requireAuth();
  const page = await listWears(auth, slug);
  return (
    <main className="pt-safe mx-auto max-w-3xl px-4 md:px-6">
      <h1 className="mt-6 font-script text-[34px] leading-none text-burgundy md:mt-10 md:text-[42px]">outfits</h1>
      <div className="mt-5"><OutfitTabs slug={slug} active="history" /></div>
      <section className="mt-6">
        {page.wears.length ? (
          <WearTimeline slug={slug} initial={page.wears} nextCursor={page.nextCursor} />
        ) : (
          <EmptyState title="nothing worn yet" body="Open a saved outfit and tap “Mark as worn” to start your diary."
            action={<Link href={`/closet/${slug}/outfits`} className="font-semibold text-burgundy">See saved outfits</Link>} />
        )}
      </section>
    </main>
  );
}
