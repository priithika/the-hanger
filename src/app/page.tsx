import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/brand/Logo";
import { getAuth } from "@/lib/auth/session";

export default async function Welcome() {
  if (await getAuth()) redirect("/closets");
  return (
    <main className="pt-safe pb-safe relative flex min-h-dvh flex-col items-center justify-between overflow-hidden bg-ivory px-6">
      <div aria-hidden className="pointer-events-none absolute -top-32 left-1/2 size-[520px] -translate-x-1/2 rounded-full bg-blush/40 blur-3xl" />
      <div className="relative flex flex-1 flex-col items-center justify-center text-center animate-fade-up">
        <Logo className="w-60 sm:w-72" />
        <p className="mt-8 max-w-xs text-[17px] leading-relaxed text-muted">
          Your wardrobe, beautifully kept. Two closets, one home, every outfit remembered.
        </p>
      </div>
      <div className="relative mb-10 w-full max-w-sm space-y-3 animate-fade-up [animation-delay:120ms]">
        <Link href="/signup"
          className="flex h-13 w-full items-center justify-center rounded-full bg-burgundy text-base font-semibold text-ivory shadow-soft transition hover:bg-burgundy-deep active:scale-[0.98]">
          Get started
        </Link>
        <Link href="/login"
          className="flex h-13 w-full items-center justify-center rounded-full text-base font-semibold text-burgundy transition hover:bg-ivory-deep">
          Sign in
        </Link>
      </div>
    </main>
  );
}
