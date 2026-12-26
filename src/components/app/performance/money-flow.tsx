"use client";

/**
 * The period's quotes as one band that narrows: what was quoted, what customers said yes to, what has been paid. Its
 * height is the money, so the narrowing is the money that didn't follow, and under it is the part that still can: the
 * quotes nobody has answered. With no quotes in the period it is the band's outline, and says so. The same three figures
 * are read out as text.
 */
import { useQuery } from "convex/react";
import Link from "next/link";

import { THREAD } from "@/components/art/threads";
import { AgentAvatar } from "@/components/app/agent";
import { ArrowRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { linkTo } from "@/lib/app/navigation-helpers";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { ScopeArgs } from "./views";

export type QuoteFlow = NonNullable<FunctionReturnType<typeof api.performance.quoteFlow>>;

const dollars = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
const COLOURS = ["#c9b8ff", "#9a78ff", "#6838ef"] as const;
const H = 170;
/** The same shape with no money in it. */
const EMPTY = "M0 16H220C300 16 300 46 380 46H600C680 46 680 66 760 66H1000M0 166H220C300 166 300 136 380 136H600C680 136 680 116 760 116H1000";

export function MoneyBand({ flow }: { flow: QuoteFlow }) {
  const steps = [
    { key: "quoted", label: "Quoted", ...flow.quoted },
    { key: "booked", label: "Said yes", ...flow.booked },
    { key: "paid", label: "Paid", ...flow.paid },
  ];
  // A sliver still shows for a small amount; nothing at all is a line, not a band.
  const height = (cents: number) => (cents === 0 ? 2 : Math.max(10, (cents / flow.quoted.cents) * H));
  const mid = H / 2 + 6;
  const x = [0, 380, 760, 1000];
  const curve = (from: number, to: number, a: number, b: number) => `C${(a + b) / 2} ${from} ${(a + b) / 2} ${to} ${b} ${to}`;
  const top = steps.map((step) => mid - height(step.cents) / 2);
  const bottom = steps.map((step) => mid + height(step.cents) / 2);
  const d = `M0 ${top[0]}H${x[1] - 160}${curve(top[0], top[1], x[1] - 160, x[1])}H${x[2] - 160}${curve(top[1], top[2], x[2] - 160, x[2])}H1000V${bottom[2]}H${x[2]}${curve(bottom[2], bottom[1], x[2], x[2] - 160)}H${x[1]}${curve(bottom[1], bottom[0], x[1], x[1] - 160)}H0Z`;
  const sales = linkTo("sales.quotes-proposals");
  return (
    <section aria-labelledby="money-flow" className="grid gap-4 overflow-hidden rounded-3xl border border-line bg-card p-4 shadow-(--elevation-xs) sm:p-6">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="money-flow" className="font-heading text-xl font-semibold tracking-tight text-strong">
          Where the quotes went
        </h2>
        <p className="type-meta text-muted-foreground">Quotes sent {flow.period.label}</p>
      </header>
      <dl className="grid grid-cols-3 gap-2">
        {steps.map((step, i) => (
          <div key={step.key} className={i === 2 ? "text-right" : i === 1 ? "text-center" : ""}>
            <dt className="text-sm text-muted-foreground">{step.label}</dt>
            <dd className="font-heading text-2xl leading-tight font-semibold tracking-tight text-strong tabular-nums sm:text-[2.1rem]">{dollars(step.cents)}</dd>
            <dd className="text-xs text-muted-foreground tabular-nums">
              {step.count} {step.count === 1 ? "quote" : "quotes"}
            </dd>
          </div>
        ))}
      </dl>
      <svg viewBox={`0 0 1000 ${H + 12}`} preserveAspectRatio="none" aria-hidden focusable="false" className="h-28 w-[calc(100%+2rem)] -translate-x-4 sm:h-44 sm:w-[calc(100%+3rem)] sm:-translate-x-6">
        <defs>
          <linearGradient id="money-band" x1="0" x2="1">
            <stop offset=".2" stopColor={COLOURS[0]} />
            <stop offset=".5" stopColor={COLOURS[1]} />
            <stop offset=".85" stopColor={COLOURS[2]} />
          </linearGradient>
        </defs>
        {flow.quoted.count ? <path d={d} fill="url(#money-band)" /> : <path d={EMPTY} fill="none" stroke={COLOURS[1]} strokeWidth="2.5" strokeDasharray="0.5 9" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
      </svg>
      {flow.quoted.count ? null : <p className="text-sm text-muted-foreground">No quotes went out in this period. When Sales or your team sends one, it shows here.</p>}
      {flow.waiting.count ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <span className="inline-flex rounded-full" style={{ boxShadow: `0 0 0 3px ${THREAD.sales}` }}>
            <AgentAvatar agent="sales" size="md" />
          </span>
          <p className="min-w-0 flex-1 basis-52">
            <span className="block font-semibold text-strong">{dollars(flow.waiting.cents)} is still waiting on a yes.</span>
            <span className="block text-sm text-muted-foreground">
              {flow.waiting.count} open {flow.waiting.count === 1 ? "quote" : "quotes"}
            </span>
          </p>
          {sales ? (
            <Button variant="primary" className="min-h-11 max-sm:w-full" render={<Link href={sales} />}>
              See them
              <ArrowRight aria-hidden />
            </Button>
          ) : null}
        </div>
      ) : null}
      {flow.complete ? null : <p className="text-xs text-muted-foreground">Too many quotes to read at once, so this covers part of the period.</p>}
    </section>
  );
}

export function MoneyFlow({ companyId, args }: { companyId: Id<"companies">; args: ScopeArgs }) {
  const flow = useQuery(api.performance.quoteFlow, { companyId, ...args });
  return flow ? <MoneyBand flow={flow} /> : null;
}
