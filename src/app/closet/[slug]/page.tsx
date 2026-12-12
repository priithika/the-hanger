import Link from "next/link";
import { requireAuth } from "@/lib/auth/session";
import { CATEGORIES, categoryFromSlug } from "@/lib/catalog";
import { closetStats, listItems } from "@/server/items";
import { ItemGrid } from "@/components/closet/ItemGrid";
import { ClosetSwitcher } from "@/components/closet/ClosetNav";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconPlus, IconSearch } from "@/components/ui/icons";
import { Logo } from "@/components/brand/Logo";
import { cn } from "@/lib/cn";

export default async function ClosetPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: "his" | "her" }>;
  searchParams: Promise<{ c?: string; q?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const auth = await requireAuth();
  const category = categoryFromSlug(sp.c);
  const [stats, page] = await Promise.all([
    closetStats(auth, slug),
    listItems(auth, slug, { category, q: sp.q }),
  ]);
  const base = `/closet/${slug}`;
  const filtered = Boolean(category || sp.q);
  const chip = (active: boolean) =>
    cn("shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold transition-colors",
      active ? "bg-burgundy text-ivory" : "bg-white text-ink/75 ring-1 ring-line hover:text-burgundy");
  const qs = (c?: string) => {
    const p = new URLSearchParams();
    if (c) p.set("c", c);
    if (sp.q) p.set("q", sp.q);
    const s = p.toString();
    return s ? `${base}?${s}` : base;
  };

  return (
    <main className="mx-auto max-w-6xl px-4 md:px-6">
      {/* mobile header */}
      <div className="pt-safe flex items-center justify-between pt-3 md:hidden">
        <Link href="/closets" aria-label="All closets"><Logo className="w-20" /></Link>
        <ClosetSwitcher slug={slug} />
      </div>

      <section className="mt-6 flex items-end justify-between gap-4 md:mt-10">
        <div>
          <h1 className="font-script text-[34px] leading-none text-burgundy md:text-[42px]">{slug} closet</h1>
          <p className="mt-2 text-[15px] text-muted">
            {stats.total} {stats.total === 1 ? "piece" : "pieces"} · {stats.outfits} {stats.outfits === 1 ? "outfit" : "outfits"}
          </p>
        </div>
        <Link href={`${base}/add`}
          className="hidden h-11 items-center gap-2 rounded-full bg-burgundy px-5 text-[15px] font-semibold text-ivory shadow-soft transition hover:bg-burgundy-deep md:inline-flex">
          <IconPlus className="size-5" /> Add clothing
        </Link>
      </section>

      <form action={base} className="relative mt-6">
        {category && <input type="hidden" name="c" value={sp.c} />}
        <IconSearch className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted" />
        <input name="q" defaultValue={sp.q} type="search" placeholder="Search name, brand, colour…" enterKeyHint="search"
          className="h-12 w-full rounded-full bg-white pl-12 pr-4 text-[15px] ring-1 ring-line placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-burgundy/50" />
      </form>

      <nav className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0" aria-label="Categories">
        <Link href={qs()} className={chip(!category)}>All</Link>
        {CATEGORIES.map((c) => (
          <Link key={c.value} href={qs(c.slug)} className={chip(category === c.value)}>
            {c.label}
            {stats.byCategory[c.value] ? <span className="ml-1.5 opacity-60">{stats.byCategory[c.value]}</span> : null}
          </Link>
        ))}
      </nav>

      <section className="mt-6">
        {page.items.length ? (
          <ItemGrid key={`${sp.c}|${sp.q}`} slug={slug} initial={page.items} nextCursor={page.nextCursor} params={{ c: sp.c, q: sp.q }} />
        ) : filtered ? (
          <EmptyState title="nothing here yet" body="No pieces match that. Try another category or search." action={
            <Link href={base} className="font-semibold text-burgundy">Clear filters</Link>} />
        ) : (
          <EmptyState title="an empty closet" body="Photograph your favourite pieces to start building outfits." action={
            <Link href={`${base}/add`} className="inline-flex h-11 items-center gap-2 rounded-full bg-burgundy px-5 font-semibold text-ivory shadow-soft">
              <IconPlus className="size-5" /> Add your first piece
            </Link>} />
        )}
      </section>

      {/* mobile floating add button */}
      <Link href={`${base}/add`} aria-label="Add clothing"
        className="fixed bottom-24 right-5 z-30 grid size-14 place-items-center rounded-full bg-burgundy text-ivory shadow-lift transition active:scale-95 md:hidden"
        style={{ marginBottom: "env(safe-area-inset-bottom)" }}>
        <IconPlus className="size-7" />
      </Link>
    </main>
  );
}
