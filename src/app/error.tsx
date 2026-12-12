"use client";

import { EmptyState } from "@/components/ui/EmptyState";

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="flex min-h-[70dvh] items-center justify-center px-6">
      <EmptyState title="something slipped" body="That didn't load. Your wardrobe is safe; try again."
        action={<button onClick={reset} className="h-11 rounded-full bg-burgundy px-5 font-semibold text-ivory shadow-soft">Try again</button>} />
    </main>
  );
}
