import type { Metadata } from "next";
import localFont from "next/font/local";
import Link from "next/link";
import { SessionProvider } from "../components/session-provider";
import { MarketplaceHeader } from "../components/marketplace/header";
import "./globals.css";
import { publicOrigin } from "../lib/public-site";
const heading = localFont({
  src: "../node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2",
  display: "swap",
  variable: "--font-heading",
});
const body = localFont({
  src: "../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2",
  display: "swap",
  variable: "--font-body",
});
export const metadata: Metadata = {
  metadataBase: publicOrigin ? new URL(publicOrigin) : undefined,
  title: {
    default: "Flexible Work & Hiring in Sri Lanka | GigZLK Preview",
    template: "%s | GigZLK",
  },
  description:
    "Explore the GigZLK university project: part-time opportunities, explainable matching and work coordination in Sri Lanka.",
  robots: { index: false, follow: true },
  openGraph: {
    title: "GigZLK — Flexible work. Local possibilities.",
    description: "A Sri Lankan part-time work marketplace preview.",
    type: "website",
  },
};
export default function Layout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${heading.variable} ${body.variable}`}>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <SessionProvider>
          <MarketplaceHeader />
          <div className="project-notice">
            <span>Development preview</span> Account access depends on reviewed
            service availability. Production payments remain gated.
          </div>
          <main id="main" className="wrap">
            {children}
          </main>
        </SessionProvider>
        <footer className="market-footer">
          <div className="market-container">
            <div className="footer-grid">
              <div>
                <Link prefetch={false} href="/" className="market-brand">
                  GigZ<span>LK</span>.
                </Link>
                <p>
                  Flexible work.
                  <br />
                  Local possibilities.
                </p>
              </div>
              <nav aria-label="Explore">
                <strong>Explore</strong>
                <Link prefetch={false} href="/jobs">
                  Find Work
                </Link>
                <Link prefetch={false} href="/jobs/samples">
                  Sample opportunities
                </Link>
                <Link prefetch={false} href="/recommendations">
                  Matching preview
                </Link>
              </nav>
              <nav aria-label="Platform">
                <strong>Platform</strong>
                <Link prefetch={false} href="/worker">
                  For workers
                </Link>
                <Link prefetch={false} href="/publisher">
                  For publishers
                </Link>
                <Link prefetch={false} href="/services">
                  Service workspace
                </Link>
              </nav>
              <nav aria-label="Get started">
                <strong>Get started</strong>
                <Link prefetch={false} href="/login">
                  Sign In
                </Link>
                <Link prefetch={false} href="/register">
                  Join Free
                </Link>
                <Link prefetch={false} href="/#how-it-works">
                  How It Works
                </Link>
              </nav>
            </div>
            <div className="footer-base">
              <span>
                A university project exploring part-time work in Sri Lanka.
              </span>
              <span>Built around people. Designed for possibility.</span>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
