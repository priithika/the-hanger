"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { authenticate, registerAccount, requestPasswordReset, resetPassword } from "@/server/accounts";
import { createSession, destroySession } from "@/lib/auth/session";
import { ValidationError } from "@/server/errors";

export type FormState = { error?: string; success?: string; fields?: Record<string, string> };

const email = z.string().trim().email("Enter a valid email address.");
const password = z.string().min(8, "Use at least 8 characters.").max(200);

export async function signupAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = z
    .object({ email, password, confirm: z.string() })
    .refine((v) => v.password === v.confirm, { message: "Passwords don't match.", path: ["confirm"] })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message, fields: { email: String(form.get("email") ?? "") } };
  try {
    const user = await registerAccount(parsed.data.email, parsed.data.password);
    await createSession(user.id);
  } catch (e) {
    if (e instanceof ValidationError) return { error: e.message, fields: { email: parsed.data.email } };
    throw e;
  }
  redirect("/closets");
}

export async function loginAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = z.object({ email, password: z.string().min(1, "Enter your password.") }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message, fields: { email: String(form.get("email") ?? "") } };
  const user = await authenticate(parsed.data.email, parsed.data.password);
  if (!user) return { error: "That email and password don't match.", fields: { email: parsed.data.email } };
  await createSession(user.id);
  const next = String(form.get("next") ?? "");
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/closets");
}

export async function forgotPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = email.safeParse(form.get("email"));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  await requestPasswordReset(parsed.data);
  return { success: "If an account exists for that email, a reset link is on its way. It's valid for one hour." };
}

export async function resetPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = z
    .object({ token: z.string().min(10), password, confirm: z.string() })
    .refine((v) => v.password === v.confirm, { message: "Passwords don't match." })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    const userId = await resetPassword(parsed.data.token, parsed.data.password);
    await createSession(userId);
  } catch (e) {
    if (e instanceof ValidationError) return { error: e.message };
    throw e;
  }
  redirect("/closets");
}

export async function logoutAction() {
  await destroySession();
  redirect("/");
}
