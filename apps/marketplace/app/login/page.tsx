import type { Metadata } from "next";
import { AuthScreen } from "../../components/marketplace/auth-screen";
export const metadata: Metadata = {
  title: "Sign In",
  robots: { index: false, follow: false },
};
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const input = await searchParams;
  return (
    <AuthScreen
      kind="login"
      returnTo={typeof input.returnTo === "string" ? input.returnTo : undefined}
    />
  );
}
