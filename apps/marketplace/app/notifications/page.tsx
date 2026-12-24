import type { Metadata } from "next";
import { NotificationShell } from "../../components/feature-reads";
export const metadata: Metadata = {
  title: "Notifications",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <NotificationShell />;
}
