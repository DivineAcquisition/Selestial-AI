import type { ReactNode } from "react";

import { Logo } from "@/components/brand/logo";
import { ConsentControls, CookiePreferencesLink } from "@/components/consent/banner";
import { HolidayOffer } from "@/components/holiday/offer";
import { CALENDAR_ANCHOR, COMPARE, CONTROL, FAQ, FINAL, FOOTER, HERO, LIMIT, MOVING, SETUP } from "@/lib/campaign/ai-team";
import { HOLIDAY_ANCHOR, holidayCopy, TRIAL_SIGNUP_PATH } from "@/lib/holiday/content";
import { hostMap, hrefFor } from "@/lib/hosts";
import { FooterTown, footerSky } from "@/components/marketing/town-art";
import { cn } from "@/lib/utils";

import { BookingSection } from "./booking";
import { CaseStudySection } from "./case-study";
import { BookingCta } from "./cta";
import { CampaignHeader } from "./header";
import { MetaDisclaimer } from "./meta-disclaimer";
import { BurdenCards, CampaignFaq, PermissionsPanel, SetupSteps, WorkMoving } from "./sections";
import { CampaignStickyCta } from "./sticky-cta";
import { CampaignVsl } from "./vsl";
import { WalkthroughSection } from "./walkthrough";

const gutter = "px-4 sm:px-6 lg:px-8";
const shell = "mx-auto max-w-[1240px]";
const h2 = "font-heading max-w-3xl text-[28px] leading-[1.12] tracking-[-0.02em] text-strong text-balance sm:text-[36px]";
const lead = "max-w-2xl text-[15px] leading-relaxed text-muted-foreground sm:text-base";

export type HolidayView = { trialDays: number; endsAt: number; placesLeft: number } | null;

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
function Hero({ holiday }: { holiday: HolidayView }) {
  const [before] = HERO.headline.split(HERO.highlight);
  return (
    <section id="hero" aria-labelledby="hero-title" className={cn(gutter, "relative isolate -mt-[72px] overflow-hidden pt-28 pb-14 sm:-mt-[76px] sm:pt-32 sm:pb-20")}>
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(55%_45%_at_50%_0%,rgba(104,56,239,0.13),transparent_70%)]" />
      <div className={cn(shell, "flex flex-col items-center text-center")}>
        {/* One line on every screen: short words, and a little less letter spacing on phones. */}
        <p data-hero="qualifier" className="inline-flex max-w-full items-center justify-center gap-2 rounded-full border border-[#e2d9ff] bg-white px-3.5 py-1.5 text-[10.5px] leading-none font-semibold tracking-[0.08em] whitespace-nowrap text-[#5126c7] uppercase shadow-[0_8px_24px_-18px_rgba(81,38,199,0.6)] sm:text-[11.5px] sm:tracking-[0.14em]">
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[#6838ef]" />
          {HERO.qualifier}
        </p>
        <h1 id="hero-title" className="mt-6 max-w-[19ch] font-heading text-[31px] leading-[1.08] font-semibold tracking-[-0.03em] text-strong text-balance sm:max-w-4xl sm:text-[44px] lg:max-w-[1080px] lg:text-[50px]">
          {before}
          <span className="text-[#6838ef]">{HERO.highlight}</span>
        </h1>
        <div data-hero="vsl" className="relative mt-8 w-full max-w-[720px] text-left sm:mt-9">
          <div aria-hidden className="pointer-events-none absolute -inset-3 -z-10 rounded-[28px] bg-[radial-gradient(70%_70%_at_50%_40%,rgba(104,56,239,0.18),transparent_75%)] blur-xl" />
          <CampaignVsl />
        </div>
        <p data-hero="subhead" className="mt-8 max-w-2xl text-[16.5px] leading-relaxed text-strong sm:mt-9 sm:text-[18px] lg:max-w-3xl">
          {HERO.subhead}
        </p>
        {/* The action sits straight under the subhead, centred, full width on phones; the holiday trial beside it while it runs. */}
        <div className="mt-7 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row sm:gap-5">
          <BookingCta position="hero" className="w-full sm:w-auto" />
          {holiday ? (
            <a href={`#${HOLIDAY_ANCHOR}`} data-hero="holiday" className="inline-flex items-center gap-1.5 text-[15px] font-medium text-[#5126c7] underline-offset-4 hover:underline">
              {holidayCopy(holiday.trialDays, holiday.endsAt).heroLink}
              <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 3v10M4 9l4 4 4-4" />
              </svg>
            </a>
          ) : null}
        </div>
        <p data-hero="supporting" className="mt-4 max-w-xl text-sm leading-relaxed text-muted-foreground">
          <svg aria-hidden viewBox="0 0 16 16" className="mr-1.5 mb-0.5 inline size-4 text-[#6838ef]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <rect x="2.5" y="3.5" width="11" height="10" rx="2" />
            <path d="M2.5 6.5h11M5.5 2v2.5M10.5 2v2.5" />
          </svg>
          {HERO.supporting}
        </p>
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
    <ul data-hero="proof" aria-label="About Selestial" className="mt-10 grid w-full gap-3 text-left sm:mt-12 sm:grid-cols-2 lg:grid-cols-4">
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
    <footer className={cn("border-t border-border", footerSky)}>
      <div className={cn(gutter, "pb-8", final ? "pt-16" : "pt-10")}>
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
      </div>
      <FooterTown />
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

/**
 * The usual software pitch next to what Selestial's agents take responsibility for (COMPARE). A real table, so each
 * row reads as a pair with screen readers; on phones each row stacks as a card.
 */
function Comparison() {
  return (
    <div className="overflow-hidden glass-card rounded-2xl">
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">{COMPARE.headline}</caption>
        <thead className="hidden sm:table-header-group">
          <tr className="border-b border-border">
            <th scope="col" className="w-1/2 px-6 py-4 text-xs font-semibold tracking-[0.14em] text-muted-foreground uppercase lg:px-8">
              {COMPARE.columns.usual}
            </th>
            <th scope="col" className="w-1/2 bg-[#f6f3ff] px-6 py-4 text-xs font-semibold tracking-[0.14em] text-[#5126c7] uppercase lg:px-8">
              {COMPARE.columns.selestial}
            </th>
          </tr>
        </thead>
        <tbody>
          {COMPARE.rows.map((row) => (
            <tr key={row.usual} className="grid border-b border-border last:border-b-0 sm:table-row">
              <td className="px-5 pt-5 pb-2 sm:px-6 sm:py-5 lg:px-8">
                <span className="mb-1 block text-[11px] font-semibold tracking-[0.12em] text-muted-foreground uppercase sm:hidden">{COMPARE.columns.usual}</span>
                <span className="flex items-start gap-2.5 text-[15px] text-muted-foreground sm:text-base">
                  <svg aria-hidden viewBox="0 0 16 16" className="mt-1 size-4 shrink-0 text-[#a9a3bd]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                    <path d="M4 8h8" />
                  </svg>
                  {row.usual}
                </span>
              </td>
              <td className="bg-[#f6f3ff] px-5 pt-3 pb-5 sm:px-6 sm:py-5 lg:px-8">
                <span className="mb-1 block text-[11px] font-semibold tracking-[0.12em] text-[#5126c7] uppercase sm:hidden">{COMPARE.columns.selestial}</span>
                <span className="flex items-start gap-2.5">
                  <svg aria-hidden viewBox="0 0 16 16" className="mt-1 size-4 shrink-0 text-[#6838ef]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3.5 8.5l3 3 6-7" />
                  </svg>
                  <span>
                    <span className="block font-heading text-[16px] tracking-tight text-strong sm:text-[17px]">{row.selestial}</span>
                    <span className="mt-0.5 block text-[13px] text-[#5126c7]">{row.agent}</span>
                  </span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-col items-start gap-4 border-t border-border bg-[#fbfaff] px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        <p className="text-[14.5px] text-strong">{COMPARE.close}</p>
        <BookingCta position="compare" variant="compact" />
      </div>
    </div>
  );
}

const LEGAL = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/cookies", label: "Cookies" },
  { href: "/security", label: "Security" },
];

/**
 * The holiday offer, straight after the customer story, while the server says it runs (src/lib/founding/view.ts
 * holidayFrom). Its one other way forward is the free trial on the app host; "talk first" scrolls to the calendar.
 */
function HolidaySection({ holiday }: { holiday: NonNullable<HolidayView> }) {
  const copy = holidayCopy(holiday.trialDays, holiday.endsAt);
  return (
    <div className={cn(gutter, "py-12 sm:py-16")}>
      <div className={shell}>
        <HolidayOffer
          holiday={holiday}
          page="ai_team"
          signupHref={hrefFor(TRIAL_SIGNUP_PATH, hostMap(process.env))}
          talk={
            <a href={`#${CALENDAR_ANCHOR}`} data-cta-position="holiday" className="inline-flex items-center gap-1.5 font-medium text-[#5126c7] underline-offset-4 hover:underline">
              {copy.talk}
              <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 8h10M9 4l4 4-4 4" />
              </svg>
            </a>
          }
        />
      </div>
    </div>
  );
}

/**
 * /ai-team. One goal: a booked call. Every booking action scrolls to the one calendar, in the booking section
 * straight after the hero and its VSL; the final call to action closes the page.
 * While the holiday offer runs, its card adds the free trial as the other way to start.
 */
export function AiTeamPage({ holiday = null, tools = [] }: { holiday?: HolidayView; tools?: import("@/lib/consent/tools").TrackingTool[] }) {
  return (
    <div data-site-glass className="glass-canvas site-headlines min-h-dvh text-strong">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-[#6838ef] focus:px-3.5 focus:py-2 focus:text-sm focus:text-white">
        Skip to content
      </a>
      <CampaignHeader />
      <ConsentControls tools={tools} />
      <main id="content">
        <Hero holiday={holiday} />
        <BookingSection />
        <CaseStudySection />
        {holiday ? <HolidaySection holiday={holiday} /> : null}
        <Section id={LIMIT.id} title={LIMIT.headline} intro={LIMIT.intro} className="bg-white">
          <BurdenCards />
        </Section>
        <Section id={COMPARE.id} title={COMPARE.headline} intro={COMPARE.intro}>
          <Comparison />
        </Section>
        <Section id={MOVING.id} title={MOVING.headline} intro={MOVING.intro}>
          <WorkMoving />
        </Section>
        <WalkthroughSection />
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
      </main>
      <CampaignFooter />
      <CampaignStickyCta />
    </div>
  );
}
