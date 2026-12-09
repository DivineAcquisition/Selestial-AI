"use client";

/**
 * Marketing › Results: what each launched campaign led to, and where customers come from. Lead Sources lives here
 * as the "Where customers come from" view. What an ad platform (or a person, or a file) reported and what
 * Selestial's own records matched to a campaign's tracking code sit in separate columns and are never added
 * together. A cost is shown only when both sides exist, and a campaign is judged only once it has run long enough.
 */
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { useCompany } from "@/components/app/company";
import { PageHeader } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Skeleton } from "@/components/ui/skeleton";
import { longDay } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { EmptyState } from "@/components/app/agentic";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { ConnectionsView } from "./connections";
import { BasisTag, CampaignStatePill, campaignPath, dollars, MARKETING_PATH, OpenLink, PlatformPill, type ResultsView } from "./shared";

const VIEWS = [
  { id: "campaigns", label: "Campaign results" },
  { id: "sources", label: "Where customers come from" },
  { id: "connections", label: "Connections" },
] as const;
type View = (typeof VIEWS)[number]["id"];

const SOURCE_WORDS: Record<string, string> = { google: "Google Ads", meta: "Meta", import: "an imported file", manual: "entered by hand" };
const number = (n: number) => n.toLocaleString("en-US");

function useView(): [View, (view: View) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const raw = params.get("view");
  const view: View = raw === "sources" || raw === "connections" ? raw : "campaigns";
  return [view, (next) => router.replace(next === "campaigns" ? pathname : `${pathname}?view=${next}`, { scroll: false })];
}

export function ResultsScreen() {
  const { companyId } = useCompany();
  const [view, setView] = useView();
  const data = useStableQuery(api.marketingResults.results, view === "connections" ? "skip" : { companyId, view });
  return (
    <>
      <PageHeader title="Results" lead="What your launched campaigns led to, from ad to booked job, and where your customers come from. What an ad platform reports and what your own records show are kept in separate columns." />
      <div className="grid gap-4">
        <div role="tablist" aria-label="Results views" className="flex w-fit flex-wrap gap-0.5 rounded-xl border border-border bg-muted p-0.5">
          {VIEWS.map((option) => (
            <button key={option.id} type="button" role="tab" aria-selected={view === option.id} onClick={() => setView(option.id)} className={cn("inline-flex h-9 items-center rounded-[10px] px-3 text-sm font-semibold", view === option.id ? "bg-card text-strong shadow-sm" : "text-muted-foreground hover:text-strong")}>
              {option.label}
            </button>
          ))}
        </div>
        {view === "connections" ? (
          <ConnectionsView />
        ) : !data || data.view !== view ? (
          <div className="grid gap-3" aria-busy="true" aria-label="Loading results">
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
          </div>
        ) : view === "sources" ? (
          <Sources data={data} />
        ) : (
          <Campaigns data={data} />
        )}
      </div>
    </>
  );
}

function Targets({ targets }: { targets: ResultsView["targets"] }) {
  if (targets.costPerQualifiedCents === null && targets.costPerBookedCents === null)
    return (
      <p className="text-sm text-muted-foreground">
        No targets set, so results are shown without a verdict. <OpenLink href={`${MARKETING_PATH}/setup`}>Set a target cost per qualified lead</OpenLink>
      </p>
    );
  return (
    <p className="text-sm text-muted-foreground">
      Your targets: {targets.costPerQualifiedCents !== null ? <strong className="text-strong">{dollars(targets.costPerQualifiedCents)} per qualified lead</strong> : null}
      {targets.costPerQualifiedCents !== null && targets.costPerBookedCents !== null ? ", " : null}
      {targets.costPerBookedCents !== null ? <strong className="text-strong">{dollars(targets.costPerBookedCents)} per booked job</strong> : null}. From Marketing&apos;s Playbook.
    </p>
  );
}

function Campaigns({ data }: { data: ResultsView }) {
  const { timezone } = useCompany();
  const now = useNow();
  if (!data.campaigns.length)
    return (
      <>
        <Targets targets={data.targets} />
        <EmptyState title="No launched campaigns yet" detail="Results start once you launch an approved campaign yourself and record it here. Bookings and inquiries that carry its tracking code are matched from your own records; spend and clicks come from the ad platform once it is connected for reading, or from what you enter." action={<OpenLink href={`${MARKETING_PATH}/campaigns`}>Go to Campaigns</OpenLink>} />
      </>
    );
  return (
    <div className="grid gap-4">
      <Targets targets={data.targets} />
      <ul className="grid gap-4">
        {data.campaigns.map((c) => {
          const f = c.funnel;
          const overQualified = f?.costPerQualifiedCents !== null && f?.costPerQualifiedCents !== undefined && data.targets.costPerQualifiedCents !== null && f.costPerQualifiedCents > data.targets.costPerQualifiedCents;
          const overBooked = f?.costPerBookedCents !== null && f?.costPerBookedCents !== undefined && data.targets.costPerBookedCents !== null && f.costPerBookedCents > data.targets.costPerBookedCents;
          return (
            <li key={c.id} className="overflow-hidden rounded-2xl border border-border bg-card">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <a href={`${campaignPath(c.id)}?stage=results`} className="text-base font-semibold text-strong [overflow-wrap:anywhere] hover:underline">
                    {c.name}
                  </a>
                  <p className="text-xs text-muted-foreground">
                    {c.channelWords} · tracking code <code className="font-mono text-strong">{c.trackingCode}</code>
                    {c.launchedAt ? ` · launched by you ${longDay(c.launchedAt, timezone)}` : ""}
                    {c.endedAt ? ` · ended ${longDay(c.endedAt, timezone)}` : ""}
                  </p>
                </div>
                <span className="flex flex-wrap gap-1.5">
                  <CampaignStatePill state={c.state} words={c.state === "launched" ? "Launched by you" : "Ended"} />
                  <PlatformPill platform={c.platform} now={now} />
                </span>
              </div>
              {f ? (
                <div className="grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,16rem)]">
                  <section aria-label="Reported by the platform" className="grid content-start gap-2">
                    <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Reported <BasisTag basis="reported" />
                    </h3>
                    {f.reported.days ? (
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                        <Row label="Spend" value={dollars(f.reported.spendCents)} />
                        <Row label="Clicks" value={number(f.reported.clicks)} />
                        <Row label="Impressions" value={number(f.reported.impressions)} />
                        <Row label="Platform's leads" value={number(f.reported.platformLeads)} />
                      </dl>
                    ) : (
                      <p className="text-sm text-muted-foreground">Nothing reported yet. Connect the ad account for reading, or enter spend by hand on the campaign.</p>
                    )}
                    {f.reported.days ? (
                      <p className="text-xs text-muted-foreground">
                        {f.reported.days} day{f.reported.days === 1 ? "" : "s"}
                        {f.reported.firstDay ? `, ${f.reported.firstDay} to ${f.reported.lastDay}` : ""}, from {f.reported.sources.map((s) => SOURCE_WORDS[s] ?? s).join(" and ")}.
                      </p>
                    ) : null}
                  </section>
                  <section aria-label="Matched in your records" className="grid content-start gap-2">
                    <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Matched in your records <BasisTag basis="record" />
                    </h3>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                      <Row label="Booking-page visits" value={number(f.matched.visits)} />
                      <Row label="Inquiries" value={number(f.matched.inquiries)} />
                      <Row label="Qualified" value={number(f.matched.qualified)} />
                      <Row label="Booked" value={number(f.matched.booked)} />
                      <Row label="Completed" value={number(f.matched.completed)} />
                      <Row label="Revenue, completed" value={dollars(f.matched.revenueCents)} />
                      <Row label="Recurring plans" value={number(f.matched.recurring)} />
                    </dl>
                  </section>
                  <section aria-label="Costs" className="grid content-start gap-2 rounded-xl bg-muted/50 p-3">
                    <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Cost, reported spend ÷ matched</h3>
                    <p className={cn("text-sm", overQualified ? "text-warning-foreground" : "text-strong")}>
                      <span className="text-lg font-semibold">{f.costPerQualifiedCents !== null ? dollars(f.costPerQualifiedCents) : "—"}</span> per qualified lead
                    </p>
                    <p className={cn("text-sm", overBooked ? "text-warning-foreground" : "text-strong")}>
                      <span className="text-lg font-semibold">{f.costPerBookedCents !== null ? dollars(f.costPerBookedCents) : "—"}</span> per booked job
                    </p>
                    {!f.readiness.judged && f.readiness.why ? <p className="text-xs text-muted-foreground">{f.readiness.why}</p> : null}
                    {f.readiness.judged && !f.readiness.bookingsJudged ? <p className="text-xs text-muted-foreground">Bookings lag clicks; the cost per booked job settles about two weeks in.</p> : null}
                  </section>
                  {f.notes.length ? (
                    <ul className="grid list-disc gap-0.5 pl-5 text-xs text-muted-foreground lg:col-span-3">
                      {f.notes.map((note) => (
                        <li key={note}>{note}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : (
                <p className="p-4 text-sm text-muted-foreground sm:p-5">No launch recorded, so nothing is matched yet.</p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium text-strong tabular-nums">{value}</dd>
    </>
  );
}

function Sources({ data }: { data: ResultsView }) {
  const { timezone } = useCompany();
  const s = data.sources;
  if (!s) return null;
  const nothing = !s.bookingPages.length && !s.inquiries.length;
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        From your own records since {longDay(s.since, timezone)}: the source each booking-page visit arrived with, and the source Sales recorded for each inquiry. Nothing here comes from an ad platform.
        {s.capped ? " The most recent 3,000 of each are counted." : ""}
      </p>
      {nothing ? (
        <EmptyState title="No visits or inquiries in the last 90 days" detail="Once people open your booking page or Sales records an inquiry, where they came from shows here. Campaign links carry a tracking code so their visits are counted under the campaign." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <SourceTable
            title="Booking-page visits"
            empty="No booking-page visits."
            head={["Source", "Visits", "Requested", "Confirmed"]}
            rows={s.bookingPages.map((row) => ({ key: `${row.source}|${row.medium}`, cells: [row.medium ? `${row.source} · ${row.medium}` : row.source, number(row.visits), number(row.requested), number(row.confirmed)] }))}
          />
          <SourceTable
            title="Inquiries in Sales"
            empty="No inquiries."
            head={["Source", "Inquiries", "Won", "Lost", "Open"]}
            rows={s.inquiries.map((row) => ({ key: row.source, cells: [row.source, number(row.inquiries), number(row.won), number(row.lost), number(row.open)] }))}
          />
        </div>
      )}
    </div>
  );
}

function SourceTable({ title, head, rows, empty }: { title: string; head: string[]; rows: { key: string; cells: string[] }[]; empty: string }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-2xl border border-border bg-card">
      <h3 className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5 text-sm font-semibold text-strong">
        {title} <BasisTag basis="record" />
      </h3>
      {rows.length ? (
        <div className="relative overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                {head.map((h, i) => (
                  <th key={h} scope="col" className={cn("px-4 py-2 font-medium", i === 0 ? "text-left" : "text-right")}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row) => (
                <tr key={row.key}>
                  {row.cells.map((cell, i) =>
                    i === 0 ? (
                      <th key={i} scope="row" className="max-w-[16rem] px-4 py-2 text-left font-medium text-strong [overflow-wrap:anywhere]">
                        {cell}
                      </th>
                    ) : (
                      <td key={i} className="px-4 py-2 text-right text-strong tabular-nums">
                        {cell}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="px-4 py-3 text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}
