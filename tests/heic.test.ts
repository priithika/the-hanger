import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { isHeic } from "@/lib/compress";
import { processAndStoreImage } from "@/lib/images";
import { storage } from "@/lib/storage";

// 120x80 HEVC-compressed HEIC (left half burgundy, right half blush), the kind of
// file an iPhone produces. sharp's prebuilt binaries can't decode HEVC.
const heic = readFileSync(path.join(__dirname, "fixtures/two-tone.heic"));

describe("HEIC photos", () => {
  it("are recognised by name, type or file signature", async () => {
    expect(await isHeic(new File([heic], "IMG_0001.HEIC"))).toBe(true);
    expect(await isHeic(new File([heic], "upload", { type: "image/heic" }))).toBe(true);
    expect(await isHeic(new File([heic], "upload"))).toBe(true);
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).png().toBuffer();
    expect(await isHeic(new File([new Uint8Array(png)], "photo.png", { type: "image/png" }))).toBe(false);
  });

  it("are decoded on the server and stored as WebP", async () => {
    const stored = await processAndStoreImage(new File([heic], "IMG_0001.HEIC", { type: "image/heic" }), "test-heic");
    expect(stored).toMatchObject({ width: 120, height: 80 });

    const obj = await storage().get(stored.storageKey);
    expect(obj && "body" in obj).toBe(true);
    const body = (obj as { body: Buffer }).body;
    const { data, info } = await sharp(body).raw().toBuffer({ resolveWithObject: true });
    expect(info.format).toBe("raw");
    const px = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3));
    const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 24);
    expect(near(px(10, 40), [118, 36, 59])).toBe(true);
    expect(near(px(110, 40), [241, 207, 209])).toBe(true);

    await storage().remove([stored.storageKey, stored.thumbKey]);
  });
});
