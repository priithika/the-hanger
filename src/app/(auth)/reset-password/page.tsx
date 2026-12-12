import Link from "next/link";
import { AuthForm } from "../AuthForm";
import { resetPasswordAction } from "../actions";

export const metadata = { title: "Choose a new password" };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  if (!token)
    return (
      <p className="text-center text-muted">
        This link is incomplete. <Link href="/forgot-password" className="font-semibold text-burgundy">Request a new one</Link>.
      </p>
    );
  return <AuthForm mode="reset" action={resetPasswordAction} token={token} />;
}
