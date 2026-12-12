"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { Logo } from "@/components/brand/Logo";
import { IconCloset, IconOutfits, IconProfile, IconStudio } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

type Slug = "his" | "her";

const tabs = [
  { key: "closet", label: "Closet", href: "", Icon: IconCloset },
  { key: "studio", label: "Studio", href: "/studio", Icon: IconStudio },
  { key: "outfits", label: "Outfits", href: "/outfits", Icon: IconOutfits },
  { key: "profile", label: "Profile", href: "/profile", Icon: IconProfile },
] as const;

function activeTab(path: string, base: string) {
  const rest = path.slice(base.length);
  if (rest.startsWith("/studio")) return "studio";
  if (rest.startsWith("/outfits") || rest.startsWith("/history")) return "outfits";
  if (rest.startsWith("/profile") || rest.startsWith("/archive")) return "profile";
  return "closet";
}

/** Same section in the other closet, but never an item/outfit id (those belong to one closet). */
function switchHref(path: string, from: Slug, to: Slug) {
  const rest = path.slice(`/closet/${from}`.length);
  const section = ["/studio", "/outfits", "/history", "/profile", "/archive"].find((s) => rest.startsWith(s));
  return `/closet/${to}${section ?? ""}`;
}

export function ClosetSwitcher({ slug, className }: { slug: Slug; className?: string }) {
  const path = usePathname();
  return (
    <div className={cn("inline-flex rounded-full bg-white/70 p-1 ring-1 ring-line backdrop-blur", className)} role="tablist" aria-label="Switch closet">
      {(["his", "her"] as const).map((s) => (
        <Link
          key={s}
          href={switchHref(path, slug, s)}
          role="tab"
          aria-selected={s === slug}
          className={cn(
            "rounded-full px-4 py-1.5 text-[12px] font-bold tracking-[0.18em] transition-colors",
            s === slug ? (s === "his" ? "bg-burgundy text-ivory" : "bg-blush text-burgundy") : "text-muted hover:text-burgundy",
          )}
        >
          {s.toUpperCase()}
        </Link>
      ))}
    </div>
  );
}

export function ClosetNav({ slug }: { slug: Slug }) {
  const path = usePathname();
  const base = `/closet/${slug}`;
  const active = activeTab(path, base);

  useEffect(() => {
    document.cookie = `hanger_last_closet=${slug}; path=/; max-age=31536000; samesite=lax`;
  }, [slug]);

  return (
    <>
      {/* desktop / tablet top bar */}
      <header className="sticky top-0 z-30 hidden border-b border-line/70 bg-[var(--closet-bg)]/85 backdrop-blur-xl md:block">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-8 px-6">
          <Link href="/closets" aria-label="All closets"><Logo className="w-14" /></Link>
          <nav className="flex gap-1">
            {tabs.map(({ key, label, href }) => (
              <Link key={key} href={base + href}
                className={cn("rounded-full px-4 py-2 text-[15px] font-semibold transition-colors",
                  active === key ? "bg-[var(--accent-soft)] text-burgundy" : "text-muted hover:text-burgundy")}>
                {label}
              </Link>
            ))}
          </nav>
          <ClosetSwitcher slug={slug} className="ml-auto" />
        </div>
      </header>

      {/* mobile bottom bar */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-line/70 bg-[var(--closet-bg)]/90 backdrop-blur-xl md:hidden">
        <div className="mx-auto grid max-w-md grid-cols-4 pt-2">
          {tabs.map(({ key, label, href, Icon }) => (
            <Link key={key} href={base + href}
              className={cn("flex flex-col items-center gap-0.5 py-1 text-[11px] font-semibold transition-colors",
                active === key ? "text-burgundy" : "text-muted")}>
              <Icon className={cn("size-6 transition-transform", active === key && "scale-110")} />
              {label}
            </Link>
          ))}
        </div>
      </nav>
    </>
  );
}
