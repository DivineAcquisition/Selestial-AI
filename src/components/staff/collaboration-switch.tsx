"use client";

/**
 * Agents working together for one company, in the staff console: the rollout. Off for every company until it is switched on
 * here (docs/agents/collaboration.md). Admins only, with a reason, and recorded in the company's history. The numbers say
 * how it is going, never what was asked or whom it was about.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { ago } from "@/components/staff/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { durationLabel } from "@/lib/app/format";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

export function CollaborationSwitch({ companyId }: { companyId: Id<"companies"> }) {
  const status = useQuery(api.agentCollabWork.staffStatus, { companyId });
  const now = useNow();
  const setAvailability = useMutation(api.agentCollabWork.setAvailability);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const change = (enabled: boolean) =>
    void run(async () => {
      await setAvailability({ companyId, enabled, note: note.trim() });
      setNote("");
      setDone(enabled ? "Agents can work together for this company." : "Switched off. Open questions are kept; nothing goes on until it is switched on again.");
    });
  const facts: [string, string | number, boolean][] = status
    ? [
        ["Questions, 14 days", status.requests, false],
        ["Open now", status.open, false],
        ["Not answered", status.unanswered, status.unanswered > 0],
        ["Usual time to an answer", status.medianAnswerMs === null ? "None yet" : durationLabel(status.medianAnswerMs), false],
        ["Asked a person", status.needsPerson, false],
        ["Checked again", status.rechecks, false],
        ["Answers stuck", status.deliveries.blocked, status.deliveries.blocked > 0],
        ["Tried again", status.retries + status.deliveries.retried, false],
      ]
    : [];
  return (
    <section aria-label="Agents working together">
      <h3 className="mt-6 mb-3 border-t border-border pt-5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Agents working together</h3>
      {status === undefined ? (
        <Skeleton className="h-16" />
      ) : (
        <div className="grid gap-3">
          <p className="flex flex-wrap items-center gap-2 text-sm text-strong">
            <Badge variant={status.enabled && !status.paused && !status.stopped ? "success" : "outline"} size="sm">
              {status.enabled ? "On" : "Off"}
            </Badge>
            <span className="text-muted-foreground">
              {status.changedAt ? `${status.enabled ? "Switched on" : "Switched off"} ${ago(status.changedAt, now)}${status.by ? ` by ${status.by}` : ""}${status.note ? `: “${status.note}”` : ""}.` : "Off, as for every company until it is switched on here."}
              {status.stopped ? " The Owner has switched it off." : ""}
              {status.paused ? " Paused for every company on this deployment." : ""}
            </span>
          </p>
          <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4" aria-label="How it is going, last 14 days">
            {facts.map(([label, value, attention]) => (
              <div key={label} className="rounded-lg bg-muted/50 px-3 py-2">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className={attention ? "font-semibold text-warning-foreground" : "font-semibold text-strong"}>{value}</dd>
              </div>
            ))}
          </dl>
          {status.costMicros !== null ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              Model cost ${(status.costMicros / 1_000_000).toFixed(2)} over {status.conversations} {status.conversations === 1 ? "conversation" : "conversations"}
              {status.costByAgent && Object.keys(status.costByAgent).length ? `; answering: ${Object.entries(status.costByAgent).map(([agent, micros]) => `${agent} $${(micros / 1_000_000).toFixed(2)}`).join(", ")}` : ""}. Watching {status.watching} {status.watching === 1 ? "change" : "changes"}.
            </p>
          ) : null}
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Why" className="min-w-56 flex-1">
              <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} placeholder={status.enabled ? "What went wrong" : "Why this company, why now"} />
            </Field>
            <Button size="sm" variant={status.enabled ? "destructive-outline" : "outline"} loading={busy} disabled={!note.trim()} onClick={() => change(!status.enabled)}>
              {status.enabled ? "Switch off" : "Switch on"}
            </Button>
          </div>
          <p className="rounded-lg bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            Admins only, with a reason; it goes in the company&rsquo;s history. On: an agent can ask another and go on when it answers, under the same permissions, approvals and limits. Off: nothing new is asked, resumed or passed on, agents still hand each other work one way as before, and open questions, answers and approvals are kept. What happened while it was off is not told later as if it were new.
          </p>
          <p role="status" className={done ? "text-sm text-success-foreground" : "sr-only"}>
            {done}
          </p>
          <FormError message={error} />
        </div>
      )}
    </section>
  );
}
