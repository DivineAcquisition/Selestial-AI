import Image from "next/image";
import Link from "next/link";

import { HolidayOffer } from "@/components/holiday/offer";
import { ArrowRight, Check, CheckCircle2, Sparkles } from "@/components/icons";
import { AgentMark, AgentName } from "@/components/marketing/agent-mark";
import { panelLabel } from "@/components/marketing/agentic";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";
import { holidayCopy, TRIAL_SIGNUP_PATH } from "@/lib/holiday/content";
import { BOOK_CALL_PATH, EXAMPLE_RECORDS, FAQ, OPERATE_SIGNUP_PATH, PRICING, SETUP } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

/** "How does Selestial get ready for my business?": the five setup stages, a small preview, and what is scoped apart. */
export function SetupSection() {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
      <ol className="grid gap-2">
        {SETUP.steps.map((step, index) => (
          <li key={step.stage} className="flex gap-4 rounded-2xl border border-border bg-card p-4">
            <span className="grid size-8 shrink-0 place-items-center rounded-full border border-[#6838ef]/30 bg-card text-sm font-semibold text-[#5126c7] tabular-nums" aria-hidden>
              {index + 1}
            </span>
            <span className="min-w-0">
              <span className="block font-heading text-base tracking-tight text-strong">{step.title}</span>
              <span className="mt-0.5 block text-sm leading-relaxed text-muted-foreground">{step.body}</span>
            </span>
          </li>
        ))}
      </ol>
      <div className="grid content-start gap-4">
        <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <p className={panelLabel}>{SETUP.preview.title}</p>
            <Badge variant="outline" size="sm">
              {EXAMPLE_RECORDS}
            </Badge>
          </div>
          <ul className="mt-3 grid gap-1.5">
            {SETUP.preview.rows.map((row) => (
              <li key={row.label} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2">
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-strong">{row.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{row.value}</span>
                </span>
                <Badge variant={row.state === "Confirmed" ? "success" : "info"} size="sm">
                  {row.state}
                </Badge>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">Drafts wait for your approval. Anything you change here is what every agent reads.</p>
        </div>
        <div className="rounded-2xl border border-border bg-background p-4 sm:p-5">
          <p className="text-sm font-semibold text-strong">{SETUP.scoped.title}</p>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{SETUP.scoped.body}</p>
        </div>
      </div>
    </div>
  );
}

/** The plan on sale: who works for you, the price and its terms, what else comes with it, and the questions people ask. */
export function PricingPlans({ holiday }: { holiday?: { trialDays: number; endsAt: number; placesLeft: number } | null } = {}) {
  // The trial replaces the regular Operate card. Both lead to the same checkout.
  if (holiday) {
    return (
      <div className="grid gap-8">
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
        <div className="grid gap-1.5 text-sm text-muted-foreground">
          <p>{PRICING.allowanceNote}</p>
          <p>{PRICING.usageNote}</p>
          <p>{PRICING.services}</p>
        </div>
        <Questions items={PRICING.faqs} />
      </div>
    );
  }
  return (
    <div className="grid gap-8">
      {PRICING.plans.map((plan) => (
        <article key={plan.id} aria-labelledby={`plan-${plan.id}`} className="overflow-hidden rounded-[24px] border border-[#6838ef]/25 bg-card shadow-[0_30px_80px_-48px_rgba(104,56,239,0.55)]">
          <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div className="flex flex-col gap-5 border-b border-border bg-[#f8f9fc] p-6 sm:p-8 lg:border-r lg:border-b-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-card px-2.5 py-1 text-xs font-semibold tracking-[0.12em] text-[#5126c7] uppercase ring-1 ring-[#6838ef]/25">
                  <Sparkles aria-hidden className="size-3.5" />
                  {plan.tagline}
                </span>
                <span className="inline-flex items-center rounded-full bg-card px-2.5 py-1 text-xs font-medium text-strong ring-1 ring-border">{plan.offer.note}</span>
              </div>

              <div>
                <div className="flex items-center">
                  {[...plan.agents.map((agent) => agent.id), plan.bonus.id].map((id, index) => (
                    <span key={id} className={cn("relative flex rounded-full bg-card p-[2px] ring-2", id === plan.bonus.id ? "ring-[#6838ef]" : "ring-[#cfc2ff]", index > 0 && "-ml-2.5")} style={{ zIndex: 10 - index }}>
                      <AgentMark id={id} size="md" />
                    </span>
                  ))}
                </div>
                <p className="mt-3 text-sm text-muted-foreground">
                  <span className="font-medium text-strong">{plan.agents.length} agents included</span>, plus {plan.bonus.name} for early users.
                </p>
              </div>

              <div>
                <h3 id={`plan-${plan.id}`} className="font-heading text-3xl tracking-tight text-strong">
                  {plan.name}
                </h3>
                <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{plan.summary}</p>
              </div>

              <div>
                <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-strong">
                  <span className="text-2xl text-muted-foreground line-through decoration-2 decoration-[#6838ef]/70">
                    <span className="sr-only">Regular price </span>
                    {plan.price}
                  </span>
                  <span className="font-heading text-6xl tracking-tight">{plan.offer.price}</span>
                  <span className="text-base text-muted-foreground">{plan.offer.period}</span>
                </p>
                <p className="mt-1 text-[15px] font-medium text-strong">
                  {plan.offer.price}
                  {plan.offer.period} {plan.offer.terms}.
                </p>
                <p className="mt-1 text-sm text-muted-foreground">{PRICING.cancel}</p>
              </div>

              <div className="mt-auto grid gap-2 pt-1">
                <Link href={OPERATE_SIGNUP_PATH} data-cta-position="pricing-signup" className={cn(buttonVariants({ variant: "gradient", size: "lg" }), "w-full justify-center")}>
                  Sign up for {plan.offer.price}
                  {plan.offer.period}
                  <ArrowRight aria-hidden className="size-4" />
                </Link>
                <Link href={BOOK_CALL_PATH} data-cta-position="pricing" className="rounded text-center text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
                  Not sure which setup fits? Book a call first
                </Link>
                <p className="text-center text-xs text-muted-foreground">No trial, no setup fee.</p>
              </div>
            </div>

            <div className="flex flex-col gap-6 p-6 sm:p-8">
              <div>
                <p className={panelLabel}>Included agents</p>
                <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                  {plan.agents.map((agent) => (
                    <li key={agent.id} className="flex gap-3 rounded-xl border border-border bg-background/60 p-3">
                      <AgentMark id={agent.id} size="md" />
                      <div className="min-w-0">
                        <AgentName id={agent.id} className="text-[15px]" />
                        <p className="mt-0.5 line-clamp-3 text-sm leading-snug text-muted-foreground">{agent.does}</p>
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex gap-3 rounded-xl border border-[#6838ef]/35 bg-card p-3">
                  <Image src={`/agents/${plan.bonus.id}.webp`} alt="" width={72} height={72} className="size-9 shrink-0 rounded-full ring-1 ring-[#6838ef]/40" />
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-medium text-strong">{plan.bonus.name}</span>
                      <span className="rounded-full bg-[#6838ef] px-2 py-px text-[10px] font-semibold tracking-wide text-white uppercase">{plan.bonus.title}</span>
                    </p>
                    <p className="mt-0.5 text-sm leading-snug text-muted-foreground">{plan.bonus.does}</p>
                  </div>
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold tracking-[0.14em] text-muted-foreground uppercase">Also included</p>
                <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                  {plan.platform.map((line) => (
                    <li key={line} className="flex gap-2.5 text-sm text-strong">
                      <span aria-hidden className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-[#6838ef]/25 text-[#5126c7]">
                        <Check className="size-3.5" />
                      </span>
                      {line}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="grid gap-1.5 border-t border-border pt-4 text-sm text-muted-foreground">
                <p>{PRICING.allowanceNote}</p>
                <p>{PRICING.usageNote}</p>
                <p>
                  {PRICING.services} Not yet available: {plan.later.join(" ")}
                </p>
              </div>
            </div>
          </div>
        </article>
      ))}
      <Questions items={PRICING.faqs} />
    </div>
  );
}

/** Questions and answers as native disclosures: keyboard and screen-reader friendly, and readable without JavaScript. */
export function Questions({ items }: { items: readonly { q: string; a: string }[] }) {
  return (
    <div className="grid gap-2">
      {items.map((faq) => (
        <details key={faq.q} className="group rounded-xl border border-border bg-card px-5 py-4 open:bg-card">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded text-[15px] font-medium text-strong focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6838ef] [&::-webkit-details-marker]:hidden">
            {faq.q}
            <span aria-hidden className="text-lg leading-none text-muted-foreground transition-transform group-open:rotate-45 motion-reduce:transition-none">
              +
            </span>
          </summary>
          <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{faq.a}</p>
        </details>
      ))}
    </div>
  );
}

export function OwnerQuestions() {
  return <Questions items={FAQ.items} />;
}

export function Proofline({ children }: { children: string }) {
  return (
    <p className="flex items-start gap-2 text-sm text-strong">
      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#5126c7]" aria-hidden />
      {children}
    </p>
  );
}
