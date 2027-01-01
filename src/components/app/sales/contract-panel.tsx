"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, messageOf } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { weekdayOf } from "../../../../convex/lib/sales/cadence";
import type { ScopeRow } from "../../../../convex/lib/commercial/scope";
import { ClientReport } from "./client-report";
import { ContractCommitments } from "./contract-commitments";
import { ContractMoney } from "./contract-money";
import { ContractRenewal } from "./contract-renewal";
import { Chip, fieldClass } from "./kit";
import { ScopeBuilder } from "./scope-builder";
import { ScopeCalendar } from "./scope-calendar";

export type Contract = NonNullable<FunctionReturnType<typeof api.commercialContracts.forSetup>>;
export type ContractSite = Contract["sites"][number];
type Site = ContractSite;
export type Owed = Contract["owed"][number];

const day = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
export const period = (key: string) => (key.includes("Q") ? `${key.slice(5)} ${key.slice(0, 4)}` : new Date(`${key}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }));
const TONE = { scheduled: "neutral", done: "success", moved: "neutral", waived: "neutral", needs_decision: "warning" } as const;

function rowsOf(site: Site): ScopeRow[] {
  return site.tasks.map((task) => ({
    id: task.id,
    task: task.task,
    frequency: task.recurrence.kind === "every_visit" ? "each_visit" : task.recurrence.kind === "weekdays" ? "weekly" : task.recurrence.kind === "first_of_month" ? "monthly" : task.recurrence.kind === "first_of_quarter" ? "quarterly" : "custom",
    recurrence: task.recurrence,
    ...(task.zone ? { zone: task.zone } : {}),
    ...(task.instruction ? { instruction: task.instruction } : {}),
    ...(task.minutes !== null ? { minutes: task.minutes } : {}),
    ...(task.requiresPhoto ? { requiresPhoto: true } : {}),
    ...(task.supplies ? { supplies: task.supplies } : {}),
    ...(task.quantity !== null ? { quantity: task.quantity } : {}),
    ...(task.unit ? { unit: task.unit } : {}),
  }));
}

/** What moving the work did to the visit's length. A crew that already has the visit agreed to its hours. */
function roomWords(longer: { minutes: number; booked: boolean } | null): string {
  if (!longer) return "";
  return longer.booked ? ` It needs about ${longer.minutes} more minutes. Someone was already asked or booked for that visit, so its time didn't change: move the visit if they need longer.` : ` That visit is now ${longer.minutes} minutes longer.`;
}

/** When monthly or quarterly work that lost its visit should happen, or that the client agreed to skip it. */
export function DecideOwed({ owed, site, onDone }: { owed: Owed; site: Site | undefined; onDone: (words: string) => void }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.commercialContracts.decideOwed);
  const [jobId, setJobId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const visits = (site?.visits ?? []).filter((visit) => visit.jobId && visit.state === "scheduled");
  const run = (kind: "move" | "waive") => {
    setError(null);
    decide({ companyId, obligationId: owed._id, reason, decision: kind === "move" ? { kind, jobId: jobId as Id<"jobs"> } : { kind } })
      .then((result) => onDone(kind === "move" ? `${owed.task} is on another visit.${roomWords(result.longer)}` : `${owed.task} isn't owed for ${period(owed.period)}.`))
      .catch((caught: unknown) => setError(messageOf(caught)));
  };
  return (
    <div className="mt-2 grid gap-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <Select aria-label={`Move ${owed.task} to`} value={jobId} placeholder="Move to a visit" options={visits.map((visit) => ({ value: visit.jobId!, label: day(visit.date) }))} onValueChange={(next) => setJobId(next ?? "")} />
        <input className={fieldClass()} aria-label={`Reason for ${owed.task}`} placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!jobId || !reason.trim()} onClick={() => run("move")}>
          Move it
        </Button>
        <Button size="sm" variant="outline" disabled={!reason.trim()} onClick={() => run("waive")}>
          Client agreed to skip it
        </Button>
      </div>
      <FormError message={error} />
    </div>
  );
}

/** Changes what gets done from a day on: the preview comes first, and it waits for the Owner. */
export function Amend({ contract, site, onDone }: { contract: Contract; site: Site; onDone: (words: string) => void }) {
  const { companyId } = useCompany();
  const propose = useMutation(api.commercialContracts.proposeAmendment);
  const [rows, setRows] = useState<ScopeRow[]>(() => rowsOf(site));
  const [from, setFrom] = useState("");
  const [reason, setReason] = useState("");
  const [asked, setAsked] = useState<{ rows: ScopeRow[]; from: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const days = [...new Set(site.visits.map((visit) => weekdayOf(visit.date)))].sort();
  return (
    <div className="grid gap-3">
      <ScopeBuilder rows={rows} days={days} included={[]} onChange={(next) => { setRows(next); setAsked(null); }} />
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-strong">Starts on</span>
          <input type="date" className={fieldClass()} value={from} onChange={(e) => { setFrom(e.target.value); setAsked(null); }} />
        </label>
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-strong">Why it&apos;s changing</span>
          <input className={fieldClass()} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      </div>
      {asked ? <AmendPreview contract={contract} site={site} rows={asked.rows} from={asked.from} /> : null}
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={!from} onClick={() => setAsked({ rows: rows.filter((row) => row.task.trim()), from })}>
          See what changes
        </Button>
        <Button
          size="sm"
          disabled={!asked || !reason.trim()}
          onClick={() => {
            setError(null);
            propose({ companyId, contractId: contract._id, siteKey: site.key, rows: asked!.rows, effectiveFrom: asked!.from, reason })
              .then(() => onDone("The change is waiting for the Owner. Visits keep the current scope until it's approved."))
              .catch((caught: unknown) => setError(messageOf(caught)));
          }}
        >
          Propose this change
        </Button>
      </div>
    </div>
  );
}

function AmendPreview({ contract, site, rows, from }: { contract: Contract; site: Site; rows: ScopeRow[]; from: string }) {
  const { companyId } = useCompany();
  const preview = useQuery(api.commercialContracts.previewAmendment, { companyId, contractId: contract._id, siteKey: site.key, rows, effectiveFrom: from });
  if (!preview) return <p data-loading className="text-xs text-muted-foreground">Checking the change…</p>;
  const lines = [...preview.added.map((t) => `Added: ${t.task} (${t.when})`), ...preview.removed.map((t) => `Removed: ${t.task} (${t.when})`), ...preview.changed.map((t) => `Changed: ${t.task}${t.from === t.to ? "" : `, ${t.from} → ${t.to}`}`)];
  return (
    <div className="rounded-xl bg-muted/40 p-3 text-sm">
      {lines.length ? (
        <ul className="grid gap-1">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <p>Nothing is different from the current scope.</p>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        {preview.visits} booked visit{preview.visits === 1 ? "" : "s"} from {day(from)} get{preview.visits === 1 ? "s" : ""} the new tasks. {preview.keeps}
      </p>
    </div>
  );
}

/** A change waiting for the Owner, with how the client agreed. */
export function Proposed({ contract, change, onDone }: { contract: Contract; change: Contract["changes"][number]; onDone: (words: string) => void }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.commercialContracts.decideAmendment);
  const [agreed, setAgreed] = useState("");
  const [error, setError] = useState<string | null>(null);
  const run = (approve: boolean) => {
    setError(null);
    decide({ companyId, contractId: contract._id, version: change.version, approve, ...(approve ? { clientAgreed: agreed } : {}) })
      .then((result) => onDone(result.applied ? `The change applies from ${day(change.effectiveFrom)}. ${result.visits} booked visit${result.visits === 1 ? "" : "s"} updated.` : "The change was declined. The scope stays as it was."))
      .catch((caught: unknown) => setError(messageOf(caught)));
  };
  return (
    <li className="grid gap-2 rounded-xl border border-border p-3 text-sm">
      <p>
        <span className="font-medium text-strong">Change from {day(change.effectiveFrom)}</span>
        <span className="text-muted-foreground"> · {change.reason}</span>
      </p>
      {contract.role === "owner" ? (
        <>
          <input className={fieldClass()} aria-label="How the client agreed" placeholder="How the client agreed, such as an email from Jo on March 30" value={agreed} onChange={(e) => setAgreed(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!agreed.trim()} onClick={() => run(true)}>
              Approve change
            </Button>
            <Button size="sm" variant="outline" onClick={() => run(false)}>
              Decline
            </Button>
          </div>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">Waiting for the Owner.</p>
      )}
      <FormError message={error} />
    </li>
  );
}

/** One site's month, asked for as it is turned to. */
function SiteMonth({ contract, site, children }: { contract: Contract; site: Site; children?: React.ReactNode }) {
  const { companyId } = useCompany();
  const next = site.visits.find((visit) => visit.jobId)?.date ?? site.visits[0]?.date ?? null;
  const [month, setMonth] = useState(next?.slice(0, 7) ?? new Date().toISOString().slice(0, 7));
  const data = useStableQuery(api.commercialContracts.month, { companyId, contractId: contract._id, siteKey: site.key, month });
  return (
    <ScopeCalendar month={month} days={data?.days} tasks={site.tasks} next={next} onMonth={setMonth}>
      {children}
    </ScopeCalendar>
  );
}

/**
 * What the client was promised, on a calendar, and the monthly and quarterly work still owed. `siteKey`: only that site, for
 * the building's own page.
 */
export function ContractPanel({ setupId, siteKey }: { setupId: Id<"serviceSetups">; siteKey?: string }) {
  const { companyId } = useCompany();
  const contract = useQuery(api.commercialContracts.forSetup, { companyId, setupId });
  const [amending, setAmending] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  if (!contract) return null;
  const manager = contract.role !== "office";
  const mine = (key: string) => siteKey === undefined || key === siteKey;
  const waiting = contract.changes.filter((change) => change.state === "proposed" && mine(change.siteKey));
  const agreed = contract.changes.filter((change) => change.upcoming && mine(change.siteKey));
  const owed = contract.owed.filter((row) => mine(row.siteKey));
  const done = (words: string) => {
    setSaid(words);
    setAmending(null);
    setDeciding(null);
  };
  return (
    <div className="mt-4 grid gap-4">
      {said ? (
        <p role="status" className="rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-sm text-strong">
          {said}
        </p>
      ) : null}
      {waiting.length ? (
        <Panel title="Changes to decide">
          <ul className="grid gap-2">
            {waiting.map((change) => (
              <Proposed key={change.version} contract={contract} change={change} onDone={done} />
            ))}
          </ul>
        </Panel>
      ) : null}
      {contract.sites.filter((site) => mine(site.key)).map((site) => (
        <Panel
          key={site.key}
          className={site.tasks.length ? undefined : "hidden"}
          title={`What gets done · ${site.label}`}
          action={
            manager && site.started && amending !== site.key ? (
              <Button size="sm" variant="outline" onClick={() => setAmending(site.key)}>
                Change scope
              </Button>
            ) : undefined
          }
        >
          {agreed.filter((change) => change.siteKey === site.key).map((change) => (
            <p key={change.version} className="mb-3 text-sm text-muted-foreground">
              <span className="font-medium text-strong">Changes from {day(change.effectiveFrom)}</span> · {change.reason.replace(/[.\s]+$/, "")}. The calendar shows it from that day; the list beside it is what applies today.
            </p>
          ))}
          {site.started ? (
            <SiteMonth contract={contract} site={site} />
          ) : (
            <>
              <ul className="grid gap-x-10 gap-y-2 md:grid-cols-2">
                {site.tasks.map((task) => (
                  <li key={task.id} className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 text-strong">
                      {task.task}
                      {task.zone ? <span className="text-muted-foreground"> · {task.zone}</span> : null}
                    </span>
                    <span className="shrink-0 text-right text-xs text-muted-foreground">{task.when}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-muted-foreground">Visits appear here on a calendar once service starts.</p>
            </>
          )}
          {amending === site.key ? (
            <div className="mt-4 border-t border-border pt-3">
              <Amend contract={contract} site={site} onDone={done} />
            </div>
          ) : null}
        </Panel>
      ))}
      {owed.length ? (
        <Panel title="Monthly and quarterly work">
          <ul className="divide-y divide-border">
            {owed.map((row) => (
              <li key={row._id} className="py-2.5 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="min-w-0">
                    <span className="font-medium text-strong">{row.task}</span>
                    <span className="block text-xs text-muted-foreground">
                      {contract.sites.length > 1 && siteKey === undefined ? `${contract.sites.find((site) => site.key === row.siteKey)?.label ?? ""} · ` : ""}
                      {period(row.period)}, due {day(row.dueDate)}
                      {row.reason ? ` · ${row.reason}` : ""}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <Chip tone={TONE[row.state]}>{row.words}</Chip>
                    {manager && row.state === "needs_decision" && deciding !== row._id ? (
                      <Button size="sm" variant="outline" onClick={() => setDeciding(row._id)}>
                        Decide
                      </Button>
                    ) : null}
                  </span>
                </div>
                {deciding === row._id ? <DecideOwed owed={row} site={contract.sites.find((site) => site.key === row.siteKey)} onDone={done} /> : null}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {/* Money, the report and the term are the whole contract's, so they stay on its own page. */}
      {siteKey === undefined && contract.sites.some((site) => site.started) ? (
        <>
          {contract.role === "owner" ? <ContractMoney contractId={contract._id} /> : null}
          {manager ? <ClientReport contractId={contract._id} /> : null}
          <ContractCommitments contractId={contract._id} />
          <ContractRenewal contractId={contract._id} />
        </>
      ) : null}
    </div>
  );
}
