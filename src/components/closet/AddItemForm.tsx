"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { FormMessage } from "@/components/ui/Field";
import { IconSparkle } from "@/components/ui/icons";
import { MAX_REQUEST_BYTES, compressImage, totalBytes } from "@/lib/compress";
import { createItemAction } from "@/app/closet/[slug]/items/actions";
import { analyzePhotoAction } from "@/app/closet/[slug]/ai-actions";
import type { Suggestion } from "@/server/ai";
import { ItemFields, emptyItem, type ItemValues } from "./ItemFields";
import { PhotoPicker, useRevokeOnUnmount, type PickedPhoto } from "./PhotoPicker";

const MAX = 8;

export function AddItemForm({ slug, aiEnabled }: { slug: string; aiEnabled: boolean }) {
  const router = useRouter();
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [primary, setPrimary] = useState<string | null>(null);
  const [values, setValues] = useState<ItemValues>(emptyItem);
  const [suggested, setSuggested] = useState<(keyof ItemValues)[]>([]);
  const [aiNote, setAiNote] = useState<string>();
  const [error, setError] = useState<string>();
  const [compressing, setCompressing] = useState(false);
  const [saving, startSave] = useTransition();
  const [analysing, startAnalyse] = useTransition();
  useRevokeOnUnmount(photos);

  async function add(files: File[]) {
    setCompressing(true);
    setError(undefined);
    const room = MAX - photos.length;
    // One at a time: decoding several full-size HEIC photos at once can exhaust a phone's memory.
    const picked: File[] = [];
    for (const f of files.slice(0, room)) picked.push(await compressImage(f));
    const next = picked.map((file) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) }));
    setPhotos((p) => [...p, ...next]);
    setPrimary((p) => p ?? next[0]?.id ?? null);
    if (files.length > room) setError(`Only ${MAX} photos per item, so the extra ones were skipped.`);
    setCompressing(false);
  }

  function remove(id: string) {
    setPhotos((p) => {
      const gone = p.find((x) => x.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      const rest = p.filter((x) => x.id !== id);
      if (primary === id) setPrimary(rest[0]?.id ?? null);
      return rest;
    });
  }

  function analyse() {
    const main = photos.find((p) => p.id === primary) ?? photos[0];
    if (!main) return;
    setAiNote(undefined);
    startAnalyse(async () => {
      const fd = new FormData();
      fd.append("photo", main.file);
      const res = await analyzePhotoAction(fd);
      if (res.error || !res.suggestion) {
        setAiNote(res.error ?? "No suggestions this time.");
        return;
      }
      const filled: (keyof ItemValues)[] = [];
      const next = { ...values };
      for (const [k, v] of Object.entries(res.suggestion) as [keyof Suggestion, string | undefined][]) {
        if (!v) continue;
        // Category always takes the suggestion (it has a default); text fields only fill blanks.
        if (k === "category" || !next[k].trim()) {
          next[k] = v;
          filled.push(k);
        }
      }
      setValues(next);
      setSuggested(filled);
      setAiNote(filled.length ? "Suggestions are highlighted. Check them before saving." : "Nothing new to suggest.");
    });
  }

  function save() {
    setError(undefined);
    if (!photos.length) return setError("Add at least one photo.");
    if (!values.name.trim()) return setError("Give it a name.");
    if (totalBytes(photos.map((p) => p.file)) > MAX_REQUEST_BYTES) {
      return setError("These photos are too big to save together. Remove a few, save, then add the rest from the item page.");
    }
    startSave(async () => {
      const fd = new FormData();
      Object.entries(values).forEach(([k, v]) => fd.append(k, v));
      photos.forEach((p) => fd.append("photos", p.file));
      fd.append("primary", String(Math.max(0, photos.findIndex((p) => p.id === primary))));
      let res: Awaited<ReturnType<typeof createItemAction>>;
      try {
        res = await createItemAction(slug, fd);
      } catch {
        return setError("Couldn't save just now. Check your connection and try again.");
      }
      if (res.error) return setError(res.error);
      router.push(`/closet/${slug}/items/${res.id}?added=1`);
    });
  }

  return (
    <div className="space-y-8">
      <div>
        <PhotoPicker photos={photos} primary={primary} onAdd={add} onRemove={remove} onPrimary={setPrimary} max={MAX} busy={compressing} />
        {compressing && <p className="mt-2 text-[13px] text-muted" role="status">Preparing photos…</p>}
      </div>

      {aiEnabled && photos.length > 0 && (
        <div className="rounded-[var(--radius-card)] bg-white p-4 shadow-soft">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[15px] font-semibold text-ink">Fill in details from the photo</p>
              <p className="text-[13px] text-muted">You review everything before it&apos;s saved.</p>
            </div>
            <Button type="button" variant="soft" size="sm" onClick={analyse} loading={analysing}>
              <IconSparkle className="size-4" /> Suggest
            </Button>
          </div>
          {aiNote && <p className="mt-3 text-[13px] text-burgundy">{aiNote}</p>}
        </div>
      )}

      <ItemFields values={values} onChange={(v) => setValues(v)} suggested={suggested} />

      <FormMessage>{error}</FormMessage>

      <div className="pb-safe sticky bottom-20 z-20 md:bottom-4">
        <Button block size="lg" onClick={save} loading={saving} disabled={compressing}>
          Save to closet
        </Button>
      </div>
    </div>
  );
}
