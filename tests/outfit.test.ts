import sharp from "sharp";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { productShot } from "@/server/cutout";
import { AI_DAILY_LIMITS, takeAiAllowance } from "@/server/ai-quota";
import { renderPiece, type PieceInput } from "@/server/outfit-ai";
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

describe("AI product photo (fake AI)", () => {
  beforeEach(() => {
    vi.stubEnv("AI_FAKE", "1");
    vi.stubEnv("VERCEL", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  const piece: PieceInput = { name: "Blue dress", category: "DRESSES", subcategory: "", colour: "Blue", description: "", light: false };

  it("renders a piece as a transparent 4:5 WebP cutout", async () => {
    const res = await renderPiece(Buffer.from(await (await photo("#cccccc", 600, 800)).arrayBuffer()), piece);
    if (!("image" in res)) throw new Error(res.error);
    expect(res.transparent).toBe(true);
    const meta = await sharp(res.image).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width! / meta.height!).toBeCloseTo(0.8, 2);
  });

  it("rejects a file that isn't an image", async () => {
    expect(await renderPiece(Buffer.from("not an image"), piece)).toEqual({ error: "That file isn't a supported image." });
  });

  it("is off when AI is disabled", async () => {
    vi.stubEnv("AI_DISABLED", "1");
    expect(await renderPiece(Buffer.from("x"), piece)).toEqual({ error: "Product photos aren't set up yet." });
  });
});

describe("AI switch", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is off on Vercel until AI Gateway is switched on, and never fakes there", async () => {
    const { imageMode, textMode } = await import("@/server/ai-gateway");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("AI_FAKE", "1");
    vi.stubEnv("AI_GATEWAY", "");
    vi.stubEnv("AI_GATEWAY_API_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(textMode()).toBeNull();
    expect(imageMode()).toBeNull();
    vi.stubEnv("AI_GATEWAY", "1");
    expect(textMode()).toBe("gateway");
    expect(imageMode()).toBe("gateway");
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
