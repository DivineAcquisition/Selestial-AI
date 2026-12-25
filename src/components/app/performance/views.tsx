"use client";

/**
 * The tabs past Overview. Each reads only its own sections, and only while it is open, so the Overview page does
 * not pay for them. Every figure keeps its words: a rate with no denominator is a dash, a restricted section says
 * so, and a source that isn't captured is named as a gap rather than shown as zero.
 */
import { useQuery } from "convex/react";
import Link from "next/link";

import { AgentAvatar, AGENT_NAME, type AgentId } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { ArrowRight, Lock } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Filter } from "../../../../convex/lib/metrics/contract";
import type { Comparison, Preset } from "../../../../convex/lib/metrics/periods";
import { count, DASH, hoursOf, share, usd } from "./format";
import { clientParts, inquiryParts, outcomeParts } from "./parts";
import { CapacityWeek, PanelFrame, RankedBars, RecordsButton, type Ranked } from "./panels";
import { PartsBar, SplitBar } from "./split-bar";
import { HeadlineTile, metricOf, TileSurface } from "./tiles";
import type { CapacityData, CashData, RetentionData, RevenueData, SalesData, Sections } from "./types";

export type ScopeArgs = { asOf: number; preset: Preset; from?: string; to?: string; comparison: Comparison; filters: Partial<Record<Filter, string>> };

/** A row of measure tiles on one divided surface; each opens its evidence. */
export function TileRow({ ids, sections, against, onOpen }: { ids: string[]; sections: Sections; against: string | null; onOpen: (id: string) => void }) {
  return (
    <TileSurface className="grid-cols-1 @sm/main:grid-cols-2 @4xl/main:grid-cols-3 @[80rem]/main:grid-cols-4">
      {ids.map((id) => (
        <HeadlineTile key={id} id={id} compact metric={metricOf(sections, id)} onSelect={() => onOpen(id)} against={against} />
      ))}
    </TileSurface>
  );
}

/** Plain facts in a definition list: label, value, one line of what it is. */
export function Facts({ rows, className }: { rows: { label: string; value: string; detail?: string }[]; className?: string }) {
  return (
    <dl className={cn("grid gap-x-6 gap-y-3 @md/main:grid-cols-2 @4xl/main:grid-cols-3", className)}>
      {rows.map((row) => (
        <div key={row.label} className="min-w-0 border-t border-line-subtle pt-2">
          <dt className="type-meta text-muted-foreground">{row.label}</dt>
          <dd className="font-heading text-xl font-semibold tabular-nums text-strong">{row.value}</dd>
          {row.detail ? <dd className="type-meta text-muted-foreground">{row.detail}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

export function Restricted({ what }: { what: string }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-line bg-card p-5">
      <Lock aria-hidden className="mt-0.5 size-5 text-fg-tertiary" />
      <div>
        <p className="type-ui font-medium text-strong">{what} isn&apos;t part of your access</p>
        <p className="type-support text-muted-foreground">Ask the Owner if you need it. Nothing from it is loaded on this page.</p>
      </div>
    </div>
  );
}

const human = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const muted = (key: string) => key === "unclassified" || key === "" || key === "none";

export function revenueRows(data: RevenueData | undefined, by: "service" | "segment" | "area", metric: string): Ranked[] {
  const rows = data?.breakdown?.[by] ?? [];
  return rows.map((r) => {
    const value = metric === "completed_visits" ? r.count : metric === "average_visit_value" ? (r.count ? r.cents / r.count : 0) : r.cents;
    const text = metric === "completed_visits" ? count(r.count) : metric === "average_visit_value" ? (r.count ? usd(Math.round(r.cents / r.count)) : DASH) : usd(r.cents);
    return { key: r.key, label: r.label, value, count: r.count, text, muted: muted(r.key) };
  });
}

export function sourceRows(data: SalesData | undefined): Ranked[] {
  return (data?.sources ?? []).map((r) => ({ key: r.source, label: human(r.source), value: r.eligible ? r.booked / r.eligible : 0, count: r.eligible, text: `${share(r.booked, r.eligible)} · ${count(r.booked)} of ${count(r.eligible)}` }));
}

// ── Revenue ──────────────────────────────────────────────────────────────────────────────────────────

export function RevenueView({ sections, cash, against, onOpen, onSegment }: { sections: Sections; cash: CashData | undefined; against: string | null; onOpen: (id: string) => void; onSegment: (metric: string, by: "service" | "segment" | "area", row: Ranked) => void }) {
  const revenue = sections.revenue;
  const finance = cash && Object.values(cash.metrics).some((m) => m.state !== "restricted");
  return (
    <div className="grid gap-5">
      <TileRow ids={["completed_revenue", "completed_visits", "average_visit_value", "booked_future_value", "cancelled_visits"]} sections={sections} against={against} onOpen={onOpen} />
      <div className="grid gap-5 @4xl/main:grid-cols-3">
        {(["service", "segment", "area"] as const).map((by) => (
          <PanelFrame key={by} id={`pf-rev-${by}`} title={`By ${by === "area" ? "service area" : by}`} clock={revenue?.period.label}>
            {revenue === undefined ? <Skeleton className="h-32 rounded-xl" /> : <RankedBars rows={revenueRows(revenue, by, "completed_revenue")} caption={`Completed service revenue by ${by}`} empty="No completed, priced visits in the period." onOpen={(row) => onSegment("completed_revenue", by, row)} />}
          </PanelFrame>
        ))}
      </div>
      <PanelFrame id="pf-cash" title="Cash" clock={finance ? `${revenue?.period.label ?? ""} · settled payments less refunds` : undefined}>
        {cash === undefined ? (
          <Skeleton className="h-24 rounded-xl" />
        ) : !finance ? (
          <p className="type-support text-muted-foreground">Cash figures come from Finance, which isn&apos;t part of your access.</p>
        ) : (
          <div className="grid gap-4">
            <TileRow ids={["net_collections", "outstanding_balance"]} sections={{ ...sections, cash }} against={against} onOpen={onOpen} />
            {cash.aging ? (
              <Facts
                rows={[
                  { label: "Not yet due", value: usd(cash.aging.current) },
                  { label: "1–30 days overdue", value: usd(cash.aging.d1_30) },
                  { label: "31–60 days overdue", value: usd(cash.aging.d31_60) },
                  { label: "61–90 days overdue", value: usd(cash.aging.d61_90) },
                  { label: "Over 90 days overdue", value: usd(cash.aging.d90_plus) },
                ]}
              />
            ) : null}
            <p className="type-meta text-muted-foreground">Completed service revenue is the value of work delivered; cash is money received. They differ by timing, deposits and unpaid invoices.</p>
          </div>
        )}
      </PanelFrame>
    </div>
  );
}

// ── Sales ────────────────────────────────────────────────────────────────────────────────────────────

export function SalesView({ sections, against, onOpen, onSegment }: { sections: Sections; against: string | null; onOpen: (id: string) => void; onSegment: (row: Ranked) => void }) {
  const sales = sections.sales;
  if (sales === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  const c = sales.cohort;
  return (
    <div className="grid gap-5">
      <TileRow ids={["inquiry_conversion"]} sections={sections} against={against} onOpen={onOpen} />
      {c ? (
        <PanelFrame id="pf-cohort" title="The inquiry cohort" clock={`Received ${sales.period.label}, followed to now`} action={<RecordsButton label="View inquiries" onClick={() => onOpen("inquiry_conversion")} />}>
          <SplitBar whole={c.eligible === 1 ? "eligible inquiry" : "eligible inquiries"} parts={inquiryParts(c)} />
          <p className="mt-3 type-meta text-muted-foreground">
            {count(c.booked)} reached a confirmed booking. {count(Object.values(c.excluded).reduce((s, n) => s + n, 0))} more left out: spam, duplicates and records entered by hand.
          </p>
        </PanelFrame>
      ) : null}
      <div className="grid gap-5 @4xl/main:grid-cols-2">
        <PanelFrame id="pf-sources" title="By source" clock={sales.period.label}>
          <RankedBars rows={sourceRows(sales)} caption="Conversion by inquiry source" empty="No eligible inquiries in the period." onOpen={onSegment} />
        </PanelFrame>
        <PanelFrame id="pf-pipeline" title="Open pipeline" clock="As of now">
          {sales.pipeline ? (
            <RankedBars rows={sales.pipeline.stages.map((st) => ({ key: st.stage, label: human(st.stage), value: st.count, text: `${count(st.count)}${st.unpriced ? ` · ${count(st.unpriced)} unpriced` : ` · ${usd(st.estimateCents)}`}` }))} caption="Open deals by stage" empty="No open deals." />
          ) : (
            <p className="type-support text-muted-foreground">Not available with the current filters.</p>
          )}
        </PanelFrame>
      </div>
      {sales.response && sales.quotes ? (
        <PanelFrame id="pf-response" title="Response and quotes" clock={sales.period.label}>
          <Facts
            rows={[
              { label: "Median first response", value: sales.response.medianMinutes === null ? DASH : hoursOf(sales.response.medianMinutes), detail: `${count(sales.response.answered)} answered, ${count(sales.response.unanswered)} without a reply on record` },
              { label: "Quote acceptance", value: sales.quotes.acceptance === null ? DASH : `${(sales.quotes.acceptance * 100).toFixed(1)}%`, detail: `${count(sales.quotes.accepted)} accepted, ${count(sales.quotes.declined)} declined, ${count(sales.quotes.expired)} expired` },
            ]}
          />
          <p className="mt-3 type-meta text-muted-foreground">{sales.response.note}</p>
        </PanelFrame>
      ) : null}
    </div>
  );
}

// ── Retention ────────────────────────────────────────────────────────────────────────────────────────

export function RetentionView({ sections, against, onOpen }: { sections: Sections; against: string | null; onOpen: (id: string) => void }) {
  const r: RetentionData | undefined = sections.retention;
  if (r === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  const d = r.detail;
  return (
    <div className="grid gap-5">
      <TileRow ids={["client_retention", "cancellation_churn", "open_recovery_cases"]} sections={sections} against={against} onOpen={onOpen} />
      {d ? (
        <PanelFrame id="pf-ret-detail" title="Recurring clients" clock={`${r.period.label} · clients active on the first day`} action={<RecordsButton label="View clients" onClick={() => onOpen("client_retention")} />}>
          <SplitBar whole="active on the first day" parts={clientParts(d, d.ended === 0 ? undefined : d.lostMonthlyKnown ? `${usd(d.lostMonthlyCents)} a month of service, from ${count(d.lostMonthlyKnown)} with a known value` : "Monthly value not known for these plans")} />
          <Facts
            className="mt-5"
            rows={[
              { label: "New recurring clients", value: count(d.newClients), detail: "Started in the period; not in the cohort" },
              { label: "Active at the end", value: count(d.activeAtEnd), detail: `${count(d.activePlansAtEnd)} active plans` },
              { label: "Unresolved", value: count(d.unresolvedAtOpening), detail: "Status at the start couldn't be read" },
            ]}
          />
          <p className="mt-3 type-meta text-muted-foreground">{d.assumption}</p>
        </PanelFrame>
      ) : (
        <p className="type-support text-muted-foreground">Not available with the current filters.</p>
      )}
    </div>
  );
}

// ── Operations ───────────────────────────────────────────────────────────────────────────────────────

export function OperationsView({ sections, against, onOpen, args }: { sections: Sections; against: string | null; onOpen: (id: string) => void; args: ScopeArgs }) {
  const { companyId } = useCompany();
  const quality = useQuery(api.performance.quality, { companyId, ...args });
  const capacity: CapacityData | undefined = sections.capacity;
  return (
    <div className="grid gap-5">
      <TileRow ids={["capacity_committed", "completed_visits", "cancelled_visits"]} sections={sections} against={against} onOpen={onOpen} />
      <div className="grid gap-5 @4xl/main:grid-cols-2">
        <CapacityWeek data={capacity} onRecords={() => onOpen("capacity_committed")} />
        <PanelFrame id="pf-shortfalls" title="Where hours are short" clock="Next 7 days">
          {capacity === undefined ? (
            <Skeleton className="h-32 rounded-xl" />
          ) : capacity.metric.state !== "measured" ? (
            <p className="type-support text-muted-foreground">{capacity.metric.note ?? capacity.metric.detail}</p>
          ) : (
            <>
              <RankedBars rows={capacity.areas.map((a) => ({ key: a.area, label: a.area, value: a.shortMinutes, text: `${hoursOf(a.shortMinutes)} short` }))} caption="Service areas short of hours" empty="No service area is short of hours in the next seven days." />
              {capacity.skills.length ? <RankedBars rows={capacity.skills.map((s) => ({ key: s.skill, label: human(s.skill), value: s.shortMinutes, text: `${hoursOf(s.shortMinutes)} short` }))} caption="Skills short of hours" empty="" /> : null}
            </>
          )}
        </PanelFrame>
      </div>
      <PanelFrame id="pf-ops-quality" title="Corrections" clock={quality?.period.label}>
        {quality === undefined ? (
          <Skeleton className="h-16 rounded-xl" />
        ) : (
          <Facts
            rows={[
              { label: "Correction visits", value: count(quality.corrections), detail: `For ${count(quality.correctedOriginals)} original visits` },
              { label: "Completed visits", value: count(quality.completedVisits) },
            ]}
          />
        )}
      </PanelFrame>
    </div>
  );
}

// ── Team ─────────────────────────────────────────────────────────────────────────────────────────────

export function TeamView({ args }: { args: ScopeArgs }) {
  const { companyId } = useCompany();
  const team = useQuery(api.performance.team, { companyId, ...args });
  if (team === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  const rate = (n: number | null) => (n === null ? DASH : `${(n * 100).toFixed(1)}%`);
  return (
    <div className="grid gap-5">
      <PanelFrame id="pf-team" title="Cleaners" clock={`${team.period.label}${team.complete ? "" : " · incomplete: more records than could be read"}`}>
        <Facts
          rows={[
            { label: "Ready cleaners", value: count(team.readyCleaners), detail: `${count(team.withAvailability)} have said when they work` },
            { label: "Availability on file", value: rate(team.availabilityCoverage), detail: "Ready cleaners with weekly availability" },
            { label: "Worked in the period", value: count(team.activeCleaners), detail: "Accepted at least one visit that has started" },
            { label: "Offer acceptance", value: rate(team.offers.acceptance), detail: `${count(team.offers.accepted)} accepted, ${count(team.offers.declined)} declined, ${count(team.offers.expired)} expired` },
            { label: "Checked in", value: rate(team.attendance.coverage), detail: `${count(team.attendance.checkedIn)} of ${count(team.attendance.accepted)} accepted visits that started` },
            { label: "Cleaner time on site", value: hoursOf(team.labor.cleanerMinutes), detail: `${count(team.labor.coveredAssignments)} visits with check-in and completion` },
          ]}
        />
        <p className="mt-3 type-meta text-muted-foreground">{team.labor.note} Individual scores are not shown here.</p>
      </PanelFrame>
      {team.hiring ? (
        <PanelFrame id="pf-hiring" title="Hiring" clock={team.period.label}>
          <RankedBars rows={team.hiring.stages.map((s) => ({ key: s.stage, label: human(s.stage), value: s.count, text: count(s.count) }))} caption="Applicants by stage" empty="No applicants in the period." total={`${count(team.hiring.applicants)} applicants`} />
        </PanelFrame>
      ) : null}
    </div>
  );
}

// ── Marketing ────────────────────────────────────────────────────────────────────────────────────────

export function MarketingView({ args }: { args: ScopeArgs }) {
  const { companyId } = useCompany();
  const m = useQuery(api.performance.marketing, { companyId, ...args });
  if (m === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  if (m.restricted || !m.totals) return <Restricted what="Marketing" />;
  const t = m.totals;
  const money = (n: number | null) => (n === null ? DASH : usd(n));
  return (
    <div className="grid gap-5">
      <PanelFrame id="pf-marketing" title="Campaigns" clock={m.period.label}>
        <Facts
          rows={[
            { label: t.label, value: usd(t.spendCents) },
            { label: "Inquiries credited", value: count(t.leads), detail: `${count(t.providerLeads)} reported by the ad provider, kept apart` },
            { label: "Confirmed bookings", value: count(t.bookings) },
            { label: "Spend per inquiry", value: money(t.costPerLeadCents) },
            { label: "Spend per booking", value: money(t.costPerBookingCents) },
            { label: "Realized return", value: DASH, detail: "Not captured yet" },
          ]}
        />
        {m.campaigns.length ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full type-table">
              <caption className="sr-only">Campaign results</caption>
              <thead>
                <tr className="text-left type-meta text-muted-foreground">
                  <th scope="col" className="py-1.5 pr-3 font-medium">Campaign</th>
                  <th scope="col" className="py-1.5 pr-3 text-right font-medium">Spend</th>
                  <th scope="col" className="py-1.5 pr-3 text-right font-medium">Inquiries</th>
                  <th scope="col" className="py-1.5 pr-3 text-right font-medium">Bookings</th>
                  <th scope="col" className="py-1.5 text-right font-medium">Per booking</th>
                </tr>
              </thead>
              <tbody>
                {m.campaigns.map((c) => (
                  <tr key={c.id} className="border-t border-line-subtle">
                    <th scope="row" className="py-2 pr-3 text-left font-medium text-strong">{c.name}</th>
                    <td className="py-2 pr-3 text-right tabular-nums">{usd(c.spendCents)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{count(c.leads)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{count(c.bookings)}</td>
                    <td className="py-2 text-right tabular-nums">{money(c.costPerBookingCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-4 type-support text-muted-foreground">No campaign spent or brought an inquiry in the period.</p>
        )}
        <p className="mt-3 type-meta text-muted-foreground">{m.method}</p>
      </PanelFrame>
    </div>
  );
}

// ── Quality ──────────────────────────────────────────────────────────────────────────────────────────

export function QualityView({ args }: { args: ScopeArgs }) {
  const { companyId } = useCompany();
  const q = useQuery(api.performance.quality, { companyId, ...args });
  if (q === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  const rate = (n: number | null) => (n === null ? DASH : `${(n * 100).toFixed(1)}%`);
  return (
    <PanelFrame id="pf-quality" title="Quality" clock={`${q.period.label}${q.complete ? "" : " · the first 1,000 completed visits"}`}>
      <Facts
        rows={[
          { label: "Visits reviewed", value: rate(q.inspectionCoverage), detail: `${count(q.reviewed)} of ${count(q.completedVisits)} completed visits` },
          { label: "Passed review", value: rate(q.passRate), detail: `${count(q.passed)} of ${count(q.assessed)} decided` },
          { label: "Cases opened", value: count(q.casesOpened), detail: `${count(q.visitsWithCases)} visits, ${count(q.casesUnresolved)} still open` },
          { label: "Median time to resolve", value: q.medianResolutionHours === null ? DASH : `${q.medianResolutionHours.toFixed(1)} h` },
          { label: "Correction visits", value: count(q.corrections), detail: `For ${count(q.correctedOriginals)} original visits` },
        ]}
      />
      <p className="mt-3 type-meta text-muted-foreground">{q.note}</p>
    </PanelFrame>
  );
}

// ── Agent outcomes ───────────────────────────────────────────────────────────────────────────────────

export function AgentsView({ args, owner }: { args: ScopeArgs; owner: boolean }) {
  const { companyId } = useCompany();
  const a = useQuery(api.performance.agents, { companyId, ...args });
  if (a === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  if (a.restricted) return <Restricted what="Agent outcomes" />;
  const known = (id: string): id is AgentId => id in AGENT_NAME;
  const ranked = [...a.agents].sort((one, two) => two.completed - one.completed);
  return (
    <div className="grid gap-5">
      <PanelFrame id="pf-agent-work" title="Work completed by agents" clock={`${a.period.label}${a.complete ? "" : " · incomplete"}`}>
        {a.agents.length ? (
          <ol className="grid gap-3">
            {ranked.map((row) => (
              <li key={row.agent} className="flex items-center gap-3">
                {known(row.agent) ? <AgentAvatar agent={row.agent} size="md" /> : null}
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="truncate type-support text-strong">{known(row.agent) ? AGENT_NAME[row.agent] : human(row.agent)}</span>
                    <span className="font-heading text-lg font-semibold tabular-nums text-strong">{count(row.completed)}</span>
                  </span>
                  <span aria-hidden className="mt-1 block h-2 rounded-full bg-surface-secondary">
                    {row.completed > 0 ? <span className="block h-2 min-w-1 rounded-full bg-brand-500" style={{ width: `${(row.completed / ranked[0]!.completed) * 100}%` }} /> : null}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="type-support text-muted-foreground">No agent work was completed in the period.</p>
        )}
      </PanelFrame>
      <PanelFrame id="pf-agent-outcomes" title="Outcomes" clock={a.period.label}>
        {a.workflows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full type-table">
              <caption className="sr-only">Outcomes by workflow</caption>
              <thead>
                <tr className="text-left type-meta text-muted-foreground">
                  <th scope="col" className="py-1.5 pr-3 font-medium">Workflow</th>
                  <th scope="col" className="py-1.5 pr-3 text-right font-medium">Opened</th>
                  <th scope="col" className="py-1.5 pr-3 text-right font-medium">Verified</th>
                  <th scope="col" className="py-1.5 pr-3 text-right font-medium">Associated</th>
                  <th scope="col" className="py-1.5 pr-3 text-right font-medium">Not achieved</th>
                  <th scope="col" className="py-1.5 text-right font-medium">Still open</th>
                </tr>
              </thead>
              <tbody>
                {a.workflows.map((w) => (
                  <tr key={w.workflow} className="border-t border-line-subtle">
                    <th scope="row" className="py-2 pr-3 text-left font-medium text-strong">
                      {human(w.workflow)}
                      <PartsBar parts={outcomeParts(w)} className="mt-1.5 h-2 max-w-60 min-w-24" />
                    </th>
                    <td className="py-2 pr-3 text-right tabular-nums">{count(w.opened)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{count(w.verified)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{count(w.associated)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{count(w.notAchieved)}</td>
                    <td className="py-2 text-right tabular-nums">{count(w.open)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="type-support text-muted-foreground">No outcome was opened or closed in the period.</p>
        )}
        <p className="mt-3 type-meta text-muted-foreground">{a.method}</p>
      </PanelFrame>
      {/* What was paid beside what was done is company-wide spending: the Owner's, in Plan & usage. */}
      {owner ? (
        <Link href="/app/settings/billing?tab=impact" className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-card px-5 py-4 transition-colors duration-150 hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500">
          <span className="min-w-0">
            <span className="block type-ui font-semibold text-strong">Your AI team&apos;s impact</span>
            <span className="block type-support text-muted-foreground">The work your agents completed, the estimated effort to do it by hand, and what you paid Selestial.</span>
          </span>
          <ArrowRight aria-hidden className="size-4 shrink-0 text-brand-300" />
        </Link>
      ) : null}
    </div>
  );
}
