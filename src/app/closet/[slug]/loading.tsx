export default function Loading() {
  return (
    <main className="mx-auto max-w-6xl animate-pulse px-4 pt-10 md:px-6">
      <div className="h-10 w-48 rounded-full bg-[var(--accent-soft)]" />
      <div className="mt-6 h-12 rounded-full bg-white/70" />
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => <div key={i} className="aspect-[4/5] rounded-[var(--radius-card)] bg-white/70" />)}
      </div>
    </main>
  );
}
