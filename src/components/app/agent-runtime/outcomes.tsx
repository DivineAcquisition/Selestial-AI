"use client";

import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { canManage, useCompany } from "@/components/app/company";
import { AlertTriangle, CheckCircle2, CircleDashed, Hourglass, MinusCircle } from "@/components/icons";
import { cn } from "@/lib/utils";
import { useHighlights } from "@/components/motion/changes";

import { api } from "../../../../convex/_generated/api";
import type { Agent } from "../../../../convex/lib/statuses";

type Row = FunctionReturnType<typeof api.agentOutcomes.recent>[number];

const STATE: Record<Row["state"], { icon: typeof CheckCircle2; className: string; words: string }> = {
  proposed: { icon: CircleDashed, className: "text-muted-foreground", words: "Proposed" },
  authorized: { icon: CircleDashed, className: "text-[#6838ef] dark:text-[#C3B6FE]", words: "Approved" },
  attempted: { icon: Hourglass, className: "text-[#6838ef] dark:text-[#C3B6FE]", words: "In progress" },
  completed: { icon: Hourglass, className: "text-[#6838ef] dark:text-[#C3B6FE]", words: "Done, checking" },
  awaiting_evidence: { icon: Hourglass, className: "text-[#6838ef] dark:text-[#C3B6FE]", words: "Waiting" },
  verified: { icon: CheckCircle2, className: "text-success", words: "Verified" },
  not_achieved: { icon: MinusCircle, className: "text-muted-foreground", words: "Not yet" },
  unverifiable: { icon: CircleDashed, className: "text-muted-foreground", words: "Couldn't check" },
  owner_needed: { icon: AlertTriangle, className: "text-warning-foreground", words: "Needs you" },
};

const when = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/**
 * What the agent's work came to (convex/intelligence/outcomes.ts): each action, and whether what it was for is
 * verified by a record someone else made. Shown only when there is something to show. Owners and Managers.
 */
export function OutcomesCard({ agent, className }: { agent: Agent; className?: string }) {
  const { companyId, role } = useCompany();
  const rows = useQuery(api.agentOutcomes.recent, canManage(role) ? { companyId, agent, limit: 6 } : "skip");
  const list = useHighlights(new Map((rows ?? []).map(row => [row.id, row.id + "/" + row.state])));
  if (!rows || rows.length === 0) return null;
  return (
    <section aria-label="What happened" className={cn("rounded-2xl border border-[#e7e3f5] dark:border-border bg-card p-4 sm:p-5", className)}>
      <h2 className="font-medium text-strong">What happened</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">Each result is checked against your records. A booking after a message is shown as related, not as caused by it.</p>
      <ol ref={list} className="mt-3 grid gap-2.5">
        {rows.map((row) => {
          const state = STATE[row.state];
          const Icon = state.icon;
          return (
            <li key={row.id} data-highlight={row.id + "/" + row.state} className="flex gap-3 text-sm">
              <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", state.className)} />
              <div className="min-w-0 flex-1">
                <p className="text-strong">{row.summary}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  <span className={cn("font-medium", state.className)}>{state.words}</span> · {row.label} · {when(row.updatedAt)}
                  {row.attempts > 1 ? ` · ${row.attempts} tries` : ""}
                  {row.open && row.state !== "owner_needed" ? ` · checking until ${when(row.windowEndsAt)}` : ""}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
