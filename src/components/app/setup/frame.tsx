"use client";

/** What the two guided setups share: the company's (flow.tsx) and Recruiter's own (../recruiter/onboarding.tsx). */
import { ChevronDown } from "@/components/icons";
import { cn } from "@/lib/utils";

/** Where setup is, as one line with a stop for each stage. The stage's name is said, not shown: the question is the page. */
export function SetupLine({ steps, index }: { steps: readonly { label: string }[]; index: number }) {
  return (
    <div role="progressbar" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={index + 1} aria-label={`Setup: step ${index + 1} of ${steps.length}, ${steps[index]?.label ?? ""}`} className="flex w-36 items-center sm:w-64">
      {steps.map((stage, at) => (
        <span key={stage.label} className={cn("flex items-center", at > 0 && "flex-1")} aria-hidden>
          {at > 0 ? <span className={cn("h-1 flex-1 transition-colors duration-300 motion-reduce:transition-none", at <= index ? "bg-brand-500" : "bg-border")} /> : null}
          <span className={cn("rounded-full border-[3px] transition-all duration-300 motion-reduce:transition-none", at < index ? "size-3 border-brand-500 bg-brand-500" : at === index ? "size-4 border-brand-500 bg-card" : "size-3 border-border bg-card")} />
        </span>
      ))}
    </div>
  );
}

/** Something that can wait, one press away. */
export function More({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <details className="group mx-auto w-full max-w-3xl rounded-2xl border border-border bg-card">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-2 rounded-2xl px-4 text-[15px] font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500 sm:px-5">
        {title}
        {note ? <span className="shrink-0 rounded-full bg-warning/12 px-2.5 py-0.5 text-xs whitespace-nowrap font-semibold text-warning-foreground">{note}</span> : null}
        <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="grid gap-4 border-t border-border p-4 sm:p-5">{children}</div>
    </details>
  );
}
