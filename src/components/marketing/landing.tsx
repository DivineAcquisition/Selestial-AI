/**
 * The public homepage. One story, told by following one kind of job: a customer asks for a price, a visit gets
 * booked, a cleaner calls out, a replacement accepts, and the owner gets a clear record and keeps the exceptions.
 *
 *   1. Hero: what can I hand off? (the Oak Street call-out, one evening on one street)
 *      Then who it is for: what you clean, how big you are, and who should look elsewhere.
 *   2. Walkthrough: how does it happen? (the one interactive stage, opening on the same visit)
 *      Then one client text going to the three agents that do its parts, and what customers, cleaners and applicants see: the same work on their phones, as stills of real screens.
 *   3. Owner control: what still needs me? (one choice the visitor makes)
 *   4. The team: what else can I delegate?
 *   5. Results and setup: can I see what happened, and keep my tools?
 *   6. Pricing; why an agent acted (the visit's run trace); trust, questions and the invitation.
 *
 * Depth is one tap away in native disclosures whose ids keep the old section addresses (src/components/marketing/
 * disclosure.tsx opens them from a link). Everything is drawn on the server and reads with motion off.
 */
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

import { HandOff, OneText, QuestionLine } from "@/components/art/marketing";
import { Star } from "@/components/app/billing/paywall-art";
import { IntegrationMark } from "@/components/app/integration-mark";
import { ArrowRight } from "@/components/icons";
import { BookCallLine, EarlyAccessLink } from "@/components/marketing/chrome";
import { ControlWays, PermissionExamples } from "@/components/marketing/control";
import { Disclosure, HashReveal } from "@/components/marketing/disclosure";
import { EveningSky } from "@/components/marketing/evening-sky";
import { PhoneArt } from "@/components/marketing/town-art";
import { HeroJob, Stars } from "@/components/marketing/home-screen";
import { RunTrace } from "@/components/app/run-trace";
import { Questions, SetupSection } from "@/components/marketing/sections";
import { TeamRows } from "@/components/marketing/team";
import { ExampleCard, SetupCard, WeeklySummary } from "@/components/marketing/showcase";
import { WatchDemo } from "@/components/marketing/watch-demo";
import { PricingExperience } from "@/components/pricing/pricing";
import { WhoItsFor } from "@/components/marketing/who-its-for";
import { INTEGRATIONS as CATALOG } from "@/lib/app/integrations";
import { BONUS_AGENTS, agentDisplayName, planLine } from "@/lib/marketing/catalog";
import { CONTROL, COORDINATION, DEMO, FAQ, FINAL_CTA, HERO, INTEGRATIONS, ONE_TEXT, PLATFORM, PRICING, SETUP, TEAM, WEEKLY, WHO } from "@/lib/marketing/content";
import { homeChapter, homeGutter, homeHeroTitle, homeLead, homeShell, homeTitle } from "@/lib/marketing/ui";
import { SEEN, WHY } from "@/lib/marketing/screens";
import { saleOf } from "@/lib/pricing/sale";
import type { PricingView } from "@/lib/pricing/view";
import { cn } from "@/lib/utils";

/*
 * The interactive pieces below the fold are split into their own chunks. They still render on the server, so the
 * page reads without JavaScript and each one's space is taken before its script arrives (nothing shifts).
 */
const ScenarioDemo = dynamic(() => import("@/components/marketing/scenario-demo").then((mod) => mod.ScenarioDemo));
const OwnerDecision = dynamic(() => import("@/components/marketing/owner-decision").then((mod) => mod.OwnerDecision));
const AutonomyDial = dynamic(() => import("@/components/marketing/autonomy-dial").then((mod) => mod.AutonomyDial));
const CoordinationMap = dynamic(() => import("@/components/marketing/coordination-map").then((mod) => mod.CoordinationMap));
const PlatformExplorer = dynamic(() => import("@/components/marketing/platform-explorer").then((mod) => mod.PlatformExplorer));
const SeenStreet = dynamic(() => import("@/components/marketing/seen-street").then((mod) => mod.SeenStreet));
const RulesDial = dynamic(() => import("@/components/marketing/rules-dial").then((mod) => mod.RulesDial));
const TheirScreens = dynamic(() => import("@/components/marketing/their-screens").then((mod) => mod.TheirScreens));
const IntegrationExplorer = dynamic(() => import("@/components/marketing/integration-explorer").then((mod) => mod.IntegrationExplorer));

const TILE: Record<(typeof CONTROL.tiles)[number]["id"], string> = { start: "bg-[#e4f8ec] text-[#0b3a2b]", each: "bg-[#ffefc4] text-[#3a2300]", never: "bg-[#ffe1db] text-[#4a1710]" };

/** A chapter: its title and lead on the shared grid, then its content. */
function Chapter({ id, title, lead, children, className, aside, center = false }: { id?: string; title: string; lead?: ReactNode; children: ReactNode; className?: string; aside?: ReactNode; center?: boolean }) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section id={id} aria-labelledby={headingId} className={cn(homeGutter, homeChapter, className)}>
      <div className={homeShell}>
        <div className={cn("flex flex-col gap-4", !center && "lg:flex-row lg:items-end lg:justify-between")}>
          <div className={cn(center && "text-center")}>
            <h2 id={headingId} className={cn(homeTitle, center && "mx-auto")}>
              {title}
            </h2>
            {lead ? <div className={cn(homeLead, "mt-4", center && "mx-auto")}>{lead}</div> : null}
          </div>
          {aside}
        </div>
        <div className="mt-10 sm:mt-12">{children}</div>
      </div>
    </section>
  );
}

/** Older links to removed sections land on the nearest one instead of the top of the page. */
function LegacyAnchor({ id }: { id: string }) {
  return <span id={id} aria-hidden className="block scroll-mt-24" />;
}

type Customer = (typeof HERO.usedBy.companies)[number];

/** A customer's name as its own logo writes it: one part in its brand color where the logo has one. */
function Wordmark({ company }: { company: Customer }) {
  if (!("accent" in company)) return <>{company.name}</>;
  const { text, color } = company.accent;
  const rest = company.name.slice(0, company.name.lastIndexOf(text)).trimEnd();
  return (
    <>
      {rest} <span style={{ color }}>{text}</span>
    </>
  );
}

/** Cleaning companies that run on Selestial, each with its own logo. Customers only: software is shown with setup. */
function UsedBy() {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-8">
      <p className="text-sm font-medium text-muted-foreground">{HERO.usedBy.label}</p>
      <ul className="flex flex-wrap items-center gap-x-8 gap-y-3">
        {HERO.usedBy.companies.map((company) => (
          <li key={company.name} className="inline-flex items-center gap-2.5">
            <Image src={company.logo} alt="" width={32} height={32} className="size-8 shrink-0 rounded-[9px]" />
            <span className="text-[15px] font-semibold tracking-[-0.02em] whitespace-nowrap text-strong">
              <Wordmark company={company} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Real, live integrations with their own logos, by name. Not customers, and not presented as such. */
function WorksWith() {
  const items = HERO.worksWith.ids.map((id) => CATALOG.find((item) => item.id === id)).filter((item) => item !== undefined);
  return (
    <div>
      <p className="text-sm font-medium text-[#4d4862]">{HERO.worksWith.label}</p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {items.map((item) => (
          <li key={item.id} className="inline-flex min-h-9 items-center gap-2 rounded-full border border-border bg-white py-1 pr-3 pl-1 text-[13px] font-medium text-strong">
            <IntegrationMark id={item.id} size="sm" className="rounded-full" />
            {item.name.replace(/ \(formerly OpenPhone\)/, "")}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">{INTEGRATIONS.note}</p>
    </div>
  );
}

/** The early-user bonus agent, beside the plan it comes with, only while the backend offers the early price. */
function BonusNote({ pricing }: { pricing: PricingView }) {
  const early = pricing.cards.some((card) => card.offer?.kind === "early");
  if (!early || BONUS_AGENTS.length === 0 || !HERO.badge) return null;
  const agent = BONUS_AGENTS[0];
  return (
    <p className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#4d4862]">
      <span className="rounded-full bg-[#6838ef] px-2 py-0.5 text-[11px] font-semibold tracking-[0.06em] text-white uppercase">{HERO.badge.label}</span>
      <span>
        {HERO.badge.text}. {planLine(agent)}
      </span>
      <Link href={HERO.badge.href} data-cta-position="pricing-bonus" className="inline-flex min-h-11 items-center gap-1 rounded font-semibold text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
        Meet {agentDisplayName(agent)}
        <ArrowRight aria-hidden className="size-3.5" />
      </Link>
    </p>
  );
}

export function LandingPage({ trustSection, pricing }: { trustSection?: ReactNode; /** The plans as the backend opens them, and the offers in force (src/lib/pricing/load.ts). */ pricing: PricingView }) {
  const sale = saleOf(pricing);
  return (
    <div className="home-page">
      <HashReveal />

      {/* 1. What can I hand off? */}
      <EveningSky labelledBy="home-title" className="evening relative isolate -mt-[68px] overflow-hidden pt-[68px] sm:-mt-[72px] sm:pt-[72px]">
        <Stars />
        <div className={cn(homeGutter, "relative z-10 pt-12 sm:pt-16 xl:pt-14")}>
          <div className={homeShell}>
            <p className="evening-pill relative mb-5 inline-flex max-w-full items-center gap-2 overflow-hidden rounded-full border border-[#d9ccff] bg-white/80 py-1.5 pr-3.5 pl-2.5 text-[12px] leading-tight font-semibold text-[#5126c7] shadow-[0_8px_22px_-14px_rgba(81,38,199,0.6)] sm:text-[13px]">
              <Star className="static size-3.5 shrink-0 text-[#6838ef]" />
              {HERO.pill}
            </p>
            <h1 id="home-title" className={homeHeroTitle}>
              {HERO.headline[0]} <span className="block text-[#6838ef]">{HERO.headline[1]}</span>
            </h1>
            <p className="mt-5 max-w-[37rem] text-[17px] leading-relaxed text-[#4d4862] sm:text-[18px]">
              {HERO.supporting} <span className="font-medium text-strong">{HERO.control}</span>
            </p>
            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
              <EarlyAccessLink position="hero">{HERO.primaryCta}</EarlyAccessLink>
              <WatchDemo look="button" href={`#${DEMO.id}`} position="hero-demo">
                {HERO.secondaryCta}
              </WatchDemo>
            </div>
            <div className="mt-3 flex flex-col gap-x-4 gap-y-1 text-center sm:flex-row sm:flex-wrap sm:text-left">
              <p className="text-[13px] text-muted-foreground">{HERO.primaryNote}</p>
              <BookCallLine position="hero-call" />
            </div>
          </div>
        </div>
        <HeroJob className="mx-auto mt-12 max-w-[1600px] xl:-mt-12 min-[1400px]:-mt-24" />
      </EveningSky>
      <div className={cn(homeGutter, "py-8 sm:py-10")}>
        <div className={homeShell}>
          <UsedBy />
        </div>
      </div>

      {/* 1a. Is it for a company like mine? */}
      <Chapter id={WHO.id} title={WHO.headline} lead={<p>{WHO.lead}</p>}>
        <WhoItsFor />
      </Chapter>

      {/* 2. How does it happen? */}
      <Chapter
        id={DEMO.id}
        title={DEMO.headline}
        className="glass-band"
        aside={<PhoneArt className="mx-auto mt-2 w-full max-w-[300px] shrink-0 lg:mx-0 lg:w-[340px] lg:max-w-none" />}
        lead={
          <>
            <p>{DEMO.lead}</p>
            <p className="mt-1 text-sm text-muted-foreground">{DEMO.note}</p>
          </>
        }
      >
        <LegacyAnchor id="problem" />
        <ScenarioDemo />
      </Chapter>

      {/* 2a. How does the team share one message? */}
      <Chapter id={ONE_TEXT.id} title={ONE_TEXT.headline} lead={<p>{ONE_TEXT.lead}</p>}>
        <OneText />
      </Chapter>

      {/* 2b. What do my customers and cleaners see? The same work, on their phones. */}
      <Chapter center id={SEEN.id} title={SEEN.headline} lead={<p>{SEEN.lead}</p>}>
        <SeenStreet />
        <Disclosure summary={SEEN.more} hint={SEEN.moreHint} className="mt-10">
          <TheirScreens />
        </Disclosure>
      </Chapter>

      {/* 3. What still needs me? */}
      <section id={CONTROL.id} aria-labelledby="control-title" className={cn(homeGutter, homeChapter)}>
        <LegacyAnchor id="philosophy" />
        <div className={homeShell}>
          <h2 id="control-title" className={cn(homeTitle, "mx-auto text-center")}>
            {CONTROL.headline}
          </h2>
          <p className={cn(homeLead, "mx-auto mt-3 text-center")}>{CONTROL.sub}</p>
          <RulesDial className="mt-8 sm:mt-12" />
          <ul className="mt-3 grid gap-3 sm:mt-5 sm:gap-5 md:grid-cols-3">
            {CONTROL.tiles.map((tile) => (
              <li key={tile.id} className={cn("rounded-3xl p-5 sm:p-7", TILE[tile.id])}>
                <h3 className="font-heading text-[1.4rem] leading-tight font-semibold tracking-[-0.03em] sm:text-[1.7rem]">{tile.title}</h3>
                <p className="mt-1.5 text-base leading-snug sm:text-lg">{tile.body}</p>
              </li>
            ))}
          </ul>
        </div>
        <div className={cn(homeShell, "mt-10")}>
          <Disclosure summary={CONTROL.details} hint={CONTROL.detailsHint}>
            <p className="mb-6 max-w-3xl text-base leading-relaxed text-[#4d4862]">{CONTROL.lead}</p>
            <OwnerDecision className="mx-auto mb-6 max-w-3xl" />
            <PermissionExamples />
            <div className="mt-6 grid items-start gap-6 lg:grid-cols-[1.1fr_0.9fr]">
              <AutonomyDial />
              <p className="max-w-xl border-l-2 border-[#6838ef] pl-5 font-heading text-xl leading-snug tracking-tight text-strong">{CONTROL.principle}</p>
            </div>
            <div className="mt-8">
              <ControlWays />
            </div>
          </Disclosure>
        </div>
      </section>

      {/* 4. What else can I delegate? */}
      <Chapter
        id={TEAM.id}
        title={TEAM.headline}
        lead={<p>{TEAM.lead}</p>}
        aside={
          <Link href="/agents" className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded text-sm font-semibold text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
            See every agent
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        }
      >
        <LegacyAnchor id="how-agents-work" />
        <TeamRows sale={sale} />
        <Disclosure id={COORDINATION.id} summary={TEAM.coordination} hint={COORDINATION.lead} className="mt-12">
          <CoordinationMap />
        </Disclosure>
      </Chapter>

      {/* 5. Can I see what happened, and keep my tools? */}
      <div className="glass-band">
        <section id={WEEKLY.id} aria-labelledby="results-title" className={cn(homeGutter, homeChapter)}>
          <div className={cn(homeShell, "grid items-center gap-10 lg:grid-cols-12 lg:gap-12")}>
            <div className="lg:col-span-5">
              <h2 id="results-title" className={homeTitle}>
                {WEEKLY.headline}
              </h2>
              <p className={cn(homeLead, "mt-4")}>{WEEKLY.lead}</p>
              <p className="mt-4 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">{WEEKLY.note}</p>
            </div>
            <div className="lg:col-span-7">
              <WeeklySummary />
            </div>
          </div>
          <div className={cn(homeShell, "mt-12")}>
            <Disclosure id={PLATFORM.id} summary={WEEKLY.platform} hint={PLATFORM.lead}>
              <PlatformExplorer />
            </Disclosure>
          </div>
        </section>

        <section id={SETUP.id} aria-labelledby="setup-title" className={cn(homeGutter, homeChapter, "pt-0 sm:pt-0")}>
          <div className={cn(homeShell, "grid items-center gap-10 lg:grid-cols-12 lg:gap-12")}>
            <div className="lg:col-span-5">
              <h2 id="setup-title" className={homeTitle}>
                {SETUP.headline}
              </h2>
              <p className={cn(homeLead, "mt-4")}>{SETUP.lead}</p>
              <div className="mt-8">
                <WorksWith />
              </div>
            </div>
            <div className="lg:col-span-7">
              <SetupCard />
            </div>
          </div>
          <div className={cn(homeShell, "mt-12")}>
            <Disclosure id={INTEGRATIONS.id} summary={INTEGRATIONS.headline} hint={INTEGRATIONS.lead}>
              <IntegrationExplorer />
            </Disclosure>
            <Disclosure summary={SETUP.detailsLabel} hint={SETUP.scoped.body}>
              <SetupSection />
            </Disclosure>
          </div>
        </section>
      </div>

      {/* 6. What's my next step? */}
      <Chapter id={PRICING.id} title={PRICING.headline} lead={<p>{PRICING.lead}</p>}>
        <PricingExperience view={pricing} compact />
        <BonusNote pricing={pricing} />
      </Chapter>

      {/* Why did it do that? The Oak Street visit's run, as Dispatch recorded it. */}
      <section id={WHY.id} aria-labelledby="why-title" className={cn(homeGutter, homeChapter, "glass-band")}>
        <div className={cn(homeShell, "grid items-start gap-10 lg:grid-cols-12 lg:gap-12")}>
          <div className="lg:col-span-5">
            <h2 id="why-title" className={homeTitle}>
              {WHY.headline}
            </h2>
            <p className={cn(homeLead, "mt-4")}>{WHY.lead}</p>
            <dl className="mt-8 grid gap-5">
              {WHY.points.map((point) => (
                <div key={point.title} className="border-l-2 border-[#6838ef]/30 pl-4">
                  <dt className="text-[15px] font-semibold text-[#100D1C]">{point.title}</dt>
                  <dd className="mt-1 text-[15px] leading-relaxed text-[#4d4862]">{point.body}</dd>
                </div>
              ))}
            </dl>
          </div>
          <ExampleCard className="lg:col-span-7" title={WHY.title}>
            <div className="p-5 sm:p-6">
              <RunTrace steps={[...WHY.steps]} />
            </div>
          </ExampleCard>
        </div>
      </section>

      {trustSection}

      <section id={FAQ.id} aria-labelledby="faq-title" className={cn(homeGutter, homeChapter, "overflow-x-clip")}>
        <div className={cn(homeShell, "grid items-center gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-16")}>
          <QuestionLine className="mx-auto h-40 lg:h-auto lg:w-full lg:max-w-[22rem]" />
          <div>
            <h2 id="faq-title" className={cn(homeTitle, "max-w-none max-lg:text-center")}>
              {FAQ.headline}
            </h2>
            <div className="mt-8">
              <Questions items={FAQ.items} large />
            </div>
          </div>
        </div>
      </section>

      {/* The invitation: the washing line of jobs, and each one's line running down to the button. The footer begins with all eight. */}
      <section id={FINAL_CTA.id} aria-labelledby="final-title" className={cn(homeGutter, "scroll-mt-24 overflow-hidden bg-[linear-gradient(180deg,#f3eefe_0%,#fbfaff_70%,#ffffff_100%)] pt-14 pb-16 sm:pt-20 sm:pb-20")}>
        <div className="text-center">
          <h2 id="final-title" className={cn(homeTitle, "mx-auto max-w-none text-balance")}>
            {FINAL_CTA.headline}
          </h2>
          {FINAL_CTA.paragraphs.map((paragraph) => (
            <p key={paragraph} className="mx-auto mt-4 max-w-[52ch] text-base leading-relaxed text-[#4d4862] sm:text-[17px]">
              {paragraph}
            </p>
          ))}
        </div>
        <HandOff className="mx-auto mt-8 w-full max-w-[1100px]" />
        <div className="relative flex flex-col items-center gap-3 text-center">
          <EarlyAccessLink position="final">{FINAL_CTA.cta}</EarlyAccessLink>
          <p className="text-sm text-muted-foreground">{FINAL_CTA.note}</p>
          <BookCallLine position="final-call" />
        </div>
      </section>
    </div>
  );
}
