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

const SMALL_WORDS = new Set(["a", "an", "and", "at", "by", "for", "in", "of", "on", "or", "the", "to", "with"]);

/**
 * An item name from the words in a product link, for shops that won't let the
 * page be read: ".../roadster-women-navy-blue-solid-overcoat/12345678/buy"
 * gives "Roadster Women Navy Blue Solid Overcoat". Ids, sizes and locale
 * parts like "en_in" are left out. None when the link has no such words.
 */
export function nameFromLink(link: string): string | undefined {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return undefined;
  }
  let best: string[] = [];
  for (const segment of url.pathname.split("/")) {
    let s = segment;
    try {
      s = decodeURIComponent(segment);
    } catch {}
    const words = s.replace(/\.[a-z]{2,5}$/i, "").split(/[-_+\s]+/).filter(Boolean);
    // Words have a letter, and no long run of digits or a code like "ASTFQBOFT11084".
    const kept = words.filter((w) => /\p{L}/u.test(w) && !/\d{3,}/.test(w) && !(/\d/.test(w) && w.length >= 6));
    if (kept.filter((w) => w.length >= 3).length < 2 || kept.length < words.length * 0.6) continue;
    if (kept.length > best.length) best = kept;
  }
  if (!best.length) return undefined;
  const name = best
    .map((w, i) => (i > 0 && SMALL_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
  if (name.length <= 80) return name;
  return name.slice(0, name.lastIndexOf(" ", 80)).trim();
}

/** What goes in the item's notes for a listing: title, shop and price, link. */
export function listingNotes(l: ShopListing): string {
  return [l.title && `Found online: ${l.title}`, [l.source, l.price].filter(Boolean).join(" · "), l.link].filter(Boolean).join("\n");
}
