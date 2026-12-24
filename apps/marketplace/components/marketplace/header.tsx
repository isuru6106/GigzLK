"use client";
import Link from "next/link";
import { SessionControls } from "../session-provider";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { Menu, X, ArrowUpRight, Search } from "lucide-react";
export function MarketplaceHeader() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  return (
    <header
      className="market-header"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <div className="market-container header-row">
        <Link
          prefetch={false}
          href="/"
          className="market-brand"
          aria-label="GigZLK home"
        >
          GigZ<span>LK</span>
          <i>.</i>
        </Link>
        {pathname !== "/" && (
          <form action="/jobs" className="header-search" role="search">
            <label className="sr-only" htmlFor="header-q">
              Search work
            </label>
            <Search size={17} aria-hidden="true" />
            <input
              type="search"
              id="header-q"
              name="q"
              maxLength={120}
              placeholder="Find your next opportunity"
            />
            <button aria-label="Submit work search">
              <ArrowUpRight size={17} />
            </button>
          </form>
        )}
        <button
          type="button"
          className="menu-toggle"
          ref={button}
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
          aria-controls="market-nav"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X /> : <Menu />}
        </button>
        <nav
          id="market-nav"
          aria-label="Main navigation"
          className={open ? "market-nav open" : "market-nav"}
          onClick={() => {
            if (open) {
              setOpen(false);
              button.current?.focus();
            }
          }}
        >
          <Link prefetch={false} href="/jobs">
            Find Work
          </Link>
          <Link prefetch={false} href="/services">
            Services
          </Link>
          <Link prefetch={false} href="/publisher">
            Hire Talent
          </Link>
          <Link prefetch={false} href="/#how-it-works">
            How It Works
          </Link>
          <SessionControls />
          <Link
            prefetch={false}
            className="market-button small"
            href="/register"
          >
            Join Free <ArrowUpRight size={16} />
          </Link>
        </nav>
      </div>
    </header>
  );
}
