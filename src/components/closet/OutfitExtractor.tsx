"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { FormMessage, Input, Select } from "@/components/ui/Field";
import { IconCamera, IconClose, IconImage, IconSparkle } from "@/components/ui/icons";
import { CATEGORIES, categoryLabel } from "@/lib/catalog";
import { cn } from "@/lib/cn";
import { MAX_REQUEST_BYTES, compressImage, totalBytes } from "@/lib/compress";
import { cropRect, type Rect } from "@/lib/outfit-crop";
import type { Category } from "@/generated/prisma/enums";
import type { Piece } from "@/server/outfit-ai";
import { createItemAction } from "@/app/closet/[slug]/items/actions";

type Made =
  | { status: "pending" }
  | { status: "done"; blob: Blob; url: string }
  | { status: "error"; error: string };

type Draft = Piece & { selected: boolean; made?: Made };

type Photo = { hi: File; small: File; url: string };

type Stage = "pick" | "finding" | "choose" | "making" | "saving";

/** Several photos at once, but not so many that a phone or the server struggles. */
const PARALLEL = 3;

async function postForm(url: string, form: FormData): Promise<Response | null> {
  try {
    return await fetch(url, { method: "POST", body: form });
  } catch {
    return null;
  }
}

async function errorText(res: Response | null, fallback: string) {
  if (!res) return "Couldn't reach the server. Check your connection and try again.";
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? fallback;
}

/** The piece's region of the photo as a JPEG for the image model (JPEG: every model reads it). */
async function cropToJpeg(bitmap: ImageBitmap, r: Rect, maxSide = 1280): Promise<Blob> {
  const scale = Math.min(1, maxSide / Math.max(r.width, r.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(r.width * scale));
  canvas.height = Math.max(1, Math.round(r.height * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, r.left, r.top, r.width, r.height, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  if (!blob) throw new Error("Could not encode crop");
  return blob;
}

/**
 * "From an outfit photo": pick a photo of someone wearing an outfit, AI finds
 * each piece, the person picks which ones they want, AI makes a clean product
 * photo of each, and the person checks names and categories before saving them
 * as separate items. Nothing is saved before the last step.
 */
export function OutfitExtractor({ slug }: { slug: string }) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>("pick");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [pieces, setPieces] = useState<Draft[]>([]);
  const [error, setError] = useState<string>();
  const [preparing, setPreparing] = useState(false);
  const [keepPhoto, setKeepPhoto] = useState(true);
  const [savedCount, setSavedCount] = useState(0);
  const library = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const crops = useRef(new Map<string, Blob>());
  const urls = useRef<string[]>([]);

  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  const objectUrl = (b: Blob) => {
    const u = URL.createObjectURL(b);
    urls.current.push(u);
    return u;
  };

  const update = (id: string, patch: Partial<Draft>) =>
    setPieces((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(undefined);
    setPreparing(true);
    try {
      // A large copy to cut pieces from, and an everyday one to analyse and keep.
      const hi = await compressImage(file, 2400, 0.9);
      const small = await compressImage(hi, 1600, 0.85);
      const next = { hi, small, url: objectUrl(small) };
      setPhoto(next);
      setPieces([]);
      crops.current.clear();
      await find(next);
    } finally {
      setPreparing(false);
    }
  }

  async function find(p: Photo) {
    setStage("finding");
    setError(undefined);
    const fd = new FormData();
    fd.append("photo", p.small);
    const res = await postForm("/api/ai/pieces", fd);
    const body = res?.ok ? ((await res.json().catch(() => null)) as { pieces?: Piece[] } | null) : null;
    if (!body?.pieces?.length) {
      setError(await errorText(res, "Couldn't find the pieces in this photo. Try again."));
      setStage("pick");
      return;
    }
    setPieces(body.pieces.map((x) => ({ ...x, selected: true })));
    setStage("choose");
  }

  async function render(piece: Draft, crop: Blob) {
    update(piece.id, { made: { status: "pending" } });
    const fd = new FormData();
    fd.append("photo", new File([crop], "piece.jpg", { type: "image/jpeg" }));
    fd.append("piece", JSON.stringify({
      name: piece.name, category: piece.category, subcategory: piece.subcategory,
      colour: piece.colour, description: piece.description, light: piece.light,
    }));
    const res = await postForm("/api/ai/render", fd);
    if (res?.ok && res.headers.get("content-type")?.startsWith("image/")) {
      const blob = await res.blob();
      update(piece.id, { made: { status: "done", blob, url: objectUrl(blob) } });
    } else {
      update(piece.id, { made: { status: "error", error: await errorText(res, "Couldn't make this photo. Try again.") } });
    }
  }

  async function makePhotos() {
    if (!photo) return;
    const chosen = pieces.filter((p) => p.selected);
    if (!chosen.length) return setError("Pick at least one piece.");
    setError(undefined);
    setStage("making");
    // Pieces that already have a photo (after "Back to pieces") aren't made again.
    const todo = chosen.filter((p) => p.made?.status !== "done");
    todo.forEach((p) => update(p.id, { made: { status: "pending" } }));
    if (!todo.length) return;

    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(photo.hi);
    } catch {
      todo.forEach((p) => update(p.id, { made: { status: "error", error: "Couldn't open the photo." } }));
      return;
    }
    try {
      for (const p of todo) {
        if (!crops.current.has(p.id)) {
          crops.current.set(p.id, await cropToJpeg(bitmap, cropRect(p.box, bitmap.width, bitmap.height)));
        }
      }
    } finally {
      bitmap.close();
    }
    const queue = [...todo];
    await Promise.all(
      Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
        for (let p = queue.shift(); p; p = queue.shift()) await render(p, crops.current.get(p.id)!);
      }),
    );
  }

  async function save() {
    if (!photo) return;
    const ready = pieces.filter((p) => p.selected && p.made?.status === "done");
    if (!ready.length) return;
    if (ready.some((p) => !p.name.trim())) return setError("Give every piece a name.");
    setError(undefined);
    setStage("saving");
    setSavedCount(0);
    const savedPieces: string[] = [];
    const savedItems: string[] = [];
    for (const p of ready) {
      const made = p.made as Extract<Made, { status: "done" }>;
      const fd = new FormData();
      const fields: Record<string, string> = {
        name: p.name.trim(), category: p.category, subcategory: p.subcategory, colour: p.colour,
        description: p.description, brand: "", size: "", season: "", occasion: "", style: "",
      };
      Object.entries(fields).forEach(([k, v]) => fd.append(k, v));
      const files = [new File([made.blob], "product-photo.webp", { type: "image/webp" })];
      if (keepPhoto && totalBytes([...files, photo.small]) <= MAX_REQUEST_BYTES) files.push(photo.small);
      files.forEach((f) => fd.append("photos", f));
      fd.append("primary", "0");
      let res: Awaited<ReturnType<typeof createItemAction>>;
      try {
        res = await createItemAction(slug, fd);
      } catch {
        res = { error: "Couldn't save just now. Check your connection and try again." };
      }
      if (res.error || !res.id) {
        // Keep what's left on screen so they can try again; drop what's already saved.
        setPieces((list) => list.filter((x) => !savedPieces.includes(x.id)));
        const why = res.error ?? "Something went wrong.";
        setError(savedPieces.length ? `Saved ${savedPieces.length}. The rest didn't save: ${why}` : why);
        setStage("making");
        return;
      }
      savedPieces.push(p.id);
      savedItems.push(res.id);
      setSavedCount(savedItems.length);
    }
    router.push(savedItems.length === 1 ? `/closet/${slug}/items/${savedItems[0]}?added=1` : `/closet/${slug}`);
  }

  const chosen = pieces.filter((p) => p.selected);
  const done = chosen.filter((p) => p.made?.status === "done").length;
  const pending = chosen.some((p) => p.made?.status === "pending");

  return (
    <div className="space-y-6">
      <input ref={library} type="file" accept="image/*" hidden onChange={pick} />
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={pick} />

      {stage === "pick" && !photo && (
        <>
          <div className="rounded-[var(--radius-card)] bg-white p-5 shadow-soft">
            <p className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <IconSparkle className="size-4 text-burgundy" /> Add clothes from a photo of you
            </p>
            <p className="mt-1 text-[14px] leading-relaxed text-muted">
              Pick a photo where the outfit is clearly visible. We&apos;ll spot each piece, make a clean product photo of the
              ones you choose, and you check the details before anything is saved.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" disabled={preparing} onClick={() => camera.current?.click()}
              className="flex aspect-square flex-col items-center justify-center gap-3 rounded-[var(--radius-card)] bg-white text-burgundy shadow-soft ring-1 ring-line transition hover:ring-rose active:scale-[0.98]">
              <IconCamera className="size-8" />
              <span className="text-sm font-semibold">Take a photo</span>
            </button>
            <button type="button" disabled={preparing} onClick={() => library.current?.click()}
              className="flex aspect-square flex-col items-center justify-center gap-3 rounded-[var(--radius-card)] bg-[var(--accent-soft)] text-burgundy ring-1 ring-line transition hover:ring-rose active:scale-[0.98]">
              <IconImage className="size-8" />
              <span className="text-sm font-semibold">Choose a photo</span>
            </button>
          </div>
          {preparing && <p className="text-[13px] text-muted" role="status">Preparing photo…</p>}
        </>
      )}

      {photo && (stage === "pick" || stage === "finding" || stage === "choose") && (
        <div className="relative mx-auto w-fit overflow-hidden rounded-[var(--radius-card)] bg-white shadow-soft">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.url} alt="Your outfit photo" className={cn("block max-h-[48vh] w-auto max-w-full", stage === "finding" && "opacity-70")} />
          {stage === "choose" && pieces.map((p, i) => (
            <button key={p.id} type="button" onClick={() => update(p.id, { selected: !p.selected })}
              aria-label={`${p.selected ? "Skip" : "Include"} ${p.name}`}
              className={cn("absolute rounded-xl border-2 transition",
                p.selected ? "border-burgundy bg-burgundy/10" : "border-dashed border-white/80 bg-transparent")}
              style={{ left: `${p.box.x * 100}%`, top: `${p.box.y * 100}%`, width: `${p.box.w * 100}%`, height: `${p.box.h * 100}%` }}>
              <span className={cn("absolute -left-0.5 -top-0.5 grid size-6 place-items-center rounded-br-lg rounded-tl-xl text-[12px] font-bold",
                p.selected ? "bg-burgundy text-ivory" : "bg-white/90 text-muted")}>{i + 1}</span>
            </button>
          ))}
          {stage === "finding" && (
            <div className="absolute inset-0 grid place-items-center" role="status">
              <span className="flex animate-pulse items-center gap-2 rounded-full bg-white/95 px-4 py-2 text-[14px] font-semibold text-burgundy shadow-soft">
                <IconSparkle className="size-4" /> Finding each piece…
              </span>
            </div>
          )}
        </div>
      )}

      {stage === "pick" && photo && (
        <div className="flex flex-wrap gap-2">
          <Button variant="soft" onClick={() => find(photo)}>Try again</Button>
          <Button variant="ghost" onClick={() => library.current?.click()}>Use a different photo</Button>
        </div>
      )}

      {stage === "choose" && (
        <>
          <div>
            <div className="flex items-start justify-between gap-3">
              <p className="text-[15px] font-semibold text-ink">Which pieces should we add?</p>
              <button type="button" onClick={() => library.current?.click()}
                className="shrink-0 text-[13px] font-semibold text-burgundy hover:underline">
                Different photo
              </button>
            </div>
            <p className="text-[13px] text-muted">Tap to include or skip. Each one becomes its own item.</p>
            <ul className="mt-3 space-y-2">
              {pieces.map((p, i) => (
                <li key={p.id}>
                  <button type="button" onClick={() => update(p.id, { selected: !p.selected })} aria-pressed={p.selected}
                    className={cn("flex w-full items-center gap-3 rounded-2xl bg-white px-4 py-3 text-left shadow-soft ring-1 transition",
                      p.selected ? "ring-burgundy" : "ring-line opacity-70")}>
                    <span className={cn("grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-bold",
                      p.selected ? "bg-burgundy text-ivory" : "bg-[var(--accent-soft)] text-muted")}>{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold text-ink">{p.name}</span>
                      <span className="block truncate text-[13px] text-muted">
                        {[categoryLabel(p.category), p.colour].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="text-[13px] font-semibold text-burgundy">{p.selected ? "Added" : "Skip"}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <FormMessage>{error}</FormMessage>
          <div className="pb-safe sticky bottom-20 z-20 md:bottom-4">
            <Button block size="lg" onClick={makePhotos} disabled={!chosen.length}>
              <IconSparkle className="size-4" /> Make {chosen.length === 1 ? "product photo" : `${chosen.length} product photos`}
            </Button>
          </div>
        </>
      )}

      {(stage === "making" || stage === "saving") && (
        <>
          <div>
            <div className="flex items-start justify-between gap-3">
              <p className="text-[15px] font-semibold text-ink">Check your pieces</p>
              {stage === "making" && !pending && (
                <button type="button" onClick={() => { setStage("choose"); setError(undefined); }}
                  className="shrink-0 text-[13px] font-semibold text-burgundy hover:underline">
                  Back to pieces
                </button>
              )}
            </div>
            <p className="text-[13px] text-muted">
              {pending ? "Making product photos. This takes about 10 to 20 seconds each." : "Fix names or categories, then save."}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {chosen.map((p) => (
              <div key={p.id} className="animate-fade-in">
                <div className="relative aspect-[4/5] overflow-hidden rounded-[var(--radius-card)] bg-white shadow-soft">
                  {p.made?.status === "done" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.made.url} alt={p.name} className="size-full object-contain p-3" />
                  ) : p.made?.status === "error" ? (
                    <div className="flex size-full flex-col items-center justify-center gap-3 p-4 text-center">
                      <p className="text-[13px] text-danger">{p.made.error}</p>
                      <Button size="sm" variant="soft" disabled={stage === "saving"}
                        onClick={() => { const c = crops.current.get(p.id); if (c) render(p, c); }}>
                        Try again
                      </Button>
                    </div>
                  ) : (
                    <div className="flex size-full animate-pulse flex-col items-center justify-center gap-2 bg-[var(--accent-soft)] text-burgundy">
                      <IconSparkle className="size-6" />
                      <span className="text-[12px] font-semibold">Making photo…</span>
                    </div>
                  )}
                  {stage === "making" && (
                    <button type="button" onClick={() => update(p.id, { selected: false })} aria-label={`Leave out ${p.name}`}
                      className="absolute right-2 top-2 grid size-8 place-items-center rounded-full bg-white/90 text-ink shadow-soft">
                      <IconClose className="size-4" />
                    </button>
                  )}
                </div>
                <label className="mt-2 block">
                  <span className="sr-only">Name</span>
                  <Input value={p.name} maxLength={120} disabled={stage === "saving"}
                    onChange={(e) => update(p.id, { name: e.target.value })} className="h-10 text-[14px]" />
                </label>
                <label className="mt-1.5 block">
                  <span className="sr-only">Category</span>
                  <Select value={p.category} disabled={stage === "saving"}
                    onChange={(e) => update(p.id, { category: e.target.value as Category })} className="h-10 text-[14px]">
                    {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </Select>
                </label>
              </div>
            ))}
          </div>

          <label className="flex items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-soft">
            <input type="checkbox" checked={keepPhoto} onChange={(e) => setKeepPhoto(e.target.checked)}
              disabled={stage === "saving"} className="size-5 accent-[var(--accent)]" />
            <span className="text-[14px] text-ink">Keep my outfit photo with each item</span>
          </label>

          <FormMessage>{error}</FormMessage>

          <div className="pb-safe sticky bottom-20 z-20 md:bottom-4">
            <Button block size="lg" onClick={save} loading={stage === "saving"} disabled={pending || done === 0}>
              {stage === "saving"
                ? `Saving ${Math.min(savedCount + 1, done)} of ${done}…`
                : done === 1 ? "Save to closet" : `Save ${done} items to closet`}
            </Button>
          </div>
        </>
      )}

      {stage === "pick" && <FormMessage>{error}</FormMessage>}
    </div>
  );
}
