/**
 * Public base URL of the app (no trailing slash), used for links that leave
 * the browser session, such as password reset emails and social cards.
 * Comes from configuration, never from the request's Host header, so a forged
 * Host can't redirect a reset link elsewhere.
 */
export function appUrl(): string {
  const explicit = process.env.APP_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const vercelProduction = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelProduction) return `https://${vercelProduction}`;
  return "http://localhost:3000";
}
