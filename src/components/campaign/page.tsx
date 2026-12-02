import type { ReactNode } from "react";

import { Logo } from "@/components/brand/logo";
import { CookiePreferencesLink } from "@/components/consent/banner";
import { AgentMark } from "@/components/marketing/agent-mark";
import { BURDEN, CONTROL, COORDINATED, CTA, FAQ, FINAL, FOOTER, HERO } from "@/lib/campaign/ai-team";
import { hostMap, hrefFor } from "@/lib/hosts";
import type { CalendarDecision } from "@/lib/campaign/calendar";
import { cn } from "@/lib/utils";

import { BookingSection } from "./booking";
import { BookingCta } from "./cta";
import { CampaignHeader } from "./header";
import { MetaDisclaimer } from "./meta-disclaimer";
import { BurdenCards, CampaignFaq, CoordinatedExample, PermissionsPanel } from "./sections";
import { CampaignStickyCta } from "./sticky-cta";

const gutter = "px-4 sm:px-6 lg:px-8";
const shell = "mx-auto max-w-[1240px]";
const h2 = "font-heading max-w-3xl text-[28px] leading-[1.12] tracking-[-0.02em] text-strong text-balance sm:text-[36px]";
const lead = "max-w-2xl text-[15px] leading-relaxed text-muted-foreground sm:text-base";

function Section({ id, title, intro, children, className }: { id: string; title: string; intro?: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cn(gutter, "scroll-mt-24 py-16 sm:py-24", className)}>
      <div className={shell}>
        <h2 id={`${id}-title`} className={h2}>
          {title}
        </h2>
        {intro ? <p className={cn(lead, "mt-4")}>{intro}</p> : null}
        <div className="mt-8 sm:mt-10">{children}</div>
      </div>
    </section>
  );
}

function Hero() {
  return (
    <section id="hero" aria-labelledby="hero-title" className={cn(gutter, "relative isolate -mt-[72px] overflow-hidden pt-28 pb-10 sm:-mt-[76px] sm:pt-32 sm:pb-14")}>
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60%_55%_at_15%_0%,rgba(104,56,239,0.13),transparent_70%),radial-gradient(45%_40%_at_95%_10%,rgba(104,56,239,0.08),transparent_70%)]" />
      <div className={cn(shell, "grid items-center gap-10 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)]")}>
        <div>
          <p className="inline-flex items-center gap-2 rounded-full border border-[#e2d9ff] bg-white px-3 py-1 text-[11px] font-semibold tracking-[0.16em] text-[#5126c7] uppercase">
            <span aria-hidden className="size-1.5 rounded-full bg-[#6838ef]" />
            {HERO.audience}
          </p>
          <h1 id="hero-title" className="mt-5 max-w-3xl font-heading text-[34px] leading-[1.06] font-semibold tracking-[-0.03em] text-strong text-balance sm:text-[46px] lg:text-[52px]">
            {HERO.headline}
          </h1>
          <p className="mt-4 max-w-2xl font-heading text-[20px] leading-snug tracking-tight text-[#6838ef] sm:text-[24px]">{HERO.violet}</p>
          <p className="mt-5 max-w-2xl text-[15.5px] leading-relaxed text-muted-foreground sm:text-[17px]">{HERO.paragraph}</p>
          <p className="mt-5 text-[15px] font-semibold text-strong">{HERO.benefit}</p>
          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
            <BookingCta position="hero" />
            <p className="text-sm text-muted-foreground">{CTA.supporting}</p>
          </div>
        </div>
        <TeamCard />
      </div>
    </section>
  );
}

/** The five agents in a soft card: who would be working in the business. */
function TeamCard() {
  return (
    <div aria-label="Your AI team" role="group" className="hidden rounded-3xl border border-[#e7e1fb] bg-white/85 p-5 shadow-[0_30px_80px_-50px_rgba(81,38,199,0.55)] backdrop-blur lg:block">
      <div className="flex items-center justify-between">
        <p className="font-heading text-[15px] tracking-tight text-strong">Your AI team</p>
        <span className="text-[11px] font-medium text-muted-foreground">Working today</span>
      </div>
      <ul className="mt-4 grid gap-2">
        {BURDEN.cards.map((card) => (
          <li key={card.agent} className="flex items-center gap-3 rounded-xl border border-border bg-[#fcfcfe] px-3 py-2.5">
            <AgentMark id={card.agent} size="md" live />
            <div className="min-w-0">
              <p className="text-sm font-medium text-strong">{card.name}</p>
              <p className="truncate text-xs text-muted-foreground">{SHORT[card.agent]}</p>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs leading-relaxed text-muted-foreground">{HERO.transparency}</p>
    </div>
  );
}

const SHORT: Record<string, string> = {
  sales: "Inquiries, quotes, follow-ups and bookings",
  recruiter: "Applicants, interviews and onboarding",
  dispatch: "Assignments, acceptance and coverage",
  retention: "Concerns, renewals and re-engagement",
  "customer-care": "Customer questions and next steps",
};

/** The access host's footer: optional final call to action, legal links on the main site, and Meta's disclaimer. */
export function CampaignFooter({ final = true }: { final?: boolean }) {
  const hosts = hostMap(process.env);
  const links = LEGAL.map((link) => ({ ...link, href: hrefFor(link.href, hosts) }));
  return (
    <footer className={cn(gutter, "border-t border-border pb-28 md:pb-12", final ? "pt-16" : "pt-10")}>
      {final ? <FinalCta /> : null}
      <div className={cn(shell, final ? "mt-10" : "", "flex flex-col gap-5 text-sm sm:flex-row sm:items-start sm:justify-between")}>
        <div>
          <Logo />
          <p className="mt-3 max-w-md text-xs leading-relaxed text-muted-foreground">{FOOTER.note}</p>
        </div>
        <nav aria-label="Legal">
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-muted-foreground">
            {links.map((link) => (
              <li key={link.label}>
                <a href={link.href} className="hover:text-strong">
                  {link.label}
                </a>
              </li>
            ))}
            <li>
              <a href="mailto:support@selestial.io" className="hover:text-strong">
                Contact
              </a>
            </li>
            <li>
              <CookiePreferencesLink className="hover:text-strong" />
            </li>
          </ul>
        </nav>
      </div>
      <MetaDisclaimer className={cn(shell, "mt-8 border-t border-border pt-6")} />
    </footer>
  );
}

function FinalCta() {
  return (
      <section id="final" aria-labelledby="final-title" className={cn(shell, "rounded-3xl bg-[linear-gradient(135deg,#5126c7_0%,#6838ef_60%,#7d58f5_100%)] p-7 text-white shadow-[0_40px_90px_-50px_rgba(81,38,199,0.8)] sm:p-12")}>
        <h2 id="final-title" className="max-w-3xl font-heading text-[28px] leading-tight tracking-[-0.02em] text-balance sm:text-[38px]">
          {FINAL.headline}
        </h2>
        <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-white/85 sm:text-[17px]">{FINAL.copy}</p>
        <div className="mt-7">
          <BookingCta position="final" variant="inverse" />
        </div>
      </section>
  );
}

const LEGAL = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/cookies", label: "Cookies" },
  { href: "/security", label: "Security" },
];

/** /ai-team. One goal: a booked call. Every action scrolls to the one booking section. */
export function AiTeamPage({ decision, serverNow }: { decision: CalendarDecision; serverNow: number }) {
  return (
    <div className="min-h-dvh bg-[#f8f9fc] text-strong">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-[#6838ef] focus:px-3.5 focus:py-2 focus:text-sm focus:text-white">
        Skip to content
      </a>
      <CampaignHeader />
      <main id="content">
        <Hero />
        <BookingSection decision={decision} serverNow={serverNow} />
        <Section id={BURDEN.id} title={BURDEN.headline} className="bg-white">
          <BurdenCards />
        </Section>
        <Section id={COORDINATED.id} title={COORDINATED.headline}>
          <CoordinatedExample />
        </Section>
        <Section id={CONTROL.id} title={CONTROL.headline} intro={CONTROL.copy} className="bg-white">
          <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
            <PermissionsPanel />
            <div className="grid gap-4 lg:pt-2">
              <p className="font-heading text-[20px] leading-snug tracking-tight text-strong sm:text-[22px]">{CONTROL.supporting}</p>
              <ul className="grid gap-2.5 text-[14.5px] text-muted-foreground">
                {["What happened, with the reason the agent acted.", "What’s in progress, and what happens next.", "What needs your decision, with the evidence attached."].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-[#6838ef]" />
                    {item}
                  </li>
                ))}
              </ul>
              <div className="pt-2">
                <BookingCta position="control" />
              </div>
            </div>
          </div>
        </Section>
        <Section id={FAQ.id} title={FAQ.headline}>
          <CampaignFaq />
        </Section>
      </main>
      <CampaignFooter />
      <CampaignStickyCta />
    </div>
  );
}
