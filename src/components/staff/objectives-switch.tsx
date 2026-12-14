"use client";

/**
 * Selestial Objectives for one company, in the staff console: on for every company unless switched off here. Off is
 * the company's emergency stop: objective-owned agent work stops at its next step and nothing new starts; other
 * agent work carries on, and objectives, plans and evidence stay, so switching back on resumes what was active.
 * Admins only, with a reason, and recorded in the company's history.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { ago } from "@/components/staff/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

export function ObjectivesSwitch({ companyId }: { companyId: Id<"companies"> }) {
  const status = useQuery(api.objectives.staffStatus, { companyId });
  const now = useNow();
  const setAvailability = useMutation(api.objectives.setAvailability);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const change = (enabled: boolean) =>
    void run(async () => {
      await setAvailability({ companyId, enabled, note: note.trim() });
      setNote("");
      setDone(enabled ? "Objectives switched back on." : "Objectives switched off. Objective work stops at its next step.");
    });
  return (
    <section aria-label="Selestial Objectives">
      <h3 className="mt-6 mb-3 border-t border-border pt-5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Selestial Objectives</h3>
      {status === undefined ? (
        <Skeleton className="h-16" />
      ) : (
        <div className="grid gap-3">
          <p className="flex flex-wrap items-center gap-2 text-sm text-strong">
            <Badge variant={status.enabled && !status.paused ? "success" : "outline"} size="sm">
              {status.enabled ? "On" : "Off"}
            </Badge>
            <span className="text-muted-foreground">
              {status.changedAt ? `${status.enabled ? "Switched on" : "Switched off"} ${ago(status.changedAt, now)}${status.by ? ` by ${status.by}` : ""}${status.note ? `: “${status.note}”` : ""}.` : "On, as for every company."}
              {` ${status.active > 50 ? "More than 50" : status.active} active.`}
              {status.stopped ? " The Owner has stopped objective work." : ""}
              {status.paused ? " Paused for every company on this deployment." : ""}
            </span>
          </p>
          <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4" aria-label="Objectives health">
            <div className="rounded-lg bg-muted/50 px-3 py-2">
              <dt className="text-muted-foreground">Agent runs, last 24 hours</dt>
              <dd className={status.health.runsToday >= status.health.dailyCap ? "font-semibold text-warning-foreground" : "font-semibold text-strong"}>
                {status.health.runsToday} of {status.health.dailyCap}
              </dd>
            </div>
            <div className="rounded-lg bg-muted/50 px-3 py-2">
              <dt className="text-muted-foreground">Checks running late</dt>
              <dd className={status.health.lateChecks ? "font-semibold text-warning-foreground" : "font-semibold text-strong"}>{status.health.lateChecks}</dd>
            </div>
            <div className="rounded-lg bg-muted/50 px-3 py-2">
              <dt className="text-muted-foreground">Blocked</dt>
              <dd className="font-semibold text-strong">{status.health.blocked}</dd>
            </div>
            <div className="rounded-lg bg-muted/50 px-3 py-2">
              <dt className="text-muted-foreground">Paused</dt>
              <dd className="font-semibold text-strong">{status.health.pausedCount}</dd>
            </div>
          </dl>
          {status.health.byKind.length ? <p className="text-xs text-muted-foreground">Active: {status.health.byKind.map((row) => `${row.kind} ${row.count}`).join(" · ")}</p> : null}
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Why" className="min-w-56 flex-1">
              <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} placeholder={status.enabled ? "What went wrong" : "Why it can run again"} />
            </Field>
            {status.enabled ? (
              <Button size="sm" variant="destructive-outline" loading={busy} disabled={!note.trim()} onClick={() => change(false)}>
                Switch off
              </Button>
            ) : (
              <Button size="sm" variant="outline" loading={busy} disabled={!note.trim()} onClick={() => change(true)}>
                Switch on
              </Button>
            )}
          </div>
          <p className="rounded-lg bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            Admins only, with a reason; it goes in the company&rsquo;s history. Objectives are on for every company, and nothing starts without a person pressing Start. Off: objective-owned agent work stops at its next step and nothing new starts; the agents&rsquo; other work carries on. Objectives, plans and evidence are kept, so switching back on resumes what was active. A message the provider already accepted can&rsquo;t be recalled.
          </p>
          {done ? <p role="status" className="text-sm text-success-foreground">{done}</p> : null}
          <FormError message={error} />
        </div>
      )}
    </section>
  );
}
