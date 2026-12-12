"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, FormMessage, Input } from "@/components/ui/Field";
import type { FormState } from "./actions";

type Mode = "login" | "signup" | "forgot" | "reset";

export function AuthForm({
  mode,
  action,
  token,
  next,
}: {
  mode: Mode;
  action: (s: FormState, f: FormData) => Promise<FormState>;
  token?: string;
  next?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const copy = {
    login: { title: "welcome back", cta: "Sign in" },
    signup: { title: "make yourselves at home", cta: "Create account" },
    forgot: { title: "forgot your password?", cta: "Send reset link" },
    reset: { title: "choose a new password", cta: "Save password" },
  }[mode];

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <h1 className="mb-6 text-center font-script text-[28px] leading-tight text-burgundy">{copy.title}</h1>
      {mode === "signup" && (
        <p className="-mt-3 mb-6 text-center text-[15px] text-muted">
          One account for the two of you, with a closet each.
        </p>
      )}
      {mode === "forgot" && (
        <p className="-mt-3 mb-6 text-center text-[15px] text-muted">We&apos;ll email you a link to reset it.</p>
      )}
      {token && <input type="hidden" name="token" value={token} />}
      {next && <input type="hidden" name="next" value={next} />}

      {mode !== "reset" && (
        <Field label="Email">
          <Input name="email" type="email" autoComplete="email" inputMode="email" required
            defaultValue={state.fields?.email} placeholder="you@example.com" />
        </Field>
      )}
      {mode !== "forgot" && (
        <Field label={mode === "reset" ? "New password" : "Password"} hint={mode !== "login" ? "At least 8 characters." : undefined}>
          <Input name="password" type="password" required minLength={mode === "login" ? 1 : 8}
            autoComplete={mode === "login" ? "current-password" : "new-password"} />
        </Field>
      )}
      {(mode === "signup" || mode === "reset") && (
        <Field label="Confirm password">
          <Input name="confirm" type="password" required autoComplete="new-password" />
        </Field>
      )}

      <FormMessage>{state.error}</FormMessage>
      <FormMessage tone="success">{state.success}</FormMessage>

      <Button type="submit" block size="lg" loading={pending} className="mt-2">
        {copy.cta}
      </Button>

      <div className="pt-4 text-center text-sm text-muted">
        {mode === "login" && (
          <>
            <Link href="/forgot-password" className="font-semibold text-burgundy">Forgot password?</Link>
            <p className="mt-3">New here? <Link href="/signup" className="font-semibold text-burgundy">Create an account</Link></p>
          </>
        )}
        {mode === "signup" && (
          <p>Already have an account? <Link href="/login" className="font-semibold text-burgundy">Sign in</Link></p>
        )}
        {(mode === "forgot" || mode === "reset") && (
          <Link href="/login" className="font-semibold text-burgundy">Back to sign in</Link>
        )}
      </div>
    </form>
  );
}
