"use client";

/**
 * Staff › Finance (convex/staffFinance.ts): Selestial's own revenue in one place. Recurring revenue and plans from
 * billing sync, unpaid plans and open disputes from Selestial's records, and each month as Stripe reports it: cash
 * by what it paid for, refunds, disputes and fees, Stripe Tax's set-up, Autumn's catalog, and paid invoices that
 * bought nothing on Selestial's record. Provider costs and margins stay in Account economics.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { EffectiveAccess } from "@/components/staff/effective-access";
import { EnterpriseContract } from "@/components/staff/enterprise-contract";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

type Overview = Extract<FunctionReturnType<typeof api.staffFinance.overview>, { connected: true }>;
type Month = Overview["months"][number];

const usd = (cents: number | null | undefined) => (cents === null || cents === undefined ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100));
const day = (at: number | null) => (at ? new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
const monthLabel = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const words = (value: string) => value.replace(/_/g, " ");

function recentMonths(current: string): string[] {
  const [y, m] = current.split("-").map(Number);
  return Array.from({ length: 13 }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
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

export function FinanceOverview() {
  const data = useQuery(api.staffFinance.overview, {});
  if (data === undefined)
    return (
      <>
        <PageHeader title="Finance" />
        <Skeleton className="h-64 rounded-2xl" />
      </>
    );
  if (!data.connected)
    return (
      <>
        <PageHeader title="Finance" />
        <Panel>
          <p className="text-sm text-muted-foreground">Billing isn&apos;t connected on this deployment.</p>
        </Panel>
      </>
    );
  return (
    <>
      <PageHeader title="Finance" lead="Selestial's own revenue: what is billed, what was collected, what was refunded or disputed, and whether every payment bought what it paid for. Provider costs and margins are in Account economics." actions={<Link href="/staff/economics" className="text-sm font-medium text-brand-600 hover:underline">Account economics</Link>} />
      <div className="grid gap-5">
        <Subscriptions data={data} />
        <Disputes data={data} />
        <Months data={data} />
      </div>
    </>
  );
}

function Subscriptions({ data }: { data: Overview }) {
  const s = data.subscriptions;
  return (
    <Panel title="Recurring revenue">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Monthly recurring revenue" value={usd(s.mrrCents)} hint={`${usd(s.arrCents)} a year`} />
        <Stat label="Paying plans" value={String(s.paying)} hint={`${s.trialing} in a free trial`} />
        {data.contractorPayCents !== null ? <Stat label="Contractors' money in Stripe" value={usd(data.contractorPayCents)} hint="Not Selestial's, and counted from when a bank is asked. Leave at least this much when you withdraw." tone={data.contractorPayCents ? "warn" : undefined} /> : null}
        <Stat label="Unpaid plans" value={String(data.unpaid.count)} hint={`${usd(data.unpaid.cents)} owed · ${data.unpaid.locked} locked${data.unpaid.needsAuthentication ? ` · ${data.unpaid.needsAuthentication} waiting for bank approval` : ""}`} tone={data.unpaid.count ? "warn" : undefined} />
        <Stat label="Messaging funds, last 30 days" value={usd(data.messaging.cents)} hint={`${data.messaging.topUps} top-ups, ${data.messaging.automatic} automatic${data.messaging.reversed ? `, ${data.messaging.reversed} refunded or disputed` : ""}`} />
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">
        From billing sync (Autumn&apos;s record). Recurring revenue counts renewing paid plans only: trials and plans set to end are left out. {s.pastDue ? `${s.pastDue} plan${s.pastDue === 1 ? " is" : "s are"} past due. ` : ""}
        {s.ending ? `${s.ending} plan${s.ending === 1 ? " ends" : "s end"} at the period end.` : ""}
        {s.partial ? " Only the first 4,000 accounts were read, so these figures are a floor." : ""}
      </p>
      {s.byPlan.length ? (
        <table className="mt-3 w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">Autumn plan</th>
              <th className="py-1 text-right font-medium">Companies</th>
              <th className="py-1 text-right font-medium">Monthly</th>
            </tr>
          </thead>
          <tbody>
            {s.byPlan.map((row) => (
              <tr key={row.plan} className="border-t border-border">
                <td className="py-1.5 text-strong">{row.plan}</td>
                <td className="py-1.5 text-right tabular-nums">{row.companies}</td>
                <td className="py-1.5 text-right tabular-nums">{usd(row.monthlyCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </Panel>
  );
}

function Disputes({ data }: { data: Overview }) {
  const d = data.disputes;
  return (
    <Panel title="Disputes" action={<span className="text-xs text-muted-foreground">Last 12 months: {d.won} won, {d.lost} lost ({usd(d.lostCents)})</span>}>
      {d.open.length === 0 ? (
        <p className="text-sm text-muted-foreground">No open disputes. Answer disputes in Stripe; each open one is also an incident in Operations.</p>
      ) : (
        <ul className="grid gap-2">
          {d.open.map((row) => (
            <li key={row.disputeId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="font-medium text-strong">{usd(row.cents)}</span> · {words(row.reason)} · {row.companyId ? <Link className="text-brand-600 hover:underline" href={`/staff/finance/${row.companyId}`}>{row.company}</Link> : "No company matched"}
              </span>
              <span className="flex items-center gap-2">
                <Badge variant={row.status.includes("needs_response") ? "warning" : "info"}>{words(row.status)}</Badge>
                {row.evidenceDueBy ? <span className="text-xs text-muted-foreground">Evidence due {day(row.evidenceDueBy)}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Months({ data }: { data: Overview }) {
  const options = recentMonths(data.currentMonth);
  const [month, setMonth] = useState(options[0]);
  const read = useMutation(api.staffFinance.readMonth);
  const { busy, error, run } = useRun();
  const [asked, setAsked] = useState<{ month: string; at: number } | null>(null);
  const row = data.months.find((item) => item.month === month) ?? null;
  return (
    <Panel
      title="Collected, as Stripe reports it"
      action={
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Month" value={month} onChange={(event) => setMonth(event.target.value)} className="h-8 rounded-lg border border-border bg-background px-2 text-sm text-strong">
            {options.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
          <Button size="sm" variant="outline" loading={busy} onClick={() => {
              const at = Date.now();
              void run(async () => setAsked({ month: await read({ month }), at }));
            }}>
            {row ? "Read again" : "Read from Stripe"}
          </Button>
        </div>
      }
    >
      <FormError message={error} />
      {asked?.month === month && (!row || row.takenAt < asked.at) ? <p className="mb-2 text-xs text-muted-foreground">Reading Stripe and Autumn. This updates on its own.</p> : null}
      {row ? <MonthView row={row} /> : <p className="text-sm text-muted-foreground">{monthLabel(month)} hasn&apos;t been read from Stripe yet.</p>}
    </Panel>
  );
}

function MonthView({ row }: { row: Month }) {
  const gross = row.byCategory.subscriptions + row.byCategory.credits + row.byCategory.messaging + row.byCategory.other;
  return (
    <div className="grid gap-4">
      <p className="text-xs text-muted-foreground">
        Read {day(row.takenAt)} · {row.invoices} paid invoice{row.invoices === 1 ? "" : "s"}
        {row.partial ? " · partial: more than one read takes, so these totals are a floor" : ""}
      </p>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Plans" value={usd(row.byCategory.subscriptions)} />
        <Stat label="AI credit packs" value={usd(row.byCategory.credits)} />
        <Stat label="Messaging funds" value={usd(row.byCategory.messaging)} />
        <Stat label="Other" value={usd(row.byCategory.other)} hint={`${usd(gross)} invoiced and paid`} />
      </dl>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Charged" value={usd(row.balance.charges)} />
        <Stat label="Refunded" value={usd(row.balance.refunds)} tone={row.balance.refunds ? "warn" : undefined} />
        <Stat label="Disputed" value={usd(row.balance.disputes)} tone={row.balance.disputes > 0 ? "bad" : undefined} />
        <Stat label="Stripe fees" value={usd(row.balance.fees)} />
        <Stat label="Net" value={usd(row.balance.net)} />
      </dl>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="text-sm font-semibold text-strong">Sales tax</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Stripe Tax: <Badge variant={row.tax.status === "active" ? "success" : "warning"}>{words(row.tax.status)}</Badge>
            {row.tax.registrations.length ? ` · collecting in ${row.tax.registrations.join(", ")}` : " · no active registrations"}
          </p>
          {row.tax.missing.length ? <p className="mt-1 text-xs text-warning-foreground">Missing in Stripe: {row.tax.missing.map(words).join(", ")}.</p> : null}
        </div>
        <div>
          <h3 className="text-sm font-semibold text-strong">Autumn catalog</h3>
          {row.catalog.problem ? <p className="mt-1 text-sm text-warning-foreground">{row.catalog.problem}</p> : null}
          {!row.catalog.problem && !row.catalog.blocking.length && !row.catalog.missing.length && !row.catalog.warnings.length ? <p className="mt-1 text-sm text-muted-foreground">Matches the planned catalog.</p> : null}
          <CatalogList tone="text-destructive-foreground" lines={row.catalog.blocking} />
          <CatalogList tone="text-warning-foreground" lines={row.catalog.missing} />
          <CatalogList tone="text-muted-foreground" lines={row.catalog.warnings} />
        </div>
      </div>
      <div>
        <h3 className="text-sm font-semibold text-strong">Payments to check</h3>
        {row.unreconciled.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">Every paid invoice is tied to a company and to what it bought.</p>
        ) : (
          <ul className="mt-1 grid gap-1.5">
            {row.unreconciled.map((item) => (
              <li key={item.invoiceId} className="rounded-lg border border-border px-3 py-2 text-sm">
                <span className="font-medium text-strong">{usd(item.cents)}</span> · {item.number ?? item.invoiceId} · {item.companyId ? <Link className="text-brand-600 hover:underline" href={`/staff/finance/${item.companyId}`}>{item.company}</Link> : "no company"}
                <p className="text-xs text-muted-foreground">{item.problem}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
      {row.problems.length ? <p className="text-xs text-warning-foreground">{row.problems.join(" ")}</p> : null}
    </div>
  );
}

function CatalogList({ lines, tone }: { lines: string[]; tone: string }) {
  if (!lines.length) return null;
  return (
    <ul className={cn("mt-1 grid list-disc gap-0.5 pl-5 text-xs", tone)}>
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

const KIND: Record<string, string> = { invoice: "Invoice", unpaid: "Unpaid", dispute: "Dispute", messaging: "Messaging", purchase: "Purchase", event: "Event" };

/** One company's financial history: invoices, failed payments, disputes, messaging funds and purchases, newest first. */
export function FinanceCompany({ companyId }: { companyId: Id<"companies"> }) {
  const data = useQuery(api.staffFinance.companyTimeline, { companyId });
  const refresh = useMutation(api.staffFinance.refreshCompany);
  const { busy, error, run } = useRun();
  if (data === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  if (data === null)
    return (
      <>
        <PageHeader title="Finance" crumbs={[{ label: "Finance", href: "/staff/finance" }]} />
        <Panel>
          <p className="text-sm text-muted-foreground">No such company.</p>
        </Panel>
      </>
    );
  return (
    <>
      <PageHeader
        title={data.company}
        crumbs={[{ label: "Finance", href: "/staff/finance" }, { label: data.company }]}
        actions={
          <div className="flex items-center gap-2">
            <Link href={`/staff/economics/${companyId}`} className="text-sm font-medium text-brand-600 hover:underline">
              Economics
            </Link>
            <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => refresh({ companyId }))}>
              Read Stripe again
            </Button>
          </div>
        }
      />
      <FormError message={error} />
      <div className="grid gap-5">
        {"plan" in data ? (
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Plan" value={data.plan ?? "None"} hint={"monthlyCents" in data && data.monthlyCents ? `${usd(data.monthlyCents)} a month` : undefined} />
            <Stat label="Renews" value={"periodEnd" in data ? day(data.periodEnd ?? null) : "—"} tone={"pastDue" in data && data.pastDue ? "bad" : undefined} hint={"pastDue" in data && data.pastDue ? "Past due" : undefined} />
            <Stat label="AI credits left" value={"credits" in data && data.credits !== null && data.credits !== undefined ? data.credits.toLocaleString("en-US") : "—"} />
            <Stat label="Messaging balance" value={"messagingCents" in data ? usd(data.messagingCents) : "—"} hint={data.workspaceReadAt ? `Stripe read ${day(data.workspaceReadAt)}` : "Invoices not read from Stripe yet"} />
          </dl>
        ) : null}
        <EffectiveAccess companyId={companyId} />
        <EnterpriseContract companyId={companyId} />
        <Panel title="Timeline">
          {data.entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing financial on record yet.</p>
          ) : (
            <ol className="grid gap-1.5">
              {data.entries.map((entry, index) => (
                <li key={`${entry.kind}:${entry.at}:${index}`} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border py-1.5 text-sm last:border-0">
                  <span className="min-w-0">
                    <Badge variant="outline">{KIND[entry.kind]}</Badge> <span className="text-strong">{entry.title}</span>
                    {entry.detail ? <span className="text-muted-foreground"> · {words(entry.detail)}</span> : null}
                  </span>
                  <span className="flex items-center gap-3 text-xs text-muted-foreground">
                    {entry.cents !== null ? <span className="tabular-nums text-strong">{usd(entry.cents)}</span> : null}
                    {entry.href ? (
                      <a href={entry.href} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">
                        Stripe
                      </a>
                    ) : null}
                    {day(entry.at)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
    </>
  );
}
