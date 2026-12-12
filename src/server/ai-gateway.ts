import "server-only";
import { getVercelOidcToken } from "@vercel/oidc";

/**
 * How the app reaches AI models.
 *
 * - "anthropic": ANTHROPIC_API_KEY is set, Claude is called directly.
 * - "gateway":   Vercel AI Gateway, switched on with AI_GATEWAY=1 (on Vercel the
 *                deployment's own OIDC token authenticates, so no key is stored)
 *                or AI_GATEWAY_API_KEY. Off by default: AI Gateway needs a card
 *                on the Vercel team before it answers.
 * - "fake":      AI_FAKE=1 outside Vercel. Canned answers for local tests.
 *
 * With none of these the app runs without AI features: the free on-device
 * outfit finder (lib/outfit-finder) doesn't need any of this.
 *
 * Image generation (the AI product photo) always needs the gateway or fake mode.
 */
export type AiMode = "anthropic" | "gateway" | "fake" | null;

export const GATEWAY_BASE_URL = "https://ai-gateway.vercel.sh";

export function fakeAi() {
  return process.env.AI_FAKE === "1" && process.env.VERCEL !== "1";
}

function gatewayConfigured() {
  return Boolean(process.env.AI_GATEWAY_API_KEY) || process.env.AI_GATEWAY === "1";
}

export function textMode(): AiMode {
  if (process.env.AI_DISABLED === "1") return null;
  if (fakeAi()) return "fake";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  return gatewayConfigured() ? "gateway" : null;
}

export function imageMode(): AiMode {
  if (process.env.AI_DISABLED === "1") return null;
  if (fakeAi()) return "fake";
  return gatewayConfigured() ? "gateway" : null;
}

/** AI Gateway credential: an explicit key, else this deployment's OIDC token (rotates hourly, so fetch per request). */
export async function gatewayToken(): Promise<string> {
  const key = process.env.AI_GATEWAY_API_KEY;
  if (key) return key;
  return getVercelOidcToken();
}

/** Turns a provider/gateway failure into something a person can act on. Logs the detail server-side. */
export function friendlyAiError(scope: string, status: number | undefined, detail: unknown): string {
  console.error("[ai] %s failed (status %s)", scope, status ?? "-", detail);
  const text = detail instanceof Error ? detail.message : String(detail ?? "");
  if (status === 402 || /insufficient (funds|credit|balance)|out of credits|credits? (exhausted|depleted)/i.test(text)) {
    return "Out of AI credits. Top up in Vercel under AI Gateway, then try again.";
  }
  if (/customer_verification_required|add a credit card/i.test(text)) {
    return "AI needs one setup step: add a card in Vercel under AI Gateway to unlock its free credit.";
  }
  switch (status) {
    case 401:
    case 403:
      return "AI isn't switched on for this app yet.";
    case 402:
      return "Out of AI credits. Top up in Vercel under AI Gateway, then try again.";
    case 429:
      return "AI is busy right now. Try again in a minute.";
    default:
      return "AI is unavailable right now. Try again in a moment.";
  }
}
