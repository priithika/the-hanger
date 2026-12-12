import Link from "next/link";
import { AddItemForm } from "@/components/closet/AddItemForm";
import { IconBack } from "@/components/ui/icons";
import { aiAvailable } from "@/server/ai";

export const metadata = { title: "Add clothing" };

export default async function AddPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <main className="pt-safe mx-auto max-w-xl px-4 md:px-6">
      <div className="flex items-center gap-2 pt-4 md:pt-8">
        <Link href={`/closet/${slug}`} aria-label="Back" className="-ml-2 grid size-10 place-items-center rounded-full text-burgundy hover:bg-[var(--accent-soft)]">
          <IconBack className="size-6" />
        </Link>
        <h1 className="font-script text-[28px] text-burgundy">add a piece</h1>
      </div>
      <p className="mb-6 mt-1 text-[15px] text-muted">Adding to {slug} closet.</p>
      <AddItemForm slug={slug} aiEnabled={aiAvailable()} />
    </main>
  );
}
