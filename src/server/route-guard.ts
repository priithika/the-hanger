import "server-only";
import { getAuth, type AuthContext } from "@/lib/auth/session";
import { isSameOriginRequest } from "@/lib/same-origin";

const noStore = { "Cache-Control": "no-store" };

export const jsonError = (error: string, status: number) => Response.json({ error }, { status, headers: noStore });

export const jsonOk = (body: unknown) => Response.json(body, { headers: noStore });

/**
 * Shared first checks for route handlers that act for a signed-in person: a
 * same-origin request (the session cookie is already SameSite=Lax; this is a
 * second line) from someone signed in. Returns the account, or the response
 * to send instead.
 */
export async function guardRequest(req: Request, scope: string): Promise<AuthContext | Response> {
  if (!isSameOriginRequest(req.headers)) {
    const h = (name: string) => (req.headers.get(name) ?? "-").slice(0, 200);
    console.warn(
      `[${scope}] blocked request: sec-fetch-site=${h("sec-fetch-site")} origin=${h("origin")} host=${h("host")} x-forwarded-host=${h("x-forwarded-host")}`,
    );
    return jsonError("Request not allowed.", 403);
  }

  const auth = await getAuth();
  if (!auth) return jsonError("Sign in again to use this.", 401);
  return auth;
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
