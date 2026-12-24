import type { Metadata } from "next";
import { ProtectedSearchPage } from "../../components/feature-reads";
export const metadata: Metadata = {
  title: "Protected search",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <ProtectedSearchPage />;
}
