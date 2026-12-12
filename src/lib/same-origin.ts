/**
 * Whether a request was sent by a page of this same site (a CSRF check for
 * routes that spend money or change data, on top of SameSite=Lax cookies).
 *
 * Browsers mark every request with Sec-Fetch-Site, which pages can't forge, so
 * that decides when present. Older browsers send only Origin: it must name one
 * of the hosts the request came in on. Behind a proxy (Vercel), Host and
 * X-Forwarded-Host can differ (deployment URL vs alias), so either may match,
 * the same rule Next.js uses for Server Actions.
 */
export function isSameOriginRequest(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  if (site) return site === "same-origin";

  const origin = headers.get("origin");
  if (!origin) return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const hosts = [...(headers.get("x-forwarded-host") ?? "").split(","), headers.get("host") ?? ""]
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return hosts.includes(originHost.toLowerCase());
}
