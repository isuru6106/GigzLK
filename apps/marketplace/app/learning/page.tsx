import type { Metadata } from "next";
import { LearningReads } from "../../components/feature-reads";
export const metadata: Metadata = {
  title: "Learning",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <LearningReads />;
}
