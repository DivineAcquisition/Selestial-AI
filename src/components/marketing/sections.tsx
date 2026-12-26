import { CheckCircle2 } from "@/components/icons";
import { panelLabel } from "@/components/marketing/agentic";
import { Badge } from "@/components/ui/badge";
import { EXAMPLE_RECORDS, FAQ, SETUP } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

/** "How does Selestial get ready for my business?": the five setup stages, a small preview, and what is scoped apart. */
export function SetupSection() {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
      <ol className="grid gap-2">
        {SETUP.steps.map((step, index) => (
          <li key={step.stage} className="flex gap-4 glass-card rounded-2xl p-4">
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
        <div className="glass-card rounded-2xl p-4 sm:p-5">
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

/** Questions and answers as native disclosures: keyboard and screen-reader friendly, and readable without JavaScript. */
export function Questions({ items, large = false }: { items: readonly { q: string; a: string }[]; /** The homepage's, where they are the section. */ large?: boolean }) {
  return (
    <div className={cn("grid", large ? "gap-3" : "gap-2")}>
      {items.map((faq) => (
        <details key={faq.q} className={cn("group glass-card open:bg-card", large ? "rounded-3xl border-2 px-5 py-4 open:border-[#6838ef] sm:px-7 sm:py-5" : "rounded-xl px-5 py-4")}>
          <summary className={cn("flex cursor-pointer list-none items-center justify-between gap-4 rounded text-strong focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6838ef] [&::-webkit-details-marker]:hidden", large ? "min-h-11 text-[17px] leading-snug font-semibold tracking-[-0.01em] sm:text-xl" : "text-[15px] font-medium")}>
            {faq.q}
            <span aria-hidden className={cn("leading-none transition-transform group-open:rotate-45 motion-reduce:transition-none", large ? "text-3xl font-light text-[#6838ef]" : "text-lg text-muted-foreground")}>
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
