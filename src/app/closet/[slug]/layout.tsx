import { notFound } from "next/navigation";
import { requireAuth } from "@/lib/auth/session";
import { getCloset, isClosetSlug } from "@/server/closets";
import { ClosetNav } from "@/components/closet/ClosetNav";

export default async function ClosetLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isClosetSlug(slug)) notFound();
  const auth = await requireAuth();
  await getCloset(auth, slug);
  return (
    <div data-closet={slug} className="min-h-dvh bg-[var(--closet-bg)]">
      <ClosetNav slug={slug} />
      <div className="pb-28 md:pb-12">{children}</div>
    </div>
  );
}
