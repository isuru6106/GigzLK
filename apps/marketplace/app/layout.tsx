import type { Metadata } from 'next';
import localFont from 'next/font/local';
import Link from 'next/link';
import { LandingHeader } from '../components/landing/header';
import { publicOrigin } from '../lib/public-site';
import './globals.css';
const manrope = localFont({ src: '../node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2', display: 'swap', variable: '--font-manrope' });
export const metadata: Metadata = { metadataBase: publicOrigin ? new URL(publicOrigin) : undefined, title: { default: 'GigZLK | Find your next opportunity', template: '%s | GigZLK' }, description: 'Sri Lankan part-time work marketplace. University project preview.', robots: { index: false, follow: true }, icons: { icon: '/icon.svg' } };
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" className={manrope.variable}><body><a className="skip" href="#main">Skip to content</a><LandingHeader /><div className="landing-demo"><div className="landing-container"><span>Project preview</span> Explore the demo. Live accounts, applications and payments are not enabled.</div></div><main id="main" className="wrap">{children}</main><footer className="landing-footer"><div className="landing-container"><div className="footer-top"><div><Link prefetch={false} className="landing-brand" href="/">GigZLK.</Link><p>Part-time opportunities.<br />A little closer to home.</p></div><nav aria-label="Footer navigation"><Link prefetch={false} href="/jobs">Find jobs</Link><Link prefetch={false} href="/worker">For workers</Link><Link prefetch={false} href="/publisher">Publisher workspace</Link><Link prefetch={false} href="/#how-it-works">How it works</Link><Link prefetch={false} href="/#about">About</Link><Link prefetch={false} href="/#faq">FAQ</Link><Link prefetch={false} href="/services">Service preview</Link></nav></div><div className="footer-bottom"><span>A university project, built around local work.</span><span>Sri Lanka · Development preview</span></div></div></footer></body></html>;
}
