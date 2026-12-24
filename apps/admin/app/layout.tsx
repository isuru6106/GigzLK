import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import {
  AdminSessionProvider,
  AdminSessionPanel,
} from "../components/admin-session";
export const metadata: Metadata = {
  title: "GigZLK Admin | Development preview",
  robots: { index: false, follow: false },
};
export default function Layout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <AdminSessionProvider>
          <header className="header">
            <div className="wrap header-inner">
              <Link className="brand" href="/">
                GigZ<span>LK</span> / Admin
              </Link>
              <nav aria-label="Admin navigation">
                <Link href="/services">Service access</Link>
                <Link href="/">Overview</Link>
                <Link href="/disputes">Dispute review</Link>
                <Link href="/moderation">Moderation</Link>
                <Link href="/audit">Audit</Link>
                <Link href="/login">Admin sign-in</Link>
              </nav>
            </div>
          </header>
          <div className="demo">
            <div className="wrap">
              <strong>Admin UI preview</strong> · Public shell only. No
              privileged data or actions.
            </div>
          </div>
          <main id="main" className="wrap">
            <AdminSessionPanel />
            {children}
          </main>
        </AdminSessionProvider>
        <footer className="footer">
          <div className="wrap">
            Separate Admin application · Authentication and MFA are required
            before deployed access.
          </div>
        </footer>
      </body>
    </html>
  );
}
