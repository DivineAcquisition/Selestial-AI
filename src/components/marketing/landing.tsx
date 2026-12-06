import dynamic from "next/dynamic";
import type { ReactNode } from "react";

import { AutonomyDial } from "@/components/marketing/autonomy-dial";
import { EarlyAccessLink, outlineCta } from "@/components/marketing/chrome";
import { ControlWays, PermissionExamples } from "@/components/marketing/control";
import { HomeScreen } from "@/components/marketing/home-screen";
import { OwnerDecision } from "@/components/marketing/owner-decision";
import { OwnerQuestions, PricingPlans, SetupSection } from "@/components/marketing/sections";
import { BlurFade } from "@/components/ui/blur-fade";
import { Button } from "@/components/ui/button";
import { CONTROL, COORDINATION, DEMO, DEPARTMENTS_SECTION, FAQ, FINAL_CTA, HERO, INTEGRATIONS, PLATFORM, PRICING, SETUP } from "@/lib/marketing/content";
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

/** Older links to removed sections land on the nearest one instead of the top of the page. */
function LegacyAnchor({ id }: { id: string }) {
  return <span id={id} aria-hidden className="block scroll-mt-24" />;
}

export function LandingPage({ trustSection }: { trustSection?: ReactNode }) {
  return (
    <>
      {/* 1. Hero */}
      <section className={cn(marketingPageGutter, "relative pb-16 pt-14 sm:pb-24 sm:pt-20")}>
        <div className={cn(marketingShell, "grid items-start gap-10 lg:grid-cols-[1.05fr_0.95fr]")}>
          <div>
            <p className={cn(sectionLabel, "mb-4")}>{HERO.eyebrow}</p>
            <h1 className={marketingDisplayTitle}>{HERO.headline}</h1>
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
          </div>
          <HomeScreen />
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
        <PricingPlans />
      </Section>

      {/* 9. Trust, questions, final call to action */}
      {trustSection}

      <Section id={FAQ.id} eyebrow={FAQ.eyebrow} headline={FAQ.headline}>
        <div className="max-w-3xl">
          <OwnerQuestions />
        </div>
      </Section>

      <section id={FINAL_CTA.id} className={sectionFrame}>
        <BlurFade inView offset={12} blur="2px" duration={0.55} className={marketingShell}>
          <div className="mx-auto max-w-3xl rounded-[24px] border border-[#6838ef]/25 bg-gradient-to-br from-[#eee8ff] via-[#f6f3ff] to-card p-6 sm:p-10">
            <h2 className={marketingSectionTitle}>{FINAL_CTA.headline}</h2>
            <div className="mt-4 space-y-3">
              {FINAL_CTA.paragraphs.map((paragraph) => (
                <p key={paragraph} className={marketingLead}>
                  {paragraph}
                </p>
              ))}
            </div>
            <div className="mt-8 flex flex-col gap-3 border-t border-[#6838ef]/15 pt-8 sm:flex-row sm:items-center">
              <EarlyAccessLink position="final">{FINAL_CTA.cta}</EarlyAccessLink>
              <p className="text-sm text-muted-foreground">{FINAL_CTA.note}</p>
            </div>
          </div>
        </BlurFade>
      </section>
    </>
  );
}
