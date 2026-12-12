import Link from "next/link";
import { EmptyState } from "@/components/ui/EmptyState";

export default function NotFound() {
  return (
    <main className="flex min-h-[70dvh] items-center justify-center bg-ivory px-6">
      <EmptyState title="not on this rail" body="We couldn't find that page, or it belongs to another closet."
        action={<Link href="/closets" className="inline-flex h-11 items-center rounded-full bg-burgundy px-5 font-semibold text-ivory shadow-soft">Back to closets</Link>} />
    </main>
  );
}
