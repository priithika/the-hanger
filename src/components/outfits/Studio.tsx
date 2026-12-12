"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, FormMessage, Input, Textarea } from "@/components/ui/Field";
import { IconBack, IconClose, IconSearch } from "@/components/ui/icons";
import { CATEGORIES, OCCASIONS } from "@/lib/catalog";
import { fileUrl } from "@/lib/storage/url";
import { cn } from "@/lib/cn";
import type { Category } from "@/generated/prisma/enums";
import { saveOutfitAction } from "@/app/closet/[slug]/outfits/actions";

/* Canvas units. Everything is stored in these, and drawn as percentages. */
const W = 1000;
const H = 1250;
const SNAP = 14;

export type TrayItem = {
  id: string;
  name: string;
  category: Category;
  thumbKey: string;
  width: number;
  height: number;
};

export type Placed = {
  key: string;
  itemId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  z: number;
};

type OutfitMeta = { name: string; description: string; occasion: string; tags: string[] };

type Gesture =
  | { kind: "drag"; key: string; startX: number; startY: number; orig: Placed }
  | { kind: "resize"; key: string; orig: Placed; startDist: number }
  | { kind: "rotate"; key: string; orig: Placed; startAngle: number }
  | { kind: "pinch"; key: string; orig: Placed; startDist: number; startAngle: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const center = (p: Placed) => ({ cx: p.x + p.w / 2, cy: p.y + p.h / 2 });

function fitBox(item: { width: number; height: number }, maxW: number, maxH: number) {
  const ratio = item.width / item.height || 1;
  let w = maxW;
  let h = w / ratio;
  if (h > maxH) {
    h = maxH;
    w = h * ratio;
  }
  return { w, h };
}

/** Natural relative sizes so shoes don't end up as wide as a coat. */
const MAX_W: Partial<Record<Category, number>> = { OUTERWEAR: 620, TOPS: 560, DRESSES: 540, BOTTOMS: 460, FOOTWEAR: 340 };

/** Category-aware tidy layout: main pieces stacked in a column, accessories alongside. */
function autoArrange(placed: Placed[], items: Map<string, TrayItem>): Placed[] {
  const order: Category[] = ["OUTERWEAR", "TOPS", "DRESSES", "BOTTOMS", "FOOTWEAR"];
  const main = placed
    .filter((p) => order.includes(items.get(p.itemId)?.category ?? "OTHER"))
    .sort((a, b) => order.indexOf(items.get(a.itemId)!.category) - order.indexOf(items.get(b.itemId)!.category));
  const side = placed.filter((p) => !main.includes(p));

  const hasSide = side.length > 0;
  const mainW = hasSide ? 640 : 820;
  const mainCx = hasSide ? 370 : W / 2;
  const gap = 24;
  const result: Placed[] = [];

  if (main.length) {
    const slot = (H - 80 - gap * (main.length - 1)) / main.length;
    let y = 40;
    main.forEach((p, i) => {
      const it = items.get(p.itemId)!;
      const { w, h } = fitBox(it, Math.min(mainW, MAX_W[it.category] ?? mainW), slot);
      result.push({ ...p, x: mainCx - w / 2, y: y + (slot - h) / 2, w, h, r: 0, z: i + 1 });
      y += slot + gap;
    });
  }
  if (side.length) {
    const slot = Math.min(300, (H - 80 - gap * (side.length - 1)) / side.length);
    const total = slot * side.length + gap * (side.length - 1);
    let y = (H - total) / 2;
    side.forEach((p, i) => {
      const it = items.get(p.itemId)!;
      const { w, h } = fitBox(it, 260, slot);
      result.push({ ...p, x: 845 - w / 2, y: y + (slot - h) / 2, w, h, r: 0, z: main.length + i + 1 });
      y += slot + gap;
    });
  }
  return result;
}

export function Studio({
  slug,
  items,
  outfitId,
  initialPlaced,
  initialMeta,
  addItemId,
}: {
  slug: string;
  items: TrayItem[];
  outfitId?: string;
  initialPlaced: Placed[];
  initialMeta: OutfitMeta;
  addItemId?: string;
}) {
  const router = useRouter();
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const [placed, setPlaced] = useState<Placed[]>(initialPlaced);
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [guidesOn, setGuidesOn] = useState(true);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [filter, setFilter] = useState<Category | "ALL">("ALL");
  const [query, setQuery] = useState("");
  const [saveOpen, setSaveOpen] = useState(false);
  const [meta, setMeta] = useState<OutfitMeta>(initialMeta);
  const [tagDraft, setTagDraft] = useState("");
  const [error, setError] = useState<string>();
  const [saving, startSave] = useTransition();
  const [dirty, setDirty] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());

  const update = useCallback((fn: (p: Placed[]) => Placed[]) => {
    setPlaced(fn);
    setDirty(true);
  }, []);

  /* ------------------------------ adding pieces ------------------------------ */
  const addItem = useCallback(
    (id: string) => {
      const it = byId.get(id);
      if (!it) return;
      update((prev) => {
        if (prev.some((p) => p.itemId === id)) return prev;
        const { w, h } = fitBox(it, 440, 480);
        const jitter = (prev.length % 5) * 28 - 56;
        const z = Math.max(0, ...prev.map((p) => p.z)) + 1;
        const key = `${id}-${Date.now()}`;
        setSelected(key);
        return [...prev, { key, itemId: id, x: W / 2 - w / 2 + jitter, y: H / 2 - h / 2 + jitter, w, h, r: 0, z }];
      });
    },
    [byId, update],
  );

  const added = useRef(false);
  useEffect(() => {
    if (addItemId && !added.current) {
      added.current = true;
      addItem(addItemId);
    }
  }, [addItemId, addItem]);

  const removePlaced = useCallback(
    (key: string) => {
      update((prev) => prev.filter((p) => p.key !== key));
      setSelected((s) => (s === key ? null : s));
    },
    [update],
  );

  const toggleItem = (id: string) => {
    const existing = placed.find((p) => p.itemId === id);
    if (existing) removePlaced(existing.key);
    else addItem(id);
  };

  /* --------------------------------- layering -------------------------------- */
  const reorder = (key: string, dir: "front" | "back") =>
    update((prev) => {
      const sorted = [...prev].sort((a, b) => a.z - b.z);
      const i = sorted.findIndex((p) => p.key === key);
      if (i < 0) return prev;
      const [moved] = sorted.splice(i, 1);
      if (dir === "front") sorted.push(moved);
      else sorted.unshift(moved);
      return sorted.map((p, idx) => ({ ...p, z: idx + 1 }));
    });

  /* ---------------------------- pointer → canvas units ---------------------------- */
  const toCanvas = (clientX: number, clientY: number) => {
    const rect = stageRef.current!.getBoundingClientRect();
    return { x: ((clientX - rect.left) / rect.width) * W, y: ((clientY - rect.top) / rect.height) * H };
  };

  const snap = (p: Placed, others: Placed[]) => {
    if (!guidesOn) return { p, g: {} };
    const { cx, cy } = center(p);
    const xs = [W / 2, ...others.map((o) => center(o).cx)];
    const ys = [H / 2, ...others.map((o) => center(o).cy)];
    const g: { x?: number; y?: number } = {};
    let { x, y } = p;
    const nx = xs.find((v) => Math.abs(v - cx) < SNAP);
    if (nx !== undefined) {
      x += nx - cx;
      g.x = nx;
    }
    const ny = ys.find((v) => Math.abs(v - cy) < SNAP);
    if (ny !== undefined) {
      y += ny - cy;
      g.y = ny;
    }
    return { p: { ...p, x, y }, g };
  };

  const beginItemPointer = (e: React.PointerEvent, key: string) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, toCanvas(e.clientX, e.clientY));
    setSelected(key);
    const orig = placed.find((p) => p.key === key)!;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = {
        kind: "pinch",
        key,
        orig,
        startDist: Math.hypot(b.x - a.x, b.y - a.y),
        startAngle: Math.atan2(b.y - a.y, b.x - a.x),
      };
    } else {
      const pt = toCanvas(e.clientX, e.clientY);
      gesture.current = { kind: "drag", key, startX: pt.x, startY: pt.y, orig };
    }
  };

  const beginHandle = (e: React.PointerEvent, key: string, kind: "resize" | "rotate") => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const orig = placed.find((p) => p.key === key)!;
    const { cx, cy } = center(orig);
    const pt = toCanvas(e.clientX, e.clientY);
    gesture.current =
      kind === "resize"
        ? { kind, key, orig, startDist: Math.max(1, Math.hypot(pt.x - cx, pt.y - cy)) }
        : { kind, key, orig, startAngle: Math.atan2(pt.y - cy, pt.x - cx) };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    const pt = toCanvas(e.clientX, e.clientY);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, pt);

    const { orig } = g;
    const { cx, cy } = center(orig);
    let next: Placed = orig;

    if (g.kind === "drag") {
      next = {
        ...orig,
        x: clamp(orig.x + (pt.x - g.startX), -orig.w * 0.6, W - orig.w * 0.4),
        y: clamp(orig.y + (pt.y - g.startY), -orig.h * 0.6, H - orig.h * 0.4),
      };
      const res = snap(next, placed.filter((p) => p.key !== g.key));
      next = res.p;
      setGuides(res.g);
    } else if (g.kind === "resize") {
      const s = clamp(Math.hypot(pt.x - cx, pt.y - cy) / g.startDist, 0.15, 4);
      const w = clamp(orig.w * s, 60, W * 1.6);
      const h = (w / orig.w) * orig.h;
      next = { ...orig, w, h, x: cx - w / 2, y: cy - h / 2 };
    } else if (g.kind === "rotate") {
      let r = orig.r + ((Math.atan2(pt.y - cy, pt.x - cx) - g.startAngle) * 180) / Math.PI;
      if (guidesOn) {
        const nearest = Math.round(r / 45) * 45;
        if (Math.abs(r - nearest) < 4) r = nearest;
      }
      next = { ...orig, r: ((r + 540) % 360) - 180 };
    } else if (g.kind === "pinch" && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const s = clamp(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, g.startDist), 0.15, 4);
      const w = clamp(orig.w * s, 60, W * 1.6);
      const h = (w / orig.w) * orig.h;
      const r = orig.r + ((Math.atan2(b.y - a.y, b.x - a.x) - g.startAngle) * 180) / Math.PI;
      next = { ...orig, w, h, x: cx - w / 2, y: cy - h / 2, r };
    }
    update((prev) => prev.map((p) => (p.key === g.key ? next : p)));
  };

  const endPointer = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g?.kind === "pinch" && pointers.current.size === 1) {
      // continue as a drag with the remaining finger
      const [rest] = [...pointers.current.values()];
      const orig = placed.find((p) => p.key === g.key)!;
      gesture.current = { kind: "drag", key: g.key, startX: rest.x, startY: rest.y, orig };
      return;
    }
    if (pointers.current.size === 0) {
      gesture.current = null;
      setGuides({});
    }
  };

  /* -------------------------------- keyboard -------------------------------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!selected || saveOpen) return;
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select")) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        removePlaced(selected);
      } else if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        const d = e.shiftKey ? 40 : 8;
        const dx = e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0;
        const dy = e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0;
        update((prev) => prev.map((p) => (p.key === selected ? { ...p, x: p.x + dx, y: p.y + dy } : p)));
      } else if (e.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, saveOpen, removePlaced, update]);

  /* warn before leaving with unsaved changes */
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  /* ---------------------------------- save ---------------------------------- */
  const addTag = (raw: string) => {
    const tags = raw.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
    if (tags.length) setMeta((m) => ({ ...m, tags: [...new Set([...m.tags, ...tags])].slice(0, 12) }));
    setTagDraft("");
  };

  const save = () => {
    setError(undefined);
    const tags = tagDraft.trim() ? [...new Set([...meta.tags, ...tagDraft.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean)])] : meta.tags;
    startSave(async () => {
      const res = await saveOutfitAction(
        slug,
        {
          name: meta.name,
          description: meta.description,
          occasion: meta.occasion,
          tags,
          items: [...placed]
            .sort((a, b) => a.z - b.z)
            .map((p, i) => ({
              clothingItemId: p.itemId,
              positionX: Math.round(p.x * 10) / 10,
              positionY: Math.round(p.y * 10) / 10,
              width: Math.round(p.w * 10) / 10,
              height: Math.round(p.h * 10) / 10,
              rotation: Math.round(p.r * 10) / 10,
              zIndex: i + 1,
            })),
        },
        outfitId,
      );
      if (res.error) return setError(res.error);
      setDirty(false);
      router.push(`/closet/${slug}/outfits/${res.id}?saved=1`);
    });
  };

  /* --------------------------------- render --------------------------------- */
  const visibleItems = items.filter(
    (i) =>
      (filter === "ALL" || i.category === filter) &&
      (!query.trim() || i.name.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const sel = placed.find((p) => p.key === selected);
  const onCanvas = new Set(placed.map((p) => p.itemId));
  const toolBtn = "h-9 shrink-0 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold text-ink/75 ring-1 ring-line bg-white hover:text-burgundy disabled:opacity-40";

  return (
    <main className="pt-safe mx-auto max-w-6xl px-4 md:px-6">
      <header className="flex items-center justify-between gap-3 pt-3 md:pt-6">
        <div className="flex min-w-0 items-center gap-1">
          <Link href={outfitId ? `/closet/${slug}/outfits/${outfitId}` : `/closet/${slug}`} aria-label="Back"
            className="-ml-2 grid size-10 shrink-0 place-items-center rounded-full text-burgundy hover:bg-[var(--accent-soft)]">
            <IconBack className="size-6" />
          </Link>
          <h1 className="truncate font-script text-[26px] text-burgundy md:text-[32px]">
            {outfitId ? "edit outfit" : "outfit studio"}
          </h1>
        </div>
        <Button size="sm" disabled={!placed.length} onClick={() => setSaveOpen(true)}>
          {outfitId ? "Save changes" : "Save outfit"}
        </Button>
      </header>

      <div className="mt-3 grid grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_340px] md:gap-8">
        {/* ------------------------------- canvas ------------------------------- */}
        <section className="min-w-0">
          <div className="mx-auto overflow-auto rounded-[28px] bg-white/60 shadow-soft ring-1 ring-line md:max-h-[calc(100dvh-200px)]"
            style={{ maxWidth: "min(100%, calc((100dvh - 230px) * 0.8))" }}>
            <div style={{ width: `${zoom * 100}%` }}>
              <div
                ref={stageRef}
                className="relative w-full touch-none select-none overflow-hidden bg-ivory"
                style={{ aspectRatio: `${W} / ${H}` }}
                onPointerMove={onPointerMove}
                onPointerUp={endPointer}
                onPointerCancel={endPointer}
                onPointerDown={() => setSelected(null)}
                data-testid="canvas"
              >
                {guides.x !== undefined && (
                  <div className="pointer-events-none absolute inset-y-0 w-px bg-rose" style={{ left: `${(guides.x / W) * 100}%` }} />
                )}
                {guides.y !== undefined && (
                  <div className="pointer-events-none absolute inset-x-0 h-px bg-rose" style={{ top: `${(guides.y / H) * 100}%` }} />
                )}

                {placed.length === 0 && (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-10 text-center">
                    <p className="font-script text-2xl text-rose">a blank canvas</p>
                    <p className="mt-2 text-sm text-muted">Tap pieces below to place them, then drag, pinch and rotate.</p>
                  </div>
                )}

                {[...placed].sort((a, b) => a.z - b.z).map((p) => {
                  const it = byId.get(p.itemId);
                  const isSel = p.key === selected;
                  return (
                    <div
                      key={p.key}
                      data-testid="placed"
                      className={cn("absolute cursor-grab active:cursor-grabbing", isSel && "z-[999]")}
                      style={{
                        left: `${(p.x / W) * 100}%`,
                        top: `${(p.y / H) * 100}%`,
                        width: `${(p.w / W) * 100}%`,
                        height: `${(p.h / H) * 100}%`,
                        transform: `rotate(${p.r}deg)`,
                        zIndex: isSel ? 999 : p.z,
                      }}
                      onPointerDown={(e) => beginItemPointer(e, p.key)}
                    >
                      {it ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={fileUrl(it.thumbKey)} alt={it.name} draggable={false}
                          className="pointer-events-none size-full object-contain mix-blend-multiply" />
                      ) : (
                        <div className="grid size-full place-items-center rounded-xl border border-dashed border-rose text-xs text-muted">
                          unavailable
                        </div>
                      )}
                      {isSel && (
                        <>
                          <div className="pointer-events-none absolute -inset-1 rounded-md border-[1.5px] border-burgundy/70" />
                          {/* rotate handle */}
                          <div
                            role="slider"
                            aria-label="Rotate"
                            aria-valuenow={Math.round(p.r)}
                            onPointerDown={(e) => beginHandle(e, p.key, "rotate")}
                            className="absolute -left-3 -top-3 grid size-8 cursor-alias place-items-center rounded-full bg-white shadow-soft ring-1 ring-burgundy/40"
                          >
                            <svg viewBox="0 0 24 24" className="size-4 text-burgundy" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4" /></svg>
                          </div>
                          {/* resize handle */}
                          <div
                            role="slider"
                            aria-label="Resize"
                            aria-valuenow={Math.round(p.w)}
                            onPointerDown={(e) => beginHandle(e, p.key, "resize")}
                            className="absolute -bottom-3 -right-3 size-7 cursor-nwse-resize rounded-full bg-burgundy shadow-soft ring-4 ring-white"
                          />
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* toolbar */}
          <div className="no-scrollbar mx-auto mt-3 flex items-center gap-2 overflow-x-auto pb-1" style={{ maxWidth: "min(100%, calc((100dvh - 230px) * 0.8))" }}>
            {sel ? (
              <>
                <button className={toolBtn} onClick={() => reorder(sel.key, "front")}>Bring to front</button>
                <button className={toolBtn} onClick={() => reorder(sel.key, "back")}>Send to back</button>
                <button className={toolBtn} onClick={() => update((prev) => prev.map((p) => (p.key === sel.key ? { ...p, r: 0 } : p)))}>Straighten</button>
                <button className={cn(toolBtn, "text-danger")} onClick={() => removePlaced(sel.key)}>Remove</button>
              </>
            ) : (
              <>
                <button className={toolBtn} aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom((z) => Math.max(1, +(z - 0.5).toFixed(1)))}>−</button>
                <button className={toolBtn} onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
                <button className={toolBtn} aria-label="Zoom in" disabled={zoom >= 2.5} onClick={() => setZoom((z) => Math.min(2.5, z + 0.5))}>+</button>
                <button className={cn(toolBtn, guidesOn && "bg-[var(--accent-soft)] text-burgundy")} aria-pressed={guidesOn} onClick={() => setGuidesOn((g) => !g)}>
                  Guides
                </button>
                <button className={toolBtn} disabled={!placed.length} onClick={() => update((prev) => autoArrange(prev, byId))}>Auto-arrange</button>
                <button className={toolBtn} disabled={!placed.length} onClick={() => { update(() => []); setSelected(null); }}>Clear</button>
              </>
            )}
          </div>
        </section>

        {/* -------------------------------- tray -------------------------------- */}
        <aside className="md:sticky md:top-20 md:self-start">
          <div className="relative">
            <IconSearch className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a piece" type="search"
              className="h-10 w-full rounded-full bg-white pl-10 pr-4 text-[14px] ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-burgundy/50" />
          </div>
          <div className="no-scrollbar -mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
            {[{ value: "ALL" as const, label: "All" }, ...CATEGORIES].map((c) => (
              <button key={c.value} onClick={() => setFilter(c.value)}
                className={cn("shrink-0 rounded-full px-3 py-1.5 text-[12px] font-semibold",
                  filter === c.value ? "bg-burgundy text-ivory" : "bg-white text-ink/70 ring-1 ring-line")}>
                {c.label}
              </button>
            ))}
          </div>

          {items.length === 0 ? (
            <p className="mt-6 text-center text-sm text-muted">
              Your closet is empty. <Link href={`/closet/${slug}/add`} className="font-semibold text-burgundy">Add a piece</Link> first.
            </p>
          ) : (
            <div className="mt-3 grid grid-cols-4 gap-2 md:max-h-[calc(100dvh-260px)] md:grid-cols-3 md:overflow-y-auto md:pr-1">
              {visibleItems.map((i) => {
                const on = onCanvas.has(i.id);
                return (
                  <button key={i.id} onClick={() => toggleItem(i.id)} aria-pressed={on} title={i.name} data-testid="tray-item"
                    className={cn("relative aspect-square overflow-hidden rounded-2xl bg-white shadow-soft transition active:scale-95",
                      on && "ring-2 ring-burgundy")}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={fileUrl(i.thumbKey)} alt={i.name} loading="lazy" className="size-full object-contain p-1.5" />
                    {on && (
                      <span className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-burgundy text-ivory">
                        <IconClose className="size-3" />
                      </span>
                    )}
                  </button>
                );
              })}
              {visibleItems.length === 0 && <p className="col-span-full py-6 text-center text-sm text-muted">No pieces match.</p>}
            </div>
          )}
        </aside>
      </div>

      {/* --------------------------------- save -------------------------------- */}
      <Dialog open={saveOpen} onClose={() => setSaveOpen(false)} label="Save outfit">
        <h2 className="font-script text-[26px] text-burgundy">{outfitId ? "save changes" : "name this look"}</h2>
        <div className="mt-4 space-y-4">
          <Field label="Name">
            <Input value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} placeholder="e.g. Sunday brunch" maxLength={120} autoFocus />
          </Field>
          <Field label="Occasion">
            <Input list="studio-occasions" value={meta.occasion} onChange={(e) => setMeta({ ...meta, occasion: e.target.value })} placeholder="Optional" maxLength={60} />
            <datalist id="studio-occasions">{OCCASIONS.map((o) => <option key={o} value={o} />)}</datalist>
          </Field>
          <Field label="Tags" hint="Press enter or comma to add.">
            <div className="flex flex-wrap items-center gap-1.5 rounded-2xl bg-white p-2 ring-1 ring-line">
              {meta.tags.map((t) => (
                <span key={t} className="inline-flex items-center gap-1 rounded-full bg-blush-soft px-2.5 py-1 text-[12px] font-semibold text-burgundy">
                  {t}
                  <button type="button" aria-label={`Remove ${t}`} onClick={() => setMeta({ ...meta, tags: meta.tags.filter((x) => x !== t) })}>
                    <IconClose className="size-3" />
                  </button>
                </span>
              ))}
              <input value={tagDraft} onChange={(e) => (e.target.value.endsWith(",") ? addTag(e.target.value) : setTagDraft(e.target.value))}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTag(tagDraft); } }}
                onBlur={() => tagDraft && addTag(tagDraft)}
                placeholder={meta.tags.length ? "" : "e.g. summer, date night"} className="h-8 min-w-24 flex-1 bg-transparent px-1 text-[14px] focus:outline-none" />
            </div>
          </Field>
          <Field label="Notes">
            <Textarea value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} placeholder="Optional" className="min-h-20" maxLength={2000} />
          </Field>
          <FormMessage>{error}</FormMessage>
          <div className="flex gap-2 pb-2">
            <Button variant="secondary" onClick={() => setSaveOpen(false)}>Cancel</Button>
            <Button className="flex-1" loading={saving} onClick={save}>Save</Button>
          </div>
        </div>
      </Dialog>
    </main>
  );
}
