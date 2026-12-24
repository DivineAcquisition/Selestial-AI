"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Activity, AlertTriangle, CheckCircle2, CircleSlash, Clock, Hourglass, Pause, PlayCircle, XCircle } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetDescription, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";

type Overview = FunctionReturnType<typeof api.agentHealth.overview>;
type Card = Overview["cards"][number];
type Opened = { runtime: "agent" | "chat"; id: string };

const STATE_BADGE: Record<Card["state"], { variant: "success" | "warning" | "error" | "outline"; label: string }> = {
  healthy: { variant: "success", label: "Healthy" },
  degraded: { variant: "warning", label: "Degraded" },
  failing: { variant: "error", label: "Failing" },
  no_activity: { variant: "outline", label: "No recent runs" },
};

/** The cause behind a state, when it has a name of its own. */
const CONDITION_LABEL: Partial<Record<Card["condition"], string>> = {
  awaiting_approval: "Awaiting approval",
  in_progress: "In progress",
  cancelled: "Cancelled only",
  blocked: "Blocked",
  interrupted: "Interrupted",
  partially_completed: "Partly done",
};

const LIFECYCLE_TONE: Record<string, "success" | "warning" | "error" | "info" | "outline"> = {
  completed: "success",
  running: "info",
  queued: "outline",
  recovering: "info",
  waiting: "outline",
  awaiting_approval: "outline",
  cancelled: "outline",
  interrupted: "warning",
  needs_attention: "warning",
  partially_completed: "warning",
  failed: "error",
};

const time = (at: number) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function duration(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min`;
  return `${(ms / 3_600_000).toFixed(1)} h`;
}

/** Staff › Operations › Agent health: one card per agent and Selestial AI, their runs, and one run's account. */
export function AgentHealthView() {
  const data = useQuery(api.agentHealth.overview, {});
  const [selected, setSelected] = useState<string | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  if (data === undefined) return <Loading />;
  const card = data.cards.find((item) => item.key === selected) ?? null;
  return (
    <div className="grid gap-5 [&>*]:min-w-0">
      <p className="text-sm text-muted-foreground">
        The last {data.windowDays} days, from each agent&apos;s own run records.{data.complete ? "" : " Only the most recent runs are counted."} A card with nothing finished shows no rate.
      </p>
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {data.cards.map((item) => (
          <li key={item.key}>
            <AgentCard card={item} selected={item.key === selected} onSelect={() => setSelected(item.key === selected ? null : item.key)} onOpen={setOpened} />
          </li>
        ))}
      </ul>
      {card ? <RunList card={card} onOpen={setOpened} /> : null}
      <Sheet open={opened !== null} onOpenChange={(next) => (next ? undefined : setOpened(null))}>
        <SheetPopup side="right" className="max-w-xl bg-card">
          {opened ? <RunAccount opened={opened} /> : null}
        </SheetPopup>
      </Sheet>
    </div>
  );
}

function AgentCard({ card, selected, onSelect, onOpen }: { card: Card; selected: boolean; onSelect: () => void; onOpen: (run: Opened) => void }) {
  const badge = STATE_BADGE[card.state];
  const rate = card.recovery ? `${card.recovery.completed} of ${card.recovery.resumed}` : "None yet";
  return (
    <section className={cn("grid h-full gap-3 rounded-xl border bg-card p-4", selected ? "border-[#6838ef]/50 ring-1 ring-[#6838ef]/25" : "border-border")} aria-label={`${card.name} health`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-heading text-base text-strong">{card.name}</h3>
          <p className="text-xs text-muted-foreground">{card.words}</p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1">
          <Badge variant={badge.variant} size="sm">
            {CONDITION_LABEL[card.condition] ?? badge.label}
          </Badge>
          {card.lowSample ? (
            <Badge variant="outline" size="sm">
              Few runs
            </Badge>
          ) : null}
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-2 text-xs">
        <Figure label="Active" value={card.active} icon={Activity} />
        <Figure label="Awaiting approval" value={card.awaitingApproval} icon={Hourglass} />
        <Figure label="Completed" value={card.completed} icon={CheckCircle2} />
        <Figure label="Failed" value={card.failed} icon={XCircle} tone={card.failed ? "error" : undefined} />
        <Figure label="Partly done" value={card.partial} icon={AlertTriangle} tone={card.partial ? "warning" : undefined} />
        <Figure label="Interrupted" value={card.interrupted} icon={Pause} tone={card.interrupted ? "warning" : undefined} />
        <Figure label="Needs attention" value={card.needsAttention} icon={AlertTriangle} tone={card.needsAttention ? "warning" : undefined} />
        <Figure label="Cancelled" value={card.cancelled} icon={CircleSlash} />
        <Figure label="Average time" value={duration(card.averageMs)} icon={Clock} />
      </dl>
      <div className="grid gap-1 border-t border-border pt-3 text-xs text-muted-foreground">
        <p>
          Credits charged: <span className="text-strong tabular-nums">{card.credits}</span> over {card.chargedRuns} run{card.chargedRuns === 1 ? "" : "s"}
          {card.modelCostMicros ? <> · model cost ≈ ${(card.modelCostMicros / 1_000_000).toFixed(2)}</> : null}
        </p>
        <p>
          Runs that acted: <span className="text-strong tabular-nums">{card.acted}</span> · finished without needing an action: <span className="text-strong tabular-nums">{card.checkedOnly}</span>
        </p>
        <p>Resumed runs that then finished: {rate}</p>
        {card.lastFailure ? (
          <button type="button" className="mt-1 text-left text-brand-600 hover:underline" onClick={() => onOpen({ runtime: card.lastFailure!.runtime, id: card.lastFailure!.id })}>
            Last problem, {card.lastFailure.company}, {time(card.lastFailure.at)}: {card.lastFailure.words}
          </button>
        ) : (
          <p>No problem recorded in this window.</p>
        )}
      </div>
      <Button variant="outline" size="sm" onClick={onSelect} disabled={card.runs === 0} aria-expanded={selected}>
        {card.runs === 0 ? "No runs to show" : selected ? "Hide runs" : `See ${card.runs} run${card.runs === 1 ? "" : "s"}`}
      </Button>
    </section>
  );
}

function Figure({ label, value, icon: Icon, tone }: { label: string; value: number | string; icon: typeof Activity; tone?: "warning" | "error" }) {
  return (
    <div className="rounded-lg bg-[#f8f9fc] px-2 py-1.5">
      <dt className="flex items-center gap-1 text-[11px] text-muted-foreground">
        <Icon aria-hidden className="size-3" />
        {label}
      </dt>
      <dd className={cn("font-heading text-base tabular-nums text-strong", tone === "warning" && "text-amber-700", tone === "error" && "text-red-700")}>{value}</dd>
    </div>
  );
}

function RunList({ card, onOpen }: { card: Card; onOpen: (run: Opened) => void }) {
  const [attention, setAttention] = useState(false);
  const rows = useQuery(api.agentHealth.runs, { key: card.key, attention });
  return (
    <Panel
      title={`${card.name}: runs`}
      action={
        <Button variant="ghost" size="sm" onClick={() => setAttention(!attention)} aria-pressed={attention}>
          {attention ? "Show all" : "Only problems"}
        </Button>
      }
      flush
    >
      {rows === undefined ? (
        <Loading />
      ) : rows.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground sm:px-5">Nothing here in the last week.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm hover:bg-[#eee8ff]/40 sm:px-5" onClick={() => onOpen({ runtime: row.runtime, id: row.id })}>
                <span className="min-w-0">
                  <span className="block truncate text-strong">{row.company}</span>
                  {row.words ? <span className="block truncate text-xs text-muted-foreground">{row.words}</span> : null}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <Badge variant={LIFECYCLE_TONE[row.state] ?? "outline"} size="sm">
                    {row.label}
                  </Badge>
                  <span className="text-xs text-muted-foreground tabular-nums">{time(row.at)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function RunAccount({ opened }: { opened: Opened }) {
  const account = useQuery(api.agentHealth.run, opened);
  const cancel = useMutation(api.agentHealth.cancel);
  const resume = useMutation(api.agentHealth.resume);
  const { busy, error, run } = useRun();
  const [done, setDone] = useState<string | null>(null);
  if (account === undefined) {
    return (
      <SheetPanel>
        <Loading />
      </SheetPanel>
    );
  }
  return (
    <>
      <SheetHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={LIFECYCLE_TONE[account.state] ?? "outline"}>{account.label}</Badge>
          <span className="text-xs text-muted-foreground">{account.name}</span>
        </div>
        <SheetTitle className="mt-2">{account.company}</SheetTitle>
        <SheetDescription>
          Started {time(account.startedAt)}
          {account.endedAt ? `, ended ${time(account.endedAt)}` : ""}
        </SheetDescription>
      </SheetHeader>
      <SheetPanel className="grid gap-5 text-sm">
        <dl className="grid gap-2 rounded-xl border border-border bg-[#f8f9fc] p-3.5">
          <Line label="What started it" value={account.startedBy} />
          <Line label="Who authorized it" value={account.authorizedBy} />
          <Line label="Credit" value={account.credit.words} />
          {account.words ? <Line label="How it ended" value={account.words} /> : null}
          <Line label="Safe to retry" value={`${account.retry.safe ? "Yes" : "No"}: ${account.retry.why}`} />
        </dl>
        {account.unfinished.length ? (
          <section>
            <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">Still waiting</h4>
            <ul className="grid gap-1">
              {account.unfinished.map((item, i) => (
                <li key={i} className="rounded-lg bg-[#eee8ff]/60 px-3 py-1.5">
                  {item}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <section>
          <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">Timeline (actions only, without their content)</h4>
          {account.steps.length ? (
            <ol className="grid gap-1.5">
              {account.steps.map((step, i) => (
                <li key={i} className="flex items-start justify-between gap-3 rounded-lg border border-border px-3 py-2">
                  <span className="min-w-0">
                    <span className="block text-strong">{step.action}</span>
                    {step.why ? <span className="block text-xs text-muted-foreground">{step.why}</span> : null}
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <Badge variant={step.external ? "warning" : "outline"} size="sm">
                      {step.external ? "Changed something" : (step.decision ?? "noted")}
                    </Badge>
                    <span className="text-[11px] text-muted-foreground tabular-nums">{time(step.at)}</span>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-muted-foreground">No actions recorded.</p>
          )}
        </section>
        <section className="grid gap-2 rounded-xl border border-[#6838ef]/25 bg-[#eee8ff]/50 p-3.5">
          <h4 className="text-xs font-medium text-[#5126c7]">Recovery</h4>
          <p className="text-xs text-muted-foreground">{account.resume.why}</p>
          {account.cancel.allowed ? null : <p className="text-xs text-muted-foreground">{account.cancel.why}</p>}
          <div className="flex flex-wrap gap-2">
            {account.runtime === "agent" && account.resume.allowed ? (
              <Button size="sm" disabled={busy} onClick={() => run(async () => (await resume({ id: account.id }), setDone("Resumed. It continues from where it stopped.")))}>
                <PlayCircle aria-hidden className="size-4" />
                Resume from checkpoint
              </Button>
            ) : null}
            {account.runtime === "agent" && account.cancel.allowed ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => (await cancel({ id: account.id }), setDone("Stopped. What it proposed was withdrawn.")))}>
                <CircleSlash aria-hidden className="size-4" />
                Cancel this run
              </Button>
            ) : null}
          </div>
          {done ? (
            <p role="status" className="text-xs text-[#5126c7]">
              {done}
            </p>
          ) : null}
          <FormError message={error} />
        </section>
      </SheetPanel>
    </>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[9rem_minmax(0,1fr)]">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-strong">{value}</dd>
    </div>
  );
}

function Loading() {
  return (
    <div className="grid gap-2 p-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-6 w-1/3" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
