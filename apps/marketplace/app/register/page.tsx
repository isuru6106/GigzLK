import type { Metadata } from "next";
import { AuthScreen } from "../../components/marketplace/auth-screen";
export const metadata: Metadata = {
  title: "Join Free",
  robots: { index: false, follow: false },
};
export default function Register() {
  return <AuthScreen kind="register" />;
}
