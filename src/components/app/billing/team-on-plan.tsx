"use client";

/**
 * Plan & Usage › Plan: the team measured against the plan (subscriptions.teamOnPlan, the same numbers every add is
 * checked against on the server). Nothing here changes a limit; an upgrade opens the usual confirmation with the exact
 * charge from billing. Over a limit nobody is removed: adding more waits until the team is under it.
 */
import { useMutation, useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Team = NonNullable<ReturnType<typeof useQuery<typeof api.subscriptions.teamOnPlan>>>;

function Meter({ label, hint, used, limit, reference }: { label: string; hint?: string; used: number; limit: number; reference: boolean }) {
  const share = limit > 0 ? used / limit : 1;
  const tone = reference ? "bg-brand-500/50" : share >= 1 ? "bg-warning" : share >= 0.8 ? "bg-warning/60" : "bg-brand-500";
  return (
    <li className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium text-strong">{label.charAt(0).toUpperCase() + label.slice(1)}</span>
        <span className={`tabular-nums ${!reference && share >= 1 ? "font-semibold text-strong" : "text-muted-foreground"}`}>
          {used} of {limit}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used}>
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, Math.round(share * 100))}%` }} />
      </div>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </li>
  );
}

function statusWords(team: Team): string {
  if (team.status === "exempt") return `You were on ${team.planName} before team limits started, so they don't apply while you stay on Operate or higher. They're shown here for reference.`;
  if (team.status === "not_yet") return "Team limits haven't started yet. They're shown here so you know what your plan includes.";
  return "Nobody is ever removed for being over a limit: adding more waits until the team is under it.";
}

export function TeamOnPlan({ onIntent }: { onIntent: (id: Id<"billingIntents">) => void }) {
  const { companyId } = useCompany();
  const team = useQuery(api.subscriptions.teamOnPlan, { companyId });
  const change = useMutation(api.billing.startPlanChange);
  const { busy, error, run } = useRun();
  if (!team || team.status === "none" || !team.rows.length) return null;
  const reference = team.status !== "in_force";
  const near = !reference && (team.rows.some((row) => row.limit > 0 && row.used / row.limit >= 0.8) || (team.objectives !== null && team.objectives.limit > 0 && team.objectives.running / team.objectives.limit >= 0.8));
  const next = team.next;
  return (
    <Panel title={`Your team on ${team.planName}`}>
      <p className="mb-4 text-sm text-muted-foreground">{statusWords(team)}</p>
      <ul className="grid gap-4 sm:grid-cols-2">
        {team.rows.map((row) => (
          <Meter key={row.resource} label={row.label} hint={row.hint} used={row.used} limit={row.limit} reference={reference} />
        ))}
        {team.objectives ? <Meter label="running objectives" hint="Objectives running now. Paused and finished ones don't count." used={team.objectives.running} limit={team.objectives.limit} reference={reference} /> : null}
      </ul>
      {next ? (
        <div className={`mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${near ? "border-brand-500/40 bg-brand-500/[0.06]" : "border-border"}`}>
          <p className="text-muted-foreground">
            <span className="font-medium text-strong">{next.name}</span> supports up to {next.limits.office_users} office users, {next.limits.active_cleaners} active cleaners, {next.limits.locations} {next.limits.locations === 1 ? "location" : "locations"} and {next.objectives} running objectives.
          </p>
          {next.open ? (
            <Button size="sm" variant={near ? "default" : "outline"} loading={busy} onClick={() => void run(async () => onIntent(await change({ companyId, plan: next.plan })))}>
              Upgrade to {next.name}
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">Not open to new companies yet: join the {next.name} waitlist below.</span>
          )}
        </div>
      ) : null}
      <FormError message={error} />
    </Panel>
  );
}
