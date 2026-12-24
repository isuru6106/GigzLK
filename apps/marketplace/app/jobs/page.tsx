import Link from "next/link";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Discovery } from "../../components/marketplace/discovery";
export const metadata: Metadata = {
  title: "Find Work",
  description:
    "Search current work listings through the reviewed GigZLK BFF. Availability depends on current authorization.",
};
export default function Jobs() {
  return (
    <>
      <section className="browse-heading">
        <p className="market-kicker">Make your next move</p>
        <h1>Find work that fits.</h1>
        <p>Explore the details. Choose your direction.</p>
      </section>
      <p>
        <Link href="/search" prefetch={false}>
          Use protected category, district and shift filters
        </Link>
      </p>
      <Suspense fallback={<p role="status">Preparing search…</p>}>
        <Discovery />
      </Suspense>
    </>
  );
}
