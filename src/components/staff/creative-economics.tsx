"use client";

/**
 * Staff › Creative economics (convex/creativeEconomics.ts). Admins only; the server refuses everyone else. What creative
 * sets really cost and earned comes first. What-if figures sit in their own striped panels, marked Simulated, and never
 * share a table with real ones. Nothing here can turn a rate on.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState, type ReactNode } from "react";

import { FormError, messageOf, TextInput } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

type Data = FunctionReturnType<typeof api.creativeEconomics.overview>;

const usd = (cents: number | null | undefined, digits = 2) => (cents === null || cents === undefined ? "Unknown" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(cents / 100));
const pct = (bps: number | null | undefined) => (bps === null || bps === undefined ? "Not known" : `${(bps / 100).toFixed(1)}%`);
/** A total that leaves things out says so, and one made only of unknowns is not zero. */
const known = (row: { knownCents: number; unknown: number }) => (row.unknown === 0 ? usd(row.knownCents) : row.knownCents ? `At least ${usd(row.knownCents)}` : "Unknown");
const num = (value: number) => value.toLocaleString("en-US");
const when = (at: number) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const LABELS: Record<string, string> = { MEASURED: "Measured", ESTIMATED: "Estimated", ASSUMED: "Assumed", SIMULATED: "Simulated", UNKNOWN: "Unknown" };
const Tag = ({ label }: { label: string }) => <Badge variant={label === "MEASURED" ? "success" : label === "ESTIMATED" ? "secondary" : "warning"}>{LABELS[label] ?? label}</Badge>;

function months(): { value: string; label: string }[] {
  const now = new Date();
  return Array.from({ length: 12 }, (_, back) => {
    const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    return { value: at.toISOString().slice(0, 7), label: at.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) };
  });
}

export function CreativeEconomics() {
  const [choices] = useState(months);
  const [month, setMonth] = useState(choices[0].value);
  const data = useQuery(api.creativeEconomics.overview, { month });
  return (
    <>
      <PageHeader
        title="Creative economics"
        lead="What creative sets cost to make and what they earned. Admins only."
        actions={
          <select className="h-9 rounded-lg border border-border bg-background px-2 text-sm max-sm:h-11 max-sm:text-base" value={month} onChange={(event) => setMonth(event.target.value)} aria-label="Month">
            {choices.map((row) => (
              <option key={row.value} value={row.value}>{row.label}</option>
            ))}
          </select>
        }
      />
      {data === undefined ? <Skeleton className="h-96 rounded-2xl" /> : <Body data={data} />}
    </>
  );
}

function Body({ data }: { data: Data }) {
  const { observed } = data;
  const [quote, setQuote] = useState<string | null>(null);
  return (
    <div className="grid gap-5">
      {data.flags.length ? (
        <Panel title="Needs a look">
          <ul className="grid gap-3 text-sm">
            {data.flags.map((flag) => (
              <li key={flag.words} className="grid gap-0.5">
                <span className="flex flex-wrap items-center gap-2 font-medium text-strong">
                  <Badge variant={flag.level === "warning" ? "warning" : "secondary"}>{flag.level === "warning" ? "Check" : "Note"}</Badge> {flag.words}
                </span>
                <span className="text-muted-foreground">{flag.action}</span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel title="This month">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          <Figure name="Cost known" value={known(observed.total)} />
          <Figure name="Still open with a provider" value={usd(observed.total.unresolvedCents)} />
          <Figure name="Pieces with no known cost" value={num(observed.total.unknown)} warn={observed.total.unknown > 0} />
          <Figure name="Credits charged" value={num(observed.chargedCredits)} note={observed.heldCredits ? `${num(observed.heldCredits)} more held` : undefined} />
        </dl>
        <ul className="mt-5 grid gap-1 border-t border-border pt-4 text-sm text-muted-foreground">
          {data.missing.map((line) => (
            <li key={line}>{line}</li>
          ))}
          {data.truncated ? <li className="text-warning-foreground">There were more jobs than one read holds, so this month is incomplete.</li> : null}
        </ul>
      </Panel>

      <Panel title="By kind of ad" flush>
        <Table
          head={["Kind", "Finished", "Failed", "Finish rate", "Cost known", "Cost for each finished", "Off estimate"]}
          rows={observed.formats.map((row) => [row.label, num(row.delivered), num(row.failed), pct(row.successBps), known(row), row.costPerDeliveredCents === null ? "None yet" : row.costKnown ? usd(row.costPerDeliveredCents) : row.costPerDeliveredCents ? `At least ${usd(row.costPerDeliveredCents)}` : "Unknown", pct(row.estimateErrorBps)])}
        />
      </Panel>

      <Panel title="By company" flush>
        {observed.companies.length ? (
          <Table
            head={["Company", "Plan", "Revenue", "How it's known", "Creative cost", "No known cost", "Share of revenue"]}
            rows={observed.companies.map((row) => [row.name, row.plan === "none" ? "No plan" : row.plan, usd(row.revenueCents), <span key="b" className="flex min-w-72 items-center gap-2 whitespace-normal"><Tag label={row.revenueLabel} /> <span className="text-left text-xs text-muted-foreground">{row.revenueBasis}</span></span>, usd(row.creative.knownCents + row.creative.unresolvedCents), num(row.creative.unknown), row.creative.unknown ? `At least ${pct(row.creativeShareOfRevenueBps)}` : pct(row.creativeShareOfRevenueBps)])}
          />
        ) : (
          <Empty>No company made a set this month.</Empty>
        )}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="By model" flush>
          {observed.models.length ? <Table head={["Model", "Jobs", "Failed", "Cost known", "Unknown"]} rows={observed.models.map((row) => [row.key, num(row.jobs), num(row.failed), known(row), num(row.unknown)])} /> : <Empty>No jobs this month.</Empty>}
        </Panel>
        <Panel title="By plan" flush>
          {observed.plans.length ? <Table head={["Plan", "Jobs", "Cost known", "Unknown"]} rows={observed.plans.map((row) => [row.key === "none" ? "No plan" : row.key, num(row.jobs), known(row), num(row.unknown)])} /> : <Empty>No jobs this month.</Empty>}
        </Panel>
      </div>

      <OpenCharges rows={observed.open} />

      <Panel title="Follow one approval">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setQuote(String(new FormData(event.currentTarget).get("quote") ?? "").trim() || null);
          }}
        >
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium text-strong">
            Quote id
            <TextInput name="quote" autoComplete="off" />
          </label>
          <Button type="submit" variant="outline" className="max-sm:h-11">Show it</Button>
        </form>
        {quote ? <Trace key={quote} quoteId={quote} /> : null}
      </Panel>

      <Rates data={data} />
      <Simulator />

      <Panel title="Switches">
        <ul className="grid gap-1.5 text-sm">
          {([["Creating sets", data.switches.sets], ["Ad renderer", data.switches.worker], ["Premium pictures", data.switches.premiumPictures], ["Premium clips", data.switches.premiumClips], ["Higgsfield key", data.switches.premiumKey]] as const).map(([name, on]) => (
            <li key={name} className="flex items-center justify-between gap-4">
              <span>{name}</span>
              <span className={on ? "font-medium text-success-foreground" : "text-muted-foreground"}>{typeof on === "number" ? `On for ${on} ${on === 1 ? "company" : "companies"}` : on ? "On" : "Off"}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-muted-foreground">Set on the backend, one at a time. Turning one off stops new work and lets what has started finish.</p>
      </Panel>
    </div>
  );
}

const Figure = ({ name, value, note, warn }: { name: string; value: string; note?: string; warn?: boolean }) => (
  <div className="grid content-start gap-1">
    <dt className="text-xs text-muted-foreground">{name}</dt>
    <dd className={cn("text-xl font-semibold tracking-[-0.02em] tabular-nums", warn ? "text-warning-foreground" : "text-strong")}>{value}</dd>
    {note ? <dd className="text-xs text-muted-foreground">{note}</dd> : null}
  </div>
);
const Empty = ({ children }: { children: string }) => <p className="px-5 py-6 text-center text-sm text-muted-foreground">{children}</p>;

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={`${head[0]} table`}>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr className="border-b border-border">
            {head.map((name, index) => (
              <th key={name} scope="col" className={cn("px-3 py-2 font-medium whitespace-nowrap first:pl-4 last:pr-4", index > 0 && "text-right")}>{name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, row) => (
            <tr key={row} className="border-b border-border/60 last:border-b-0">
              {cells.map((cell, index) => (
                <td key={index} className={cn("px-3 py-2 whitespace-nowrap first:pl-4 last:pr-4", index === 0 ? "font-medium text-strong" : "text-right tabular-nums [&>span]:justify-end")}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Anything worked out from typed-in or assumed numbers. Striped and marked, so it can't be read as a result. */
function WhatIf({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="rounded-2xl border border-dashed border-warning/60 bg-[repeating-linear-gradient(135deg,transparent_0_14px,color-mix(in_oklab,var(--warning)_5%,transparent)_14px_28px)]">
      <div className="grid gap-1.5 px-5 pt-5">
        <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold text-strong">{title} <Badge variant="warning">Simulated</Badge></h2>
        <p className="max-w-3xl text-sm text-muted-foreground">{lead}</p>
      </div>
      <div className="py-4">{children}</div>
    </section>
  );
}

function OpenCharges({ rows }: { rows: Data["observed"]["open"] }) {
  const settle = useMutation(api.creativeEconomics.settleCost);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Panel title="Open charges" flush>
      {rows.length ? (
        <ul className="divide-y divide-border/60">
          {rows.map((row) => (
            <li key={row.jobId} className="grid gap-2 px-5 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="font-medium text-strong">{row.model}</span>
                <span className="text-muted-foreground">{when(row.at)}</span>
                <span className="tabular-nums">{row.estimateCents === null ? "No estimate" : `Estimated ${usd(row.estimateCents)}`}</span>
                {row.stuck ? <Badge variant="warning">Over a day</Badge> : null}
                <Button size="sm" variant="ghost" className="ml-auto max-sm:h-11" onClick={() => setOpen(open === row.jobId ? null : row.jobId)}>{open === row.jobId ? "Close" : "Settle it"}</Button>
              </div>
              <p className="text-xs break-all text-muted-foreground">{row.requestId ? `Request ${row.requestId}` : "The provider never gave a request id"}{row.correlationId ? ` · correlation ${row.correlationId}` : ""}</p>
              {open === row.jobId ? (
                <form
                  className="grid gap-2 sm:grid-cols-[10rem_1fr_auto] sm:items-end"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    const dollars = Number(form.get("usd"));
                    setBusy(true);
                    setError(null);
                    settle({ jobId: row.jobId as Id<"mediaJobs">, micros: Math.round(dollars * 1_000_000), note: String(form.get("note") ?? "") })
                      .then(() => setOpen(null))
                      .catch((caught: unknown) => setError(messageOf(caught)))
                      .finally(() => setBusy(false));
                  }}
                >
                  <label className="grid gap-1 text-xs font-medium text-strong">What was billed, in dollars<TextInput name="usd" inputMode="decimal" required pattern="\d+(\.\d{1,6})?" title="Dollars, such as 1.182. Use 0 if nothing was billed." /></label>
                  <label className="grid gap-1 text-xs font-medium text-strong">Where that figure is from<TextInput name="note" required minLength={5} maxLength={300} /></label>
                  <Button type="submit" variant="primary" className="max-sm:h-11" loading={busy}>Save</Button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <Empty>Every charge is settled.</Empty>
      )}
      <FormError message={error} />
    </Panel>
  );
}

function Trace({ quoteId }: { quoteId: string }) {
  const data = useQuery(api.creativeEconomics.trace, { quoteId });
  if (data === undefined) return <Skeleton className="mt-4 h-40 rounded-xl" />;
  if (data === null) return <p role="status" className="mt-4 text-sm text-muted-foreground">There is no approval with that id.</p>;
  return (
    <div className="mt-5 grid gap-4 border-t border-border pt-4 text-sm">
      <p>
        Quote {data.number}, rate card {data.rateCard}. <strong className="text-strong">{num(data.approvedCredits)} credits approved, {num(data.chargedCredits)} charged, {num(data.returnedCredits)} not charged.</strong> Known cost {usd(data.cost.knownCents)}{data.cost.unknown ? `, and ${data.cost.unknown} ${data.cost.unknown === 1 ? "piece has" : "pieces have"} no known cost` : ""}.
      </p>
      <ul className="grid gap-3">
        {data.lines.map((line, index) => (
          <li key={line.itemId ?? index} className="grid gap-1.5">
            <p className="flex flex-wrap gap-x-3 font-medium text-strong">{line.title} <span className="font-normal text-muted-foreground tabular-nums">{line.hold ? `${line.hold.charged} of ${line.approvedCredits} credits · ${line.hold.settlement}` : !line.made ? "Left out: it needed something first" : line.approvedCredits ? "Never held" : "Free"}</span></p>
            <ul className="grid gap-0.5 text-xs text-muted-foreground">
              {line.pieces.map((piece) => (
                <li key={piece.jobId} className="flex flex-wrap gap-x-3">
                  <span>{piece.model}</span>
                  <span>{piece.state}</span>
                  <span className="tabular-nums">{piece.cost?.micros === null || piece.cost?.micros === undefined ? "cost unknown" : `${usd(piece.cost.micros / 10_000, 4)} ${piece.cost.state}`}</span>
                  {piece.sharedWith ? <span>shared with {piece.sharedWith} more</span> : null}
                  {piece.requestId ? <span className="break-all">{piece.requestId}</span> : null}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Rates({ data }: { data: Data }) {
  return (
    <WhatIf title="What each kind of ad would have to charge" lead={`Worked out at a ${pct(data.targets.targetHighBps)} margin on the source of credits that earns least. A draft to read. Publishing one is a new rate card the owner approves.`}>
      <Table
        head={["Kind", "Planned cost", "How it's known", "Credits needed", "At the 70% floor", "Decided by", "Expected margin", "If costs run half higher"]}
        rows={data.rates.map((row) => [row.label, usd(row.plannedCents), <Tag key="t" label={row.costLabel} />, row.recommendedCredits === null ? "None works" : num(row.recommendedCredits), row.floorCredits === null ? "None works" : num(row.floorCredits), row.limitedBy ?? "Not known", pct(row.expectedMarginBps), pct(row.stressMarginBps)])}
      />
      <ul className="grid gap-1 px-5 pt-4 text-sm text-muted-foreground">
        {[...new Set(data.rates.flatMap((row) => row.blockers))].map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </WhatIf>
  );
}

const START = { operate: 50, operateEarly: 40, expand: 10, usage: 60, creativeShare: 30, creativeCost: 1.2, otherCost: 0.8, retry: 30, overhead: 15_000 };
const INPUTS: { key: keyof typeof START; label: string }[] = [
  { key: "operate", label: "Operate companies, %" },
  { key: "operateEarly", label: "Early-price companies, %" },
  { key: "expand", label: "Expand companies, %" },
  { key: "usage", label: "Included credits used, %" },
  { key: "creativeShare", label: "Used on creative sets, %" },
  { key: "creativeCost", label: "Creative cost for each credit, ¢" },
  { key: "otherCost", label: "Other work's cost for each credit, ¢" },
  { key: "retry", label: "Paid work that fails, %" },
  { key: "overhead", label: "Running the business, $ a month" },
];

function Simulator() {
  const [typed, setTyped] = useState<Record<keyof typeof START, string>>(() => Object.fromEntries(Object.entries(START).map(([key, value]) => [key, String(value)])) as Record<keyof typeof START, string>);
  const [run, setRun] = useState(START);
  const valid = Object.values(typed).every((value) => value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0) && Number(typed.operate) + Number(typed.operateEarly) + Number(typed.expand) > 0;
  const bps = (value: number) => Math.min(10_000, Math.round(value * 100));
  const data = useQuery(api.creativeEconomics.simulate, { operate: bps(run.operate), operateEarly: bps(run.operateEarly), expand: bps(run.expand), usageBps: bps(run.usage), creativeShareBps: bps(run.creativeShare), creativeMicrosPerCredit: Math.min(1_000_000, Math.round(run.creativeCost * 10_000)), otherMicrosPerCredit: Math.min(1_000_000, Math.round(run.otherCost * 10_000)), retryBps: Math.min(50_000, Math.round(run.retry * 100)), overheadCents: Math.min(1_000_000_000, Math.round(run.overhead * 100)) });
  return (
    <WhatIf title="If there were this many companies" lead="Made-up companies on real plan prices. Change the numbers to try a case. Gross margin leaves out running the business, which has its own column.">
      <form
        className="grid gap-3 px-5 pb-4 sm:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) setRun(Object.fromEntries(Object.entries(typed).map(([key, value]) => [key, Number(value)])) as typeof START);
        }}
      >
        {INPUTS.map((input) => (
          <label key={input.key} className="grid gap-1 text-xs font-medium text-strong">
            {input.label}
            <TextInput inputMode="decimal" value={typed[input.key]} onChange={(event) => setTyped({ ...typed, [input.key]: event.target.value })} />
          </label>
        ))}
        <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
          <Button type="submit" variant="outline" className="max-sm:h-11" disabled={!valid}>Work it out</Button>
          {valid ? null : <span className="text-sm text-warning-foreground">Every box needs a number, and at least one plan needs a share.</span>}
        </div>
      </form>
      {data === undefined ? <Skeleton className="mx-5 h-40 rounded-xl" /> : (
        <Table
          head={["Companies", "Revenue", "Payment fees", "Other delivery", "Creative cost", "Other AI cost", "Gross profit", "Gross margin", "Running the business", "What's left"]}
          rows={data.rows.map((row) => [num(row.companies), usd(row.revenueCents, 0), usd(row.feesCents, 0), usd(row.nonCreditCents, 0), usd(row.creativeCents, 0), usd(row.otherCents, 0), usd(row.grossProfitCents, 0), pct(row.grossMarginBps), usd(row.overheadCents, 0), usd(row.operatingResultCents, 0)])}
        />
      )}
    </WhatIf>
  );
}
