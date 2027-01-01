"use client";

import type { Readiness } from "@/components/app/agent-runtime/readiness";
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/selection/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { AGENTS } from "@/lib/app/navigation";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Overview = NonNullable<ReturnType<typeof useQuery<typeof api.agentRuntime.overview>>>;
type AgentRow = Overview["agents"][number];

export const agentName = (agent: string) => AGENTS.find((a) => a.backendAgent === agent)?.label ?? agent;

function AgentCard({ row, owner, readiness }: { row: AgentRow; owner: boolean; readiness?: Readiness }) {
  const { companyId } = useCompany();
  const save = useMutation(api.agentRuntime.setAgent);
  const { busy, error, run } = useRun();
  const [budget, setBudget] = useState(row.dailyBudgetDollars === null ? "" : String(row.dailyBudgetDollars));
  const [cap, setCap] = useState(row.dailySendCap === null ? "" : String(row.dailySendCap));
  const [tone, setTone] = useState(row.toneNotes);
  const dirty = budget !== (row.dailyBudgetDollars === null ? "" : String(row.dailyBudgetDollars)) || cap !== (row.dailySendCap === null ? "" : String(row.dailySendCap)) || tone !== row.toneNotes;
  const sends = row.tools.filter((t) => t.risk === "external_send").length;
  return (
    <li className="grid gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-strong">{agentName(row.agent)}</p>
          <p className="text-xs text-muted-foreground">
            {row.tools.length} tools{sends ? `, ${sends} that write to people` : ", none that write to people"} · today: {row.today.runs} runs, {row.today.executed} done, {row.today.proposed} asked, ${row.today.costDollars.toFixed(2)}
          </p>
          {!row.enabled ? (
            <p className="mt-1 text-xs text-muted-foreground" data-chat={row.chatOn ? "on" : "off"}>
              {row.chatOn ? "Answers and acts when someone asks in its chat. Switch on to also let it work on its own." : "Switched off: it doesn't answer in its chat either."}
            </p>
          ) : null}
          {readiness ? (
            <p className="mt-1 text-sm text-strong" data-readiness={readiness.status}>
              {readiness.headline}
            </p>
          ) : null}
        </div>
        <Switch checked={row.enabled} disabled={!owner || busy} label={`${agentName(row.agent)} runs as an agent`} onChange={(enabled) => void run(() => save({ companyId, agent: row.agent, enabled }))} />
      </div>
      {owner ? (
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => save({ companyId, agent: row.agent, dailyBudgetDollars: budget.trim() === "" ? null : Number(budget), dailySendCap: cap.trim() === "" ? null : Number(cap), toneNotes: tone }));
          }}
        >
          <Field label="Daily model budget ($)" hint="Runs stop for the day once this is spent. Empty: no limit beyond each run's own. All agents together stop at $20 of model use a day.">
            <TextInput inputMode="decimal" value={budget} onChange={(event) => setBudget(event.target.value)} placeholder="No limit" />
          </Field>
          <Field label="Daily send cap" hint="The most messages to customers, applicants or cleaners in a day.">
            <TextInput inputMode="numeric" value={cap} onChange={(event) => setCap(event.target.value)} placeholder="No cap" />
          </Field>
          <Field label="Tone" hint="How it should sound. Tone never changes what it is allowed to do." className="sm:col-span-2">
            <TextArea value={tone} onChange={(event) => setTone(event.target.value)} rows={2} maxLength={1000} placeholder="Warm and brief. First names." />
          </Field>
          <FormError message={error} />
          {dirty ? (
            <div className="sm:col-span-2">
              <Button type="submit" size="sm" variant="primary" loading={busy}>
                Save
              </Button>
            </div>
          ) : null}
        </form>
      ) : (
        <FormError message={error} />
      )}
    </li>
  );
}

function Memory() {
  const { companyId } = useCompany();
  const rows = useQuery(api.agentRuntime.memories, { companyId });
  const add = useMutation(api.agentRuntime.addMemory);
  const edit = useMutation(api.agentRuntime.editMemory);
  const remove = useMutation(api.agentRuntime.deleteMemory);
  const { busy, error, run } = useRun();
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: Id<"agentMemories">; text: string } | null>(null);
  return (
    <section aria-labelledby="runtime-memory" className="grid gap-3">
      <div>
        <h3 id="runtime-memory" className="font-medium text-strong">
          What every agent remembers
        </h3>
        <p className="text-sm text-muted-foreground">Business rules, pricing notes, tone, service area. Agents read these before every run. What they learn about one client or applicant stays with that record.</p>
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await add({ companyId, text, kind: "rule" });
            setText("");
          });
        }}
      >
        <Field label="Add a rule or note" className="min-w-64 flex-1">
          <TextInput value={text} onChange={(event) => setText(event.target.value)} maxLength={1000} placeholder="We don't clean on Sundays." />
        </Field>
        <Button type="submit" size="sm" loading={busy} disabled={!text.trim()}>
          Add
        </Button>
      </form>
      <FormError message={error} />
      {rows === undefined ? (
        <Skeleton className="h-16" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing yet.</p>
      ) : (
        <ul className="grid gap-2">
          {rows.map((row) => (
            <li key={row.memoryId} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              {editing?.id === row.memoryId ? (
                <form
                  className="flex w-full flex-wrap items-end gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void run(async () => {
                      await edit({ companyId, memoryId: row.memoryId, text: editing.text });
                      setEditing(null);
                    });
                  }}
                >
                  <TextInput aria-label="Memory" className="min-w-64 flex-1" value={editing.text} onChange={(event) => setEditing({ id: row.memoryId, text: event.target.value })} maxLength={1000} />
                  <Button type="submit" size="sm" loading={busy}>
                    Save
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                    Never mind
                  </Button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1 break-words">
                    {row.text}
                    <span className="ml-2 text-xs text-muted-foreground">
                      {row.kind} · {row.source === "owner" ? "you" : row.source === "approval" ? "from a decision" : row.agent ? agentName(row.agent) : "agent"}
                    </span>
                  </span>
                  <span className="flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setEditing({ id: row.memoryId, text: row.text })}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void run(() => remove({ companyId, memoryId: row.memoryId }))}>
                      Delete
                    </Button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Metrics() {
  const { companyId } = useCompany();
  const metrics = useQuery(api.agentRuntime.metrics, { companyId });
  if (!metrics) return <Skeleton className="h-24" />;
  const active = metrics.agents.filter((a) => a.runs > 0);
  return (
    <section aria-labelledby="runtime-metrics" className="grid gap-2">
      <h3 id="runtime-metrics" className="font-medium text-strong">
        Last 30 days
      </h3>
      {active.length === 0 ? (
        <p className="text-sm text-muted-foreground">No runs yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-medium">Agent</th>
                <th className="py-1 pr-3 text-right font-medium">Runs</th>
                <th className="py-1 pr-3 text-right font-medium">Done on its own</th>
                <th className="py-1 pr-3 text-right font-medium">Asked you</th>
                <th className="py-1 pr-3 text-right font-medium">You approved</th>
                <th className="py-1 pr-3 text-right font-medium">Refused</th>
                <th className="py-1 text-right font-medium">Model cost</th>
              </tr>
            </thead>
            <tbody>
              {active.map((row) => (
                <tr key={row.agent} className="border-t border-border">
                  <td className="py-1.5 pr-3">{agentName(row.agent)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{row.runs}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{row.executedOnOwn}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{row.proposed}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{row.approvalRate === null ? "–" : `${row.approvalRate}%`}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{row.refused}</td>
                  <td className="py-1.5 text-right tabular-nums">${row.costDollars.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** What agents repeat on a schedule someone asked for, with a way to stop each. */
function Routines({ agent }: { agent?: string } = {}) {
  const { companyId, timezone } = useCompany();
  const all = useQuery(api.agentRuntime.routines, { companyId });
  const rows = agent ? all?.filter((row) => row.agent === agent) : all;
  const stop = useMutation(api.agentRuntime.stopRoutine);
  const { busy, error, run } = useRun();
  if (!rows?.length) return null;
  const when = (at: number) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: timezone });
  const every = (hours: number) => (hours % 168 === 0 ? `every ${hours === 168 ? "week" : `${hours / 168} weeks`}` : hours % 24 === 0 ? `every ${hours === 24 ? "day" : `${hours / 24} days`}` : `every ${hours} hours`);
  return (
    <section aria-labelledby="agent-routines" className="grid gap-3">
      <h3 id="agent-routines" className="text-sm font-semibold text-strong">
        Repeating tasks
      </h3>
      <FormError message={error} />
      <ul className="grid gap-2">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm break-words text-strong">{row.note}</p>
              <p className="text-xs text-muted-foreground">
                {agentName(row.agent)}, {every(row.everyHours)}
                {row.askedBy ? `, asked by ${row.askedBy}` : ""} · next {when(row.nextAt)} · until {when(row.until)}
              </p>
            </div>
            <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => stop({ companyId, routineId: row.id }))}>
              Stop
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One agent's runtime, inside its Controls (agent-operations/controls.tsx): whether it works on its own, its daily
 * model budget, send cap and tone, and its repeating tasks. Owners change it; Managers read it; Office doesn't see it.
 * The team-wide stop stays on Settings › Agent permissions, apart from any one agent's Pause.
 */
export function AgentRuntimeFor({ agent }: { agent: string }) {
  const { companyId, role } = useCompany();
  const overview = useQuery(api.agentRuntime.overview, role === "office" ? "skip" : { companyId });
  if (role === "office") return <p className="text-sm text-muted-foreground">Owners and Managers see how this agent runs.</p>;
  if (!overview) return <Skeleton className="h-32" />;
  const row = overview.agents.find((item) => item.agent === agent);
  return (
    <div className="grid gap-4">
      {overview.killed ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-strong">Every agent is stopped by the team-wide stop in Settings › Agent permissions. Pausing or resuming one agent doesn&apos;t lift it.</p> : null}
      {row ? (
        <ul className="grid">
          <AgentCard row={row} owner={role === "owner"} />
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">This agent has no runtime settings.</p>
      )}
      <Routines agent={agent} />
    </div>
  );
}

/**
 * The team-wide part of agent runtime, for Settings › Agent permissions: the Owner's emergency stop for every agent (which is
 * not Pause), routines across agents, usage and company memory. Each agent's own card is in its Controls
 * (AgentRuntimeFor), so no agent's details are repeated here.
 */
export function TeamRuntime() {
  const { companyId, role } = useCompany();
  const overview = useQuery(api.agentRuntime.overview, role === "office" ? "skip" : { companyId });
  const kill = useMutation(api.agentRuntime.setKillSwitch);
  const { busy, error, run } = useRun();
  if (role === "office") return null;
  if (!overview) return <Skeleton className="h-40" />;
  const owner = role === "owner";
  return (
    <section aria-labelledby="team-runtime" className="grid gap-5 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-2xl">
          <h2 id="team-runtime" className="text-base font-semibold text-strong">
            Every agent at once
          </h2>
          <p className="text-sm text-muted-foreground">
            Routines, usage and memory across your team. Every step is logged.{" "}
            <Link href="/app/agents/runs" className="font-medium text-brand-600 underline-offset-2 hover:underline dark:text-brand-300">
              See what they did
            </Link>
          </p>
        </div>
        {overview.killed ? (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Badge variant="error">Stopped</Badge>
            {overview.killReason ? <span className="min-w-0 text-xs break-words text-destructive-foreground">{overview.killReason}</span> : null}
          </span>
        ) : overview.globallyPaused ? <Badge variant="warning">Paused by Selestial</Badge> : null}
      </div>
      {owner ? (
        <div className="grid gap-2 rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 text-sm">
              <span className="font-medium text-strong">Emergency stop. </span>
              {overview.killed ? "Every agent action is stopped. Records, schedules and cleaner links keep working." : "Stops every action of every agent at once. Nothing already sent is undone."}
            </p>
            <Button size="sm" variant={overview.killed ? "outline" : "destructive-outline"} loading={busy} onClick={() => void run(() => kill({ companyId, killed: !overview.killed }))} className="max-sm:h-11">
              {overview.killed ? "Resume agents" : "Stop all agents"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Only the Owner sees this. It isn&apos;t the same as pausing: a paused agent keeps its settings and starts nothing new; the stop blocks every agent action, whatever its permissions, until you resume.</p>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Only the company&apos;s Owner can stop every agent at once.</p>
      )}
      <FormError message={error} />
      <Routines />
      <Metrics />
      {owner ? <Memory /> : null}
    </section>
  );
}
