"use client";

/**
 * Staff › Account Economics (convex/economics.ts). Admins only; the server refuses everyone else. Revenue, actual
 * and estimated provider costs, missing costs, allocated shared costs and contribution margins, per company and
 * month, on one stated basis. A cost Selestial can't state is shown as missing, never as zero.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

type Overview = Extract<FunctionReturnType<typeof api.economics.overview>, { available: true }>;
type Detail = Extract<FunctionReturnType<typeof api.economics.company>, { available: true }>;

const usd = (cents: number | null) => (cents === null ? "Unknown" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: Math.abs(cents) < 100 ? 4 : 2 }).format(cents / 100));
const when = (at: number | null) => (at ? new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
const METHOD: Record<string, string> = { equal_per_active_company: "Equal per active company", by_ai_cost_share: "By share of AI cost", by_message_share: "By share of messaging cost" };

function months(): string[] {
  const now = new Date();
  return Array.from({ length: 13 }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
}
const monthLabel = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

function useMonth(): [string, (month: string) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params.get("month");
  const month = raw && /^\d{4}-\d{2}$/.test(raw) ? raw : months()[0];
  return [month, (next) => router.push(`${pathname}?month=${next}`, { scroll: false })];
}

function MonthPicker({ month, onChange }: { month: string; onChange: (month: string) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-muted-foreground">
      Month (UTC)
      <select value={month} onChange={(event) => onChange(event.target.value)} className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-strong">
        {months().map((m) => (
          <option key={m} value={m}>
            {monthLabel(m)}
          </option>
        ))}
      </select>
    </label>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "bad" | "warn" }) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-card px-4 py-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5 text-lg font-semibold tabular-nums", tone === "bad" ? "text-destructive-foreground" : tone === "warn" ? "text-warning-foreground" : "text-strong")}>{value}</dd>
      {hint ? <dd className="text-xs text-muted-foreground">{hint}</dd> : null}
    </div>
  );
}

function Recompute({ month, companyId }: { month: string; companyId?: Id<"companies"> }) {
  const recompute = useMutation(api.economics.recompute);
  const { busy, error, run } = useRun();
  const [done, setDone] = useState(false);
  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" variant="outline" loading={busy} onClick={() => void run(async () => (await recompute({ month, ...(companyId ? { companyId } : {}) }), setDone(true)))}>
        Recompute {monthLabel(month)}
      </Button>
      {done ? <span className="text-xs text-muted-foreground">Recomputing. Figures update on their own.</span> : null}
      <FormError message={error} />
    </div>
  );
}

function Basis({ basis, notRecorded }: { basis: string; notRecorded: readonly string[] }) {
  return (
    <Panel title="How these figures are made">
      <div className="grid gap-3 text-sm">
        <p className="text-strong">{basis}</p>
        <ul className="grid gap-1 text-muted-foreground">
          <li>
            <Badge variant="success">Actual</Badge> The provider&apos;s own reported cost.
          </li>
          <li>
            <Badge variant="info">Estimated</Badge> Selestial&apos;s published rates times the usage the provider reported.
          </li>
          <li>
            <Badge variant="warning">Missing</Badge> Usage with no cost Selestial can state. Counted, never priced at zero; a margin with missing costs is marked incomplete.
          </li>
          <li>
            <Badge variant="outline">Allocated</Badge> Shared costs spread by the method written on each rule. Kept apart from direct costs.
          </li>
        </ul>
        <div>
          <p className="text-xs font-semibold text-muted-foreground">Costs not recorded per company yet</p>
          <ul className="mt-1 grid list-disc gap-0.5 pl-5 text-xs text-muted-foreground">
            {notRecorded.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </div>
    </Panel>
  );
}

export function EconomicsOverview() {
  const [month, setMonth] = useMonth();
  const data = useQuery(api.economics.overview, { month });
  return (
    <>
      <PageHeader title="Account economics" lead="Selestial's revenue, provider costs and contribution margin per company. Admins only." actions={<MonthPicker month={month} onChange={setMonth} />} />
      {data === undefined ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : !data.available ? (
        <Panel>
          <p className="py-4 text-center text-sm text-muted-foreground">{data.why}</p>
        </Panel>
      ) : (
        <OverviewBody data={data} />
      )}
    </>
  );
}

function OverviewBody({ data }: { data: Overview }) {
  const t = data.totals;
  return (
    <div className="grid gap-5">
      {data.env === "sandbox" ? <p className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-2 text-sm text-strong">Sandbox billing: these are test payments. Live figures are never mixed in.</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
        <span>
          {t.companies} {t.companies === 1 ? "company" : "companies"} · rolled up {when(data.freshness.oldestComputedAt)}
          {data.freshness.newestComputedAt !== data.freshness.oldestComputedAt ? ` to ${when(data.freshness.newestComputedAt)}` : ""}
        </span>
        <Recompute month={data.month} />
      </div>
      {data.truncated ? <p className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-2 text-sm text-strong">More companies than one read holds: the list and totals are incomplete.</p> : null}
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Revenue collected" value={usd(t.revenueCents)} hint={t.revenueUnknown ? `${t.revenueUnknown} with no billing record` : "Paid invoices less refunds"} />
        <Stat label="AI provider costs" value={usd(t.aiActualCents + t.aiEstimatedCents)} hint={`${usd(t.aiActualCents)} actual · ${usd(t.aiEstimatedCents)} estimated`} />
        <Stat label="Messaging provider costs" value={usd(t.messagingCents)} hint="Actual, as providers reported" />
        <Stat label="Missing costs" value={`${(t.aiMissingCalls + t.messagingMissing).toLocaleString()}`} hint={`${t.aiMissingCalls} AI calls · ${t.messagingMissing} messages`} tone={t.aiMissingCalls + t.messagingMissing ? "warn" : undefined} />
        <Stat label="Direct contribution margin" value={usd(t.directMarginCents)} hint="Revenue less direct costs" tone={t.directMarginCents < 0 ? "bad" : undefined} />
        <Stat label="Allocated shared costs" value={usd(t.allocatedCents)} hint={t.unallocatedCents ? `${usd(t.unallocatedCents)} couldn't be allocated` : "From the rules below"} />
        <Stat label="Margin after allocations" value={usd(t.marginAfterAllocationsCents)} tone={t.marginAfterAllocationsCents < 0 ? "bad" : undefined} />
      </dl>

      <Panel title="Companies" flush>
        {data.rows.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">Nothing rolled up for this month yet. Recompute it to read the billing and cost records.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-4 py-2 font-medium">Company</th>
                  <th className="px-2 py-2 text-right font-medium">Revenue</th>
                  <th className="px-2 py-2 text-right font-medium">AI actual</th>
                  <th className="px-2 py-2 text-right font-medium">AI estimated</th>
                  <th className="px-2 py-2 text-right font-medium">Messaging</th>
                  <th className="px-2 py-2 text-right font-medium">Direct margin</th>
                  <th className="px-2 py-2 text-right font-medium">Allocated</th>
                  <th className="px-2 py-2 text-right font-medium">After allocations</th>
                  <th className="px-4 py-2 font-medium">Coverage</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.companyId} className="border-b border-border/60 last:border-b-0">
                    <td className="px-4 py-2">
                      <Link href={`/staff/economics/${row.companyId}?month=${data.month}`} className="font-medium text-brand-600 underline-offset-4 hover:underline">
                        {row.name}
                      </Link>
                      <span className="block text-xs text-muted-foreground">{row.plan ?? "No plan"}</span>
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{usd(row.revenueCents)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{usd(row.ai.actualCents)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{usd(row.ai.estimatedCents)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{usd(row.messaging.actualCents)}</td>
                    <td className={cn("px-2 py-2 text-right font-medium tabular-nums", (row.directMarginCents ?? 0) < 0 ? "text-destructive-foreground" : "text-strong")}>{usd(row.directMarginCents)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{usd(row.allocatedCents)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{usd(row.marginAfterAllocationsCents)}</td>
                    <td className="px-4 py-2 text-xs">{row.incomplete.length ? <Badge variant="warning" title={row.incomplete.join("; ")}>Incomplete</Badge> : <Badge variant="success">Complete</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Allocations data={data} />
      <Basis basis={data.basis} notRecorded={data.notRecorded} />
    </div>
  );
}

function Allocations({ data }: { data: Overview }) {
  const add = useMutation(api.economics.addAllocation);
  const end = useMutation(api.economics.endAllocation);
  const { busy, error, run } = useRun();
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"equal_per_active_company" | "by_ai_cost_share" | "by_message_share">("equal_per_active_company");
  return (
    <Panel title="Shared cost allocations">
      <div className="grid gap-4">
        {data.allocations.length ? (
          <ul className="divide-y divide-border/70 text-sm">
            {data.allocations.map((rule) => (
              <li key={rule.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium text-strong">{rule.category}</span> · {usd(rule.monthlyCents)}/month · {METHOD[rule.method]}
                  <span className="block text-xs text-muted-foreground">
                    From {monthLabel(new Date(rule.effectiveFrom).toISOString().slice(0, 7))}
                    {rule.effectiveTo ? ` to ${monthLabel(new Date(rule.effectiveTo - 1).toISOString().slice(0, 7))}` : ", ongoing"}
                    {rule.note ? ` · ${rule.note}` : ""}
                  </span>
                </span>
                {rule.effectiveTo ? null : (
                  <Button size="sm" variant="ghost" onClick={() => void run(() => end({ allocationId: rule.id, endMonth: data.month }))}>
                    End after {monthLabel(data.month)}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No shared costs are allocated. Margins after allocations equal direct margins until one is added.</p>
        )}
        {data.unallocated.length ? <p className="text-xs text-warning-foreground">{data.unallocated.map((row) => `${row.category}: ${usd(row.cents)} not allocated (${row.why})`).join(" ")}</p> : null}
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await add({ category, monthlyCents: Math.round(Number(amount) * 100), method, effectiveMonth: data.month });
              setCategory("");
              setAmount("");
            });
          }}
        >
          <label className="grid gap-1 text-xs text-muted-foreground">
            Shared cost
            <input value={category} onChange={(event) => setCategory(event.target.value)} placeholder="Hosting" className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-strong" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Per month ($)
            <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} className="h-9 w-28 rounded-lg border border-border bg-background px-2 text-right text-sm text-strong" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Method
            <select value={method} onChange={(event) => setMethod(event.target.value as typeof method)} className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-strong">
              {Object.entries(METHOD).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" size="sm" loading={busy} disabled={!category.trim() || !(Number(amount) > 0)}>
            Add from {monthLabel(data.month)}
          </Button>
        </form>
        <p className="text-xs text-muted-foreground">Rules are never edited: end one and add another, so earlier months keep the allocation they had.</p>
        <FormError message={error} />
      </div>
    </Panel>
  );
}

// ── One company ───────────────────────────────────────────────────────────────────────────────────────

export function EconomicsCompany({ companyId }: { companyId: Id<"companies"> }) {
  const [month, setMonth] = useMonth();
  const data = useQuery(api.economics.company, { companyId, month });
  return (
    <>
      <PageHeader title={data?.name ?? "Company economics"} crumbs={[{ label: "Account economics", href: `/staff/economics?month=${month}` }, { label: data?.name ?? "Company" }]} actions={<MonthPicker month={month} onChange={setMonth} />} />
      {data === undefined ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : !data.available ? (
        <Panel>
          <p className="py-4 text-center text-sm text-muted-foreground">{data.why}</p>
        </Panel>
      ) : (
        <CompanyBody data={data} companyId={companyId} />
      )}
    </>
  );
}

function Breakdown({ title, rows }: { title: string; rows: { key: string; calls: number; actualCents: number; estimatedCents: number; missingCalls: number; failedCalls: number }[] }) {
  return (
    <Panel title={title} flush>
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">No AI calls recorded.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-4 py-2 font-medium">{title.replace("AI cost by ", "")}</th>
              <th className="px-2 py-2 text-right font-medium">Calls</th>
              <th className="px-2 py-2 text-right font-medium">Actual</th>
              <th className="px-2 py-2 text-right font-medium">Estimated</th>
              <th className="px-4 py-2 text-right font-medium">Missing · failed</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-b border-border/60 last:border-b-0">
                <td className="px-4 py-2 text-strong">{row.key}</td>
                <td className="px-2 py-2 text-right tabular-nums">{row.calls.toLocaleString()}</td>
                <td className="px-2 py-2 text-right tabular-nums">{usd(row.actualCents)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{usd(row.estimatedCents)}</td>
                <td className={cn("px-4 py-2 text-right tabular-nums", row.missingCalls ? "text-warning-foreground" : "text-muted-foreground")}>
                  {row.missingCalls} · {row.failedCalls}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function CompanyBody({ data, companyId }: { data: Detail; companyId: Id<"companies"> }) {
  const c = data.current;
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
        <span>{c ? `Rolled up ${when(c.computedAt)} · billing synced ${when(c.billingSyncedAt)}` : `Not rolled up for ${monthLabel(data.month)} yet.`}</span>
        <Recompute month={data.month} companyId={companyId} />
      </div>
      {c ? (
        <>
          {c.incomplete.length ? (
            <div role="status" className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-2 text-sm text-strong">
              Incomplete: {c.incomplete.join("; ")}.
            </div>
          ) : null}
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Revenue collected" value={usd(c.revenueCents)} hint={c.revenue.available ? `Refunds ${usd(c.revenue.refundsCents)} · discounts ${usd(c.revenue.discountsCents)}${c.revenue.disputesCents ? ` · disputed ${usd(c.revenue.disputesCents)}` : ""}` : c.revenue.why} />
            <Stat label="Direct costs" value={usd(c.directCostCents)} hint={`AI ${usd(c.ai.actualCents)} actual + ${usd(c.ai.estimatedCents)} est. · messaging ${usd(c.messaging.actualCents)}`} />
            <Stat label="Direct contribution margin" value={usd(c.directMarginCents)} tone={(c.directMarginCents ?? 0) < 0 ? "bad" : undefined} />
            <Stat label="Margin after allocations" value={usd(c.marginAfterAllocationsCents)} hint={`Allocated ${usd(c.allocatedCents)}`} tone={(c.marginAfterAllocationsCents ?? 0) < 0 ? "bad" : undefined} />
          </dl>
          {c.revenue.available ? (
            <Panel title="Revenue">
              <dl className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
                {[
                  ["Plan", c.revenue.planCents],
                  ["AI credit top-ups", c.revenue.creditTopUpCents],
                  ["Messaging top-ups", c.revenue.messagingTopUpCents],
                  ["Other", c.revenue.otherCents],
                  ["Refunds", -c.revenue.refundsCents],
                  ["Collected (margin basis)", c.revenue.totalCents],
                  ["Attributed to the month (reference only)", c.revenue.attributedCents],
                ].map(([label, value]) => (
                  <div key={label as string} className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="tabular-nums text-strong">{usd(value as number | null)}</dd>
                  </div>
                ))}
              </dl>
            </Panel>
          ) : null}
          <div className="grid gap-5 xl:grid-cols-2">
            <Breakdown title="AI cost by agent" rows={c.byAgent} />
            <Breakdown title="AI cost by provider" rows={c.byProvider} />
            <Breakdown title="AI cost by task" rows={c.byTask} />
            <Panel title="Messaging cost by channel" flush>
              {c.byChannel.length === 0 ? (
                <p className="px-5 py-6 text-sm text-muted-foreground">No captured messages.</p>
              ) : (
                <ul className="divide-y divide-border/70 text-sm">
                  {c.byChannel.map((row) => (
                    <li key={row.key} className="flex justify-between gap-3 px-4 py-2">
                      <span className="text-strong">{row.key}</span>
                      <span className="tabular-nums text-muted-foreground">
                        {row.captured.toLocaleString()} sent · {usd(row.actualCents)}
                        {row.missing ? <span className="text-warning-foreground"> · {row.missing} missing</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
          <Panel title="Allocated shared costs">
            {c.lines.length ? (
              <ul className="divide-y divide-border/70 text-sm">
                {c.lines.map((line, i) => (
                  <li key={i} className="flex justify-between gap-3 py-2">
                    <span className="text-strong">
                      {line.category} <span className="text-xs text-muted-foreground">({METHOD[line.method] ?? line.method})</span>
                    </span>
                    <span className="tabular-nums">{usd(line.cents)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">None this month.</p>
            )}
          </Panel>
          {c.ai.agentMetered === 0 && c.ai.calls > 0 ? <p className="text-xs text-muted-foreground">No agent model calls are metered this month: agent costs are recorded from when metering was deployed, so earlier agent work has no cost row.</p> : null}
        </>
      ) : null}
      <Panel title="Last 12 months" flush>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th className="px-4 py-2 font-medium">Month</th>
                <th className="px-2 py-2 text-right font-medium">Revenue</th>
                <th className="px-2 py-2 text-right font-medium">Direct costs</th>
                <th className="px-2 py-2 text-right font-medium">Direct margin</th>
                <th className="px-4 py-2 font-medium">Coverage</th>
              </tr>
            </thead>
            <tbody>
              {data.trend.map((row) => (
                <tr key={row.month} className="border-b border-border/60 last:border-b-0">
                  <td className="px-4 py-2 text-strong">{monthLabel(row.month)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{usd(row.revenueCents)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{usd(row.directCostCents)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{usd(row.directMarginCents)}</td>
                  <td className="px-4 py-2">{row.incomplete.length ? <Badge variant="warning">Incomplete</Badge> : <Badge variant="success">Complete</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Basis basis={data.basis} notRecorded={data.notRecorded} />
    </div>
  );
}
