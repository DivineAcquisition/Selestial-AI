import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { HolidayOffer } from "@/components/holiday/offer";
import { ArrowRight } from "@/components/icons";
import { AutonomyDial } from "@/components/marketing/autonomy-dial";
import { EarlyAccessLink, outlineCta } from "@/components/marketing/chrome";
import { ControlWays, PermissionExamples } from "@/components/marketing/control";
import { HomeScreen } from "@/components/marketing/home-screen";
import { OwnerDecision } from "@/components/marketing/owner-decision";
import { OwnerQuestions, PricingPlans, SetupSection } from "@/components/marketing/sections";
import { BlurFade } from "@/components/ui/blur-fade";
import { Button } from "@/components/ui/button";
import { INTEGRATIONS as CATALOG } from "@/lib/app/integrations";
import { holidayCopy, TRIAL_SIGNUP_PATH } from "@/lib/holiday/content";
import { BOOK_CALL_PATH, CONTROL, COORDINATION, DEMO, DEPARTMENTS_SECTION, FAQ, FINAL_CTA, HERO, INTEGRATIONS, PLATFORM, PRICING, SETUP } from "@/lib/marketing/content";
import { marketingDisplayTitle, marketingLead, marketingPageGutter, marketingSectionTitle, marketingShell, marketingSubhead } from "@/lib/marketing/ui";
import { sectionLabel } from "@/lib/ui";
import { cn } from "@/lib/utils";

/*
 * The interactive pieces below the fold are split into their own chunks. They still render on the server, so the
 * page reads without JavaScript and each one's space is taken before its script arrives (nothing shifts).
 */
const ScenarioDemo = dynamic(() => import("@/components/marketing/scenario-demo").then((mod) => mod.ScenarioDemo));
const Departments = dynamic(() => import("@/components/marketing/departments").then((mod) => mod.Departments));
const CoordinationMap = dynamic(() => import("@/components/marketing/coordination-map").then((mod) => mod.CoordinationMap));
const PlatformExplorer = dynamic(() => import("@/components/marketing/platform-explorer").then((mod) => mod.PlatformExplorer));
const IntegrationExplorer = dynamic(() => import("@/components/marketing/integration-explorer").then((mod) => mod.IntegrationExplorer));

const sectionFrame = cn(marketingPageGutter, "scroll-mt-24 border-t border-border py-20 sm:py-28");

function Section({ id, eyebrow, headline, lead, children, className }: { id?: string; eyebrow?: string; headline: string; lead?: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={cn(sectionFrame, className)}>
      <BlurFade inView offset={12} blur="2px" duration={0.55} className={marketingShell}>
        {eyebrow ? <p className={cn(sectionLabel, "mb-4")}>{eyebrow}</p> : null}
        <h2 className={marketingSectionTitle}>{headline}</h2>
        {lead ? <p className={cn(marketingLead, "mt-4")}>{lead}</p> : null}
        <div className="mt-10">{children}</div>
      </BlurFade>
    </section>
  );
}

/** A faint dot grid that fades out toward the bottom of the hero. Decoration only. */
function HeroBackdrop() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle,rgba(33,26,53,0.09)_1px,transparent_1.2px)] bg-[length:22px_22px] [mask-image:radial-gradient(ellipse_80%_70%_at_50%_0%,black_35%,transparent_80%)]"
    />
  );
}

/** The label above the headline: the early-user bonus agent, linking to its page. */
function HeroBadge() {
  return (
    <Link
      href={HERO.badge.href}
      data-cta-position="hero-badge"
      className="group inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-card py-1 pr-3 pl-1 text-[13px] text-strong shadow-[0_6px_20px_-12px_rgba(33,26,53,0.35)] transition-colors hover:border-[#6838ef]/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]"
    >
      <span className="shrink-0 rounded-full bg-[#6838ef] px-2 py-0.5 text-[10px] font-semibold tracking-[0.08em] text-white uppercase">{HERO.badge.label}</span>
      <span className="truncate max-sm:hidden">{HERO.badge.text}</span>
      <span className="truncate sm:hidden">{HERO.badge.short}</span>
      <ArrowRight className="size-3.5 shrink-0 text-[#5126c7] transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
    </Link>
  );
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

/** Cleaning companies that run on Selestial, each with its own logo. */
function UsedBy() {
  return (
    <div className="mt-8">
      <p className="text-xs font-semibold tracking-[0.14em] text-muted-foreground uppercase">{HERO.usedBy.label}</p>
      <ul className="mt-3 flex flex-wrap items-center gap-x-8 gap-y-3">
        {HERO.usedBy.companies.map((company) => (
          <li key={company.name} className="inline-flex items-center gap-2.5">
            <Image src={company.logo} alt="" width={32} height={32} className="size-8 shrink-0 rounded-[9px] shadow-[0_6px_12px_-6px_rgba(104,56,239,0.45)]" />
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
    <div className="mt-8 border-t border-border pt-5">
      <p className="text-xs font-semibold tracking-[0.14em] text-muted-foreground uppercase">{HERO.worksWith.label}</p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {items.map((item) => (
          <li key={item.id} className="inline-flex items-center gap-2 rounded-full border border-border bg-card py-1 pr-3 pl-1 text-xs font-medium text-strong">
            <IntegrationMark id={item.id} size="sm" className="rounded-full" />
            {item.name.replace(/ \(formerly OpenPhone\)/, "")}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Older links to removed sections land on the nearest one instead of the top of the page. */
function LegacyAnchor({ id }: { id: string }) {
  return <span id={id} aria-hidden className="block scroll-mt-24" />;
}

export function LandingPage({ trustSection, holiday }: { trustSection?: ReactNode; /** The holiday offer while it runs (src/lib/founding/view.ts holidayFrom). */ holiday?: { trialDays: number; endsAt: number; placesLeft: number } | null }) {
  return (
    <>
      {/* 1. Hero */}
      <section className={cn(marketingPageGutter, "relative overflow-x-clip pb-16 pt-12 sm:pb-24 sm:pt-16")}>
        <HeroBackdrop />
        <div className={cn(marketingShell, "relative grid items-start gap-10 lg:grid-cols-[1.05fr_0.95fr]")}>
          <div>
            <HeroBadge />
            <h1 className={cn(marketingDisplayTitle, "mt-5")}>{HERO.headline}</h1>
            <p className={cn(marketingSubhead, "mt-6 max-w-xl")}>{HERO.supporting}</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-start">
              <div className="flex flex-col gap-1.5">
                <EarlyAccessLink position="hero">{HERO.primaryCta}</EarlyAccessLink>
                <p className="text-center text-xs text-muted-foreground sm:text-left">{HERO.primaryNote}</p>
              </div>
              <Button variant="outline" size="xl" className={outlineCta} render={<a href={`#${DEMO.id}`} data-cta-position="hero-demo" />}>
                {HERO.secondaryCta}
              </Button>
            </div>
            <p className="mt-6 max-w-xl text-sm leading-relaxed font-medium text-strong">{HERO.trust}</p>
            <UsedBy />
            <WorksWith />
          </div>
          <div className="relative isolate">
            <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-6 bottom-0 -z-10 sm:-inset-x-6 rounded-[40px] bg-[radial-gradient(60%_55%_at_60%_35%,rgba(104,56,239,0.14),transparent_70%)] blur-2xl" />
            <HomeScreen />
          </div>
        </div>
      </section>

      {/* 2. Demo */}
      <Section id={DEMO.id} eyebrow={DEMO.eyebrow} headline={DEMO.headline} lead={DEMO.lead}>
        <LegacyAnchor id="problem" />
        <ScenarioDemo />
      </Section>

      {/* 3. Departments */}
      <Section id={DEPARTMENTS_SECTION.id} eyebrow={DEPARTMENTS_SECTION.eyebrow} headline={DEPARTMENTS_SECTION.headline} lead={DEPARTMENTS_SECTION.lead}>
        <Departments />
      </Section>

      {/* 4. Coordination */}
      <Section id={COORDINATION.id} eyebrow={COORDINATION.eyebrow} headline={COORDINATION.headline} lead={COORDINATION.lead}>
        <CoordinationMap />
      </Section>

      {/* 5. Control */}
      <Section id={CONTROL.id} eyebrow={CONTROL.eyebrow} headline={CONTROL.headline} lead={CONTROL.lead}>
        <LegacyAnchor id="philosophy" />
        <PermissionExamples />
        <div className="mt-6 grid items-start gap-4 lg:grid-cols-[1.15fr_0.85fr]">
          <AutonomyDial />
          <OwnerDecision />
        </div>
        <div className="mt-10">
          <ControlWays />
        </div>
        <p className="mt-10 max-w-3xl border-l-2 border-[#6838ef] pl-5 font-heading text-xl leading-snug tracking-tight text-strong sm:text-2xl">{CONTROL.principle}</p>
      </Section>

      {/* 6. Platform */}
      <Section id={PLATFORM.id} eyebrow={PLATFORM.eyebrow} headline={PLATFORM.headline} lead={PLATFORM.lead}>
        <PlatformExplorer />
      </Section>

      {/* 7. Integrations, setup and migration */}
      <Section id={INTEGRATIONS.id} eyebrow={INTEGRATIONS.eyebrow} headline={INTEGRATIONS.headline} lead={INTEGRATIONS.lead}>
        <IntegrationExplorer />
      </Section>
      <Section id={SETUP.id} eyebrow={SETUP.eyebrow} headline={SETUP.headline} lead={SETUP.lead}>
        <SetupSection />
      </Section>

      {/* 8. Pricing */}
      <Section id={PRICING.id} eyebrow={PRICING.eyebrow} headline={PRICING.headline} lead={PRICING.lead}>
        <div className="grid gap-8">
          {holiday ? (
            <HolidayOffer
              holiday={holiday}
              signupHref={TRIAL_SIGNUP_PATH}
              page="site"
              talk={
                <Link href={BOOK_CALL_PATH} data-cta-position="holiday-talk" className="font-medium text-[#5126c7] underline-offset-4 hover:underline">
                  {holidayCopy(holiday.trialDays, holiday.endsAt).talk}
                </Link>
              }
            />
          ) : null}
          <PricingPlans holiday={holiday} />
        </div>
      </Section>

      {/* 9. Trust, questions, final call to action */}
      {trustSection}

      <Section id={FAQ.id} eyebrow={FAQ.eyebrow} headline={FAQ.headline}>
        <div className="max-w-3xl">
          <OwnerQuestions />
        </div>
      </Section>

      {/* The page's one dark section: Deep Plum, with the brand button unchanged. */}
      <section id={FINAL_CTA.id} className={cn(marketingPageGutter, "relative isolate scroll-mt-24 overflow-hidden bg-[#211a35] py-20 sm:py-28")}>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-40 -z-10 mx-auto h-[420px] max-w-4xl rounded-full bg-[radial-gradient(closest-side,rgba(104,56,239,0.45),transparent)] blur-2xl" />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle,rgba(255,255,255,0.07)_1px,transparent_1.2px)] bg-[length:22px_22px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_0%,black_30%,transparent_80%)]"
        />
        <BlurFade inView offset={12} blur="2px" duration={0.55} className={cn(marketingShell, "max-w-3xl text-center")}>
          <h2 className={cn(marketingSectionTitle, "mx-auto text-white")}>{FINAL_CTA.headline}</h2>
          <div className="mt-5 space-y-3">
            {FINAL_CTA.paragraphs.map((paragraph) => (
              <p key={paragraph} className="mx-auto max-w-2xl text-[15px] leading-relaxed text-[#cfc8e3] sm:text-base">
                {paragraph}
              </p>
            ))}
          </div>
          <div className="mt-9 flex flex-col items-center gap-3">
            <EarlyAccessLink position="final">{FINAL_CTA.cta}</EarlyAccessLink>
            <p className="text-sm text-[#a99fc6]">{FINAL_CTA.note}</p>
          </div>
        </BlurFade>
      </section>
    </>
  );
}
