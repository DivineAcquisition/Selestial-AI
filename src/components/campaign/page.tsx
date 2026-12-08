import type { ReactNode } from "react";

import { Logo } from "@/components/brand/logo";
import { CookiePreferencesLink } from "@/components/consent/banner";
import { CONTROL, FAQ, FINAL, FOOTER, HERO, LIMIT, MOVING, SETUP } from "@/lib/campaign/ai-team";
import { hostMap, hrefFor } from "@/lib/hosts";
import { cn } from "@/lib/utils";

import { BookingSection } from "./booking";
import { CaseStudySection } from "./case-study";
import { BookingCta } from "./cta";
import { CampaignHeader } from "./header";
import { MetaDisclaimer } from "./meta-disclaimer";
import { BurdenCards, CampaignFaq, PermissionsPanel, SetupSteps, WorkMoving } from "./sections";
import { CampaignStickyCta } from "./sticky-cta";
import { CampaignVsl } from "./vsl";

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

/**
 * The hero, in the owner's order: qualifier, headline, the VSL right below it, subhead, CTA, supporting line, proof
 * strip. From the lg breakpoint the subhead and CTA sit beside the video (still after it in reading order), so the
 * action stays in the first screen; below that everything stacks in the same order.
 */
function Hero() {
  return (
    <section id="hero" aria-labelledby="hero-title" className={cn(gutter, "relative isolate -mt-[72px] overflow-hidden pt-28 pb-14 sm:-mt-[76px] sm:pt-32 sm:pb-20")}>
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60%_50%_at_15%_0%,rgba(104,56,239,0.13),transparent_70%),radial-gradient(45%_40%_at_95%_15%,rgba(104,56,239,0.08),transparent_70%)]" />
      <div className={shell}>
        <p data-hero="qualifier" className="inline-flex max-w-full items-start gap-2 rounded-2xl border border-[#e2d9ff] bg-white px-3 py-1.5 text-[11px] leading-snug font-semibold tracking-[0.12em] text-[#5126c7] uppercase shadow-[0_8px_24px_-18px_rgba(81,38,199,0.6)] sm:items-center sm:rounded-full sm:text-[11.5px]">
          <span aria-hidden className="mt-[5px] size-1.5 shrink-0 rounded-full bg-[#6838ef] sm:mt-0" />
          {HERO.qualifier}
        </p>
        <h1 id="hero-title" className="mt-5 max-w-[17ch] font-heading text-[32px] leading-[1.07] font-semibold tracking-[-0.03em] text-strong text-balance sm:max-w-4xl sm:text-[44px] lg:text-[54px]">
          {HERO.headline}
        </h1>
        <div className="mt-7 grid gap-7 sm:mt-9 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:items-center lg:gap-12">
          <div data-hero="vsl" className="relative">
            <div aria-hidden className="pointer-events-none absolute -inset-3 -z-10 rounded-[28px] bg-[radial-gradient(70%_70%_at_50%_40%,rgba(104,56,239,0.18),transparent_75%)] blur-xl" />
            <CampaignVsl />
          </div>
          <div>
            <p data-hero="subhead" className="max-w-xl text-[16.5px] leading-relaxed text-strong sm:text-[18px]">
              {HERO.subhead}
            </p>
            <div className="mt-6">
              <BookingCta position="hero" className="w-full sm:w-auto" />
            </div>
            <p data-hero="supporting" className="mt-4 flex max-w-md items-start gap-2 text-sm leading-relaxed text-muted-foreground">
              <svg aria-hidden viewBox="0 0 16 16" className="mt-0.5 size-4 shrink-0 text-[#6838ef]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2.5" y="3.5" width="11" height="10" rx="2" />
                <path d="M2.5 6.5h11M5.5 2v2.5M10.5 2v2.5" />
              </svg>
              {HERO.supporting}
            </p>
          </div>
        </div>
        <ProofStrip />
      </div>
    </section>
  );
}

const PROOF_ICONS: Record<(typeof HERO.proof)[number]["icon"], ReactNode> = {
  team: <path d="M5.5 8a2 2 0 100-4 2 2 0 000 4zM11 7.5a1.6 1.6 0 100-3.2 1.6 1.6 0 000 3.2zM2 13c.4-2 1.8-3 3.5-3s3.1 1 3.5 3M9.6 10.2c.4-.2.9-.3 1.4-.3 1.4 0 2.6.9 3 2.6" />,
  shield: <path d="M8 2l5 2v3.8c0 3-2.1 5.2-5 6.2-2.9-1-5-3.2-5-6.2V4l5-2zM5.8 8.2l1.6 1.6 2.8-3" />,
  import: <path d="M8 2.5v7M5 6.8l3 2.9 3-2.9M3 10.5v1.5a1.5 1.5 0 001.5 1.5h7A1.5 1.5 0 0013 12v-1.5" />,
  meter: <path d="M2.5 11a5.5 5.5 0 1111 0M8 11l2.6-3.2M2.5 13.5h11" />,
};

/** Product facts, not customer results. */
function ProofStrip() {
  return (
    <ul data-hero="proof" aria-label="About Selestial" className="mt-10 grid gap-3 sm:mt-12 sm:grid-cols-2 lg:grid-cols-4">
      {HERO.proof.map((item) => (
        <li key={item.title} className="flex items-start gap-3 rounded-2xl border border-[#ece6fd] bg-white/80 px-4 py-3.5 shadow-[0_14px_40px_-34px_rgba(81,38,199,0.6)]">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#eee8ff] text-[#6838ef]">
            <svg viewBox="0 0 16 16" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              {PROOF_ICONS[item.icon]}
            </svg>
          </span>
          <div className="min-w-0">
            <p className="text-[14px] font-semibold text-strong">{item.title}</p>
            <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{item.body}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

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

/** /ai-team. One goal: a booked call. Every action scrolls to the one booking section, which ends the page. */
export function AiTeamPage() {
  return (
    <div className="min-h-dvh bg-[#f8f9fc] text-strong">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-[#6838ef] focus:px-3.5 focus:py-2 focus:text-sm focus:text-white">
        Skip to content
      </a>
      <CampaignHeader />
      <main id="content">
        <Hero />
        <CaseStudySection />
        <Section id={LIMIT.id} title={LIMIT.headline} intro={LIMIT.intro} className="bg-white">
          <BurdenCards />
        </Section>
        <Section id={MOVING.id} title={MOVING.headline} intro={MOVING.intro}>
          <WorkMoving />
        </Section>
        <Section id={CONTROL.id} title={CONTROL.headline} intro={CONTROL.copy} className="bg-white">
          <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
            <PermissionsPanel />
            <div className="grid gap-5 lg:pt-2">
              <ul className="grid gap-4">
                {CONTROL.points.map((point) => (
                  <li key={point.title} className="flex items-start gap-3">
                    <span aria-hidden className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-[#eee8ff] text-[#6838ef]">
                      <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M3.5 8.5l3 3 6-7" />
                      </svg>
                    </span>
                    <div>
                      <p className="font-heading text-[16.5px] tracking-tight text-strong">{point.title}</p>
                      <p className="mt-1 text-[14.5px] leading-relaxed text-muted-foreground">{point.body}</p>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="text-[14.5px] text-strong">{CONTROL.supporting}</p>
              <div>
                <BookingCta position="control" />
              </div>
            </div>
          </div>
        </Section>
        <Section id={SETUP.id} title={SETUP.headline} intro={SETUP.intro}>
          <SetupSteps />
          <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="inline-flex items-center gap-2 rounded-2xl border border-[#e2d9ff] bg-[#eee8ff]/60 px-3.5 py-1.5 sm:rounded-full text-[13.5px] font-medium text-[#5126c7]">{SETUP.timing}</p>
            <BookingCta position="setup" />
          </div>
        </Section>
        <Section id={FAQ.id} title={FAQ.headline} className="bg-white">
          <CampaignFaq />
        </Section>
        <BookingSection />
      </main>
      <CampaignFooter final={false} />
      <CampaignStickyCta />
    </div>
  );
}
