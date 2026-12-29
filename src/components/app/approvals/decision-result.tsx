"use client";

/**
 * What came of a decision, said where the person made it. A decided card leaves the queue at once, so its result, or
 * the reason the server refused it, has to outlive the card. Approving is not the same as done: the words follow what
 * the server answered (convex/approvals.ts decide, `carriedOut`).
 */
import Link from "next/link";

import { CheckCircle2, CircleAlertIcon, Hourglass, X } from "@/components/icons";
import { cn } from "@/lib/utils";

export type DecisionResult = { id: string; title: string; tone: "done" | "pending" | "failed"; words: string };

type CarriedOut = { ok: boolean; detail: string } | null | undefined;

/** The result of approving, from the server's answer: carried out, not carried out, or authorized and still to happen. */
export function approvedResult(decision: { id: string; title: string; agentName: string }, carriedOut: CarriedOut): DecisionResult {
  const { id, title, agentName } = decision;
  if (!carriedOut) return { id, title, tone: "pending", words: `Approved. ${agentName} has the go-ahead; the result shows in Recent activity once it happens.` };
  return carriedOut.ok ? { id, title, tone: "done", words: carriedOut.detail } : { id, title, tone: "failed", words: `Approved, but it was not carried out: ${carriedOut.detail}` };
}

/** The server refused: nothing changed here. "already approved" and the like mean someone, or the deadline, was first. */
export function refusedResult(decision: { id: string; title: string }, message: string): DecisionResult {
  const late = /^This was already (\w+)\.$/.exec(message);
  return { id: decision.id, title: decision.title, tone: "failed", words: late ? `This was already ${late[1]} before your decision, so yours changed nothing. The list below is current.` : message };
}

const LOOK = {
  done: { Icon: CheckCircle2, tone: "text-brand-500 dark:text-brand-300", edge: "border-brand-500/30" },
  pending: { Icon: Hourglass, tone: "text-muted-foreground", edge: "border-(--panel-border)" },
  failed: { Icon: CircleAlertIcon, tone: "text-destructive-foreground", edge: "border-destructive/35" },
} as const;

/** The latest results. `shown` are the decisions still in view: a refusal their own card already explains isn't repeated. */
export function DecisionResults({ results, shown, onDismiss }: { results: readonly DecisionResult[]; shown: ReadonlySet<string>; onDismiss: (id: string) => void }) {
  const rows = results.filter((row) => !(row.tone === "failed" && shown.has(row.id)));
  return (
    <div role="status" className="grid gap-2 empty:hidden not-empty:mb-3" data-decision-results>
      {rows.map((row) => {
        const { Icon, tone, edge } = LOOK[row.tone];
        return (
          <div key={row.id} data-decision-result={row.tone} className={cn("flex items-start gap-2.5 rounded-2xl border bg-card py-2.5 pr-1.5 pl-3.5 text-sm shadow-(--elevation-xs)", edge)}>
            <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone)} />
            <div className="min-w-0 flex-1 wrap-anywhere">
              <p className="font-semibold text-strong">{row.title}</p>
              <p className="text-foreground">
                {row.words}{" "}
                {row.tone === "done" ? null : (
                  <Link href="/app#activity" className="font-medium text-brand-600 underline-offset-2 hover:underline">
                    See recent activity
                  </Link>
                )}
              </p>
            </div>
            <button type="button" onClick={() => onDismiss(row.id)} aria-label={`Dismiss the result for ${row.title}`} className="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:size-11">
              <X aria-hidden className="size-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
