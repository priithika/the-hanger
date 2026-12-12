import sharp from "sharp";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { boxFromCorners, cropRect, isBox } from "@/lib/outfit-crop";
import { productShot } from "@/server/cutout";
import { AI_DAILY_LIMITS, takeAiAllowance } from "@/server/ai-quota";
import { findPieces, pieceInput, renderPiece } from "@/server/outfit-ai";
import { addPrimaryImage, createItem, getItem } from "@/server/items";
import { newAccount, photo, resetDb } from "./helpers";

afterAll(() => db.$disconnect());

/** A plain backdrop with one coloured rectangle on it (a stand-in for a product photo). */
async function packshot(backdrop: string, item: string, w = 800, h = 1000) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <rect width="${w}" height="${h}" fill="${backdrop}"/>
    <rect x="${w * 0.3}" y="${h * 0.2}" width="${w * 0.4}" height="${h * 0.5}" rx="20" fill="${item}"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const alphaAt = async (img: Buffer, fx: number, fy: number) => {
  const { data, info } = await sharp(img).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const x = Math.min(info.width - 1, Math.round(fx * info.width));
  const y = Math.min(info.height - 1, Math.round(fy * info.height));
  return data[(y * info.width + x) * 4 + 3];
};

describe("productShot (cutout)", () => {
  it("removes a white studio backdrop and frames the item 4:5", async () => {
    const shot = await productShot(await packshot("#ffffff", "#3b5ba9"));
    expect(shot.transparent).toBe(true);
    expect(shot.width / shot.height).toBeCloseTo(0.8, 2);
    const meta = await sharp(shot.data).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.hasAlpha).toBe(true);
    expect(await alphaAt(shot.data, 0.02, 0.02)).toBe(0); // corner: backdrop gone
    expect(await alphaAt(shot.data, 0.5, 0.5)).toBe(255); // centre: the item
  });

  it("keeps a white item whole on a grey backdrop", async () => {
    const shot = await productShot(await packshot("#b8b8b8", "#fafafa"));
    expect(shot.transparent).toBe(true);
    expect(await alphaAt(shot.data, 0.5, 0.5)).toBe(255);
    expect(await alphaAt(shot.data, 0.01, 0.99)).toBe(0);
  });

  it("keeps same-coloured details inside the item", async () => {
    // A white "collar" inside a navy garment on white: not connected to the border, so it stays.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000">
      <rect width="800" height="1000" fill="#fff"/>
      <rect x="200" y="200" width="400" height="600" fill="#1f2a44"/>
      <rect x="350" y="300" width="100" height="100" fill="#fff"/></svg>`;
    const shot = await productShot(await sharp(Buffer.from(svg)).png().toBuffer());
    expect(shot.transparent).toBe(true);
    // The item fills the frame's middle; its white patch sits a little above the centre.
    const { data, info } = await sharp(shot.data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let opaqueWhite = 0;
    for (let i = 0; i < info.width * info.height; i++) {
      const o = i * 4;
      if (data[o + 3] === 255 && data[o] > 240 && data[o + 1] > 240 && data[o + 2] > 240) opaqueWhite++;
    }
    expect(opaqueWhite).toBeGreaterThan(1000);
  });

  it("leaves a busy photo as it is", async () => {
    // Left half one colour, right half another: no single backdrop colour around the edge.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600">
      <rect width="300" height="600" fill="#2e7d32"/><rect x="300" width="300" height="600" fill="#c62828"/></svg>`;
    const shot = await productShot(await sharp(Buffer.from(svg)).png().toBuffer());
    expect(shot.transparent).toBe(false);
    expect(shot.width).toBe(600);
  });

  it("leaves a blank image as it is", async () => {
    const blank = await sharp({ create: { width: 500, height: 500, channels: 3, background: "#ffffff" } }).png().toBuffer();
    expect((await productShot(blank)).transparent).toBe(false);
  });

  it("ignores stray specks when framing", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000">
      <rect width="800" height="1000" fill="#fff"/>
      <rect x="300" y="300" width="200" height="400" fill="#b23a3a"/>
      <rect x="5" y="5" width="2" height="2" fill="#000"/><rect x="790" y="990" width="2" height="2" fill="#000"/></svg>`;
    const shot = await productShot(await sharp(Buffer.from(svg)).png().toBuffer());
    // Framed around the red item, not stretched to the corner specks: the item spans most of the height.
    const { data, info } = await sharp(shot.data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let top = info.height, bottom = 0;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        const o = (y * info.width + x) * 4;
        if (data[o + 3] === 255 && data[o] > 150 && data[o + 1] < 90) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
      }
    }
    expect((bottom - top) / info.height).toBeGreaterThan(0.7);
  });
});

describe("outfit geometry", () => {
  it("turns corner boxes into fractions, clamped and ordered", () => {
    expect(boxFromCorners({ x1: 100, y1: 50, x2: 300, y2: 450 }, 400, 500)).toEqual({ x: 0.25, y: 0.1, w: 0.5, h: 0.8 });
    expect(boxFromCorners({ x1: 300, y1: 450, x2: 100, y2: 50 }, 400, 500)).toEqual({ x: 0.25, y: 0.1, w: 0.5, h: 0.8 });
    expect(boxFromCorners({ x1: -20, y1: 0, x2: 900, y2: 500 }, 400, 500)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(boxFromCorners({ x1: 0.25, y1: 0.1, x2: 0.75, y2: 0.9 }, 400, 500)).toEqual({ x: 0.25, y: 0.1, w: 0.5, h: 0.8 });
    expect(boxFromCorners({ x1: 10, y1: 10, x2: 11, y2: 200 }, 400, 500)).toBeNull();
    expect(boxFromCorners({ x1: NaN, y1: 10, x2: 50, y2: 200 }, 400, 500)).toBeNull();
  });

  it("validates boxes from the browser", () => {
    expect(isBox({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 })).toBe(true);
    expect(isBox({ x: 0.9, y: 0.2, w: 0.3, h: 0.4 })).toBe(false);
    expect(isBox({ x: "0", y: 0, w: 1, h: 1 })).toBe(false);
    expect(isBox(null)).toBe(false);
  });

  it("crops around the piece with room to spare, 4:5, inside the photo", () => {
    const W = 2000, H = 2400;
    const box = { x: 0.4, y: 0.75, w: 0.2, h: 0.1 }; // shoes near the bottom
    const r = cropRect(box, W, H);
    expect(r.width / r.height).toBeCloseTo(0.8, 2);
    expect(r.left).toBeGreaterThanOrEqual(0);
    expect(r.top).toBeGreaterThanOrEqual(0);
    expect(r.left + r.width).toBeLessThanOrEqual(W);
    expect(r.top + r.height).toBeLessThanOrEqual(H);
    // contains the piece
    expect(r.left).toBeLessThanOrEqual(box.x * W);
    expect(r.top).toBeLessThanOrEqual(box.y * H);
    expect(r.left + r.width).toBeGreaterThanOrEqual((box.x + box.w) * W);
    expect(r.top + r.height).toBeGreaterThanOrEqual((box.y + box.h) * H);
    // at least 30% of the longer side
    expect(r.height).toBeGreaterThanOrEqual(0.3 * H - 1);
  });

  it("never cuts into a wide piece, even when 4:5 doesn't fit", () => {
    const W = 1000, H = 600; // landscape photo, wide scarf
    const box = { x: 0.05, y: 0.4, w: 0.9, h: 0.2 };
    const r = cropRect(box, W, H);
    expect(r.left).toBeLessThanOrEqual(50);
    expect(r.left + r.width).toBeGreaterThanOrEqual(950);
  });

  it("uses the whole photo when the crop would be most of it", () => {
    expect(cropRect({ x: 0.1, y: 0.05, w: 0.8, h: 0.9 }, 800, 1000)).toEqual({ left: 0, top: 0, width: 800, height: 1000 });
  });
});

describe("outfit extraction (fake AI)", () => {
  beforeEach(() => {
    vi.stubEnv("AI_FAKE", "1");
    vi.stubEnv("VERCEL", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("finds pieces with boxes inside the photo", async () => {
    const res = await findPieces(Buffer.from(await (await photo("#cccccc", 600, 800)).arrayBuffer()));
    if (!("pieces" in res)) throw new Error(res.error);
    expect(res.pieces.length).toBeGreaterThan(0);
    for (const p of res.pieces) expect(isBox(p.box)).toBe(true);
  });

  it("rejects a file that isn't an image", async () => {
    expect(await findPieces(Buffer.from("not an image"))).toEqual({ error: "That file isn't a supported image." });
  });

  it("renders a piece as a transparent 4:5 WebP cutout", async () => {
    const piece = pieceInput.parse({ name: "Blue dress", category: "DRESSES", colour: "Blue" });
    const res = await renderPiece(Buffer.from(await (await photo("#cccccc", 600, 800)).arrayBuffer()), piece);
    if (!("image" in res)) throw new Error(res.error);
    expect(res.transparent).toBe(true);
    const meta = await sharp(res.image).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width! / meta.height!).toBeCloseTo(0.8, 2);
  });

  it("checks piece details from the browser", () => {
    expect(pieceInput.safeParse({ name: "", category: "TOPS" }).success).toBe(false);
    expect(pieceInput.safeParse({ name: "x", category: "HATS" }).success).toBe(false);
    expect(pieceInput.safeParse({ name: "x".repeat(81), category: "TOPS" }).success).toBe(false);
    expect(pieceInput.parse({ name: " Tee ", category: "TOPS" })).toMatchObject({ name: "Tee", colour: "", light: false });
  });

  it("is off when AI is disabled", async () => {
    vi.stubEnv("AI_DISABLED", "1");
    expect(await findPieces(Buffer.from("x"))).toEqual({ error: "AI isn't set up yet." });
  });

  it("never fakes on Vercel", async () => {
    vi.stubEnv("VERCEL", "1");
    const { textMode } = await import("@/server/ai-gateway");
    expect(textMode()).toBe("gateway");
  });
});

describe("daily AI allowance", () => {
  beforeEach(resetDb);

  it("counts uses per account and kind, and stops at the limit", async () => {
    const a = await newAccount();
    const b = await newAccount();
    const limit = AI_DAILY_LIMITS.image;
    for (let i = 0; i < limit; i++) expect(await takeAiAllowance(a.accountId, "image")).toBe(true);
    expect(await takeAiAllowance(a.accountId, "image")).toBe(false);
    // other kinds and other accounts are separate
    expect(await takeAiAllowance(a.accountId, "text")).toBe(true);
    expect(await takeAiAllowance(b.accountId, "image")).toBe(true);
    const row = await db.account.findUniqueOrThrow({ where: { id: a.accountId } });
    expect(row.aiImageUses).toBe(limit);
    expect(row.aiTextUses).toBe(1);
  });

  it("can't be overshot by parallel requests", async () => {
    const a = await newAccount();
    const limit = AI_DAILY_LIMITS.image;
    const results = await Promise.all(Array.from({ length: limit + 10 }, () => takeAiAllowance(a.accountId, "image")));
    expect(results.filter(Boolean).length).toBe(limit);
  });

  it("starts again on a new day", async () => {
    const a = await newAccount();
    await db.account.update({
      where: { id: a.accountId },
      data: { aiUsageDay: new Date("2020-01-01"), aiImageUses: AI_DAILY_LIMITS.image, aiTextUses: 7 },
    });
    expect(await takeAiAllowance(a.accountId, "image")).toBe(true);
    const row = await db.account.findUniqueOrThrow({ where: { id: a.accountId } });
    expect(row.aiImageUses).toBe(1);
    expect(row.aiTextUses).toBe(0);
  });
});

describe("product photo on a saved item", () => {
  beforeEach(resetDb);

  it("goes in front as the main photo and keeps the original", async () => {
    const auth = await newAccount();
    const base = { category: "DRESSES" as const, subcategory: null, colour: null, brand: null, size: null, season: null, occasion: null, style: null, description: null };
    const item = await createItem(auth, "her", { ...base, name: "Blue dress" }, [await photo()]);
    const shot = await productShot(await packshot("#ffffff", "#3b5ba9"));
    const created = await addPrimaryImage(auth, "her", item.id, new File([new Uint8Array(shot.data)], "p.webp", { type: "image/webp" }));
    const after = await getItem(auth, "her", item.id);
    expect(after.images).toHaveLength(2);
    expect(after.images[0].id).toBe(created.id);
    expect(after.images.filter((i) => i.isPrimary).map((i) => i.id)).toEqual([created.id]);
    // and only in the owner's closet
    const other = await newAccount();
    await expect(addPrimaryImage(other, "her", item.id, new File([new Uint8Array(shot.data)], "p.webp"))).rejects.toThrow();
  });
});
