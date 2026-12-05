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
import { MAX_MINUTES } from "../../../../convex/lib/value/report";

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

function Stat({ label, value, note, testId }: { label: string; value: string; note: string; testId: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-background p-4" data-testid={testId}>
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className="font-heading text-2xl tracking-tight text-strong tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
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
  const parsed = Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, Number(value)]));
  const valid = Object.values(parsed).every((value) => Number.isInteger(value) && value >= 0 && value <= MAX_MINUTES);
  return (
    <div className="flex flex-col gap-3 border-t border-border pt-4">
      <p className="text-sm font-medium text-strong">Your minutes per item</p>
      <p className="text-sm text-muted-foreground">How long each would take someone at your company by hand. Only the hours estimate changes; the counts and what you paid don’t.</p>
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
      {!valid ? <p className="text-sm text-red-700">Each must be a whole number from 0 to {MAX_MINUTES}.</p> : null}
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={!valid || busy} onClick={() => void run(async () => { await save({ companyId, minutes: parsed }); onDone(); })}>
          Save minutes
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
 * What Selestial did for the company, for the Owner: what they paid, the work on record as done (each with
 * what confirmed it), and the hours it would take a person at the Owner's own minutes. Hours and money sit
 * side by side and are never subtracted into a "saving".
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
      title="What Selestial did"
      action={<SegmentedControl label="Period" hideLabel density="compact" value={period} options={PERIODS} onChange={setPeriod} />}
    >
      {!report ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Cost cost={report.cost} />
            <Stat
              label="Verified work"
              value={report.anyWork ? report.work.reduce((sum, row) => sum + row.count, 0).toLocaleString("en-US") : "None yet"}
              note="Counted only where someone other than the agent confirmed the outcome."
              testId="value-work"
            />
            <Stat
              label="Estimated hours"
              value={report.hours === null ? "—" : `${report.hours.toLocaleString("en-US")} h`}
              note={report.hours === null ? "Nothing to estimate until there is verified work." : `An estimate at ${report.customized ? "your" : "starting"} minutes per item, not a measurement.`}
              testId="value-hours"
            />
          </div>

          {report.anyWork ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[34rem] text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Work</th>
                    <th className="py-2 pr-3 font-medium">What confirmed it</th>
                    <th className="py-2 pr-3 text-right font-medium">Count</th>
                    <th className="py-2 pr-3 text-right font-medium">Minutes each</th>
                    <th className="py-2 text-right font-medium">Hours</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {report.work.map((row) => (
                    <tr key={row.key} data-testid={`value-row-${row.key}`}>
                      <td className="py-2.5 pr-3 font-medium text-strong">{row.label}</td>
                      <td className="py-2.5 pr-3 text-muted-foreground">{row.verifiedBy}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{row.count.toLocaleString("en-US")}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{row.minutes}</td>
                      <td className="py-2.5 text-right tabular-nums">{row.hours.toLocaleString("en-US")}</td>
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
            Hours are your minutes times the verified counts. Selestial doesn’t turn them into a saving: what an hour costs you, and whether the work would have been done at all, are yours to judge.
          </p>

          {editing ? (
            <Minutes key={`${report.updatedAt ?? "default"}`} report={report} onDone={() => setEditing(false)} />
          ) : (
            <div>
              <Button variant="outline" size="sm" onClick={() => setEditing(true)} data-testid="value-edit-minutes">
                Change the minutes
              </Button>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
