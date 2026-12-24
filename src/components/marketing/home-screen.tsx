/**
 * The hero picture: one job changing hands, result first. A cleaner calls out, Dispatch offers the visit, a
 * replacement accepts, and the customer's time stays the same. It is drawn on the server and never moves, so it
 * reads with motion off and without JavaScript, and it chooses nothing on the visitor's behalf. The walkthrough
 * below opens on the same visit. Every name is made up.
 */
import { CheckCircle2 } from "@/components/icons";
import { Face, Person } from "@/components/marketing/showcase";
import { agentName } from "@/lib/marketing/agents";
import type { AgentId } from "@/lib/marketing/catalog";
import { HERO_JOB } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

type Step = (typeof HERO_JOB.steps)[number];

function StepMark({ step }: { step: Step }) {
  if ("agent" in step) return <Face agent={step.agent as AgentId} />;
  if ("who" in step) return <Person name={step.who} />;
  return (
    <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-700">
      <CheckCircle2 className="size-4" />
    </span>
  );
}

export function HeroJob({ className }: { className?: string }) {
  return (
    <figure className={cn("overflow-hidden rounded-[22px] bg-white text-left shadow-[0_30px_70px_-42px_rgba(81,38,199,0.55)] ring-1 ring-[#100D1C]/[0.07]", className)} aria-labelledby="hero-job-title">
      {/* The result, before any of the proof. */}
      <div className="border-b border-line-subtle px-5 pt-4 pb-5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="size-3.5" aria-hidden />
            {HERO_JOB.status}
          </span>
          <span className="rounded-md border border-border px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.1em] text-muted-foreground uppercase">{HERO_JOB.label}</span>
        </div>
        <p id="hero-job-title" className="mt-3 font-heading text-[1.45rem] leading-tight tracking-[-0.02em] text-[#100D1C] sm:text-[1.7rem]">
          {HERO_JOB.title}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {HERO_JOB.visit} · {HERO_JOB.service}
        </p>
      </div>
      {/* How it got there: who did what, one row each. */}
      <ol className="divide-y divide-[#EEEAF7]">
        {HERO_JOB.steps.map((step) => (
          <li key={step.id} className="flex items-start gap-3 px-5 py-3 sm:px-6">
            <StepMark step={step} />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-[#100D1C]">
                {step.text}
                <span className="text-xs font-medium text-muted-foreground">{"agent" in step ? agentName(step.agent as AgentId) : "role" in step ? step.role : "Customer"}</span>
              </p>
              <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{step.detail}</p>
            </div>
          </li>
        ))}
      </ol>
      <figcaption className="border-t border-line-subtle bg-[#FBFAFE] px-5 py-3 text-[13px] leading-snug text-[#4d4862] sm:px-6">{HERO_JOB.fallback}</figcaption>
    </figure>
  );
}
