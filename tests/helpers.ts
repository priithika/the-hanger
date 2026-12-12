import sharp from "sharp";
import { db } from "@/lib/db";
import { registerAccount } from "@/server/accounts";
import type { AuthContext } from "@/lib/auth/session";

export async function resetDb() {
  await db.$executeRawUnsafe(
    'TRUNCATE "wear_history","outfit_items","outfits","clothing_images","clothing_items","closets","sessions","password_reset_tokens","users","accounts" CASCADE',
  );
}

let n = 0;
export async function newAccount(): Promise<AuthContext> {
  const email = `user${Date.now()}_${n++}@example.com`;
  const user = await registerAccount(email, "correct horse battery");
  return { userId: user.id, accountId: user.accountId, email };
}

export async function photo(color = "#76243b", w = 400, h = 500) {
  const buf = await sharp({ create: { width: w, height: h, channels: 4, background: color } }).png().toBuffer();
  return new File([new Uint8Array(buf)], "photo.png", { type: "image/png" });
}

export const placement = (clothingItemId: string, z = 1) => ({
  clothingItemId, positionX: 100, positionY: 100, width: 300, height: 400, rotation: 0, zIndex: z,
});
