import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Search,
  CalendarDays,
  Coffee,
  ShoppingBag,
  PenTool,
  Wrench,
  Monitor,
  MessageSquare,
  Wallet,
  Sparkles,
  BriefcaseBusiness,
} from "lucide-react";
import { Discovery } from "../components/marketplace/discovery";
import { publicOrigin } from "../lib/public-site";
import { HowItWorks } from "../components/marketplace/how-it-works";
export const metadata: Metadata = {
  alternates: publicOrigin ? { canonical: publicOrigin } : undefined,
  robots: { index: Boolean(publicOrigin), follow: true },
  title: {
    absolute: "Find Flexible Work & Hire in Sri Lanka | GigZLK Preview",
  },
  description:
    "Explore part-time opportunities and the GigZLK work marketplace preview in Sri Lanka. Live hiring remains unavailable.",
};
const categories = [
  {
    name: "Events",
    icon: CalendarDays,
    copy: "Help make the occasion happen.",
  },
  {
    name: "Hospitality",
    icon: Coffee,
    copy: "Bring great service to the table.",
  },
  {
    name: "Retail",
    icon: ShoppingBag,
    copy: "Be part of the everyday bustle.",
  },
  { name: "Office support", icon: Monitor, copy: "Keep the details moving." },
  {
    name: "Design & creative",
    icon: PenTool,
    copy: "Make room for fresh ideas.",
  },
  {
    name: "Technical services",
    icon: Wrench,
    copy: "Put practical skills to work.",
  },
];
export default function Home() {
  return (
    <div className="market-home">
      <section className="blue-hero">
        <div className="market-container hero-layout">
          <div className="hero-content">
            <p className="market-kicker">
              <span />
              Your next chapter starts here
            </p>
            <h1>
              Find flexible work.
              <br />
              <em>Hire the right people.</em>
            </h1>
            <p className="hero-intro">
              Explore part-time opportunities across Sri Lanka, or find workers
              for your next shift, event or project.
            </p>
            <form action="/jobs" className="hero-search" role="search">
              <label className="sr-only" htmlFor="hero-search">
                Search shifts, skills, or roles
              </label>
              <Search size={22} aria-hidden="true" />
              <input
                type="search"
                id="hero-search"
                name="q"
                maxLength={120}
                placeholder="Search shifts, skills, or roles..."
              />
              <button aria-label="Search opportunities">
                <ArrowRight size={22} />
              </button>
            </form>
            <div className="hero-links">
              <Link prefetch={false} href="/jobs">
                Find Work <ArrowUpRight size={17} />
              </Link>
              <Link prefetch={false} href="/publisher">
                Hire Talent <ArrowUpRight size={17} />
              </Link>
            </div>
            <p className="hero-note">
              For workers and publishers. Explore what comes next.
            </p>
          </div>
          <div
            className="hero-art"
            aria-label="Original illustration of work possibilities"
          >
            <div className="orbit orbit-one" />
            <div className="orbit orbit-two" />
            <div className="art-window">
              <div className="art-window-bar">
                <span />
                <span />
                <span />
                <p>Room for your next step</p>
              </div>
              <div className="art-main">
                <span className="art-icon">
                  <BriefcaseBusiness size={43} strokeWidth={1.2} />
                </span>
                <p>
                  Make your skills
                  <br />
                  <strong>part of the story.</strong>
                </p>
                <div className="art-lines">
                  <i />
                  <i />
                  <i />
                </div>
                <div className="art-tag">
                  Work, on a different rhythm <ArrowUpRight size={17} />
                </div>
              </div>
            </div>
            <div className="floating-note">
              <Sparkles size={20} />
              <span>
                A clearer way
                <br />
                <strong>to find your fit.</strong>
              </span>
            </div>
            <span className="art-caption">
              Illustration · no vacancy or hiring claim
            </span>
          </div>
        </div>
        <div className="hero-bottom market-container">
          <span>Discover new possibilities</span>
          <span>Local work. Useful details. Your decision.</span>
        </div>
      </section>
      <section className="market-container market-section">
        <div className="section-heading">
          <div>
            <p className="market-kicker">
              Different skills. Shared possibilities.
            </p>
            <h2>Find your kind of work.</h2>
          </div>
          <Link prefetch={false} className="text-link" href="/jobs">
            Explore opportunities <ArrowRight size={18} />
          </Link>
        </div>
        <div className="categories">
          {categories.map(({ name, icon: Icon, copy }) => (
            <Link
              prefetch={false}
              href="/jobs"
              className="category-card"
              key={name}
            >
              <Icon size={28} strokeWidth={1.5} />
              <h3>{name}</h3>
              <p>{copy}</p>
              <ArrowUpRight size={19} />
            </Link>
          ))}
        </div>
        <p className="fineprint">
          Explore all listings. Category-specific filters are not yet supported.
        </p>
      </section>
      <section className="featured-section">
        <div className="market-container">
          <div className="section-heading">
            <div>
              <p className="market-kicker">A place to start</p>
              <h2>Current opportunities.</h2>
            </div>
            <Link prefetch={false} className="text-link" href="/jobs">
              View All <ArrowRight size={18} />
            </Link>
          </div>
          <Suspense
            fallback={<p role="status">Preparing current opportunities…</p>}
          >
            <Discovery featured />
          </Suspense>
        </div>
      </section>
      <section id="how-it-works" className="market-section market-container">
        <div className="center-heading">
          <p className="market-kicker">Simple steps. More clarity.</p>
          <h2>From possibility to a plan.</h2>
          <p>Two ways to get started. One shared goal: work that works.</p>
        </div>
        <HowItWorks />
      </section>
      <section className="market-container clarity-section">
        <div>
          <p className="market-kicker">Context matters</p>
          <h2>
            Understand the fit.
            <br />
            Make your own decision.
          </h2>
          <p>
            Recommendations are advisory, with reasons you can understand.
            Unknown availability stays unknown. A score is not eligibility or a
            promise of work.
          </p>
          <Link prefetch={false} href="/recommendations" className="text-link">
            Explore the matching preview <ArrowRight size={17} />
          </Link>
        </div>
        <div className="clarity-cards">
          <div>
            <Sparkles />
            <h3>Explainable matching</h3>
            <p>
              Skills, experience, availability and location are distinct
              factors.
            </p>
          </div>
          <div>
            <MessageSquare />
            <h3>Conversations in context</h3>
            <p>
              Assignment membership is required. A listing does not grant access
              to a conversation.
            </p>
          </div>
          <div>
            <Wallet />
            <h3>Clear payment tracking</h3>
            <p>
              Completion approval, internal release and external payout are
              separate stages. Live payments remain unavailable.
            </p>
          </div>
        </div>
      </section>
      <section className="market-container closing-cta">
        <div>
          <p className="market-kicker">Sri Lanka. A world of possibility.</p>
          <h2>
            Your skills. Your time.
            <br />
            Your next opportunity.
          </h2>
          <p>
            GigZLK is a university project exploring a clearer way to connect
            people and local work.
          </p>
        </div>
        <Link prefetch={false} className="market-button" href="/jobs">
          Explore work <ArrowUpRight size={18} />
        </Link>
      </section>
    </div>
  );
}
