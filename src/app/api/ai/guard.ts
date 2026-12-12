import "server-only";
import { getAuth, type AuthContext } from "@/lib/auth/session";
import { isSameOriginRequest } from "@/lib/same-origin";
import { AI_LIMIT_MESSAGE, takeAiAllowance, type AiUse } from "@/server/ai-quota";

const noStore = { "Cache-Control": "no-store" };

export const jsonError = (error: string, status: number) => Response.json({ error }, { status, headers: noStore });

/**
 * Shared first checks for the AI route handlers: a same-origin request (the
 * session cookie is already SameSite=Lax; this is a second line) from someone
 * signed in. Returns the account, or the response to send instead.
 */
export async function guardAiRequest(req: Request): Promise<AuthContext | Response> {
  if (!isSameOriginRequest(req.headers)) {
    const h = (name: string) => (req.headers.get(name) ?? "-").slice(0, 200);
    console.warn(
      `[ai] blocked request: sec-fetch-site=${h("sec-fetch-site")} origin=${h("origin")} host=${h("host")} x-forwarded-host=${h("x-forwarded-host")}`,
    );
    return jsonError("Request not allowed.", 403);
  }

  const auth = await getAuth();
  if (!auth) return jsonError("Sign in again to use this.", 401);
  return auth;
}

/** Counts one use against the account's daily AI allowance; the response to send when it's used up. */
export async function spendAllowance(auth: AuthContext, use: AiUse): Promise<Response | null> {
  return (await takeAiAllowance(auth.accountId, use)) ? null : jsonError(AI_LIMIT_MESSAGE, 429);
}

/** A photo field from a multipart body, or an error message. */
export function photoField(form: FormData, name: string, maxBytes: number): File | string {
  const f = form.get(name);
  if (!(f instanceof File) || f.size === 0) return "Add a photo first.";
  if (f.size > maxBytes) return "That photo is too large.";
  return f;
}

export async function readForm(req: Request): Promise<FormData | null> {
  try {
    return await req.formData();
  } catch {
    return null;
  }
}
