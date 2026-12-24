import type { Metadata } from "next";
import { PaymentReads } from "../../components/feature-reads";
export const metadata: Metadata = {
  title: "Payments",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <PaymentReads />;
}
