import type { Metadata } from "next";
import { AuthScreen } from "../../components/marketplace/auth-screen";
export const metadata: Metadata = {
  title: "Password help",
  robots: { index: false, follow: false },
};
export default function Reset() {
  return <AuthScreen kind="reset" />;
}
