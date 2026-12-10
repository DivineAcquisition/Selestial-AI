"use client";

/**
 * Staff › Tracking: Selestial's own advertising measurement (convex/metaConversions.ts, convex/acquisition.ts).
 * Admins only. Shows whether delivery to Meta is set up and working, the recent events with their state, and
 * acquisition numbers from Selestial's payment records.
 *
 * What it never shows: the access token (only whether one is set), anyone's email, or a "match quality" score.
 * Meta accepting an event is not Meta matching it to a person or crediting an ad; this page only knows the first.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";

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

export function TrackingHealth() {
  const health = useQuery(api.metaConversions.health, {});
  const report = useQuery(api.acquisition.report, { days: 90 });
  return (
    <>
      <PageHeader title="Tracking" lead="Selestial's own conversion events sent to Meta, and acquisition numbers from Selestial's payment records. Meta accepting an event doesn't mean it matched a person or credited an ad." />
      {health === undefined ? <Skeleton className="h-40 rounded-2xl" /> : <HealthPanel health={health} />}
      {report === undefined ? <Skeleton className="mt-4 h-40 rounded-2xl" /> : <ReportPanel report={report} />}
    </>
  );
}

function HealthPanel({ health }: { health: Health }) {
  return (
    // min-w-0: the wide event table scrolls inside its panel instead of widening the page on a phone.
    <div className="grid min-w-0 gap-4 [&>*]:min-w-0">
      <Panel title="Meta delivery">
        <div className="grid gap-4 px-4 py-4 sm:px-5">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Fact label="Delivery" value={health.delivering ? (health.testMode ? "On (Test Events)" : "On") : "Off"} ok={health.delivering} />
            <Fact label="Dataset (Pixel) id" value={health.pixelConfigured ? "Set" : "Not set"} ok={health.pixelConfigured} />
            <Fact label="Server token" value={health.tokenConfigured ? "Set (value hidden)" : "Not set"} ok={health.tokenConfigured} />
            <Fact label="Backend" value={`${health.environment === "production" ? "Production" : "Not production"} · Graph ${health.graphVersion}`} ok={null} />
          </dl>
          {!health.delivering && health.heldReason ? <p className="text-sm text-strong">{HELD[health.heldReason]}</p> : null}
          {health.testMode ? <p className="text-sm text-strong">A test code is set. Events show in Meta’s Test Events, and Meta still counts them in Events Manager. Remove META_TEST_EVENT_CODE for normal delivery.</p> : null}
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            <Fact label="Last accepted" value={health.lastAccepted ? `${health.lastAccepted.eventName} · ${when(health.lastAccepted.at)}` : "None yet"} ok={null} />
            <Fact label="Pending or retrying" value={String(health.counts.pending)} ok={null} />
            <Fact label="Held" value={String(health.counts.held)} ok={null} />
            <Fact label="Failed" value={String(health.counts.failed)} ok={health.counts.failed === 0} />
            <Fact label="Suppressed (consent)" value={String(health.counts.suppressedConsent)} ok={null} />
          </dl>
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

function ReportPanel({ report }: { report: FunctionReturnType<typeof api.acquisition.report> }) {
  return (
    <Panel title={`New paying companies · last ${report.days} days`} className="mt-4">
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
