"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { FormMessage, Input, Select } from "@/components/ui/Field";
import { IconCamera, IconImage, IconSearch, IconSparkle } from "@/components/ui/icons";
import { CATEGORIES, categoryLabel } from "@/lib/catalog";
import { cn } from "@/lib/cn";
import { MAX_REQUEST_BYTES, compressImage, totalBytes } from "@/lib/compress";
import { FinderError, MODEL_MB, disposeFinder, findPieces, type FoundPiece, type LoadProgress } from "@/lib/outfit-finder";
import type { Category } from "@/generated/prisma/enums";
import type { LensMatch } from "@/server/lens";
import { createItemAction } from "@/app/closet/[slug]/items/actions";

type Lens =
  | { status: "searching" }
  | { status: "done"; matches: LensMatch[] }
  | { status: "error"; error: string };

type Draft = FoundPiece & {
  url: string;
  selected: boolean;
  /** The name we suggested, to put back when a shop match is unpicked. */
  suggested: string;
  nameEdited: boolean;
  /** The category the finder gave: its type (e.g. "Skirt") only fits that category. */
  foundCategory: Category;
  lens?: Lens;
  match?: LensMatch;
};

type Photo = { hi: File; small: File; url: string };

type Stage = "pick" | "finding" | "review" | "saving" | "done";

/** A shop listing's title as an item name: without the shop's suffix, at most ~80 characters. */
function nameFromTitle(title: string) {
  let t = title.replace(/\s+/g, " ").trim();
  t = t.split(/\s[|–—]\s|\s-\s(?=[^-]*$)/)[0].trim() || t;
  if (t.length <= 80) return t;
  const cut = t.slice(0, 80);
  return cut.slice(0, Math.max(40, cut.lastIndexOf(" "))).trim();
}

function finderMessage(e: unknown) {
  if (e instanceof FinderError) {
    if (e.code === "load") return "Couldn't load the clothes finder. Check your connection and try again.";
    if (e.code === "unsupported" || e.code === "photo") return e.message;
  }
  console.error(e);
  return "Something went wrong finding the clothes. Try again.";
}

/**
 * "From an outfit photo": the phone finds each piece in a photo of an outfit
 * and cuts it out (lib/outfit-finder, nothing uploaded). The person picks the
 * pieces they want, can look each one up online and pick the matching shop
 * listing, checks names and categories, and saves them as separate items.
 * Nothing is saved before the last step.
 */
export function OutfitExtractor({ slug, lens }: { slug: string; lens: boolean }) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>("pick");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [pieces, setPieces] = useState<Draft[]>([]);
  const [error, setError] = useState<string>();
  const [preparing, setPreparing] = useState(false);
  const [progress, setProgress] = useState<LoadProgress | null>(null);
  const [keepPhoto, setKeepPhoto] = useState(true);
  const [savedCount, setSavedCount] = useState(0);
  const [notes, setNotes] = useState<string[]>([]);
  const library = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const urls = useRef<string[]>([]);

  useEffect(
    () => () => {
      urls.current.forEach((u) => URL.revokeObjectURL(u));
      disposeFinder();
    },
    [],
  );
  const objectUrl = (b: Blob) => {
    const u = URL.createObjectURL(b);
    urls.current.push(u);
    return u;
  };

  const update = (id: string, patch: Partial<Draft> | ((d: Draft) => Partial<Draft>)) =>
    setPieces((list) => list.map((p) => (p.id === id ? { ...p, ...(typeof patch === "function" ? patch(p) : patch) } : p)));

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(undefined);
    setPreparing(true);
    try {
      // A large copy to cut pieces from, and an everyday one to keep with the items.
      const hi = await compressImage(file, 2400, 0.9);
      const small = await compressImage(hi, 1600, 0.85);
      const next = { hi, small, url: objectUrl(small) };
      setPhoto(next);
      setPieces([]);
      await find(next);
    } finally {
      setPreparing(false);
    }
  }

  async function find(p: Photo) {
    setStage("finding");
    setError(undefined);
    setProgress(null);
    let found: FoundPiece[];
    try {
      found = await findPieces(p.hi, setProgress);
    } catch (e) {
      setError(finderMessage(e));
      setStage("pick");
      return;
    } finally {
      setProgress(null);
    }
    if (!found.length) {
      setError("Couldn't spot any clothes in this photo. Try one where the whole outfit is clearly visible.");
      setStage("pick");
      return;
    }
    setPieces(
      found.map((f) => ({
        ...f,
        url: objectUrl(f.cutout),
        selected: true,
        suggested: f.name,
        nameEdited: false,
        foundCategory: f.category,
      })),
    );
    setStage("review");
  }

  async function search(piece: Draft) {
    update(piece.id, { lens: { status: "searching" } });
    const fd = new FormData();
    fd.append("photo", new File([piece.cutout], "piece", { type: piece.cutout.type }));
    let lensState: Lens;
    try {
      const res = await fetch("/api/lens", { method: "POST", body: fd });
      const body = (await res.json().catch(() => null)) as { matches?: LensMatch[]; error?: string } | null;
      lensState = res.ok && body?.matches
        ? { status: "done", matches: body.matches }
        : { status: "error", error: body?.error ?? "Online search isn't working right now. Try again." };
    } catch {
      lensState = { status: "error", error: "Couldn't reach the server. Check your connection and try again." };
    }
    update(piece.id, { lens: lensState });
  }

  function choose(piece: Draft, match: LensMatch | undefined) {
    update(piece.id, (p) => ({
      match,
      name: p.nameEdited ? p.name : match ? nameFromTitle(match.title) : p.suggested,
    }));
  }

  async function save() {
    if (!photo) return;
    const ready = pieces.filter((p) => p.selected);
    if (!ready.length) return setError("Pick at least one piece.");
    if (ready.some((p) => !p.name.trim())) return setError("Give every piece a name.");
    setError(undefined);
    setStage("saving");
    setSavedCount(0);
    const savedPieces: string[] = [];
    const savedItems: string[] = [];
    const saveNotes: string[] = [];
    for (const p of ready) {
      const fd = new FormData();
      const m = p.match;
      const fields: Record<string, string> = {
        name: p.name.trim(),
        category: p.category,
        subcategory: p.category === p.foundCategory ? p.subcategory : "",
        colour: p.colour,
        description: m ? `Found online: ${m.title}\n${[m.source, m.price].filter(Boolean).join(" · ")}\n${m.link}` : "",
        brand: "", size: "", season: "", occasion: "", style: "",
      };
      Object.entries(fields).forEach(([k, v]) => fd.append(k, v));
      const ext = p.cutout.type === "image/png" ? "png" : "webp";
      const files = [new File([p.cutout], `cutout.${ext}`, { type: p.cutout.type })];
      if (keepPhoto && totalBytes([...files, photo.small]) <= MAX_REQUEST_BYTES) files.push(photo.small);
      files.forEach((f) => fd.append("photos", f));
      fd.append("primary", "0");
      if (m) fd.append("match", m.token);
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
        setNotes(saveNotes);
        setStage("review");
        return;
      }
      if (res.note) saveNotes.push(`${p.name.trim()}: ${res.note}`);
      savedPieces.push(p.id);
      savedItems.push(res.id);
      setSavedCount(savedItems.length);
    }
    if (saveNotes.length) {
      setNotes(saveNotes);
      setSavedCount(savedItems.length);
      setStage("done");
      return;
    }
    router.push(savedItems.length === 1 ? `/closet/${slug}/items/${savedItems[0]}?added=1` : `/closet/${slug}`);
  }

  const chosen = pieces.filter((p) => p.selected);
  const searching = pieces.some((p) => p.lens?.status === "searching");
  const pct = progress ? Math.min(100, Math.round((progress.loaded / progress.total) * 100)) : null;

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
              Pick a photo where the outfit is clearly visible. Your phone finds each piece and cuts it out, right on the
              device: nothing is uploaded until you save.{lens && " You can also look each piece up online and pick the shop listing that matches."}
            </p>
            <p className="mt-2 text-[12px] text-muted">The first time, this downloads the clothes finder ({MODEL_MB} MB).</p>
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

      {photo && (stage === "pick" || stage === "finding") && (
        <div className="relative mx-auto w-fit overflow-hidden rounded-[var(--radius-card)] bg-white shadow-soft">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.url} alt="Your outfit photo" className={cn("block max-h-[48vh] w-auto max-w-full", stage === "finding" && "opacity-70")} />
          {stage === "finding" && (
            <div className="absolute inset-0 grid place-items-center p-4" role="status">
              <span className="flex max-w-full flex-col items-center gap-2 rounded-2xl bg-white/95 px-4 py-3 text-center text-[14px] font-semibold text-burgundy shadow-soft">
                {pct === null ? (
                  <span className="flex animate-pulse items-center gap-2"><IconSparkle className="size-4" /> Finding each piece…</span>
                ) : (
                  <>
                    <span>Getting the clothes finder ready… {pct}%</span>
                    <span className="h-1.5 w-40 overflow-hidden rounded-full bg-[var(--accent-soft)]">
                      <span className="block h-full rounded-full bg-burgundy transition-[width]" style={{ width: `${pct}%` }} />
                    </span>
                    <span className="text-[12px] font-normal text-muted">One-time download, {MODEL_MB} MB</span>
                  </>
                )}
              </span>
            </div>
          )}
        </div>
      )}

      {stage === "pick" && photo && (
        <div className="flex flex-wrap gap-2">
          <Button variant="soft" disabled={preparing} onClick={() => find(photo)}>Try again</Button>
          <Button variant="ghost" disabled={preparing} onClick={() => library.current?.click()}>Use a different photo</Button>
        </div>
      )}

      {(stage === "review" || stage === "saving") && photo && (
        <>
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.url} alt="Your outfit photo" className="h-16 w-auto shrink-0 rounded-xl object-cover shadow-soft" />
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold text-ink">
                Found {pieces.length} {pieces.length === 1 ? "piece" : "pieces"}
              </p>
              <p className="text-[13px] text-muted">Leave out what you don&apos;t want and check the details.</p>
            </div>
            {stage === "review" && (
              <button type="button" onClick={() => library.current?.click()}
                className="shrink-0 text-[13px] font-semibold text-burgundy hover:underline">
                Different photo
              </button>
            )}
          </div>

          <ul className="space-y-3">
            {pieces.map((p) => (
              <li key={p.id}
                className={cn("animate-fade-in rounded-[var(--radius-card)] bg-white p-3 shadow-soft ring-1 transition",
                  p.selected ? "ring-line" : "opacity-60 ring-transparent")}>
                <div className="flex gap-3">
                  <div className="relative aspect-[4/5] w-24 shrink-0 overflow-hidden rounded-2xl bg-[var(--accent-soft)]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt={`Cutout: ${p.name}`} className="size-full object-contain p-1" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <label className="block">
                      <span className="sr-only">Name</span>
                      <Input value={p.name} maxLength={120} disabled={stage === "saving" || !p.selected}
                        onChange={(e) => update(p.id, { name: e.target.value, nameEdited: true })} className="h-10 text-[14px]" />
                    </label>
                    <label className="block">
                      <span className="sr-only">Category</span>
                      <Select value={p.category} disabled={stage === "saving" || !p.selected}
                        onChange={(e) => update(p.id, { category: e.target.value as Category })} className="h-10 text-[14px]">
                        {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                      </Select>
                    </label>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="truncate text-[12px] text-muted">
                        {[p.colour, p.subcategory && p.category === p.foundCategory ? p.subcategory : categoryLabel(p.category)].filter(Boolean).join(" · ")}
                      </span>
                      <button type="button" disabled={stage === "saving"} aria-pressed={p.selected}
                        onClick={() => update(p.id, { selected: !p.selected })}
                        className="shrink-0 rounded-full px-2 py-1 text-[13px] font-semibold text-burgundy hover:bg-[var(--accent-soft)]">
                        {p.selected ? "Leave out" : "Add back"}
                      </button>
                    </div>
                  </div>
                </div>

                {lens && p.selected && (
                  <div className="mt-3 border-t border-line pt-3">
                    {!p.lens && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <Button size="sm" variant="soft" disabled={stage === "saving"} onClick={() => search(p)}>
                          <IconSearch className="size-4" /> Find it online
                        </Button>
                        <span className="text-[12px] text-muted">Sends only this cutout to Google Lens.</span>
                      </div>
                    )}
                    {p.lens?.status === "searching" && (
                      <p className="animate-pulse text-[13px] font-semibold text-burgundy" role="status">Looking for shop listings…</p>
                    )}
                    {p.lens?.status === "error" && (
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-[13px] text-danger">{p.lens.error}</p>
                        <Button size="sm" variant="ghost" disabled={stage === "saving"} onClick={() => search(p)}>Try again</Button>
                      </div>
                    )}
                    {p.lens?.status === "done" && p.lens.matches.length === 0 && (
                      <p className="text-[13px] text-muted">No shop listings found. Your cutout will be the photo.</p>
                    )}
                    {p.lens?.status === "done" && p.lens.matches.length > 0 && (
                      <>
                        <p className="text-[13px] text-ink">Is one of these yours? Pick it, or keep your cutout.</p>
                        <div className="no-scrollbar -mx-3 mt-2 flex gap-2 overflow-x-auto px-3 pb-1" role="group" aria-label="Shop listings">
                          <button type="button" aria-pressed={!p.match} disabled={stage === "saving"} onClick={() => choose(p, undefined)}
                            className={cn("w-24 shrink-0 rounded-2xl p-1 text-left ring-1 transition", !p.match ? "ring-2 ring-burgundy" : "ring-line")}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={p.url} alt="" className="aspect-square w-full rounded-xl bg-[var(--accent-soft)] object-contain" />
                            <span className="mt-1 block px-1 text-[12px] font-semibold text-ink">My cutout</span>
                          </button>
                          {p.lens.matches.map((m) => (
                            <button key={m.token} type="button" aria-pressed={p.match?.token === m.token} disabled={stage === "saving"}
                              onClick={() => choose(p, m)}
                              className={cn("w-28 shrink-0 rounded-2xl p-1 text-left ring-1 transition",
                                p.match?.token === m.token ? "ring-2 ring-burgundy" : "ring-line")}>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={m.thumbnail} alt="" referrerPolicy="no-referrer" loading="lazy"
                                className="aspect-square w-full rounded-xl bg-white object-cover" />
                              <span className="mt-1 line-clamp-2 block px-1 text-[12px] leading-tight text-ink">{m.title}</span>
                              <span className="block truncate px-1 text-[12px] font-semibold text-burgundy">{m.price ?? m.source}</span>
                              {m.price && <span className="block truncate px-1 text-[11px] text-muted">{m.source}</span>}
                            </button>
                          ))}
                        </div>
                        {p.match && (
                          <a href={p.match.link} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
                            className="mt-2 inline-block text-[13px] font-semibold text-burgundy hover:underline">
                            Check it at {p.match.source} ↗
                          </a>
                        )}
                      </>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>

          <label className="flex items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-soft">
            <input type="checkbox" checked={keepPhoto} onChange={(e) => setKeepPhoto(e.target.checked)}
              disabled={stage === "saving"} className="size-5 accent-[var(--accent)]" />
            <span className="text-[14px] text-ink">Keep my outfit photo with each item</span>
          </label>

          {notes.length > 0 && (
            <ul className="space-y-1 text-[13px] text-muted">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
          )}
          <FormMessage>{error}</FormMessage>

          <div className="pb-safe sticky bottom-20 z-20 md:bottom-4">
            <Button block size="lg" onClick={save} loading={stage === "saving"} disabled={!chosen.length || searching}>
              {stage === "saving"
                ? `Saving ${Math.min(savedCount + 1, chosen.length)} of ${chosen.length}…`
                : chosen.length === 1 ? "Save to closet" : `Save ${chosen.length} items to closet`}
            </Button>
          </div>
        </>
      )}

      {stage === "done" && (
        <div className="space-y-4 rounded-[var(--radius-card)] bg-white p-5 shadow-soft">
          <p className="text-[15px] font-semibold text-ink">
            Saved {savedCount} {savedCount === 1 ? "item" : "items"} to your closet.
          </p>
          <ul className="space-y-1 text-[14px] text-muted">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
          <Button block onClick={() => router.push(`/closet/${slug}`)}>Open closet</Button>
        </div>
      )}

      {stage === "pick" && <FormMessage>{error}</FormMessage>}
    </div>
  );
}
