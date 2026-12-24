import type { Metadata } from "next";
import { ChatReads } from "../../components/feature-reads";
export const metadata: Metadata = {
  title: "Chat",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <ChatReads />;
}
