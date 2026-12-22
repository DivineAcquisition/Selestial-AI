import type { ReactNode } from "react";

import { AgentMark } from "@/components/marketing/agent-mark";
import { HOLIDAY_ANCHOR, holidayCopy } from "@/lib/holiday/content";
import { agentDisplayName } from "@/lib/marketing/catalog";
import { PRICING } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

import { TrialLink } from "./trial-link";

export const trialButton =
  "inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] bg-[linear-gradient(135deg,#5126c7_0%,#6838ef_60%,#7d58f5_100%)] px-6 text-[15px] font-semibold text-white shadow-[0_14px_34px_-14px_rgba(81,38,199,0.8)] transition-opacity hover:opacity-95 outline-none focus-visible:ring-2 focus-visible:ring-[#6838ef]/60 focus-visible:ring-offset-2";

function Check() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="mt-1 size-4 shrink-0 text-[#5c2fdb]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

/** The plan on sale, as the main site's pricing card shows it: its agents, the early-user bonus and the workspace. */
const PLAN = PRICING.plans[0];

/**
 * What a company gets on the plan: each included agent with what it does, the early-user bonus agent (the holiday
 * offer is the early-user price, so it comes with it) and the workspace. From the same source as the pricing card
 * (src/lib/marketing/content.ts PRICING, which reads the billing catalog), so the two never differ.
 */
function WhatYouGet({ id }: { id: string }) {
  return (
    <div className="border-t border-border p-6 sm:p-10">
      <h3 id={`${id}-get`} data-headline className="font-heading text-xl tracking-[-0.01em] text-strong sm:text-2xl">
        What you get
      </h3>
      <p className="mt-1 text-sm text-muted-foreground">
        The {PLAN.name} plan: {PLAN.agents.length} AI agents working in one workspace{PLAN.bonus ? `, plus ${PLAN.bonus.name} for early users` : ""}.
      </p>
      <ul aria-labelledby={`${id}-get`} className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {PLAN.agents.map((agent) => (
          <li key={agent.id} className="flex gap-3 rounded-2xl border border-[#ece7fb] bg-white p-4">
            <AgentMark id={agent.id} size="md" />
            <div className="min-w-0">
              <p className="font-medium text-strong">{agentDisplayName(agent.id)}</p>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{agent.does}</p>
            </div>
          </li>
        ))}
        {PLAN.bonus ? (
          <li className="flex gap-3 rounded-2xl border border-[#6838ef]/35 bg-[#f7f3ff] p-4">
            <AgentMark id={PLAN.bonus.id} size="md" />
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-strong">
                {PLAN.bonus.name}
                <span className="rounded-full bg-[#6838ef] px-2 py-px text-[10px] font-semibold tracking-[0.08em] text-white uppercase">{PLAN.bonus.title}</span>
              </p>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{PLAN.bonus.does}</p>
            </div>
          </li>
        ) : null}
      </ul>
      <p className="mt-6 text-[11px] font-semibold tracking-[0.14em] text-[#5126c7] uppercase">Also included</p>
      <ul className="mt-3 grid gap-2.5 sm:grid-cols-2">
        {PLAN.platform.map((item) => (
          <li key={item} className="flex gap-2.5 text-sm leading-relaxed text-strong">
            <Check />
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The holiday offer as one card: what it is, the price after the trial, the terms the purchase itself shows, places
 * left and the end date, with "Start your free trial" (sign-up on the app host) and a way to talk first. Shown only
 * while the server says the offer runs (src/lib/founding/view.ts holidayFrom); the caller decides that.
 */
export function HolidayOffer({
  holiday,
  signupHref,
  page,
  talk,
  id = HOLIDAY_ANCHOR,
  headingLevel = "h2",
  className,
}: {
  holiday: { trialDays: number; endsAt: number; placesLeft: number };
  signupHref: string;
  page: "ai_team" | "founding" | "site";
  /** The "talk first" link, styled by the caller's page (a scroll on /ai-team, the booking page from /founding). */
  talk: ReactNode;
  id?: string;
  headingLevel?: "h2" | "h3";
  className?: string;
}) {
  const copy = holidayCopy(holiday.trialDays, holiday.endsAt);
  const Heading = headingLevel;
  return (
    <section id={id} aria-labelledby={`${id}-title`} data-holiday-offer className={cn("scroll-mt-24 overflow-hidden rounded-3xl border border-[#6838ef]/25 bg-card text-left shadow-[0_40px_90px_-50px_rgba(81,38,199,0.55)]", className)}>
      <div className="grid gap-8 bg-[linear-gradient(135deg,#f4f0ff_0%,#ffffff_62%)] p-6 sm:p-10 lg:grid-cols-[1.25fr_0.75fr] lg:items-end">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full border border-[#e2d9ff] bg-white px-3 py-1 text-[11px] font-semibold tracking-[0.14em] text-[#5126c7] uppercase">
            <span aria-hidden className="size-1.5 rounded-full bg-[#6838ef]" />
            {copy.eyebrow}
          </p>
          <Heading id={`${id}-title`} className="mt-5 max-w-2xl font-heading text-[26px] leading-[1.12] tracking-[-0.02em] text-strong text-balance sm:text-[34px]">
            {copy.headline}
          </Heading>
          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-muted-foreground sm:text-base">{copy.body}</p>
        </div>
        <div className="rounded-2xl border border-[#e7e1fb] bg-white p-5 sm:p-6">
          <p className="flex items-baseline gap-1.5">
            <span className="font-heading text-5xl tracking-[-0.03em] text-strong">{copy.price}</span>
            <span className="text-base text-muted-foreground">{copy.period}</span>
          </p>
          <p className="mt-1 text-sm font-medium text-strong">{copy.duration}</p>
          <p className="mt-1 text-sm text-muted-foreground">{copy.then}</p>
          <TrialLink href={signupHref} page={page} position={`${id}-card`} className={cn(trialButton, "mt-5 w-full")}>
            {copy.cta}
          </TrialLink>
          <p className="mt-3 text-sm font-medium text-[#5126c7] tabular-nums">{copy.placesLeft(holiday.placesLeft)}</p>
          <p className="mt-1 text-xs text-muted-foreground">{copy.ends}</p>
        </div>
      </div>
      <WhatYouGet id={id} />
      <div className="grid gap-6 border-t border-border p-6 sm:p-10 md:grid-cols-[1.3fr_0.7fr]">
        <ul className="grid gap-2.5">
          {copy.points.map((point) => (
            <li key={point} className="flex gap-2.5 text-sm leading-relaxed text-strong">
              <Check />
              {point}
            </li>
          ))}
        </ul>
        <div className="grid content-start gap-3 text-sm leading-relaxed">
          <p className="text-muted-foreground">{copy.who}</p>
          <p className="text-muted-foreground">{copy.fine}</p>
          <div>{talk}</div>
        </div>
      </div>
    </section>
  );
}
