"use client";

/**
 * Staff › Acquisition (convex/acquisitionWorkspace.ts): Selestial's own user-acquisition pipeline. Every number and
 * row comes from the records; empty states say so instead of showing sample data.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { AlertTriangle, CalendarCheckIcon, Clock, Kanban, Settings, Target, TrendingUp, Users } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, FilterTabs, ListSkeleton, Monogram, StatTile, ago, formatWhen } from "@/components/staff/ui";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ProspectPanel } from "./prospect";
import { SCHEDULING_WORDS, SYNC_WORDS, when } from "./shared";

type Overview = NonNullable<ReturnType<typeof useQuery<typeof api.acquisitionWorkspace.overview>>>;
type Card = Overview["board"][number]["cards"][number];

const TABS = [
  { value: "pipeline", label: "Pipeline" },
  { value: "upcoming", label: "Upcoming calls" },
  { value: "followups", label: "Follow-ups due" },
  { value: "dropoffs", label: "Booking drop-offs" },
  { value: "issues", label: "Integration issues" },
  { value: "performance", label: "Performance" },
] as const;
type Tab = (typeof TABS)[number]["value"];

function ScoreChip({ q }: { q: Card["qualification"] }) {
  if (!q) return <Badge variant="outline">No answers</Badge>;
  if (q.status === "incomplete") return <Badge variant="outline">Answers incomplete</Badge>;
  return (
    <Badge variant={q.score !== null && q.score >= 80 ? "success" : q.score !== null && q.score >= 60 ? "info" : "outline"}>
      {q.score} · {q.category}
    </Badge>
  );
}

function ProspectCard({ card, onOpen, now }: { card: Card; onOpen: (id: Id<"prospects">) => void; now: number }) {
  const title = card.company ?? card.name ?? card.email ?? "Unnamed prospect";
  return (
    <button type="button" onClick={() => onOpen(card.id)} className="group grid w-full gap-2 rounded-xl border border-border bg-card p-3 text-left transition-[border-color,box-shadow] hover:border-brand-500/45 hover:shadow-[0_10px_28px_-20px_rgba(var(--brand-rgb),0.6)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
      <div className="flex items-start gap-2.5">
        <Monogram name={title} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-strong">{title}</p>
          {card.company && card.name ? <p className="truncate text-xs text-muted-foreground">{card.name}</p> : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-1">
        <ScoreChip q={card.qualification} />
        {card.qualification?.hiring ? <Badge variant="info">Hiring-focused</Badge> : null}
        {card.qualification?.largeTeam ? <Badge variant="info">31+ cleaners</Badge> : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {card.appointmentAt ? when(card.appointmentAt, card.appointmentZone) : SCHEDULING_WORDS[card.scheduling]}
        {card.provider ? ` · ${card.provider === "iclosed" ? "iClosed" : "GHL"}` : ""}
      </p>
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>Updated {ago(card.updatedAt, now)}</span>
        {card.syncState && card.syncState !== "completed" ? <Badge size="sm" variant={SYNC_WORDS[card.syncState].variant}>{SYNC_WORDS[card.syncState].label}</Badge> : null}
      </div>
    </button>
  );
}

function Board({ data, onOpen }: { data: Overview; onOpen: (id: Id<"prospects">) => void }) {
  return (
    <div className="-mx-1 overflow-x-auto pb-3">
      <div className="flex min-w-max gap-3 px-1">
        {data.board.map((column) => (
          <section key={column.key} aria-label={column.name} className="flex w-64 shrink-0 flex-col rounded-2xl border border-border bg-muted/40">
            <header className="border-b border-border px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-strong">{column.name}</h3>
                <span className="rounded-md bg-overlay/[0.06] px-1.5 text-[11px] tabular-nums text-muted-foreground">{column.cards.length}{column.more ? "+" : ""}</span>
              </div>
              <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">{column.nextAction}</p>
            </header>
            <div className="grid max-h-[34rem] gap-2 overflow-y-auto p-2">
              {column.cards.length === 0 ? <p className="px-1 py-4 text-center text-xs text-muted-foreground">None</p> : column.cards.map((card) => <ProspectCard key={card.id} card={card} onOpen={onOpen} now={data.now} />)}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function Rows({ cards, onOpen, empty, now, extra }: { cards: (Card & { host?: string | null })[]; onOpen: (id: Id<"prospects">) => void; empty: { title: string; body: string }; now: number; extra?: (card: Card) => React.ReactNode }) {
  if (!cards.length) return <EmptyState title={empty.title} body={empty.body} />;
  return (
    <ul className="grid gap-2">
      {cards.map((card) => (
        <li key={`${card.id}-${card.appointmentAt}`}>
          <button type="button" onClick={() => onOpen(card.id)} className="flex w-full flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left hover:border-brand-500/45 focus-visible:outline-2 focus-visible:outline-brand-500">
            <Monogram name={card.company ?? card.name ?? card.email ?? "?"} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-strong">{card.company ?? card.name ?? card.email ?? "Unnamed prospect"}</p>
              <p className="truncate text-xs text-muted-foreground">
                {[card.name !== card.company ? card.name : null, card.email, card.source].filter(Boolean).join(" · ") || "—"}
              </p>
            </div>
            <ScoreChip q={card.qualification} />
            <span className="text-sm text-strong tabular-nums">{extra ? extra(card) : when(card.appointmentAt, card.appointmentZone)}</span>
            <span className="sr-only">Updated {ago(card.updatedAt, now)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Issues() {
  const data = useQuery(api.acquisitionWorkspace.issues, {});
  const retryAll = useMutation(api.acquisitionWorkspace.retryProblemSyncs);
  const { run, busy, error } = useRun();
  if (!data) return <ListSkeleton />;
  const config = [
    { ok: data.configured.iclosedKey, words: "ICLOSED_API_KEY (server-side, Convex)" },
    { ok: data.configured.iclosedWebhookSecret, words: "ICLOSED_WEBHOOK_SECRET (the key in iClosed's webhook address)" },
    { ok: data.configured.ghl, words: "GHL_PRIVATE_INTEGRATION_TOKEN and GHL_LOCATION_ID" },
  ];
  const health = (name: string, h: { lastOkAt?: number; lastErrorAt?: number; lastError?: string; lastWebhookAt?: number }) => {
    const failing = h.lastErrorAt !== undefined && (h.lastOkAt === undefined || h.lastErrorAt > h.lastOkAt);
    return (
      <div className={cn("rounded-xl border p-4", failing ? "border-warning/45" : "border-border")}>
        <p className="text-sm font-semibold text-strong">{name}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {h.lastOkAt ? `Last success ${formatWhen(h.lastOkAt)}` : "No successful call yet"}
          {h.lastWebhookAt ? ` · last webhook ${formatWhen(h.lastWebhookAt)}` : ""}
        </p>
        {failing ? <p className="mt-2 text-sm text-warning-foreground">{h.lastError}</p> : null}
      </div>
    );
  };
  return (
    <div className="grid gap-5">
      <Panel title="Connection health">
        <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
          {health("iClosed", data.health.iclosed)}
          {health("GoHighLevel", data.health.ghl)}
        </div>
        <ul className="grid gap-1.5 border-t border-border px-4 py-4 text-sm sm:px-5">
          {config.map((item) => (
            <li key={item.words} className="flex items-center gap-2">
              <Badge size="sm" variant={item.ok ? "success" : "warning"}>{item.ok ? "Set" : "Missing"}</Badge>
              <span className="text-muted-foreground">{item.words}</span>
            </li>
          ))}
        </ul>
        {data.ghlMissing && data.ghlMissing.length ? (
          <div className="border-t border-border px-4 py-4 text-sm sm:px-5">
            <p className="font-medium text-strong">GoHighLevel setup still missing</p>
            <ul className="mt-1 list-disc pl-5 text-muted-foreground">
              {data.ghlMissing.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </Panel>
      <Panel
        title="Sync problems"
        action={
          data.jobs.length ? (
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => retryAll({}))}>
              Retry all
            </Button>
          ) : null
        }
      >
        {error ? (
          <div className="px-4 pt-4 sm:px-5">
            <FormError message={error} />
          </div>
        ) : null}
        {data.jobs.length === 0 ? (
          <p className="p-5 text-sm text-muted-foreground">No GoHighLevel sync needs attention.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.jobs.map((job) => (
              <li key={job.id} className="grid gap-1 px-4 py-3 text-sm sm:px-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={job.state === "failed" ? "error" : "warning"}>{job.state === "failed" ? "Failed" : "Needs attention"}</Badge>
                  <span className="font-medium text-strong">{job.prospect?.company ?? job.prospect?.name ?? job.prospect?.email ?? "Prospect"}</span>
                  <span className="text-xs text-muted-foreground">{job.attempts} tries · {formatWhen(job.updatedAt)}</span>
                </div>
                <p className="text-muted-foreground">{job.error}</p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="Webhook deliveries that couldn't be verified">
        {data.inbox.length === 0 ? (
          <p className="p-5 text-sm text-muted-foreground">None. Unverified deliveries are retried by the 15-minute reconciliation.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.inbox.map((row) => (
              <li key={row.id} className="px-4 py-3 text-sm sm:px-5">
                <span className="font-medium text-strong">{row.provider === "iclosed" ? "iClosed" : "GHL"} · {row.kind}</span> <span className="text-xs text-muted-foreground">{formatWhen(row.at)}</span>
                <p className="text-muted-foreground">{row.detail}</p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {data.suggested.length ? (
        <Panel title="Possible account matches to confirm">
          <ul className="divide-y divide-border">
            {data.suggested.map((row) => (
              <li key={row.prospect.id} className="px-4 py-3 text-sm sm:px-5">
                {row.prospect.email} may be the paying account <span className="font-medium text-strong">{row.companyName}</span>. Open the prospect to confirm.
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}

const pct = (rate: number) => `${Math.round(rate * 100)}%`;
const money = (cents: Record<string, number>) => Object.entries(cents).map(([currency, value]) => new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(value / 100)).join(" + ") || "—";

function Performance() {
  const [days, setDays] = useState<"30" | "90" | "365">("30");
  const data = useQuery(api.acquisitionWorkspace.performance, { days: Number(days) });
  return (
    <div className="grid gap-5">
      <FilterTabs label="Window" value={days} onChange={setDays} options={[{ value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "365", label: "12 months" }]} className="w-fit" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Booked calls" value={data?.booked} hint={data ? `${data.captured} prospects captured` : undefined} icon={CalendarCheckIcon} tone="brand" />
        <StatTile label="Booking completion" value={data ? (data.bookingCompletion ? pct(data.bookingCompletion.rate) : "—") : undefined} hint={data?.bookingCompletion ? `Of ${data.bookingCompletion.observed} captured before booking` : "Only measurable for contacts captured before they booked"} icon={Target} />
        <StatTile label="Show rate" value={data ? (data.showRate ? pct(data.showRate.rate) : "—") : undefined} hint={data?.showRate ? `${data.showRate.attended} held · ${data.showRate.noShow} no-show · ${data.showRate.unrecorded} not recorded yet` : "Needs host-recorded outcomes"} icon={Users} />
        <StatTile label="Call to paid" value={data ? (data.callToPaid ? pct(data.callToPaid.rate) : "—") : undefined} hint={data?.callToPaid ? `${data.callToPaid.paid} of ${data.callToPaid.calls} calls held` : "No calls held in the window"} icon={TrendingUp} tone="success" />
      </div>
      {data ? (
        <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
          <Panel title="Booked calls by first source">
            {data.bySource.length === 0 ? (
              <p className="p-5 text-sm text-muted-foreground">No booked calls in this window.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-5 py-2 font-medium">Source / medium / campaign</th>
                    <th className="px-5 py-2 text-right font-medium">Booked</th>
                    <th className="px-5 py-2 text-right font-medium">Paid</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.bySource.map((row) => (
                    <tr key={row.label}>
                      <td className="px-5 py-2 break-all text-strong">{row.label}</td>
                      <td className="px-5 py-2 text-right tabular-nums">{row.booked}</td>
                      <td className="px-5 py-2 text-right tabular-nums">{row.paid}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
          <Panel title="Revenue and cost">
            <dl className="grid gap-4 p-5 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Subscription revenue from these prospects</dt>
                <dd className="mt-0.5 font-heading text-xl text-strong">{money(data.revenue.subscription)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Billed communication usage (kept separate)</dt>
                <dd className="mt-0.5 text-strong">{money(data.revenue.messaging)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Median time from booking to purchase</dt>
                <dd className="mt-0.5 text-strong">{data.medianBookingToPurchaseMs === null ? "—" : `${Math.max(1, Math.round(data.medianBookingToPurchaseMs / 86_400_000))} days`}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Paid acquisition cost</dt>
                <dd className="mt-0.5 text-muted-foreground">{data.acquisitionCostNote}</dd>
              </div>
            </dl>
          </Panel>
        </div>
      ) : null}
    </div>
  );
}


export function AcquisitionWorkspace() {
  const [tab, setTab] = useState<Tab>("pipeline");
  const [open, setOpen] = useState<Id<"prospects"> | null>(null);
  const data = useQuery(api.acquisitionWorkspace.overview, {});
  const openCount = data?.board.filter((c) => c.key !== "customer_paid" && c.key !== "closed_lost").reduce((sum, c) => sum + c.cards.length, 0);
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Acquisition"
        lead="Selestial’s own prospects, from the landing-page calendar to a paid account. Kept apart from every customer’s workspace."
        actions={
          <Button variant="outline" size="sm" render={<Link href="/staff/acquisition/settings" />}>
            <Settings className="size-4" aria-hidden /> Settings
          </Button>
        }
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Open opportunities" value={openCount} icon={Kanban} tone="brand" />
        <StatTile label="Upcoming calls (14 days)" value={data?.upcoming.length} icon={CalendarCheckIcon} />
        <StatTile label="Follow-ups due (24 h)" value={data?.followUps.length} icon={Clock} tone={data && data.followUps.some((f) => f.overdue) ? "warning" : "neutral"} />
        <StatTile label="Booking drop-offs" value={data?.dropOffs.length} icon={AlertTriangle} tone={data && data.dropOffs.length ? "warning" : "neutral"} />
      </div>
      <FilterTabs label="View" value={tab} onChange={setTab} options={TABS.map((t) => ({ value: t.value, label: t.label }))} />
      {tab === "issues" ? (
        <Issues />
      ) : tab === "performance" ? (
        <Performance />
      ) : !data ? (
        <ListSkeleton rows={4} />
      ) : tab === "pipeline" ? (
        <Board data={data} onOpen={setOpen} />
      ) : tab === "upcoming" ? (
        <Rows cards={data.upcoming} onOpen={setOpen} now={data.now} empty={{ title: "No calls in the next 14 days", body: "Calls appear once the calendar provider confirms them." }} />
      ) : tab === "followups" ? (
        data.followUps.length === 0 ? (
          <EmptyState title="Nothing due" body="Follow-up tasks due in the next 24 hours appear here." />
        ) : (
          <ul className="grid gap-2">
            {data.followUps.map((f) => (
              <li key={f.taskId}>
                <button type="button" onClick={() => setOpen(f.prospect.id)} className="flex w-full flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left hover:border-brand-500/45">
                  <Badge variant={f.overdue ? "warning" : "outline"}>{f.overdue ? "Overdue" : "Due"}</Badge>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-strong">{f.title}</span>
                  <span className="text-xs text-muted-foreground">{f.prospect.company ?? f.prospect.name ?? f.prospect.email}</span>
                  <span className="text-xs text-muted-foreground">{f.assignee ?? "Unassigned"} · {formatWhen(f.dueAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : (
        <Rows cards={data.dropOffs} onOpen={setOpen} now={data.now} empty={{ title: "No drop-offs", body: "Contacts who didn’t finish booking, cancelled without rebooking, or missed a call appear here." }} extra={(card) => SCHEDULING_WORDS[card.scheduling] ?? card.stage} />
      )}
      <ProspectPanel prospectId={open} onClose={() => setOpen(null)} />
    </div>
  );
}
