import { CheckCircle2, ChevronRight, Hourglass, SirenIcon, type LucideIcon } from "@/components/icons";
import { AgentAvatar } from "@/components/app/agent";
import { ago } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import type { Link, Statement } from "../../../../convex/overview";

const CERTAINTY: Record<Statement["certainty"], { icon: LucideIcon; tone: string; label: string }> = {
  confirmed: { icon: CheckCircle2, tone: "text-success", label: "Confirmed" },
  pending: { icon: Hourglass, tone: "text-info", label: "Waiting on a response" },
  attention: { icon: SirenIcon, tone: "text-warning", label: "Needs attention" },
};

/**
 * The short operational briefing. Each statement is built from the record and opens it, and the mark in
 * front says whether it is confirmed, waiting on someone's answer, or needs a person.
 */
export function Briefing({
  now,
  timezone,
  lastChangeAt,
  statements,
  onOpen,
}: {
  now: number;
  timezone: string;
  lastChangeAt: number | null;
  statements: Statement[];
  onOpen: (link: Link) => void;
}) {
  return (
    <section aria-labelledby="briefing-title" className="rounded-2xl border border-(--panel-border) bg-card p-4 shadow-(--panel-shadow) sm:p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="briefing-title" className="font-heading text-xl tracking-tight text-strong">Daily briefing</h2>
        {lastChangeAt !== null && <p className="text-xs text-muted-foreground">Last change {ago(lastChangeAt, now, timezone)}</p>}
      </header>
      <ul className="relative mt-4 grid gap-1.5">
        {statements.map((statement, index) => {
          const look = CERTAINTY[statement.certainty];
          const Icon = look.icon;
          const body = (
            <>
              <Icon className={cn("mt-0.5 size-4 shrink-0", look.tone)} aria-label={look.label} />
              <span className="min-w-0 flex-1 text-[15px] leading-relaxed text-strong">
                {statement.text}
                {statement.handling ? (
                  <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <AgentAvatar agent={statement.handling.agent} size="xs" />
                    {statement.handling.text}
                  </span>
                ) : null}
              </span>
              {statement.link ? <ChevronRight className="mt-1 size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" aria-hidden /> : null}
            </>
          );
          const link = statement.link;
          return (
            <li key={index}>
              {link ? (
                <button type="button" onClick={() => onOpen(link)} className="group -mx-2 flex w-[calc(100%+1rem)] items-start gap-2.5 rounded-lg px-2 py-1 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500">
                  {body}
                </button>
              ) : (
                <div className="flex items-start gap-2.5 py-1">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
