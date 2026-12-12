import Link from "next/link";
import { requireAuth } from "@/lib/auth/session";
import { listItems } from "@/server/items";
import { ItemGrid } from "@/components/closet/ItemGrid";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconBack } from "@/components/ui/icons";

export const metadata = { title: "Archive" };

export default async function ArchivePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const auth = await requireAuth();
  const page = await listItems(auth, slug, { archived: true });
  return (
    <main className="pt-safe mx-auto max-w-6xl px-4 md:px-6">
      <div className="flex items-center gap-2 pt-4 md:pt-8">
        <Link href={`/closet/${slug}/profile`} aria-label="Back" className="-ml-2 grid size-10 place-items-center rounded-full text-burgundy hover:bg-[var(--accent-soft)]">
          <IconBack className="size-6" />
        </Link>
        <h1 className="font-script text-[28px] text-burgundy">archive</h1>
      </div>
      <p className="mb-6 mt-1 text-[15px] text-muted">Pieces you&apos;ve put away. They stay out of the closet and the studio until you restore them.</p>
      {page.items.length ? (
        <ItemGrid slug={slug} initial={page.items} nextCursor={page.nextCursor} params={{ archived: true }} />
      ) : (
        <EmptyState title="nothing archived" body="Archive pieces you're not wearing right now. You can restore them any time." />
      )}
    </main>
  );
}
