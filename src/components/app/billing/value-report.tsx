"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import { MAX_HOURLY_CENTS, MAX_MINUTES } from "../../../../convex/lib/value/report";

type Report = FunctionReturnType<typeof api.valueReport.view>;
type Period = "30" | "90" | "365";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PERIODS: { id: Period; label: string }[] = [
  { id: "30", label: "Last 30 days" },
  { id: "90", label: "Last 90 days" },
  { id: "365", label: "Last 12 months" },
];

const dollars = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

function Stat({ label, value, note, testId, tone = "plain" }: { label: string; value: string; note: string; testId: string; tone?: "plain" | "good" | "warn" }) {
  return (
    <div
      className={
        tone === "good"
          ? "flex min-w-0 flex-col gap-1 rounded-xl border border-success/30 bg-success/8 p-4"
          : tone === "warn"
            ? "flex min-w-0 flex-col gap-1 rounded-xl border border-warning/40 bg-warning/10 p-4"
            : "flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-background p-4"
      }
      data-testid={testId}
    >
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className={tone === "good" ? "font-heading text-2xl tracking-tight text-success-foreground tabular-nums" : "font-heading text-2xl tracking-tight text-strong tabular-nums"}>{value}</p>
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
  );
}

function ByHand({ report }: { report: Report }) {
  if (report.byHandCents === null) return <Stat label="Cost to do it by hand" value="—" note="Nothing to price until there is verified work." testId="value-by-hand" />;
  const basis = report.customized ? "your" : "starting";
  return (
    <Stat
      label="Cost to do it by hand"
      value={dollars(report.byHandCents)}
      note={`An estimate: ${(report.hours ?? 0).toLocaleString("en-US")} hours of office time at ${dollars(report.hourlyCents)} an hour, from ${basis} values.`}
      testId="value-by-hand"
    />
  );
}

function Saving({ report }: { report: Report }) {
  if (!report.cost.available) return <Stat label="Estimated saving" value="Not available" note="Shown once what you paid can be read from billing." testId="value-saving" />;
  if (!report.comparison) return <Stat label="Estimated saving" value="—" note="Shown once there is verified work to compare." testId="value-saving" />;
  const { savingCents, multiple } = report.comparison;
  if (savingCents < 0)
    return <Stat label="Estimated saving" value={`−${dollars(-savingCents)}`} tone="warn" note="In this period Selestial cost more than this work would by hand. Longer periods and more verified work change this." testId="value-saving" />;
  return (
    <Stat
      label="Estimated saving"
      value={dollars(savingCents)}
      tone="good"
      note={multiple !== null ? `The work would cost ${multiple.toLocaleString("en-US")}× what you paid Selestial, done by hand.` : "Nothing was paid to Selestial in this period."}
      testId="value-saving"
    />
  );
}

function Cost({ cost }: { cost: Report["cost"] }) {
  if (!cost.available) return <Stat label="Paid to Selestial" value="Not available" note={cost.why} testId="value-paid" />;
  const used = [cost.creditsUsed ? `${cost.creditsUsed.toLocaleString("en-US")} AI credits` : null, cost.messagingCents ? `${dollars(cost.messagingCents)} of messaging` : null].filter(Boolean).join(" and ");
  const note = [
    `${plural(cost.paidInvoices, "paid invoice")}, as billing lists them.`,
    used ? `Used from your balances: ${used}.` : null,
    cost.stale ? "Billing hasn't refreshed lately, so this may be behind." : null,
    cost.otherCurrency ? "Invoices in another currency aren't added in." : null,
  ]
    .filter(Boolean)
    .join(" ");
  return <Stat label="Paid to Selestial" value={dollars(cost.paidCents)} note={note} testId="value-paid" />;
}

function Minutes({ report, onDone }: { report: Report; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.valueReport.saveMinutes);
  const { busy, error, run } = useRun();
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(report.work.map((row) => [row.key, String(row.minutes)])));
  const [hourly, setHourly] = useState(() => (report.hourlyCents / 100).toFixed(2).replace(/\.00$/, ""));
  const parsed = Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, Number(value)]));
  const hourlyCents = /^\d{1,3}(\.\d{0,2})?$/.test(hourly.trim()) ? Math.round(Number(hourly) * 100) : NaN;
  const hourlyValid = Number.isInteger(hourlyCents) && hourlyCents >= 0 && hourlyCents <= MAX_HOURLY_CENTS;
  const valid = Object.values(parsed).every((value) => Number.isInteger(value) && value >= 0 && value <= MAX_MINUTES) && hourlyValid;
  return (
    <div className="flex flex-col gap-3 border-t border-border pt-4">
      <p className="text-sm font-medium text-strong">What an hour costs you</p>
      <label htmlFor="value-hourly" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm sm:max-w-md">
        <span className="min-w-0">
          <span className="block font-medium text-strong">Office time, per hour</span>
          <span className="block text-xs text-muted-foreground">Wage plus payroll taxes for whoever would do this work.</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
          $
          <TextInput id="value-hourly" inputMode="decimal" className="w-20 text-right tabular-nums" value={hourly} onChange={(event) => setHourly(event.target.value.replace(/[^\d.]/g, "").slice(0, 6))} />
          /h
        </span>
      </label>
      {!hourlyValid ? <p className="text-sm text-red-700">The hourly cost must be from $0 to ${MAX_HOURLY_CENTS / 100}.</p> : null}
      <p className="pt-1 text-sm font-medium text-strong">Your minutes per item</p>
      <p className="text-sm text-muted-foreground">How long each would take someone at your company by hand. Only the estimates change; the counts and what you paid don’t.</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {report.work.map((row) => (
          <li key={row.key} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
            <label htmlFor={`minutes-${row.key}`} className="min-w-0 text-sm">
              <span className="block font-medium text-strong">{row.label}</span>
              <span className="block text-xs text-muted-foreground">{row.assumption}</span>
            </label>
            <span className="flex shrink-0 items-center gap-1.5 text-sm text-muted-foreground">
              <TextInput id={`minutes-${row.key}`} inputMode="numeric" className="w-16 text-right tabular-nums" value={draft[row.key] ?? ""} onChange={(event) => setDraft((all) => ({ ...all, [row.key]: event.target.value.replace(/[^\d]/g, "").slice(0, 3) }))} />
              min
            </span>
          </li>
        ))}
      </ul>
      {!Object.values(parsed).every((value) => Number.isInteger(value) && value >= 0 && value <= MAX_MINUTES) ? <p className="text-sm text-red-700">Each must be a whole number from 0 to {MAX_MINUTES}.</p> : null}
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={!valid || busy} onClick={() => void run(async () => { await save({ companyId, minutes: parsed, hourlyCents }); onDone(); })}>
          Save
        </Button>
        {report.customized ? (
          <Button variant="outline" disabled={busy} onClick={() => void run(async () => { await save({ companyId, minutes: {}, reset: true }); onDone(); })}>
            Back to starting values
          </Button>
        ) : null}
        <Button variant="ghost" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/**
 * Cost to fulfill, for the Owner: what the verified work would cost done by hand (counts × minutes × the
 * hourly cost, both the Owner's to change), what was paid to Selestial, and the estimated saving between them.
 * The counts and the money paid are facts from the records; the cost by hand and the saving are estimates
 * and say so. A saving is never shown when what was paid can't be read.
 */
export function ValueReport() {
  const { companyId } = useCompany();
  const now = useNow();
  const [period, setPeriod] = useState<Period>("30");
  const [editing, setEditing] = useState(false);
  // The hour, not the minute, so the report isn't read again every minute.
  const to = now ? Math.floor(now / HOUR) * HOUR + HOUR : null;
  const report = useQuery(api.valueReport.view, to ? { companyId, from: to - Number(period) * DAY, to } : "skip");
  return (
    <Panel
      title="Cost to fulfill: by hand vs. with Selestial"
      action={<SegmentedControl label="Period" hideLabel density="compact" value={period} options={PERIODS} onChange={setPeriod} />}
    >
      {!report ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <ByHand report={report} />
            <Cost cost={report.cost} />
            <Saving report={report} />
          </div>
          <p className="text-sm text-muted-foreground" data-testid="value-work">
            {report.anyWork
              ? `${report.work.reduce((sum, row) => sum + row.count, 0).toLocaleString("en-US")} pieces of verified work, ${(report.hours ?? 0).toLocaleString("en-US")} hours your team didn’t spend. Counted only where someone other than the agent confirmed the outcome.`
              : "No verified work yet. Work is counted only where someone other than the agent confirmed the outcome."}
          </p>

          {report.anyWork ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Work</th>
                    <th className="py-2 pr-3 font-medium">What confirmed it</th>
                    <th className="py-2 pr-3 text-right font-medium">Count</th>
                    <th className="py-2 pr-3 text-right font-medium">Minutes each</th>
                    <th className="py-2 pr-3 text-right font-medium">Hours</th>
                    <th className="py-2 text-right font-medium">By hand</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {report.work.map((row) => (
                    <tr key={row.key} data-testid={`value-row-${row.key}`}>
                      <td className="py-2.5 pr-3 font-medium text-strong">{row.label}</td>
                      <td className="py-2.5 pr-3 text-muted-foreground">{row.verifiedBy}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{row.count.toLocaleString("en-US")}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{row.minutes}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{row.hours.toLocaleString("en-US")}</td>
                      <td className="py-2.5 text-right tabular-nums">{dollars(row.byHandCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border p-5 text-sm" data-testid="value-empty">
              <p className="font-medium text-strong">No verified work in this period yet</p>
              <p className="mt-1 text-muted-foreground">
                Work shows here once it has an outcome someone else confirmed: a text the provider delivered, a cleaner accepting a visit through their link, a booking confirmed, a crew’s visit report. Nothing is estimated from work that hasn’t happened.
              </p>
            </div>
          )}

          {report.truncated ? <p className="text-xs text-muted-foreground">This period has more records than the report reads at once, so the counts are at least these. Choose a shorter period for exact numbers.</p> : null}
          <p className="text-xs text-muted-foreground">
            Cost by hand is verified count × minutes each × {dollars(report.hourlyCents)} an hour{report.customized ? "" : " (starting values: change them to match your company)"}. The saving is that cost minus what billing lists as paid to Selestial in the period.
          </p>

          {editing ? (
            <Minutes key={`${report.updatedAt ?? "default"}`} report={report} onDone={() => setEditing(false)} />
          ) : (
            <div>
              <Button variant="outline" size="sm" onClick={() => setEditing(true)} data-testid="value-edit-minutes">
                Change the hourly cost and minutes
              </Button>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
