/**
 * DEMO DATA ONLY. Creates a separate demo account (demo@thehanger.local /
 * "demo-wardrobe") with a few illustrated pieces and one outfit, so the app can
 * be shown without real photos. It never touches other accounts.
 *   npm run seed:demo
 * Remove with: DELETE FROM accounts WHERE id = (SELECT "accountId" FROM users WHERE email = 'demo@thehanger.local');
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import sharp from "sharp";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const EMAIL = "demo@thehanger.local";

const pieces = {
  HIS: [
    { name: "Ecru oxford shirt", category: "TOPS", colour: "Ecru", svg: `<path d="M300 100 L450 160 L600 100 L820 250 L740 380 L660 340 L660 900 L240 900 L240 340 L160 380 L80 250 Z" fill="#efe4d2" stroke="#c9b79c" stroke-width="8"/>`, w: 900, h: 1000 },
    { name: "Navy chinos", category: "BOTTOMS", colour: "Navy", svg: `<path d="M200 60 L600 60 L640 1050 L470 1050 L400 400 L330 1050 L160 1050 Z" fill="#2f3f5c"/>`, w: 800, h: 1100 },
    { name: "Burgundy loafers", category: "FOOTWEAR", colour: "Burgundy", svg: `<path d="M80 420 Q90 250 260 230 L420 300 Q600 330 900 380 Q960 420 920 480 L100 500 Z" fill="#76243b"/>`, w: 1000, h: 600 },
  ],
  HER: [
    { name: "Blush slip dress", category: "DRESSES", colour: "Blush", svg: `<path d="M360 80 L540 80 L580 400 L780 1150 L120 1150 L320 400 Z" fill="#f1cfd1" stroke="#d9a0a6" stroke-width="8"/>`, w: 900, h: 1200 },
    { name: "Camel trench", category: "OUTERWEAR", colour: "Camel", svg: `<path d="M330 80 L570 80 L820 260 L760 1100 L140 1100 L80 260 Z" fill="#c69c6d"/>`, w: 900, h: 1200 },
  ],
} as const;

async function store(accountId: string, closetId: string, svg: string, w: number, h: number) {
  const dir = process.env.LOCAL_UPLOAD_DIR ?? "./.uploads";
  if ((process.env.STORAGE_DRIVER ?? "local") !== "local") throw new Error("seed-demo supports STORAGE_DRIVER=local only");
  const png = sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${svg}</svg>`));
  const id = randomUUID();
  const storageKey = `${accountId}/${closetId}/${id}.webp`;
  const thumbKey = `${accountId}/${closetId}/${id}_t.webp`;
  await fs.mkdir(path.join(dir, accountId, closetId), { recursive: true });
  await png.clone().webp().toFile(path.join(dir, storageKey));
  await png.clone().resize({ width: 600, height: 600, fit: "inside" }).webp().toFile(path.join(dir, thumbKey));
  return { storageKey, thumbKey, width: w, height: h };
}

async function main() {
  if (await db.user.findUnique({ where: { email: EMAIL } })) {
    console.log("Demo account already exists:", EMAIL);
    return;
  }
  const account = await db.account.create({ data: { name: "Demo wardrobe" } });
  await db.user.create({ data: { accountId: account.id, email: EMAIL, passwordHash: await bcrypt.hash("demo-wardrobe", 12) } });
  for (const owner of ["HIS", "HER"] as const) {
    const closet = await db.closet.create({ data: { accountId: account.id, ownerType: owner, name: owner === "HIS" ? "His closet" : "Her closet" } });
    const ids: string[] = [];
    for (const p of pieces[owner]) {
      const img = await store(account.id, closet.id, p.svg, p.w, p.h);
      const item = await db.clothingItem.create({
        data: { closetId: closet.id, name: p.name, category: p.category, colour: p.colour, images: { create: { ...img, isPrimary: true } } },
      });
      ids.push(item.id);
    }
    await db.outfit.create({
      data: {
        closetId: closet.id,
        name: owner === "HIS" ? "Smart weekend" : "Spring evening",
        occasion: owner === "HIS" ? "Everyday" : "Evening",
        tags: ["demo"],
        items: { createMany: { data: ids.map((id, i) => ({ clothingItemId: id, positionX: 260, positionY: 60 + i * 380, width: 480, height: 360, zIndex: i + 1 })) } },
      },
    });
  }
  console.log("Demo account created: %s / demo-wardrobe", EMAIL);
}

main().finally(() => db.$disconnect());
