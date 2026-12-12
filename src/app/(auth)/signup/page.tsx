import { AuthForm } from "../AuthForm";
import { signupAction } from "../actions";

export const metadata = { title: "Create account" };

export default function SignupPage() {
  return <AuthForm mode="signup" action={signupAction} />;
}
