import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';
export const metadata: Metadata = { title: { default: 'GigZLK | Find your next opportunity', template: '%s | GigZLK' }, description: 'Sri Lankan part-time work marketplace. Synthetic frontend demonstration.', robots: { index: false, follow: false } };
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><a className="skip" href="#main">Skip to content</a>
    <header className="header"><div className="wrap header-inner"><Link className="brand" href="/">GigZ<span>LK</span></Link><nav aria-label="Main navigation"><Link href="/services">Services</Link><Link href="/">Discover</Link><Link href="/recommendations">Recommendations</Link><Link href="/worker">For workers</Link><Link href="/publisher">For publishers</Link><Link href="/login">Sign in</Link></nav></div></header>
    <div className="demo"><div className="wrap"><strong>Synthetic demo</strong> · Sample opportunities only. No live accounts, applications or payments.</div></div>
    <main id="main" className="wrap">{children}</main><footer className="footer"><div className="wrap">GigZLK · Part-time opportunities, closer to home. <span>Development preview · Sri Lanka</span></div></footer>
  </body></html>;
}
