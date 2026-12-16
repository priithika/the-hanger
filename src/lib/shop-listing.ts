/**
 * A shop's product page, as read by the server from a link the person pasted
 * (see server/shop-link.ts). Shared by the server and the outfit screen.
 */
export type ShopListing = {
  /** The product page, without tracking parameters. */
  link: string;
  /** The shop, e.g. "Myntra" or "myntra.com". */
  source: string;
  /** The page's full product title. */
  title?: string;
  /** The title made into an item name. */
  name?: string;
  /** Ready to show, e.g. "₹1,999". */
  price?: string;
  brand?: string;
  /** The shop's photo of the product (https). */
  image?: string;
};

/**
 * The first web address in pasted text. Shop apps share text like "Check out
 * this product on Myntra! https://myntr.it/abc", and people paste bare
 * addresses like "www.shop.com/p/1". http is upgraded to https.
 */
export function firstLink(text: string): string | null {
  const t = text.trim();
  if (!t || t.length > 4000) return null;
  let found = t.match(/https?:\/\/[^\s<>"'`]+/i)?.[0];
  if (!found) {
    const bare = t.match(/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/[^\s<>"'`]*)?$/i)?.[0];
    if (!bare) return null;
    found = `https://${bare}`;
  }
  found = found.replace(/[)\]}>.,;:!?'"]+$/, "").replace(/^http:\/\//i, "https://");
  try {
    const url = new URL(found);
    return url.protocol === "https:" && url.hostname.includes(".") ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * A shop's product title as an item name: without the shop's name, "Buy ...
 * Online" and the like, at most ~80 characters.
 */
export function nameFromTitle(title: string): string {
  let t = title.replace(/\s+/g, " ").trim();
  t = t.replace(/^amazon\.[a-z.]+\s*:\s*/i, "").replace(/\s*:\s*amazon\.[a-z.]+.*$/i, "");
  t = t.split(/\s[|–—]\s|\s-\s(?=[^-]*$)/)[0].trim() || t;
  t = t
    .replace(/^buy\s+/i, "")
    .replace(/\s+(?:online\s+)?(?:at|for)\s+(?:the\s+)?(?:best|lowest|low)\s+prices?.*$/i, "")
    .replace(/\s+online(?:\s+in\s+india)?$/i, "")
    .trim() || t;
  if (t.length <= 80) return t;
  const cut = t.slice(0, 80);
  return cut.slice(0, Math.max(40, cut.lastIndexOf(" "))).trim();
}

/** What goes in the item's notes for a listing: title, shop and price, link. */
export function listingNotes(l: ShopListing): string {
  return [l.title && `Found online: ${l.title}`, [l.source, l.price].filter(Boolean).join(" · "), l.link].filter(Boolean).join("\n");
}
