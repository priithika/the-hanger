import { AuthForm } from "../AuthForm";
import { forgotPasswordAction } from "../actions";

export const metadata = { title: "Reset password" };

export default function ForgotPage() {
  return <AuthForm mode="forgot" action={forgotPasswordAction} />;
}
