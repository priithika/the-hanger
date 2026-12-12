import Link from "next/link";
import { requireAuth } from "@/lib/auth/session";
import { closetStats } from "@/server/items";
import { logoutAction } from "@/app/(auth)/actions";
import { ClosetSwitcher } from "@/components/closet/ClosetNav";
import { CATEGORIES } from "@/lib/catalog";

export const metadata = { title: "Profile" };

export default async function ProfilePage({ params }: { params: Promise<{ slug: "his" | "her" }> }) {
  const { slug } = await params;
  const auth = await requireAuth();
  const stats = await closetStats(auth, slug);
  const max = Math.max(1, ...Object.values(stats.byCategory).map((n) => n ?? 0));
  const row = "flex items-center justify-between px-5 py-4 text-[15px] font-semibold text-ink hover:bg-ivory-deep/60";

  return (
    <main className="pt-safe mx-auto max-w-xl px-4 md:px-6">
      <div className="flex items-center justify-between pt-6 md:pt-10">
        <h1 className="font-script text-[34px] text-burgundy">{slug} closet</h1>
        <ClosetSwitcher slug={slug} className="md:hidden" />
      </div>
      <p className="mt-1 text-[15px] text-muted">{auth.email}</p>

      <section className="mt-6 grid grid-cols-3 gap-3">
        {[["pieces", stats.total], ["outfits", stats.outfits], ["times worn", stats.wears]].map(([label, n]) => (
          <div key={label} className="rounded-[var(--radius-card)] bg-white p-4 text-center shadow-soft">
            <p className="text-[26px] font-bold text-burgundy">{n}</p>
            <p className="text-[12px] font-semibold text-muted">{label}</p>
          </div>
        ))}
      </section>

      {stats.total > 0 && (
        <section className="mt-6 rounded-[var(--radius-card)] bg-white p-5 shadow-soft">
          <h2 className="mb-4 text-[13px] font-bold uppercase tracking-[0.18em] text-muted">By category</h2>
          <ul className="space-y-3">
            {CATEGORIES.filter((c) => stats.byCategory[c.value]).map((c) => (
              <li key={c.value} className="grid grid-cols-[96px_1fr_28px] items-center gap-3 text-[14px]">
                <span className="text-ink/80">{c.label}</span>
                <span className="h-2 overflow-hidden rounded-full bg-[var(--accent-soft)]">
                  <span className="block h-full rounded-full bg-burgundy" style={{ width: `${((stats.byCategory[c.value] ?? 0) / max) * 100}%` }} />
                </span>
                <span className="text-right font-semibold text-ink">{stats.byCategory[c.value]}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-6 divide-y divide-line overflow-hidden rounded-[var(--radius-card)] bg-white shadow-soft">
        <Link href={`/closet/${slug}/history`} className={row}>Wear history <span className="text-muted">›</span></Link>
        <Link href={`/closet/${slug}/archive`} className={row}>Archived pieces <span className="text-muted">›</span></Link>
        <Link href="/closets" className={row}>Whose wardrobe? <span className="text-muted">›</span></Link>
        <form action={logoutAction}>
          <button className={`${row} w-full text-danger`}>Sign out</button>
        </form>
      </section>
    </main>
  );
}
