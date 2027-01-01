"use client";

/**
 * Marketing › Results (docs/marketing/03-pages.md): which launched ads bring jobs, and where customers come from. Lead Sources lives here
 * as the "Where customers come from" view. The headline ranks ads only by jobs booked in the company's own records. What an ad
 * platform (or a person, or a file) reported and what those records matched sit in separate columns under each ad and
 * are never added together. A cost is shown only when both sides exist, and an ad is judged only once it has run long enough.
 */
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { BrandMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { Door, Doors, Headline, VioletPanel } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { BarChart3, ChevronDown, Link2, Users } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { longDay } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { EmptyState } from "@/components/app/agentic";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";
import { calendarDate } from "@/lib/app/finance";

import { api } from "../../../../convex/_generated/api";
import { ConnectionsView } from "./connections";
import { AdThumb, roomFor } from "./look";
import { MetaCampaignsView } from "./meta-campaigns";
import { FeedbackView } from "./meta-feedback";
import { FormsView } from "./meta-forms";
import { BasisTag, CampaignStatePill, campaignPath, dollars, MARKETING_PATH, OpenLink, PlatformPill, type ResultsView } from "./shared";

const VIEWS = [
  { id: "campaigns", label: "Your ads" },
  { id: "campaigns-meta", label: "Meta campaigns" },
  { id: "sources", label: "Sources" },
  { id: "connections", label: "Ad accounts" },
] as const;
/** Opened from Ad accounts, and shown as part of it. */
const UNDER_ACCOUNTS = { forms: "Lead forms", feedback: "Tell Meta what worked" } as const;
type View = (typeof VIEWS)[number]["id"] | keyof typeof UNDER_ACCOUNTS;
const isView = (raw: string | null): raw is View => raw !== null && (Object.hasOwn(UNDER_ACCOUNTS, raw) || VIEWS.some((v) => v.id === raw));
const TITLES: Partial<Record<View, string>> = { connections: "Ad accounts", "campaigns-meta": "Meta campaigns", ...UNDER_ACCOUNTS };

const SOURCE_WORDS: Record<string, string> = { google: "Google Ads", meta: "Meta", import: "an imported file", manual: "entered by hand" };
const number = (n: number) => n.toLocaleString("en-US");

function useView(): [View, (view: View) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const raw = params.get("view");
  const view: View = isView(raw) ? raw : "campaigns";
  return [view, (next) => router.replace(next === "campaigns" ? pathname : `${pathname}?view=${next}`, { scroll: false })];
}

export function ResultsScreen() {
  const { companyId } = useCompany();
  const [view, setView] = useView();
  const campaign = useSearchParams().get("campaign");
  const own = view === "campaigns" || view === "sources" ? view : null;
  const data = useStableQuery(api.marketingResults.results, own ? { companyId, view: own } : "skip");
  const ready = own && data?.view === own ? data : null;
  const shown = view in UNDER_ACCOUNTS ? "connections" : view;
  return (
    <>
      <Headline
        over={view === "sources" ? "Results, the last 90 days" : "Results"}
        title={TITLES[view] ?? (!ready ? "Results" : view === "sources" ? sourcesTitle(ready) : adsTitle(ready))}
        className="mb-6"
        actions={
          <div role="tablist" aria-label="Results views" className={cn(trayGroup, "max-w-full overflow-x-auto")}>
            {VIEWS.map((option) => (
              <button key={option.id} type="button" role="tab" aria-selected={shown === option.id} onClick={() => setView(option.id)} className={cn("inline-flex h-10 items-center rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-3 text-sm font-medium whitespace-nowrap sm:h-9", shown === option.id ? trayOn : "text-muted-foreground hover:text-strong")}>
                {option.label}
              </button>
            ))}
          </div>
        }
      />
      <div className="grid min-w-0 gap-5">
        {view === "connections" ? (
          <ConnectionsView />
        ) : view === "campaigns-meta" ? (
          <MetaCampaignsView campaign={campaign} />
        ) : view === "forms" ? (
          <FormsView />
        ) : view === "feedback" ? (
          <FeedbackView />
        ) : !ready ? (
          <div className="grid gap-4" aria-busy="true" aria-label="Loading results">
            <Skeleton className="h-80 rounded-[1.75rem]" />
            <Skeleton className="h-28 rounded-[1.75rem]" />
          </div>
        ) : view === "sources" ? (
          <Sources data={ready} />
        ) : (
          <Campaigns data={ready} />
        )}
        <Doors label="More about results" className="@2xl/main:grid-cols-2">
          {view === "campaigns" ? null : <Door icon={BarChart3} title="Your ads" detail="Which ones bring jobs" href={`${MARKETING_PATH}/results`} />}
          {view === "sources" ? null : <Door icon={Users} title="Where customers come from" detail="From your own records, 90 days" href={`${MARKETING_PATH}/results?view=sources`} />}
          {view === "connections" ? null : <Door icon={Link2} title="Ad accounts" detail="Where spend and clicks are read from, or enter them yourself" href={`${MARKETING_PATH}/results?view=connections`} />}
        </Doors>
      </div>
    </>
  );
}

type Row = ResultsView["campaigns"][number];
const bookedOf = (row: Row) => row.funnel?.matched.booked ?? 0;
/** Most jobs first; between equals, the one that cost less for each. */
const ranked = (rows: readonly Row[]) => [...rows].sort((a, b) => bookedOf(b) - bookedOf(a) || (a.funnel?.costPerBookedCents ?? Infinity) - (b.funnel?.costPerBookedCents ?? Infinity));

/** Names a best ad only when there is something to compare it with and it is clearly ahead. */
function adsTitle(data: ResultsView): string {
  const [first, second] = ranked(data.campaigns);
  if (!first) return "No ads launched yet.";
  const total = data.campaigns.reduce((sum, row) => sum + bookedOf(row), 0);
  if (!total) return "No jobs from ads yet.";
  if (second && bookedOf(first) > bookedOf(second) && first.name.length <= 32) return `${first.name} brings the most jobs.`;
  return `Your ads booked ${total} ${total === 1 ? "job" : "jobs"}.`;
}

/** Two sources can share the lead; then nobody is named. */
function sourcesTitle(data: ResultsView): string {
  const rows = [...(data.sources?.inquiries ?? [])].filter((row) => !isUnknown(row.source)).sort((a, b) => b.inquiries - a.inquiries);
  const total = (data.sources?.inquiries ?? []).reduce((sum, row) => sum + row.inquiries, 0);
  if (!total) return "Nobody has asked yet.";
  if (rows[0] && rows[0].inquiries > (rows[1]?.inquiries ?? 0) && rows[0].source.length <= 26) return `Most people came from ${rows[0].source}.`;
  return `${total} ${total === 1 ? "person" : "people"} asked.`;
}
const isUnknown = (source: string) => /^(unknown|not (known|recorded|asked)|other|none)$/i.test(source.trim());

function Targets({ targets }: { targets: ResultsView["targets"] }) {
  if (targets.costPerQualifiedCents === null && targets.costPerBookedCents === null)
    return (
      <p className="text-sm text-muted-foreground">
        No targets set, so results are shown without a verdict. <OpenLink href={`${MARKETING_PATH}/playbook`}>Set a target cost per qualified lead</OpenLink>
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
        <EmptyState art="megaphone" title="No launched campaigns yet" detail="Results start once you launch an approved campaign yourself and record it here. Bookings and inquiries that carry its tracking code are matched from your own records; spend and clicks come from the ad platform once it is connected for reading, or from what you enter." action={<span className="flex flex-wrap justify-center gap-x-5 gap-y-2"><OpenLink href={`${MARKETING_PATH}/campaigns`}>Go to Campaigns</OpenLink><OpenLink href={`${MARKETING_PATH}/results?view=connections`}>Already advertising on Facebook? Connect it</OpenLink></span>} />
      </>
    );
  const rows = ranked(data.campaigns);
  return (
    <div className="grid min-w-0 gap-5">
      <Podium rows={rows} />
      <Targets targets={data.targets} />
      <ul className="grid gap-3">
        {rows.map((row, index) => (
          <li key={row.id}>
            <AdResult row={row} targets={data.targets} now={now} timezone={timezone} open={index === 0} />
          </li>
        ))}
      </ul>
    </div>
  );
}

const STAND = ["bg-[linear-gradient(180deg,#8258f2,#4419bd)]", "bg-[linear-gradient(180deg,#3b82e6,#1b4f9f)]", "bg-[linear-gradient(180deg,#1c9f79,#0b5f47)]"];
/** The top three by jobs booked, the most in the middle. Heights follow the counts, with room for the number on the shortest. */
function Podium({ rows }: { rows: Row[] }) {
  const top = rows.slice(0, 3);
  const most = Math.max(1, ...top.map(bookedOf));
  const order = top.length === 3 ? [top[1], top[0], top[2]] : top;
  return (
    <ol aria-label="Most jobs booked" className="flex items-end justify-center gap-2.5 overflow-hidden rounded-[1.75rem] bg-[linear-gradient(180deg,#efe8ff,#cdbbff)] px-3 pt-8 @2xl/main:gap-6 @2xl/main:px-10 @2xl/main:pt-10 dark:bg-[linear-gradient(180deg,#392a6b,#231a45)]">
      {order.map((row) => {
        const booked = bookedOf(row);
        return (
          <li key={row.id} className="flex min-w-0 max-w-72 flex-1 flex-col items-center">
            <Link href={`${campaignPath(row.id)}?stage=results`} className="group flex w-full min-w-0 flex-col items-center rounded-t-[1.6rem] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
              <AdThumb picture={row.ad?.picture ?? null} room={roomFor(row.channel)} size="lg" className="z-10 -mb-6 shadow-[0_16px_28px_-16px_rgb(43_20_120/.7)] transition-transform group-hover:-translate-y-1 motion-reduce:transition-none max-sm:size-20" />
              <span className={cn("flex w-full flex-col items-center rounded-t-[1.6rem] px-2 pt-10 pb-4 text-center text-white", STAND[top.indexOf(row)])} style={{ minHeight: `${8.5 + (booked / most) * 7.5}rem` }}>
                <span className="font-heading text-[2.6rem] leading-none font-semibold tracking-[-0.055em] tabular-nums @2xl/main:text-[4rem]">{booked}</span>
                <span className="mt-1 text-xs text-white/92 @2xl/main:text-sm">{booked === 1 ? "job booked" : "jobs booked"}</span>
                <span className="mt-auto line-clamp-2 pt-3 text-sm leading-tight font-semibold [overflow-wrap:anywhere] @2xl/main:text-base">{row.name}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

/** One ad on a line, with its two columns behind it. */
function AdResult({ row: c, targets, now, timezone, open }: { row: Row; targets: ResultsView["targets"]; now: number; timezone: string; open: boolean }) {
  const f = c.funnel;
  const over = (cost: number | null | undefined, target: number | null) => cost !== null && cost !== undefined && target !== null && cost > target;
  const overQualified = over(f?.costPerQualifiedCents, targets.costPerQualifiedCents);
  const overBooked = over(f?.costPerBookedCents, targets.costPerBookedCents);
  return (
    <details open={open} className="group overflow-hidden rounded-[1.75rem] border border-border bg-card shadow-(--elevation-xs)">
      <summary className="flex cursor-pointer list-none items-center gap-3.5 p-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:p-4 [&::-webkit-details-marker]:hidden">
        <AdThumb picture={c.ad?.picture ?? null} room={roomFor(c.channel)} />
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold tracking-[-0.015em] text-strong [overflow-wrap:anywhere]">{c.name}</span>
          <span className="block text-sm text-muted-foreground">{f?.reported.days ? `${dollars(f.reported.spendCents)} spent, ${number(f.reported.clicks)} clicks` : "No spend reported yet"}</span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block font-heading text-lg leading-tight font-semibold tracking-[-0.03em] text-strong tabular-nums">{f?.costPerBookedCents != null ? `${dollars(f.costPerBookedCents)} a job` : `${bookedOf(c)} booked`}</span>
          <span className="block text-sm text-muted-foreground">{f?.readiness.judged === false ? "Too early to judge" : overBooked ? "Over your target" : f?.costPerBookedCents != null ? `${bookedOf(c)} booked` : ""}</span>
        </span>
        <ChevronDown aria-hidden className="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="border-t border-line-subtle p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <CampaignStatePill state={c.state} words={c.state === "launched" ? "Launched by you" : "Ended"} />
          <PlatformPill platform={c.platform} now={now} />
          <span className="text-sm text-muted-foreground">
            <BrandMark words={c.channelWords} className="mr-1.5 -mt-0.5 inline-flex align-middle" />
            {c.channelWords}, tracking code <code className="font-mono text-strong">{c.trackingCode}</code>
            {c.launchedAt ? `, launched by you ${longDay(c.launchedAt, timezone)}` : ""}
            {c.endedAt ? `, ended ${longDay(c.endedAt, timezone)}` : ""}
          </span>
        </div>
        {f ? (
          <div className="grid gap-5 @3xl/main:grid-cols-2 @5xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,16rem)]">
            <section aria-label="Reported by the platform" className="grid content-start gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-strong">
                Reported <BasisTag basis="reported" />
              </h3>
              {f.reported.days ? (
                <>
                  <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-sm">
                    <Line label="Spend" value={dollars(f.reported.spendCents)} />
                    <Line label="Clicks" value={number(f.reported.clicks)} />
                    <Line label="Impressions" value={number(f.reported.impressions)} />
                    <Line label="Platform's leads" value={number(f.reported.platformLeads)} />
                  </dl>
                  <p className="text-xs text-muted-foreground">
                    {f.reported.days} day{f.reported.days === 1 ? "" : "s"}
                    {f.reported.firstDay ? `, ${calendarDate(f.reported.firstDay)} to ${calendarDate(f.reported.lastDay)}` : ""}, from {f.reported.sources.map((s) => SOURCE_WORDS[s] ?? s).join(" and ")}.
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">Nothing reported yet. Connect the ad account for reading, or enter spend by hand on the campaign.</p>
              )}
            </section>
            <section aria-label="Matched in your records" className="grid content-start gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-strong">
                Matched in your records <BasisTag basis="record" />
              </h3>
              <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-sm">
                <Line label="Booking-page visits" value={number(f.matched.visits)} />
                <Line label="Inquiries" value={number(f.matched.inquiries)} />
                <Line label="Qualified" value={number(f.matched.qualified)} />
                <Line label="Booked" value={number(f.matched.booked)} />
                <Line label="Completed" value={number(f.matched.completed)} />
                <Line label="Revenue, completed" value={dollars(f.matched.revenueCents)} />
                <Line label="Recurring plans" value={number(f.matched.recurring)} />
              </dl>
            </section>
            <section aria-label="Costs" className="grid content-start gap-2 rounded-2xl bg-muted/50 p-4">
              <h3 className="text-sm font-semibold text-strong">Cost, reported spend ÷ matched</h3>
              <p className={cn("text-sm", overQualified ? "text-warning-foreground" : "text-strong")}>
                <span className="text-lg font-semibold">{f.costPerQualifiedCents !== null ? dollars(f.costPerQualifiedCents) : "—"}</span> per qualified lead
              </p>
              <p className={cn("text-sm", overBooked ? "text-warning-foreground" : "text-strong")}>
                <span className="text-lg font-semibold">{f.costPerBookedCents !== null ? dollars(f.costPerBookedCents) : "—"}</span> per booked job
              </p>
              {!f.readiness.judged && f.readiness.why ? <p className="text-sm text-muted-foreground">{f.readiness.why}</p> : null}
              {f.readiness.judged && !f.readiness.bookingsJudged ? <p className="text-sm text-muted-foreground">Bookings lag clicks; the cost per booked job settles about two weeks in.</p> : null}
            </section>
            {f.notes.length ? (
              <ul className="grid list-disc gap-0.5 pl-5 text-sm text-muted-foreground @3xl/main:col-span-full">
                {f.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No launch recorded, so nothing is matched yet.</p>
        )}
        <OpenLink href={`${campaignPath(c.id)}?stage=results`}>Open this ad</OpenLink>
      </div>
    </details>
  );
}

function Line({ label, value }: { label: string; value: string }) {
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
      {s.inquiries.length ? <Blocks rows={s.inquiries} /> : null}
      <p className="text-sm text-muted-foreground">
        From your own records since {longDay(s.since, timezone)}: the source each booking-page visit arrived with, and the source Sales recorded for each inquiry. Nothing here comes from an ad platform.
        {s.capped ? " The most recent 3,000 of each are counted." : ""}
      </p>
      {nothing ? (
        <EmptyState art="chart" title="No visits or inquiries in the last 90 days" detail="Once people open your booking page or Sales records an inquiry, where they came from shows here. Campaign links carry a tracking code so their visits are counted under the campaign." />
      ) : (
        <div className="grid gap-4 @3xl/main:grid-cols-2">
          <SourceTable
            title="Booking-page visits"
            empty="No booking-page visits."
            head={["Source", "Visits", "Requested", "Confirmed"]}
            rows={s.bookingPages.map((row) => ({ key: `${row.source}|${row.medium}`, cells: [<Named key="s" words={row.medium ? `${row.source} · ${row.medium}` : row.source} />, number(row.visits), number(row.requested), number(row.confirmed)] }))}
          />
          <SourceTable
            title="Inquiries in Sales"
            empty="No inquiries."
            head={["Source", "Inquiries", "Won", "Lost", "Open"]}
            rows={s.inquiries.map((row) => ({ key: row.source, cells: [<Named key="s" words={row.source} />, number(row.inquiries), number(row.won), number(row.lost), number(row.open)] }))}
          />
        </div>
      )}
    </div>
  );
}

const BLOCK = ["bg-[#7146ee]", "bg-[#157f62]", "bg-[#2c6fcb]", "bg-[#a34a07]", "bg-[#a93d78]"];
/** Everyone who asked, as one bar cut by where they came from. Widths follow the counts; the smallest still fit their words. */
/** Where someone came from, with Google's or Meta's logo when it was one of them. */
function Named({ words }: { words: string }) {
  return (
    <span className="flex items-center gap-2">
      <BrandMark words={words} className="max-sm:hidden" /> {words}
    </span>
  );
}

function Blocks({ rows }: { rows: NonNullable<ResultsView["sources"]>["inquiries"] }) {
  const sorted = [...rows].sort((a, b) => Number(isUnknown(a.source)) - Number(isUnknown(b.source)) || b.inquiries - a.inquiries);
  const shown = sorted.slice(0, sorted.length > 5 ? 4 : 5);
  const rest = sorted.slice(shown.length);
  const parts = [...shown.map((row) => ({ name: row.source, count: row.inquiries, won: row.won })), ...(rest.length ? [{ name: `${rest.length} others`, count: rest.reduce((sum, row) => sum + row.inquiries, 0), won: rest.reduce((sum, row) => sum + row.won, 0) }] : [])];
  return (
    <VioletPanel label="Everyone who asked, by where they came from" className="p-3 @2xl/main:p-6">
      <ol className="flex flex-col gap-2 @2xl/main:h-72 @2xl/main:flex-row">
        {parts.map((part, index) => (
          <li key={part.name} className={cn("flex min-w-0 items-center gap-3 rounded-[1.35rem] px-4 py-3.5 text-white ring-1 ring-white/20 ring-inset @2xl/main:min-w-28 @2xl/main:flex-col @2xl/main:items-start @2xl/main:justify-end @2xl/main:gap-1.5 @2xl/main:p-5", isUnknown(part.name) || part.name.endsWith(" others") ? "bg-[#6d6390]" : BLOCK[index % BLOCK.length])} style={{ flexGrow: Math.max(1, part.count) }}>
            <span className="order-2 ml-auto font-heading text-[2rem] leading-none font-semibold tracking-[-0.05em] tabular-nums @2xl/main:order-none @2xl/main:ml-0 @2xl/main:text-[3.4rem]">{number(part.count)}</span>
            <span className="min-w-0">
              <span className="flex items-center gap-2">
                <BrandMark words={part.name} />
                <span className="line-clamp-2 min-w-0 text-base leading-tight font-semibold [overflow-wrap:anywhere]">{part.name}</span>
              </span>
              <span className="block text-sm text-white/92">{part.won ? `${number(part.won)} won` : "None won yet"}</span>
            </span>
          </li>
        ))}
      </ol>
    </VioletPanel>
  );
}

function SourceTable({ title, head, rows, empty }: { title: string; head: string[]; rows: { key: string; cells: React.ReactNode[] }[]; empty: string }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-[1.75rem] border border-border bg-card">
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
