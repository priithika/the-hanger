"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { FormMessage } from "@/components/ui/Field";
import { Toast } from "@/components/ui/Toast";
import { IconBack, IconImage, IconSparkle, IconStar, IconTrash } from "@/components/ui/icons";
import { categoryLabel } from "@/lib/catalog";
import { MAX_REQUEST_BYTES, compressImage, totalBytes } from "@/lib/compress";
import { FinderError, MODEL_MB, cutOutItem, disposeFinder, type LoadProgress } from "@/lib/outfit-finder";
import { fileUrl } from "@/lib/storage/url";
import { cn } from "@/lib/cn";
import type { Category } from "@/generated/prisma/enums";
import {
  addImagesAction, addMainPhotoAction, archiveAction, deleteItemAction, removeImageAction, setPrimaryAction, updateItemAction,
} from "@/app/closet/[slug]/items/actions";
import { productPhotoAction } from "@/app/closet/[slug]/ai-actions";
import { ItemFields, type ItemValues } from "./ItemFields";

type Img = { id: string; key: string; thumbKey: string; isPrimary: boolean };
export type DetailItem = ItemValues & {
  id: string;
  archived: boolean;
  createdAt: string;
  outfitCount: number;
  images: Img[];
};

export function ItemDetail({ slug, item, justAdded, aiImages }: { slug: string; item: DetailItem; justAdded?: boolean; aiImages?: boolean }) {
  const router = useRouter();
  const [active, setActive] = useState<string | undefined>(item.images.find((i) => i.isPrimary)?.id ?? item.images[0]?.id);
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<ItemValues>(item);
  const [error, setError] = useState<string>();
  const [toast, setToast] = useState<string | undefined>(justAdded ? "Added to your closet" : undefined);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, start] = useTransition();
  const [making, startMaking] = useTransition();
  const [photoError, setPhotoError] = useState<string>();
  const [cutting, setCutting] = useState(false);
  const [cutProgress, setCutProgress] = useState<LoadProgress | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const base = `/closet/${slug}`;
  const current = item.images.find((i) => i.id === active) ?? item.images[0];
  const busyPhoto = making || cutting;

  useEffect(() => () => disposeFinder(), []);

  /** Cuts the item out of the photo on screen, on this device, and makes that the main photo. */
  async function cutOut() {
    if (!current) return;
    setPhotoError(undefined);
    setCutting(true);
    setCutProgress(null);
    try {
      const res = await fetch(fileUrl(current.key));
      if (!res.ok) return setPhotoError("Couldn't open that photo. Try again.");
      const cut = await cutOutItem(await res.blob(), item.category as Category, item.subcategory, setCutProgress);
      setCutProgress(null);
      if (!cut) return setPhotoError(`Couldn't find the ${item.name.toLowerCase()} in this photo. Try a photo where it's clearly visible.`);
      const fd = new FormData();
      fd.append("photos", new File([cut], cut.type === "image/png" ? "cutout.png" : "cutout.webp", { type: cut.type }));
      const saved = await addMainPhotoAction(slug, item.id, fd);
      if (saved.error) return setPhotoError(saved.error);
      setActive(undefined);
      setToast("Cutout added as the main photo");
      router.refresh();
    } catch (e) {
      if (e instanceof FinderError) {
        setPhotoError(e.code === "load" ? "Couldn't load the clothes finder. Check your connection and try again." : e.message);
      } else {
        console.error(e);
        setPhotoError("Couldn't cut it out just now. Try again.");
      }
    } finally {
      setCutting(false);
      setCutProgress(null);
    }
  }

  const run = (fn: () => Promise<{ error?: string }>, success?: string) =>
    start(async () => {
      setError(undefined);
      let res: { error?: string };
      try {
        res = await fn();
      } catch {
        return setError("Couldn't save just now. Check your connection and try again.");
      }
      if (res.error) return setError(res.error);
      if (success) setToast(success);
      router.refresh();
    });

  const details: [string, string][] = (
    [
      ["Category", categoryLabel(item.category as Category)],
      ["Type", item.subcategory],
      ["Colour", item.colour],
      ["Brand", item.brand],
      ["Size", item.size],
      ["Season", item.season],
      ["Occasion", item.occasion],
      ["Style", item.style],
    ] as [string, string][]
  ).filter(([, v]) => v);

  return (
    <main className="pt-safe mx-auto max-w-5xl px-4 md:px-6">
      <div className="flex items-center justify-between pt-4 md:pt-8">
        <Link href={item.archived ? `${base}/archive` : base} aria-label="Back"
          className="-ml-2 grid size-10 place-items-center rounded-full text-burgundy hover:bg-[var(--accent-soft)]">
          <IconBack className="size-6" />
        </Link>
        {!editing && (
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>Edit</Button>
        )}
      </div>

      <div className="mt-2 grid gap-8 md:grid-cols-[1.1fr_1fr] md:gap-12">
        {/* photos */}
        <section>
          <div className="relative aspect-square overflow-hidden rounded-[28px] bg-white shadow-soft md:aspect-[4/5]">
            {current && (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={current.id} src={fileUrl(current.key)} alt={item.name} className="absolute inset-0 size-full animate-fade-in object-contain p-4" />
            )}
            {item.archived && (
              <span className="absolute left-4 top-4 rounded-full bg-ink/80 px-3 py-1 text-xs font-semibold text-ivory">Archived</span>
            )}
          </div>
          <div className="no-scrollbar -mx-1 mt-3 flex gap-2 overflow-x-auto p-1">
            {item.images.map((img) => (
              <button key={img.id} type="button" onClick={() => setActive(img.id)} aria-label="Show photo"
                className={cn("relative size-16 shrink-0 overflow-hidden rounded-xl bg-white ring-1 ring-line",
                  img.id === current?.id && "ring-2 ring-burgundy")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={fileUrl(img.thumbKey)} alt="" className="size-full object-contain p-1" />
                {img.isPrimary && <IconStar filled className="absolute right-1 top-1 size-3.5 text-burgundy" />}
              </button>
            ))}
            {item.images.length < 8 && (
              <button type="button" onClick={() => fileInput.current?.click()} disabled={pending} aria-label="Add photos"
                className="grid size-16 shrink-0 place-items-center rounded-xl bg-[var(--accent-soft)] text-burgundy ring-1 ring-line">
                <IconImage className="size-6" />
              </button>
            )}
            <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={async (e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (!files.length) return;
              setError(undefined);
              setToast("Preparing photos…");
              const ready: File[] = [];
              for (const f of files) ready.push(await compressImage(f));
              setToast(undefined);
              if (totalBytes(ready) > MAX_REQUEST_BYTES) {
                return setError("Those photos are too big to add together. Try fewer at a time.");
              }
              const fd = new FormData();
              ready.forEach((f) => fd.append("photos", f));
              run(() => addImagesAction(slug, item.id, fd), files.length === 1 ? "Photo added" : "Photos added");
            }} />
          </div>
          {current && (item.images.length > 1 || !item.archived) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {!item.archived && item.images.length < 8 && (
                <Button size="sm" variant="soft" loading={cutting} disabled={pending || making} onClick={cutOut}>
                  <IconSparkle className="size-4" /> {cutting ? "Cutting out…" : "Cut out from photo"}
                </Button>
              )}
              {aiImages && !item.archived && item.images.length < 8 && (
                <Button size="sm" variant="ghost" loading={making} disabled={pending || cutting}
                  onClick={() => startMaking(async () => {
                    setPhotoError(undefined);
                    let res: { error?: string };
                    try {
                      res = await productPhotoAction(slug, item.id, current.id);
                    } catch {
                      return setPhotoError("Couldn't reach the server. Check your connection and try again.");
                    }
                    if (res.error) return setPhotoError(res.error);
                    setActive(undefined);
                    setToast("Product photo added");
                    router.refresh();
                  })}>
                  <IconSparkle className="size-4" /> {making ? "Making AI photo…" : "AI product photo"}
                </Button>
              )}
              {item.images.length > 1 && !current.isPrimary && (
                <Button size="sm" variant="soft" disabled={pending || busyPhoto} onClick={() => run(() => setPrimaryAction(slug, item.id, current.id), "Main photo updated")}>
                  <IconStar className="size-4" /> Make main photo
                </Button>
              )}
              {item.images.length > 1 && (
                <Button size="sm" variant="ghost" disabled={pending || busyPhoto} onClick={() => run(() => removeImageAction(slug, item.id, current.id), "Photo removed")}>
                  Remove photo
                </Button>
              )}
            </div>
          )}
          {making && (
            <p className="mt-2 text-[13px] text-muted" role="status">
              Making an AI product photo of {item.name.toLowerCase()}. Takes about 20 seconds.
            </p>
          )}
          {cutting && (
            <p className="mt-2 text-[13px] text-muted" role="status">
              {cutProgress
                ? `Getting the clothes finder ready… ${Math.round((cutProgress.loaded / cutProgress.total) * 100)}% (one-time ${MODEL_MB} MB download)`
                : `Cutting out the ${item.name.toLowerCase()} on this device…`}
            </p>
          )}
          {photoError && <div className="mt-2"><FormMessage>{photoError}</FormMessage></div>}
        </section>

        {/* details */}
        <section className="pb-8">
          {editing ? (
            <div className="space-y-6">
              <ItemFields values={values} onChange={setValues} />
              <FormMessage>{error}</FormMessage>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => { setValues(item); setEditing(false); setError(undefined); }}>Cancel</Button>
                <Button className="flex-1" loading={pending} onClick={() => start(async () => {
                  const fd = new FormData();
                  Object.entries(values).forEach(([k, v]) => fd.append(k, v));
                  const res = await updateItemAction(slug, item.id, fd);
                  if (res.error) return setError(res.error);
                  setEditing(false);
                  setToast("Saved");
                  router.refresh();
                })}>Save changes</Button>
              </div>
            </div>
          ) : (
            <>
              <p className="text-[12px] font-bold uppercase tracking-[0.2em] text-muted">{categoryLabel(item.category as Category)}</p>
              <h1 className="mt-1 text-[28px] font-bold leading-tight text-ink">{item.name}</h1>
              {item.brand && <p className="mt-1 text-[17px] text-muted">{item.brand}</p>}

              <dl className="mt-6 grid grid-cols-2 gap-x-4 gap-y-4 rounded-[var(--radius-card)] bg-white p-5 shadow-soft">
                {details.map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-[12px] font-semibold text-muted">{k}</dt>
                    <dd className="text-[15px] text-ink">{v}</dd>
                  </div>
                ))}
              </dl>
              {item.description && <p className="mt-5 whitespace-pre-line text-[15px] leading-relaxed text-ink/85">{item.description}</p>}
              <p className="mt-5 text-[13px] text-muted">
                Added {new Date(item.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}
                {item.outfitCount > 0 && ` · in ${item.outfitCount} ${item.outfitCount === 1 ? "outfit" : "outfits"}`}
              </p>

              <FormMessage>{error}</FormMessage>

              <div className="mt-8 flex flex-wrap gap-2">
                {!item.archived && (
                  <Link href={`${base}/studio?add=${item.id}`}
                    className="inline-flex h-11 items-center rounded-full bg-burgundy px-5 text-[15px] font-semibold text-ivory shadow-soft">
                    Style it
                  </Link>
                )}
                <Button variant="secondary" disabled={pending}
                  onClick={() => run(() => archiveAction(slug, item.id, !item.archived), item.archived ? "Restored to your closet" : "Archived")}>
                  {item.archived ? "Restore" : "Archive"}
                </Button>
                <Button variant="ghost" className="text-danger" onClick={() => setConfirmDelete(true)}>
                  <IconTrash className="size-4" /> Delete
                </Button>
              </div>
            </>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete "${item.name}"?`}
        body={item.outfitCount > 0
          ? "It will disappear from your closet. Outfits and wear history that used it keep a record of it."
          : "This removes the item and its photos for good."}
        confirmLabel="Delete"
        busy={pending}
        onConfirm={() => start(async () => {
          const res = await deleteItemAction(slug, item.id);
          if (res.error) { setConfirmDelete(false); return setError(res.error); }
          router.replace(base);
        })}
      />
      <Toast message={toast} onDone={() => setToast(undefined)} />
    </main>
  );
}
