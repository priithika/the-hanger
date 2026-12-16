import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firstLink, listingNotes, nameFromLink, nameFromTitle } from "@/lib/shop-listing";
import { LENS_PHOTO_TTL_MS, lensJpeg, lensLink, lensPhoto } from "@/server/lens-photo";
import { fetchPublic, privateAddress, safeUrl } from "@/server/safe-fetch";
import { formatPrice, lookUpShopLink, notProductTitle, parseProductPage, priceNumber, shopPhoto, tidyLink } from "@/server/shop-link";

// Every name resolves to a public address, except ones that say "intranet-ip".
vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async (host: string) => [{ address: host.includes("intranet-ip") ? "10.0.0.7" : "93.184.216.34", family: 4 }]),
}));

const page = (u: string) => new URL(u);

describe("pasted links", () => {
  it("finds the link in shop apps' share text and in bare addresses", () => {
    expect(firstLink("Check out this product on Myntra! https://myntr.it/AbC12")).toBe("https://myntr.it/AbC12");
    expect(firstLink("Look: https://www.amazon.in/dp/B0TEST1234?ref=x).")).toBe("https://www.amazon.in/dp/B0TEST1234?ref=x");
    expect(firstLink("http://shop.example/p/1")).toBe("https://shop.example/p/1");
    expect(firstLink("www.shop.example/p/2")).toBe("https://www.shop.example/p/2");
    expect(firstLink("shop.example")).toBe("https://shop.example/");
    for (const t of ["", "navy coat", "ftp://shop.example/x", "javascript:alert(1)", "x".repeat(5000)]) expect(firstLink(t), t).toBeNull();
  });

  it("turns shop titles into item names", () => {
    expect(nameFromTitle("Buy Roadster Men Navy Blue Solid Hooded Jacket - Jackets for Men 1234567 | Myntra")).toBe(
      "Roadster Men Navy Blue Solid Hooded Jacket",
    );
    expect(nameFromTitle("Allen Solly Men's Regular Fit Polo : Amazon.in: Fashion")).toBe("Allen Solly Men's Regular Fit Polo");
    expect(nameFromTitle("Amazon.in: Buy Allen Solly Men's Polo Online at Low Prices in India")).toBe("Allen Solly Men's Polo");
    expect(nameFromTitle("Wool Blend Coat – Navy")).toBe("Wool Blend Coat");
    const long = nameFromTitle("Very ".repeat(30) + "long title");
    expect(long.length).toBeLessThanOrEqual(80);
  });

  it("names an item from the words in its link", () => {
    expect(nameFromLink("https://www.myntra.com/coats/roadster/roadster-women-navy-blue-solid-overcoat/12345678/buy")).toBe(
      "Roadster Women Navy Blue Solid Overcoat",
    );
    expect(nameFromLink("https://www.amazon.in/Allen-Solly-Regular-Trousers-ASTFQBOFT11084_Maroon_34/dp/B0TEST1234")).toBe(
      "Allen Solly Regular Trousers Maroon",
    );
    expect(nameFromLink("https://www.zara.com/in/en/regular-fit-wool-coat-p05070100.html")).toBe("Regular Fit Wool Coat");
    expect(nameFromLink("https://www.flipkart.com/athena-wool-solid-coat/p/itmd7be30f124706")).toBe("Athena Wool Solid Coat");
    expect(nameFromLink("https://www.ajio.com/fabindia-women-shawl-with-fringes/p/702745822_mustard")).toBe("Fabindia Women Shawl with Fringes");
    expect(nameFromLink("https://shop.example/collections/winter-sale/products/cheetah-scarf-red-white")).toBe("Cheetah Scarf Red White");
    for (const link of ["https://www2.hm.com/en_in/productpage.1323879001.html", "https://www.amazon.in/dp/B0TEST1234", "https://myntr.it/AbC12", "not a link"]) {
      expect(nameFromLink(link), link).toBeUndefined();
    }
    expect(nameFromLink(`https://shop.example/${"wool-".repeat(30)}coat`)!.length).toBeLessThanOrEqual(80);
  });

  it("writes the item's note from a listing", () => {
    expect(listingNotes({ link: "https://shop.example/p", source: "Shop", title: "Navy coat", price: "₹4,999" })).toBe(
      "Found online: Navy coat\nShop · ₹4,999\nhttps://shop.example/p",
    );
    expect(listingNotes({ link: "https://shop.example/p", source: "shop.example" })).toBe("shop.example\nhttps://shop.example/p");
  });
});

describe("reading a product page", () => {
  it("reads schema.org Product data first", () => {
    const html = `<html><head>
      <meta property="og:title" content="Something else | Shop">
      <meta property="og:site_name" content="Shop &amp; Co">
      <link rel="canonical" href="/products/navy-coat">
      <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"BreadcrumbList"},
        {"@type":"Product","name":"Navy Wool-Blend Coat","brand":{"@type":"Brand","name":"Roadster"},
         "image":[{"@type":"ImageObject","url":"//cdn.shop.example/coat.jpg"}],
         "offers":{"@type":"AggregateOffer","lowPrice":"4999.00","priceCurrency":"INR"}}]}</script>
    </head></html>`;
    expect(parseProductPage(html, page("https://shop.example/products/navy-coat?variant=1"))).toEqual({
      title: "Navy Wool-Blend Coat",
      image: "https://cdn.shop.example/coat.jpg",
      price: "₹4,999",
      brand: "Roadster",
      site: "Shop & Co",
      canonical: "https://shop.example/products/navy-coat",
    });
  });

  it("reads product groups, offer lists and JSON with raw line breaks", () => {
    const group = `<script type="application/ld+json">{"@type":"ProductGroup","name":"Linen Shirt","hasVariant":[
      {"@type":"Product","image":"https://img.example/s.jpg","offers":[{"@type":"Offer","price":1299.5,"priceCurrency":"INR"}]}]}</script>`;
    expect(parseProductPage(group, page("https://shop.example/x"))).toMatchObject({ title: "Linen Shirt", image: "https://img.example/s.jpg", price: "₹1,299.50" });

    const broken = `<script type="application/ld+json">{"@type": "Product", "name": "Silk
      Scarf", "image": "https://img.example/scarf.jpg", "offers": {"price": "899", "priceCurrency": "USD"}}</script>`;
    expect(parseProductPage(broken, page("https://shop.example/x"))).toMatchObject({ title: "Silk Scarf", price: "$899" });
  });

  it("falls back to Open Graph and product tags", () => {
    const html = `<title>Ignored when og:title exists</title>
      <meta content="Mustard Knit Scarf &#8211; Winter" property='og:title'>
      <meta property="og:image" content="http://cdn.shop.example/scarf.jpg?w=800&amp;h=800">
      <meta property="product:price:amount" content="1,499">
      <meta property="product:price:currency" content="INR">
      <meta property="product:brand" content="Knitwell">`;
    expect(parseProductPage(html, page("https://shop.example/scarf"))).toEqual({
      title: "Mustard Knit Scarf – Winter",
      image: "https://cdn.shop.example/scarf.jpg?w=800&h=800",
      price: "₹1,499",
      brand: "Knitwell",
      site: undefined,
      canonical: undefined,
    });
    expect(parseProductPage("<title>Plain page</title>", page("https://shop.example/"))).toMatchObject({ title: "Plain page", image: undefined });
  });

  it("understands prices", () => {
    expect([priceNumber(1999), priceNumber("1,999"), priceNumber("₹ 1,23,456.50"), priceNumber("19,99"), priceNumber("free"), priceNumber(-5)]).toEqual([
      1999, 1999, 123456.5, 19.99, undefined, undefined,
    ]);
    expect(formatPrice(123456, "INR")).toBe("₹1,23,456");
    expect(formatPrice(12.5, "EUR")).toBe("€12.50");
    expect(formatPrice(999)).toBe("999");
  });

  it("drops tracking from links", () => {
    expect(tidyLink(new URL("https://shop.example/p/1?utm_source=lens&color=navy&gclid=x&srsltid=y#reviews"))).toBe("https://shop.example/p/1?color=navy");
  });
});

describe("only public https addresses", () => {
  it("knows private addresses", () => {
    for (const ip of ["10.1.2.3", "127.0.0.1", "169.254.169.254", "172.20.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) {
      expect(privateAddress(ip), ip).toBe(true);
    }
    for (const ip of ["8.8.8.8", "142.250.183.14", "2606:4700::6810:84e5"]) expect(privateAddress(ip), ip).toBe(false);
  });

  it("refuses anything else", async () => {
    for (const url of [
      "http://shop.example/a.jpg",
      "https://127.0.0.1/a.jpg",
      "https://[::1]/a.jpg",
      "https://localhost/a.jpg",
      "https://printer.local/a.jpg",
      "https://user:pw@shop.example/a.jpg",
      "https://shop.example:8443/a.jpg",
      "https://intranet-ip.shop.example/a.jpg",
      "file:///etc/passwd",
      "not a url",
    ]) {
      expect(await safeUrl(url), url).toBeNull();
    }
    expect((await safeUrl("https://shop.example/a.jpg"))?.href).toBe("https://shop.example/a.jpg");
  });
});

describe("looking up a pasted link", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => vi.stubGlobal("fetch", fetchMock));
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it("follows a short link, sends back the cookie, and reads the product", async () => {
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "https://myntr.it/AbC12") return new Response(null, { status: 302, headers: { Location: "https://www.shop.example/coat/123/buy?utm_source=app" } });
      if (url.startsWith("https://www.shop.example/coat/123/buy") && !new Headers(init?.headers).get("cookie")) {
        return new Response(null, { status: 302, headers: { Location: url, "Set-Cookie": "seen=1; Path=/; HttpOnly" } });
      }
      return new Response(
        `<meta property="og:site_name" content="Shop"><meta property="og:title" content="Buy Navy Coat - Coats | Shop">
         <meta property="og:image" content="https://img.shop.example/coat.jpg"><link rel="canonical" href="https://www.shop.example/coat/123">`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    });
    const res = await lookUpShopLink("Check out this product! https://myntr.it/AbC12");
    expect(res).toEqual({
      read: true,
      listing: {
        link: "https://www.shop.example/coat/123",
        source: "Shop",
        title: "Buy Navy Coat - Coats | Shop",
        name: "Navy Coat",
        price: undefined,
        brand: undefined,
        image: "https://img.shop.example/coat.jpg",
      },
    });
  });

  it("keeps the link when the shop won't answer", async () => {
    fetchMock.mockResolvedValue(new Response("Access denied", { status: 403, headers: { "Content-Type": "text/html" } }));
    expect(await lookUpShopLink("https://www.shop.example/p/9?utm_medium=x")).toEqual({
      read: false,
      listing: { link: "https://www.shop.example/p/9", source: "shop.example" },
    });
  });

  it("names the item from its link when the shop won't let the page be read", async () => {
    fetchMock.mockResolvedValue(new Response("Access denied", { status: 403, headers: { "Content-Type": "text/html" } }));
    expect(await lookUpShopLink("https://www.myntra.com/coats/roadster/roadster-women-navy-blue-solid-overcoat/12345678/buy")).toEqual({
      read: false,
      listing: {
        link: "https://www.myntra.com/coats/roadster/roadster-women-navy-blue-solid-overcoat/12345678/buy",
        source: "myntra.com",
        name: "Roadster Women Navy Blue Solid Overcoat",
      },
    });
  });

  it("doesn't take a robot check or the shop's own name for the product", async () => {
    expect(notProductTitle("Amazon.in", undefined, "www.amazon.in")).toBe(true);
    expect(notProductTitle("Robot Check", undefined, "www.amazon.in")).toBe(true);
    expect(notProductTitle("Just a moment...", undefined, "shop.example")).toBe(true);
    expect(notProductTitle("Shop", "Shop", "www.shop.example")).toBe(true);
    expect(notProductTitle("Navy Wool Coat", "Shop", "www.shop.example")).toBe(false);
    fetchMock.mockResolvedValue(new Response("<title>Robot Check</title>", { headers: { "Content-Type": "text/html" } }));
    expect(await lookUpShopLink("https://www.amazon.in/Allen-Solly-Regular-Trousers-ASTFQBOFT11084_Maroon_34/dp/B0TEST1234")).toEqual({
      read: false,
      listing: {
        link: "https://www.amazon.in/Allen-Solly-Regular-Trousers-ASTFQBOFT11084_Maroon_34/dp/B0TEST1234",
        source: "amazon.in",
        name: "Allen Solly Regular Trousers Maroon",
      },
    });
  });

  it("refuses text without a link, and never fetches a private address (the link is only kept as text)", async () => {
    expect(await lookUpShopLink("navy coat")).toHaveProperty("error");
    expect(await lookUpShopLink("https://192.168.1.1/admin")).toHaveProperty("error");
    expect(await lookUpShopLink("https://intranet-ip.shop.example/p")).toEqual({
      read: false,
      listing: { link: "https://intranet-ip.shop.example/p", source: "intranet-ip.shop.example" },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("won't follow a redirect into a private network", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 301, headers: { Location: "https://127.0.0.1/admin" } }));
    expect(await fetchPublic("https://shop.example/r", { accept: "*/*", wants: () => true, maxBytes: 1000 })).toEqual({ ok: false, reason: "address" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps only the start of a huge page, and refuses a huge photo", async () => {
    fetchMock.mockImplementation(async () => new Response("a".repeat(5000), { headers: { "Content-Type": "text/html" } }));
    const pageRes = await fetchPublic("https://shop.example/p", { accept: "*/*", wants: () => true, maxBytes: 1000, truncate: true });
    expect(pageRes.ok && pageRes.body.length).toBe(1000);
    const photoRes = await fetchPublic("https://shop.example/p.jpg", { accept: "*/*", wants: () => true, maxBytes: 1000 });
    expect(photoRes).toEqual({ ok: false, reason: "size" });
  });

  it("gets the shop's photo when it's a real, big enough image", async () => {
    const big = await sharp({ create: { width: 800, height: 1000, channels: 3, background: "#1f2a44" } }).jpeg().toBuffer();
    const small = await sharp({ create: { width: 120, height: 120, channels: 3, background: "#1f2a44" } }).jpeg().toBuffer();
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("big.jpg")) return new Response(new Uint8Array(big), { headers: { "Content-Type": "image/jpeg" } });
      if (url.endsWith("small.jpg")) return new Response(new Uint8Array(small), { headers: { "Content-Type": "image/jpeg" } });
      return new Response("<html>", { headers: { "Content-Type": "text/html" } });
    });
    const file = await shopPhoto("https://img.shop.example/big.jpg");
    expect(file?.type).toBe("image/jpeg");
    expect((await sharp(Buffer.from(await file!.arrayBuffer())).metadata()).width).toBe(800);
    expect(await shopPhoto("https://img.shop.example/small.jpg")).toBeNull();
    expect(await shopPhoto("https://img.shop.example/page.html")).toBeNull();
    expect(await shopPhoto("http://img.shop.example/big.jpg")).toBeNull();
  });

  it("takes an AVIF shop photo, as Shopify's image servers send", async () => {
    const avif = await sharp({ create: { width: 600, height: 800, channels: 3, background: "#7fb7c9" } }).avif().toBuffer();
    fetchMock.mockResolvedValue(new Response(new Uint8Array(avif), { headers: { "Content-Type": "image/avif" } }));
    const file = await shopPhoto("https://shop.example/cdn/shop/files/scarf.jpg?v=1");
    expect(file?.type).toBe("image/avif");
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("accept")).not.toContain("avif");
    expect((await sharp(Buffer.from(await file!.arrayBuffer())).webp().toBuffer()).length).toBeGreaterThan(0);
  });
});

describe("Search with Google Lens", () => {
  beforeEach(() => vi.stubEnv("APP_URL", "https://hanger.example"));
  afterEach(() => vi.unstubAllEnvs());

  it("puts the cutout on white with a margin, as a JPEG", async () => {
    const cutout = await sharp({ create: { width: 200, height: 400, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: { create: { width: 100, height: 300, channels: 4, background: "#1f2a44" } }, left: 50, top: 50 }])
      .webp()
      .toBuffer();
    const jpeg = await lensJpeg(cutout);
    const meta = await sharp(jpeg).metadata();
    expect(meta.format).toBe("jpeg");
    expect([meta.width, meta.height]).toEqual([232, 432]);
    const { data } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
    expect(Math.min(data[0], data[1], data[2])).toBeGreaterThan(245); // corner is white, not black
  });

  it("keeps the cutout for 10 minutes at an unguessable address and links Lens to it", async () => {
    const now = Date.now();
    const cutout = await sharp({ create: { width: 300, height: 300, channels: 4, background: "#76243b" } }).png().toBuffer();
    const link = new URL(await lensLink(cutout, now));
    expect(link.origin + link.pathname).toBe("https://lens.google.com/uploadbyurl");
    const photoUrl = new URL(link.searchParams.get("url")!);
    expect(photoUrl.origin).toBe("https://hanger.example");
    const name = photoUrl.pathname.replace("/api/lens-photo/", "");
    expect(name).toMatch(/^\d{13}-[0-9a-f-]{36}\.jpg$/);

    const kept = await lensPhoto(name, now + 60_000);
    expect(kept && "body" in kept && kept.contentType).toBe("image/jpeg");
    expect(await lensPhoto("../../etc/passwd", now)).toBeNull();
    expect(await lensPhoto(name.replace(/^\d{13}/, String(now + 365 * 86_400_000)), now)).toBeNull(); // not one we made

    // Past its time: not served, and deleted.
    expect(await lensPhoto(name, now + LENS_PHOTO_TTL_MS + 1)).toBeNull();
    await expect(fs.access(path.resolve(process.env.LOCAL_UPLOAD_DIR!, "lens", name))).rejects.toThrow();
  });
});
