import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

import { AgentCard } from "@/components/app/billing/agent-card";
import { AURA_DARK, Star } from "@/components/app/billing/paywall-art";
import { IntegrationMark } from "@/components/app/integration-mark";
import { ArrowRight } from "@/components/icons";
import { AutonomyDial } from "@/components/marketing/autonomy-dial";
import { EarlyAccessLink, outlineCta } from "@/components/marketing/chrome";
import { ControlWays, PermissionExamples } from "@/components/marketing/control";
import { HomeScreen } from "@/components/marketing/home-screen";
import { OwnerDecision } from "@/components/marketing/owner-decision";
import { OwnerQuestions, SetupSection } from "@/components/marketing/sections";
import { PricingExperience } from "@/components/pricing/pricing";
import type { PricingView } from "@/lib/pricing/view";
import { BlurFade } from "@/components/ui/blur-fade";
import { Button } from "@/components/ui/button";
import { INTEGRATIONS as CATALOG } from "@/lib/app/integrations";
import { AGENT_CARDS, CONTROL, COORDINATION, DEMO, DEPARTMENTS_SECTION, FAQ, FINAL_CTA, HERO, INTEGRATIONS, PLATFORM, PRICING, SETUP } from "@/lib/marketing/content";
import { marketingDisplayTitle, marketingLead, marketingPageGutter, marketingSectionTitle, marketingShell, marketingSubhead } from "@/lib/marketing/ui";
import { agentDisplayName } from "@/lib/marketing/catalog";
import { sectionLabel } from "@/lib/ui";
import { cn } from "@/lib/utils";

/*
 * The interactive pieces below the fold are split into their own chunks. They still render on the server, so the
 * page reads without JavaScript and each one's space is taken before its script arrives (nothing shifts).
 */
const InsideSelestial = dynamic(() => import("@/components/marketing/showcase").then((mod) => mod.InsideSelestial));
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

/** Keep a short answer visible, with the full walkthrough one tap away. */
function OwnerGuide({ topic, children }: { topic: { id: string; headline: string; lead: string }; children: ReactNode }) {
  return (
    <details id={topic.id} className="group/guide scroll-mt-24 border-b border-border">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-sm py-6 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6838ef] [&::-webkit-details-marker]:hidden">
        <span>
          <span className="block font-heading text-xl tracking-tight text-strong">{topic.headline}</span>
          <span className="mt-1 block max-w-3xl text-sm leading-relaxed text-muted-foreground">{topic.lead}</span>
        </span>
        <span aria-hidden className="shrink-0 text-2xl text-[#6838ef] group-open/guide:rotate-45">+</span>
      </summary>
      <div className="pb-8">{children}</div>
    </details>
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

/** The violet gradient the ads give the last part of a headline. */
const accentText = "bg-[linear-gradient(95deg,#9C7DFF,#6A43F0_45%,#3E2A9E)] bg-clip-text text-transparent";

/** The agents as the "How the agents actually work" ads show them: one card each, linking to the agent's page. */
function AgentCards() {
  return (
    <section id={AGENT_CARDS.id} className={sectionFrame}>
      <BlurFade inView offset={12} blur="2px" duration={0.55} className={marketingShell}>
        <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-[0.14em] text-[#5E5872] uppercase">
          <span aria-hidden className="size-2.5 rounded-[3px] bg-gradient-to-br from-[#9C7DFF] to-[#3E2A9E]" />
          {AGENT_CARDS.eyebrow}
        </p>
        <h2 className={cn(marketingSectionTitle, "mt-4")}>
          {AGENT_CARDS.headline.strong} <span className={accentText}>{AGENT_CARDS.headline.accent}</span>
        </h2>
        <p className={cn(marketingLead, "mt-4")}>{AGENT_CARDS.lead}</p>
        <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {AGENT_CARDS.agents.map((agent) => (
            <li key={agent} className="flex">
              <AgentCard
                agent={agent}
                name={agentDisplayName(agent)}
                className="w-full bg-white"
                footer={
                  <Link
                    href={`/agents/${agent}`}
                    data-cta-position={`agent-card-${agent}`}
                    className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-[#7B57FA]/20 bg-white text-sm font-semibold text-strong transition-colors hover:border-[#7B57FA]/45 hover:bg-[#FAF8FF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]"
                  >
                    Meet {agentDisplayName(agent)}
                    <ArrowRight aria-hidden className="size-4" />
                  </Link>
                }
              />
            </li>
          ))}
        </ul>
      </BlurFade>
    </section>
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

export function LandingPage({ trustSection, pricing }: { trustSection?: ReactNode; /** The plans as the backend opens them, and the offers in force (src/lib/pricing/load.ts). */ pricing: PricingView }) {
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

      {/* 2b. The agents, one card each, as the ads show them */}
      <AgentCards />

      {/* 2c. Inside the product: setup, the weekly summary, Sales and Dispatch, as the ads draw them */}
      <InsideSelestial />

      <section className={sectionFrame} aria-labelledby="owner-guide-title">
        <div className={marketingShell}>
          <h2 id="owner-guide-title" className={cn(marketingSectionTitle, "mb-6")}>How Selestial fits your business</h2>
          <OwnerGuide topic={DEPARTMENTS_SECTION}>
            <Departments />
          </OwnerGuide>
          <OwnerGuide topic={COORDINATION}>
            <CoordinationMap />
          </OwnerGuide>
          <LegacyAnchor id="philosophy" />
          <OwnerGuide topic={CONTROL}>
            <PermissionExamples />
            <div className="mt-6 grid items-start gap-4 lg:grid-cols-[1.15fr_0.85fr]">
              <AutonomyDial />
              <OwnerDecision />
            </div>
            <div className="mt-10">
              <ControlWays />
            </div>
            <p className="mt-10 max-w-3xl border-l-2 border-[#6838ef] pl-5 font-heading text-xl leading-snug tracking-tight text-strong sm:text-2xl">{CONTROL.principle}</p>
          </OwnerGuide>
          <OwnerGuide topic={PLATFORM}>
            <PlatformExplorer />
          </OwnerGuide>
          <OwnerGuide topic={INTEGRATIONS}>
            <IntegrationExplorer />
          </OwnerGuide>
          <OwnerGuide topic={SETUP}>
            <SetupSection />
          </OwnerGuide>
        </div>
      </section>

      {/* 8. Pricing */}
      <Section id={PRICING.id} eyebrow={PRICING.eyebrow} headline={PRICING.headline} lead={PRICING.lead}>
        <PricingExperience view={pricing} compact />
      </Section>

      {/* 9. Trust, questions, final call to action */}
      {trustSection}

      <Section id={FAQ.id} eyebrow={FAQ.eyebrow} headline={FAQ.headline}>
        <div className="max-w-3xl">
          <OwnerQuestions />
        </div>
      </Section>

      {/* The page's one dark section: Deep Plum, with the brand button unchanged. */}
      <section id={FINAL_CTA.id} className={cn(marketingPageGutter, "relative isolate scroll-mt-24 overflow-hidden bg-[#06051A] py-20 sm:py-28")}>
        <div aria-hidden className="pointer-events-none absolute -inset-[15%] -z-10 blur-[40px]" style={{ background: AURA_DARK }} />
        <Star className="top-[18%] left-[12%] size-6 text-white/90 drop-shadow-[0_0_14px_rgba(255,255,255,0.8)]" />
        <Star className="top-[30%] right-[14%] size-9 text-white drop-shadow-[0_0_18px_rgba(255,255,255,0.8)]" />
        <Star className="bottom-[22%] left-[22%] size-2.5 text-white/70" />
        <Star className="right-[26%] bottom-[16%] size-3 text-white/75" />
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
