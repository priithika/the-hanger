import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/brand/Logo";
import { getAuth } from "@/lib/auth/session";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  if (await getAuth()) redirect("/closets");
  return (
    <main className="pt-safe flex min-h-dvh flex-col items-center bg-ivory px-6">
      <Link href="/" className="mt-14 mb-8 block" aria-label="the hanger home">
        <Logo className="w-36" />
      </Link>
      <div className="w-full max-w-sm animate-fade-up pb-16">{children}</div>
    </main>
  );
}
