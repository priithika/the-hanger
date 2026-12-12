"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog, Dialog } from "@/components/ui/Dialog";
import { Field, FormMessage, Input, Textarea } from "@/components/ui/Field";
import { Toast } from "@/components/ui/Toast";
import { IconBack, IconTrash } from "@/components/ui/icons";
import { categoryLabel } from "@/lib/catalog";
import { fileUrl } from "@/lib/storage/url";
import type { Category } from "@/generated/prisma/enums";
import {
  deleteOutfitAction, deleteWearAction, duplicateOutfitAction, markWornAction,
} from "@/app/closet/[slug]/outfits/actions";
import { OutfitPreview, type PreviewPiece } from "./OutfitPreview";

type Piece = PreviewPiece & {
  item: PreviewPiece["item"] & { id: string; category: Category; deletedAt: string | null; archivedAt: string | null };
};

type Detail = {
  id: string;
  name: string;
  description: string | null;
  occasion: string | null;
  tags: string[];
  deleted: boolean;
  createdAt: string;
  canvasWidth: number;
  canvasHeight: number;
  items: Piece[];
  wears: { id: string; wornAt: string; notes: string | null }[];
};

const fmt = (d: string, long = false) =>
  new Date(d).toLocaleDateString(undefined, { day: "numeric", month: long ? "long" : "short", year: "numeric", timeZone: "UTC" });

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function OutfitDetail({ slug, outfit, justSaved }: { slug: string; outfit: Detail; justSaved?: boolean }) {
  const router = useRouter();
  const base = `/closet/${slug}`;
  const [toast, setToast] = useState<string | undefined>(justSaved ? "Outfit saved" : undefined);
  const [error, setError] = useState<string>();
  const [wornOpen, setWornOpen] = useState(false);
  const [wornAt, setWornAt] = useState(today());
  const [notes, setNotes] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, start] = useTransition();

  const act = (fn: () => Promise<{ error?: string; id?: string }>, after: (r: { id?: string }) => void) =>
    start(async () => {
      setError(undefined);
      const res = await fn();
      if (res.error) return setError(res.error);
      after(res);
    });

  return (
    <main className="pt-safe mx-auto max-w-5xl px-4 md:px-6">
      <div className="flex items-center justify-between pt-4 md:pt-8">
        <Link href={`${base}/outfits`} aria-label="Back" className="-ml-2 grid size-10 place-items-center rounded-full text-burgundy hover:bg-[var(--accent-soft)]">
          <IconBack className="size-6" />
        </Link>
        {!outfit.deleted && (
          <Link href={`${base}/studio?outfit=${outfit.id}`} className="rounded-full px-4 py-2 text-sm font-semibold text-burgundy hover:bg-[var(--accent-soft)]">
            Edit
          </Link>
        )}
      </div>

      <div className="mt-2 grid gap-8 md:grid-cols-[1.1fr_1fr] md:gap-12">
        <OutfitPreview pieces={outfit.items} canvasWidth={outfit.canvasWidth} canvasHeight={outfit.canvasHeight}
          className="rounded-[28px] shadow-soft ring-1 ring-line/60" />

        <section className="pb-8">
          {outfit.deleted && (
            <p className="mb-4 rounded-2xl bg-ivory-deep px-4 py-3 text-sm text-muted">This outfit was deleted. It&apos;s kept here because it&apos;s in your wear history.</p>
          )}
          {outfit.occasion && <p className="text-[12px] font-bold uppercase tracking-[0.2em] text-muted">{outfit.occasion}</p>}
          <h1 className="mt-1 text-[28px] font-bold leading-tight text-ink">{outfit.name}</h1>
          <p className="mt-1 text-[13px] text-muted">Created {fmt(outfit.createdAt, true)}</p>
          {outfit.tags.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {outfit.tags.map((t) => <span key={t} className="rounded-full bg-blush-soft px-2.5 py-1 text-[12px] font-semibold text-burgundy">{t}</span>)}
            </div>
          )}
          {outfit.description && <p className="mt-4 whitespace-pre-line text-[15px] leading-relaxed text-ink/85">{outfit.description}</p>}

          {!outfit.deleted && (
            <div className="mt-6 flex flex-wrap gap-2">
              <Button onClick={() => setWornOpen(true)}>Mark as worn</Button>
              <Button variant="secondary" loading={pending && !wornOpen && !confirmDelete}
                onClick={() => act(() => duplicateOutfitAction(slug, outfit.id), (r) => router.push(`${base}/outfits/${r.id}?saved=1`))}>
                Duplicate
              </Button>
              <Button variant="ghost" className="text-danger" onClick={() => setConfirmDelete(true)}>
                <IconTrash className="size-4" /> Delete
              </Button>
            </div>
          )}
          <div className="mt-3"><FormMessage>{error}</FormMessage></div>

          <h2 className="mt-8 text-[13px] font-bold uppercase tracking-[0.18em] text-muted">Pieces</h2>
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-[var(--radius-card)] bg-white shadow-soft">
            {[...outfit.items].sort((a, b) => b.zIndex - a.zIndex).map((p) => {
              const gone = Boolean(p.item.deletedAt);
              const inner = (
                <>
                  <span className="size-12 shrink-0 overflow-hidden rounded-xl bg-ivory">
                    {p.item.images[0] && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={fileUrl(p.item.images[0].thumbKey)} alt="" className="size-full object-contain p-1" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-ink">{p.item.name}</span>
                    <span className="block text-[12px] text-muted">
                      {categoryLabel(p.item.category)}{gone ? " · removed from closet" : p.item.archivedAt ? " · archived" : ""}
                    </span>
                  </span>
                </>
              );
              return (
                <li key={p.id}>
                  {gone ? (
                    <div className="flex items-center gap-3 px-4 py-3 opacity-60">{inner}</div>
                  ) : (
                    <Link href={`${base}/items/${p.item.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-ivory-deep/50">{inner}</Link>
                  )}
                </li>
              );
            })}
          </ul>

          <h2 className="mt-8 text-[13px] font-bold uppercase tracking-[0.18em] text-muted">Worn</h2>
          {outfit.wears.length === 0 ? (
            <p className="mt-2 text-[14px] text-muted">Not worn yet.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {outfit.wears.map((w) => (
                <li key={w.id} className="flex items-start justify-between gap-3 rounded-2xl bg-white px-4 py-3 shadow-soft">
                  <div>
                    <p className="text-[15px] font-semibold text-ink">{fmt(w.wornAt, true)}</p>
                    {w.notes && <p className="mt-0.5 text-[14px] text-muted">{w.notes}</p>}
                  </div>
                  <button aria-label="Remove entry" className="text-[12px] font-semibold text-muted hover:text-danger"
                    onClick={() => act(() => deleteWearAction(slug, w.id), () => { setToast("Entry removed"); router.refresh(); })}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <Dialog open={wornOpen} onClose={() => setWornOpen(false)} label="Mark as worn">
        <h2 className="font-script text-[26px] text-burgundy">wore it</h2>
        <div className="mt-4 space-y-4">
          <Field label="Date">
            <Input type="date" value={wornAt} max={today()} onChange={(e) => setWornAt(e.target.value)} />
          </Field>
          <Field label="Notes">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Where to, how it felt… (optional)" className="min-h-20" maxLength={1000} />
          </Field>
          <FormMessage>{error}</FormMessage>
          <div className="flex gap-2 pb-2">
            <Button variant="secondary" onClick={() => setWornOpen(false)}>Cancel</Button>
            <Button className="flex-1" loading={pending}
              onClick={() => act(() => markWornAction(slug, outfit.id, wornAt, notes), () => {
                setWornOpen(false);
                setNotes("");
                setToast("Added to your history");
                router.refresh();
              })}>
              Save
            </Button>
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete "${outfit.name}"?`}
        body={outfit.wears.length ? "It leaves your saved outfits, but stays in your wear history." : "This outfit will be removed. Your clothes stay in your closet."}
        confirmLabel="Delete"
        busy={pending}
        onConfirm={() => act(() => deleteOutfitAction(slug, outfit.id), () => router.replace(`${base}/outfits`))}
      />
      <Toast message={toast} onDone={() => setToast(undefined)} />
    </main>
  );
}
