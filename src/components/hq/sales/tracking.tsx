"use client";

/**
 * HQ › Sales › Ad tracking: Selestial's own advertising measurement (convex/metaConversions.ts, convex/acquisition.ts,
 * convex/acquisitionFunnel.ts). Admins only. Shows the connected Meta dataset and whether delivery is set up and
 * working, the recent events with their state, the month's campaign funnel (appointments to paying customers, with
 * costs from the spend an admin entered), and acquisition numbers from Selestial's payment records.
 *
 * What it never shows: the access token (only whether one is set), anyone's email, or a "match quality" score.
 * Meta accepting an event is not Meta matching it to a person or crediting an ad; this page only knows the first.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";

type Health = FunctionReturnType<typeof api.metaConversions.health>;
type Row = Health["events"][number];

const when = (at: number | null) => (at ? new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
const money = (cents: number, currency: string) => {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
};
const totals = (cents: Record<string, number>) => Object.entries(cents).map(([currency, value]) => money(value, currency)).join(" + ") || "$0.00";

const STATUS: Record<Row["status"], { label: string; variant: "success" | "info" | "outline" | "warning" | "error" }> = {
  accepted: { label: "Accepted by Meta", variant: "success" },
  pending: { label: "Pending", variant: "info" },
  sending: { label: "Sending", variant: "info" },
  retry: { label: "Retry scheduled", variant: "warning" },
  held: { label: "Held", variant: "warning" },
  failed: { label: "Failed", variant: "error" },
  suppressed_consent: { label: "Suppressed: consent", variant: "outline" },
  suppressed_duplicate: { label: "Suppressed: duplicate", variant: "outline" },
  withdrawn: { label: "Withdrawn", variant: "outline" },
};

const HELD: Record<string, string> = {
  not_configured: "META_PIXEL_ID or META_CONVERSIONS_API_ACCESS_TOKEN isn't set on this Convex deployment.",
  switched_off: "META_CONVERSIONS_API_ENABLED isn't 1 on this Convex deployment.",
  needs_test_code: "This isn't the production backend: events go only with META_TEST_EVENT_CODE (Test Events).",
};

function Fact({ label, value, ok }: { label: string; value: string; ok: boolean | null }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex items-center gap-2 text-sm text-strong">
        {ok === null ? null : <span aria-hidden className={ok ? "size-2 rounded-full bg-success" : "size-2 rounded-full bg-warning"} />}
        {value}
      </dd>
    </div>
  );
}

const thisMonth = () => new Date().toISOString().slice(0, 7);

export function TrackingHealth() {
  const health = useQuery(api.metaConversions.health, {});
  const report = useQuery(api.acquisition.report, { days: 90 });
  const [month, setMonth] = useState(thisMonth);
  const funnel = useQuery(api.acquisitionFunnel.funnel, { month });
  return (
    <>
      <PageHeader title="Ad tracking" lead="Selestial's own conversion events sent to Meta, and acquisition numbers from Selestial's own records. Meta accepting an event doesn't mean it matched a person or credited an ad." />
      {health === undefined ? <Skeleton className="h-40 rounded-2xl" /> : <HealthPanel health={health} />}
      {funnel === undefined ? <Skeleton className="mt-4 h-40 rounded-2xl" /> : <FunnelPanel funnel={funnel} month={month} onMonth={setMonth} />}
      {report === undefined ? <Skeleton className="mt-4 h-40 rounded-2xl" /> : <ReportPanel report={report} />}
    </>
  );
}

function HealthPanel({ health }: { health: Health }) {
  return (
    // min-w-0: the wide event table scrolls inside its panel instead of widening the page on a phone.
    <div className="grid min-w-0 gap-4 [&>*]:min-w-0">
      <Panel flush title="Meta delivery">
        <div className="grid gap-4 px-4 py-4 sm:px-5">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Fact label="Delivery" value={health.delivering ? (health.testMode ? "On (Test Events)" : "On") : "Off"} ok={health.delivering} />
            <Fact label="Dataset (Pixel) id" value={health.datasetId ?? "Not set"} ok={health.pixelConfigured} />
            <Fact label="Server token" value={health.tokenConfigured ? "Set (value hidden)" : "Not set"} ok={health.tokenConfigured} />
            <Fact label="Backend" value={`${health.environment === "production" ? "Production" : "Not production"} · Graph ${health.graphVersion}`} ok={null} />
          </dl>
          {!health.delivering && health.heldReason ? <p className="text-sm text-strong">{HELD[health.heldReason]}</p> : null}
          <ConnectionCheck health={health} />
          {health.testMode ? <p className="text-sm text-strong">A test code is set. Events show in Meta’s Test Events, and Meta still counts them in Events Manager. Remove META_TEST_EVENT_CODE for normal delivery.</p> : null}
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            <Fact label="Last accepted" value={health.lastAccepted ? `${health.lastAccepted.eventName} · ${when(health.lastAccepted.at)}` : "None yet"} ok={null} />
            <Fact label="Pending or retrying" value={String(health.counts.pending)} ok={null} />
            <Fact label="Held" value={String(health.counts.held)} ok={null} />
            <Fact label="Failed" value={String(health.counts.failed)} ok={health.counts.failed === 0} />
            <Fact label="Suppressed (consent)" value={String(health.counts.suppressedConsent)} ok={null} />
            <Fact label="Withdrawn" value={String(health.counts.withdrawn)} ok={null} />
          </dl>
          {health.counts.otherDataset > 0 ? <p className="text-sm text-strong">{health.counts.otherDataset} waiting event{health.counts.otherDataset === 1 ? " was" : "s were"} queued for another dataset and will be withdrawn, not sent to {health.datasetId}.</p> : null}
          <p className="text-xs text-muted-foreground">Counts cover the latest {health.sampleSize} events.</p>
        </div>
      </Panel>
      <Panel title="Recent events">
        {health.events.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground sm:px-5">No events yet.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <caption className="sr-only">Conversion events sent or waiting to be sent to Meta</caption>
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th scope="col" className="px-4 py-1.5 font-medium sm:px-5">Event</th>
                  <th scope="col" className="py-1.5 font-medium">Company</th>
                  <th scope="col" className="py-1.5 font-medium">Product and value</th>
                  <th scope="col" className="py-1.5 font-medium">Happened</th>
                  <th scope="col" className="py-1.5 font-medium">State</th>
                  <th scope="col" className="py-1.5 pr-4 font-medium sm:pr-5"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {health.events.map((row) => (
                  <EventRow key={row.id} row={row} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

function EventRow({ row }: { row: Row }) {
  const retry = useMutation(api.metaConversions.retry);
  const { busy, error, run } = useRun();
  const status = STATUS[row.status];
  return (
    <tr className="border-t border-border align-top">
      <td className="px-4 py-2 sm:px-5">
        <p className="font-medium text-strong">{row.eventName}</p>
        <p className="font-mono text-xs text-muted-foreground">{row.eventId}</p>
        {row.datasetId ? <p className="text-xs text-muted-foreground">Dataset {row.datasetId}</p> : null}
      </td>
      <td className="py-2">{row.company}</td>
      <td className="py-2">
        {row.product ?? "—"}
        {row.valueCents !== null && row.currency ? <span className="text-muted-foreground"> · {money(row.valueCents, row.currency)}</span> : null}
      </td>
      <td className="py-2 tabular-nums">{when(row.occurredAt)}</td>
      <td className="py-2">
        <Badge variant={status.variant}>{status.label}</Badge>
        {row.test ? <Badge variant="outline" className="ml-1">Test</Badge> : null}
        {row.attempts > 1 ? <p className="mt-1 text-xs text-muted-foreground">{row.attempts} tries{row.nextAttemptAt ? ` · next ${when(row.nextAttemptAt)}` : ""}</p> : null}
        {row.lastError ? <p className="mt-1 max-w-xs text-xs text-muted-foreground">{row.lastError}</p> : null}
        <p className="mt-1 text-xs text-muted-foreground">{row.browserIdIssued ? "Browser copy may exist (same event id)" : "Server only: no browser copy to deduplicate"}</p>
      </td>
      <td className="py-2 pr-4 text-right sm:pr-5">
        {row.retryable ? (
          <Button size="sm" variant="secondary" loading={busy} onClick={() => void run(() => retry({ id: row.id }))}>
            Send again
          </Button>
        ) : null}
        <FormError message={error} />
      </td>
    </tr>
  );
}

/** "Check connection": the backend sends Meta one test event with the server token, to prove it can deliver. */
function ConnectionCheck({ health }: { health: Health }) {
  const check = useMutation(api.metaConversions.checkConnection);
  const { busy, error, run } = useRun();
  const last = health.lastCheck;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border px-3 py-2.5">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p className="text-sm font-medium text-strong">Connection</p>
        <p className="text-sm text-muted-foreground">
          {last ? `${last.ok ? "Verified" : "Failed"} ${when(last.at)}: ${last.message}${last.current ? "" : " (checked against another dataset; check again)"}` : "Not checked yet. Checking sends Meta one test event with the server token; it shows under Test Events and never counts as a conversion."}
        </p>
      </div>
      <Button size="sm" variant="secondary" loading={busy} disabled={!health.pixelConfigured || !health.tokenConfigured} onClick={() => void run(() => check({}))}>
        Check connection
      </Button>
      <FormError message={error} />
    </div>
  );
}

type Funnel = FunctionReturnType<typeof api.acquisitionFunnel.funnel>;

function FunnelPanel({ funnel, month, onMonth }: { funnel: Funnel; month: string; onMonth: (month: string) => void }) {
  const save = useMutation(api.acquisitionFunnel.setSpend);
  const { busy, error, run } = useRun();
  const [spend, setSpend] = useState("");
  const a = funnel.appointments;
  const cost = (cents: number | null) => (cents === null ? (funnel.spend ? "—" : "Enter spend") : money(cents, funnel.spend?.currency ?? "usd"));
  return (
    <Panel flush title="Campaign funnel" className="mt-4">
      <div className="grid gap-4 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Month (UTC)
            <input type="month" value={month} onChange={(e) => e.target.value && onMonth(e.target.value)} className="h-9 rounded-lg border border-border bg-white px-2 text-sm text-strong" />
          </label>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const dollars = Number(spend.replace(/[$,\s]/g, ""));
              if (!Number.isFinite(dollars) || dollars < 0) return;
              void run(() => save({ month, amountCents: Math.round(dollars * 100) })).then(() => setSpend(""));
            }}
          >
            <label className="grid gap-1 text-xs text-muted-foreground">
              Meta ad spend for {month}
              <input inputMode="decimal" value={spend} onChange={(e) => setSpend(e.target.value)} placeholder={funnel.spend ? money(funnel.spend.cents, funnel.spend.currency) : "$0.00"} className="h-9 w-36 rounded-lg border border-border bg-white px-2 text-sm text-strong" />
            </label>
            <Button size="sm" variant="secondary" type="submit" loading={busy} disabled={!spend.trim()}>
              Save spend
            </Button>
          </form>
          <FormError message={error} />
        </div>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Fact label="Website visitors" value="In Vercel Web Analytics" ok={null} />
          <Fact label="Confirmed appointments" value={`${a.confirmed}${a.cancelled ? ` (+${a.cancelled} cancelled)` : ""}`} ok={null} />
          <Fact label="Attended / no-show / not recorded" value={`${a.attended} / ${a.noShow} / ${a.unrecorded}`} ok={null} />
          <Fact label="Qualified sales calls" value={String(a.qualified)} ok={null} />
          <Fact label="Registrations" value={String(funnel.registrations)} ok={null} />
          <Fact label="Trial activations" value={String(funnel.trials)} ok={null} />
          <Fact label="First applicant received" value={String(funnel.firstApplicants)} ok={null} />
          <Fact label="New paying customers" value={`${funnel.paying} · ${totals(funnel.revenue)}`} ok={null} />
          <Fact label="Cost per booked appointment" value={cost(funnel.costs.perAppointment)} ok={null} />
          <Fact label="Cost per registration" value={cost(funnel.costs.perRegistration)} ok={null} />
          <Fact label="Customer acquisition cost" value={cost(funnel.costs.perPayingCustomer)} ok={null} />
          <Fact label="Conversion events failed" value={String(funnel.delivery.failed)} ok={funnel.delivery.failed === 0} />
        </dl>
        <p className="text-xs text-muted-foreground">
          Schedule events this month: {funnel.delivery.scheduleQueued} queued for Meta, {funnel.delivery.scheduleAccepted} accepted. {a.withAdsChoice} of {a.confirmed} appointments came with an advertising “yes”; the others are counted here but never sent to Meta. Qualified means attended with a strong or potential full-platform fit from the booking questions. Costs use only the spend entered above.
          {funnel.env === "sandbox" ? " Billing is in sandbox: payments are test payments." : ""}
        </p>
        {funnel.byCampaign.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing recorded for this month yet.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">The month by first campaign visit</caption>
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th scope="col" className="py-1.5 font-medium">First touch (source / medium / campaign)</th>
                  <th scope="col" className="py-1.5 font-medium">Appointments</th>
                  <th scope="col" className="py-1.5 font-medium">Attended</th>
                  <th scope="col" className="py-1.5 font-medium">Registrations</th>
                  <th scope="col" className="py-1.5 font-medium">Trials</th>
                  <th scope="col" className="py-1.5 font-medium">Paying</th>
                  <th scope="col" className="py-1.5 font-medium">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {funnel.byCampaign.map((row) => (
                  <tr key={row.label} className="border-t border-border">
                    <td className="py-1.5">{row.label}</td>
                    <td className="py-1.5 tabular-nums">{row.appointments}</td>
                    <td className="py-1.5 tabular-nums">{row.attended}</td>
                    <td className="py-1.5 tabular-nums">{row.registrations}</td>
                    <td className="py-1.5 tabular-nums">{row.trials}</td>
                    <td className="py-1.5 tabular-nums">{row.paying}</td>
                    <td className="py-1.5 tabular-nums">{totals(row.cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Panel>
  );
}

function ReportPanel({ report }: { report: FunctionReturnType<typeof api.acquisition.report> }) {
  return (
    <Panel flush title={`New paying companies · last ${report.days} days`} className="mt-4">
      <div className="grid gap-4 px-4 py-4 sm:px-5">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Fact label="New paying companies" value={String(report.newPayingCompanies)} ok={null} />
          <Fact label="First-payment revenue (without tax)" value={totals(report.firstPaymentRevenue)} ok={null} />
          <Fact label="Recruiter / full platform" value={`${report.recruiterFirstPurchases} / ${report.platformFirstPurchases}`} ok={null} />
          <Fact label="Activated Recruiter customers" value={String(report.activatedRecruiterCustomers)} ok={null} />
          <Fact label="With a first applicant" value={String(report.withFirstApplicant)} ok={null} />
          <Fact label="Recruiter → platform upgrades" value={`${report.other.upgrade.count} · ${totals(report.other.upgrade.cents)}`} ok={null} />
          <Fact label="Refunds" value={`${report.other.refund.count} · ${totals(report.other.refund.cents)}`} ok={null} />
          <Fact label="Cancellations" value={String(report.other.cancellation.count)} ok={null} />
          <Fact label="Renewals" value={`${report.other.renewal.count} · ${totals(report.other.renewal.cents)}`} ok={null} />
        </dl>
        <p className="text-xs text-muted-foreground">
          Campaigns below are Selestial’s own first-touch UTM records, not Meta’s attribution; the two measure differently and can disagree. No ad spend is connected, so cost per customer and return on ad spend aren’t calculated here. Divide spend by new paying companies, and first-payment revenue by spend.
          {report.env === "sandbox" ? " Billing is in sandbox: these are test payments." : ""}
        </p>
        {report.byFirstTouch.length === 0 ? (
          <p className="text-sm text-muted-foreground">No first payments in this period.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <caption className="sr-only">New paying companies by first campaign</caption>
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th scope="col" className="py-1.5 font-medium">First touch (source / medium / campaign)</th>
                  <th scope="col" className="py-1.5 font-medium">Companies</th>
                  <th scope="col" className="py-1.5 font-medium">First-payment revenue</th>
                </tr>
              </thead>
              <tbody>
                {report.byFirstTouch.map((row) => (
                  <tr key={row.label} className="border-t border-border">
                    <td className="py-1.5">{row.label}</td>
                    <td className="py-1.5 tabular-nums">{row.companies}</td>
                    <td className="py-1.5 tabular-nums">{totals(row.cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-muted-foreground">{report.unattributed} of {report.newPayingCompanies} new paying companies have no campaign record (no campaign link, or no cookie choice allowing it).</p>
      </div>
    </Panel>
  );
}
