"use client";

import { useEffect, useRef } from "react";
import { IconCamera, IconClose, IconImage, IconStar } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

export type PickedPhoto = { id: string; file: File; url: string };

export function PhotoPicker({
  photos,
  primary,
  onAdd,
  onRemove,
  onPrimary,
  max,
  busy,
}: {
  photos: PickedPhoto[];
  primary: string | null;
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
  onPrimary: (id: string) => void;
  max: number;
  busy?: boolean;
}) {
  const library = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const full = photos.length >= max;

  const handle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length) onAdd(files);
  };

  return (
    <div>
      <input ref={library} type="file" accept="image/*" multiple hidden onChange={handle} />
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={handle} />

      {photos.length === 0 ? (
        <div className="grid grid-cols-2 gap-3">
          <button type="button" onClick={() => camera.current?.click()}
            className="flex aspect-square flex-col items-center justify-center gap-3 rounded-[var(--radius-card)] bg-white text-burgundy shadow-soft ring-1 ring-line transition hover:ring-rose active:scale-[0.98]">
            <IconCamera className="size-8" />
            <span className="text-sm font-semibold">Take a photo</span>
          </button>
          <button type="button" onClick={() => library.current?.click()}
            className="flex aspect-square flex-col items-center justify-center gap-3 rounded-[var(--radius-card)] bg-[var(--accent-soft)] text-burgundy ring-1 ring-line transition hover:ring-rose active:scale-[0.98]">
            <IconImage className="size-8" />
            <span className="text-sm font-semibold">Choose photos</span>
          </button>
        </div>
      ) : (
        <div className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2">
          {photos.map((p) => {
            const isPrimary = p.id === primary;
            return (
              <div key={p.id} className="relative w-40 shrink-0 snap-start animate-fade-in">
                <div className={cn("aspect-[4/5] overflow-hidden rounded-[var(--radius-card)] bg-white shadow-soft",
                  isPrimary && "ring-2 ring-burgundy")}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt="" className="size-full object-contain p-2" />
                </div>
                <button type="button" onClick={() => onRemove(p.id)} aria-label="Remove photo"
                  className="absolute right-2 top-2 grid size-8 place-items-center rounded-full bg-white/90 text-ink shadow-soft">
                  <IconClose className="size-4" />
                </button>
                <button type="button" onClick={() => onPrimary(p.id)}
                  className={cn("mt-2 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-semibold",
                    isPrimary ? "bg-burgundy text-ivory" : "text-muted hover:text-burgundy")}>
                  <IconStar className="size-3.5" filled={isPrimary} /> {isPrimary ? "Main photo" : "Make main"}
                </button>
              </div>
            );
          })}
          {!full && (
            <div className="flex w-28 shrink-0 flex-col gap-2">
              <button type="button" disabled={busy} onClick={() => camera.current?.click()} aria-label="Take another photo"
                className="flex flex-1 items-center justify-center rounded-[var(--radius-card)] bg-white text-burgundy ring-1 ring-line">
                <IconCamera className="size-6" />
              </button>
              <button type="button" disabled={busy} onClick={() => library.current?.click()} aria-label="Add more photos"
                className="flex flex-1 items-center justify-center rounded-[var(--radius-card)] bg-[var(--accent-soft)] text-burgundy ring-1 ring-line">
                <IconImage className="size-6" />
              </button>
            </div>
          )}
        </div>
      )}
      <p className="mt-2 text-[12px] text-muted">Up to {max} photos. Plain backgrounds look best in outfits.</p>
    </div>
  );
}

/** Revoke object URLs on unmount. */
export function useRevokeOnUnmount(photos: PickedPhoto[]) {
  const ref = useRef(photos);
  useEffect(() => {
    ref.current = photos;
  }, [photos]);
  useEffect(() => () => ref.current.forEach((p) => URL.revokeObjectURL(p.url)), []);
}
