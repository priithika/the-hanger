import Link from "next/link";
import { cookies } from "next/headers";
import { HangerMark, Logo } from "@/components/brand/Logo";
import { requireAuth } from "@/lib/auth/session";
import { listClosets, slugFor } from "@/server/closets";
import { logoutAction } from "@/app/(auth)/actions";
import { cn } from "@/lib/cn";

export const metadata = { title: "Whose wardrobe?" };

export default async function ClosetPicker() {
  const auth = await requireAuth();
  const closets = await listClosets(auth);
  const last = (await cookies()).get("hanger_last_closet")?.value;

  return (
    <main className="pt-safe pb-safe flex min-h-dvh flex-col bg-ivory px-5">
      <header className="flex items-center justify-between py-4">
        <Logo className="w-24" />
        <form action={logoutAction}>
          <button className="rounded-full px-3 py-2 text-sm font-semibold text-muted hover:text-burgundy">Sign out</button>
        </form>
      </header>

      <section className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center pb-10">
        <h1 className="mb-8 text-center font-script text-[34px] text-burgundy animate-fade-up">whose wardrobe?</h1>
        <div className="grid gap-4 sm:grid-cols-2">
          {closets.map((c, i) => {
            const slug = slugFor(c.ownerType);
            const his = c.ownerType === "HIS";
            return (
              <Link
                key={c.id}
                href={`/closet/${slug}`}
                style={{ animationDelay: `${80 + i * 80}ms` }}
                className={cn(
                  "group relative flex aspect-[4/3] flex-col justify-between overflow-hidden rounded-[28px] p-7 shadow-soft animate-fade-up",
                  "transition-transform duration-300 ease-[var(--ease-soft)] hover:-translate-y-1 hover:shadow-lift active:scale-[0.985]",
                  his ? "bg-burgundy text-ivory" : "bg-blush text-burgundy",
                )}
              >
                <div className="flex items-start justify-between">
                  <span className="text-[13px] font-bold tracking-[0.25em]">{his ? "HIS" : "HER"}</span>
                  {last === slug && (
                    <span className={cn("rounded-full px-2.5 py-1 text-[11px] font-semibold",
                      his ? "bg-ivory/15" : "bg-burgundy/10")}>last opened</span>
                  )}
                </div>
                <HangerMark className="mx-auto w-32 opacity-90 transition-transform duration-500 group-hover:-translate-y-1" />
                <div className="flex items-end justify-between">
                  <span className="font-script text-[26px] leading-none">{his ? "his closet" : "her closet"}</span>
                  <span className="text-sm opacity-80">
                    {c._count.items} {c._count.items === 1 ? "piece" : "pieces"}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
    </main>
  );
}
