import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findOnline, lensAvailable, parseMatches, privateAddress, productImage, safeUrl, signMatch, verifyMatch } from "@/server/lens";
import { photo } from "./helpers";

const listing = (n: number, extra: Record<string, unknown> = {}) => ({
  title: `Listing ${n}`,
  link: `https://shop.example/p/${n}`,
  source: "Shop",
  thumbnail: `https://img.example/t/${n}.jpg`,
  image: `https://img.example/full/${n}.jpg`,
  ...extra,
});

describe("Google Lens answers", () => {
  it("keeps usable listings, priced ones first, at most 8", () => {
    const body = {
      visual_matches: [
        listing(1),
        listing(2, { price: { value: "₹999", extracted_value: 999, currency: "₹" }, in_stock: true }),
        { ...listing(3), link: "http://insecure.example/p" },
        { ...listing(4), title: "" },
        { ...listing(5), thumbnail: undefined },
        listing(6, { source: "" }),
        ...Array.from({ length: 10 }, (_, i) => listing(10 + i)),
      ],
    };
    const matches = parseMatches(body);
    expect(matches).toHaveLength(8);
    expect(matches[0]).toEqual({
      title: "Listing 2", source: "Shop", link: "https://shop.example/p/2", price: "₹999", inStock: true,
      thumbnail: "https://img.example/t/2.jpg", image: "https://img.example/full/2.jpg",
    });
    expect(matches.map((m) => m.title).slice(1, 3)).toEqual(["Listing 1", "Listing 6"]);
    expect(matches[2].source).toBe("shop.example");
    expect(parseMatches({ error: "x" })).toEqual([]);
    expect(parseMatches(null)).toEqual([]);
  });
});

describe("signed matches", () => {
  beforeEach(() => {
    vi.stubEnv("SERPAPI_API_KEY", "test-key");
    vi.stubEnv("LENS_FAKE", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("round-trips, and refuses edits, other keys and old matches", () => {
    const t = signMatch({ image: "https://img.example/a.jpg", link: "https://shop.example/a" }, 1_000);
    expect(verifyMatch(t, 2_000)).toMatchObject({ image: "https://img.example/a.jpg", link: "https://shop.example/a" });

    const [body, mac] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ image: "https://evil.example/x", link: "https://shop.example/a", exp: 9e15 })).toString("base64url");
    expect(verifyMatch(`${forged}.${mac}`, 2_000)).toBeNull();
    expect(verifyMatch(`${body}.${mac.slice(0, -2)}xx`, 2_000)).toBeNull();
    expect(verifyMatch(`${body}`, 2_000)).toBeNull();
    expect(verifyMatch("", 2_000)).toBeNull();

    expect(verifyMatch(t, 1_000 + 3 * 60 * 60 * 1000)).toBeNull(); // expired
    vi.stubEnv("SERPAPI_API_KEY", "another-key");
    expect(verifyMatch(t, 2_000)).toBeNull();
  });
});

describe("fetching a shop photo", () => {
  it("knows private addresses", () => {
    for (const ip of ["10.1.2.3", "127.0.0.1", "169.254.169.254", "172.20.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) {
      expect(privateAddress(ip), ip).toBe(true);
    }
    for (const ip of ["8.8.8.8", "142.250.183.14", "2606:4700::6810:84e5"]) expect(privateAddress(ip), ip).toBe(false);
  });

  it("only goes to public https hosts", async () => {
    for (const url of [
      "http://shop.example/a.jpg",
      "https://127.0.0.1/a.jpg",
      "https://[::1]/a.jpg",
      "https://localhost/a.jpg",
      "https://printer.local/a.jpg",
      "https://user:pw@shop.example/a.jpg",
      "https://shop.example:8443/a.jpg",
      "file:///etc/passwd",
      "not a url",
    ]) {
      expect(await safeUrl(url), url).toBeNull();
    }
  });
});

describe("find it online (fake Lens)", () => {
  beforeEach(() => {
    vi.stubEnv("LENS_FAKE", "1");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("SERPAPI_API_KEY", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("finds listings, and a picked listing's photo comes back ready to store", async () => {
    expect(lensAvailable()).toBe(true);
    const res = await findOnline(Buffer.from(await (await photo("#1f2a44", 300, 400)).arrayBuffer()));
    if (!("matches" in res)) throw new Error(res.error);
    expect(res.matches.map((m) => m.title)).toEqual(["Relaxed navy cotton top", "A photo the shop won't share", "Similar look without a price"]);
    expect(res.matches[0]).toMatchObject({ source: "Example Shop", price: "₹1,299", inStock: true });
    expect(res.matches[0]).not.toHaveProperty("image");

    const picked = await productImage(res.matches[0].token);
    expect(picked?.link).toBe("https://shop.example/navy-top");
    const meta = await sharp(Buffer.from(await picked!.file!.arrayBuffer())).metadata();
    expect(meta.width).toBe(800);

    // The shop refuses: the item is still saved, with the cutout in front.
    expect(await productImage(res.matches[1].token)).toEqual({ file: null, link: "https://shop.example/blocked" });
    // Not one of ours.
    expect(await productImage("bogus.token")).toBeNull();
  });

  it("rejects a file that isn't an image", async () => {
    expect(await findOnline(Buffer.from("nope"))).toEqual({ error: "That file isn't a supported image." });
  });

  it("is off on Vercel without a SerpApi key, even with LENS_FAKE", async () => {
    vi.stubEnv("VERCEL", "1");
    expect(lensAvailable()).toBe(false);
    expect(await findOnline(Buffer.from("x"))).toEqual({ error: "Online search isn't set up yet." });
  });
});
