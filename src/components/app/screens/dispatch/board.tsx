"use client";

import { usePaginatedQuery, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { RecordSplit, useOpenRecord } from "@/components/app/agentic/record-split";
import { JobRecord } from "@/components/app/detail-panel";
import { Modal } from "@/components/app/modal";
import { NewVisitForm } from "@/components/app/screens/forms";
import { PageHeader, Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { AgentPanel } from "@/components/app/agent-panel";
import { ClientMark } from "@/components/app/clients/bits";
import { ArrowRight, CalendarIcon, FunnelIcon, Kanban, LayoutList, Plus, TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { addLocalDays, clock, dayName, durationLabel, until, whenLabel } from "@/lib/app/format";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { StatusBadge, usePayments, type VisitPayment } from "@/components/app/payment-badge";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { arrivalLabel, DELIVERY, Filter, GROUPS, GroupBadge, Incomplete, RangePicker, Staffing, StaffingStrip, useRange, type JobRow, type Range } from "./shared";
import { DayLanes, gapWords, WeekGrid } from "./schedule";

const DAY = 24 * 60 * 60 * 1000;

/** A scheduled visit that starts within a day and is still short a cleaner. */
const isUrgent = (row: JobRow, now: number) => row.status === "scheduled" && row.openPlaces > 0 && row.startsAt - now < DAY;

/** Who has the next move on this visit, from the record. */
function ownerOf(row: JobRow): string {
  if (row.group === "closed") return "Nobody: the visit is closed";
  if (row.group === "awaiting_completion_review") return "A person: the review";
  if (row.group === "awaiting_approval") return "A person: the approval";
  if (row.task?.withPerson) return "A person: holding this visit";
  if (row.task) return "Dispatch";
  if (row.openPlaces === 0) return "The crew";
  return "Nobody yet";
}

function nextOf(row: JobRow, now: number, timezone: string): string {
  if (row.group === "closed") return row.status === "cancelled" ? "Cancelled." : "Completed.";
  if (row.group === "awaiting_completion_review") return "Review the crew’s report, then close the visit or send it back.";
  if (row.group === "awaiting_approval") return "Decide the proposal Dispatch made.";
  if (row.task?.openQuestion) return row.task.openQuestion;
  if (row.task?.nextAction) return row.task.nextAction;
  if (row.offers.length > 0) return `Waiting for an answer, due ${whenLabel(Math.min(...row.offers.map((offer) => offer.respondBy)), now, timezone)}.`;
  if (row.group === "in_progress") return "The crew submits when it is done.";
  if (row.openPlaces === 0) return `The visit takes place ${whenLabel(row.startsAt, now, timezone)}.`;
  return "Offer the open place to a cleaner.";
}

function Card({ row, now, timezone, onOpen, compact, selected = false, payment }: { row: JobRow; now: number; timezone: string; onOpen: () => void; compact?: boolean; selected?: boolean; payment?: VisitPayment }) {
  const deadline = row.hardDeadlineAt;
  const undelivered = row.offers.filter((offer) => offer.text === null || ["failed", "not_sent", "unconfirmed"].includes(offer.text.status));
  const urgent = isUrgent(row, now);
  const uncovered = row.status === "scheduled" && row.openPlaces > row.offersOut;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={selected || undefined}
      className={cn(
        "grid w-full gap-2 rounded-xl border bg-card px-3.5 py-3 text-left text-sm hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500",
        selected ? "border-brand-500 bg-brand-500/5" : urgent ? "border-destructive/40" : "border-border",
        // A visit nobody has been asked to cover is found by its edge before a word is read; its words say so too.
        uncovered && "border-l-4 border-l-destructive",
        row.status === "cancelled" && "opacity-60",
      )}
    >
      <span className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <span className="min-w-0">
          <span className="block truncate font-medium text-strong">{row.customer ?? "Unknown customer"}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {row.serviceType} · {row.city ?? "Area unknown"} {row.postalCode ?? ""}
          </span>
        </span>
        {compact ? null : <GroupBadge group={row.group} />}
      </span>
      <span className="grid gap-0.5 text-xs text-muted-foreground">
        <span className="font-medium text-strong">
          {dayName(row.startsAt, timezone)} · {arrivalLabel(row, timezone)}
        </span>
        <span>
          Expected to end {clock(row.endsAt, timezone)} · {durationLabel(row.endsAt - row.startsAt)}
        </span>
        {deadline ? <span className={cn(deadline < row.endsAt ? "font-medium text-destructive-foreground" : "")}>Must be finished by {whenLabel(deadline, now, timezone)}</span> : null}
        {!compact && row.place?.length ? <span className="truncate">{row.place.slice(0, 3).join(" · ")}</span> : null}
      </span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Staffing row={row} />
        {payment ? <StatusBadge label={payment.label} tone={payment.tone} title={payment.next} /> : null}
        {row.requiredCrew > 1 && row.status !== "cancelled" ? <span className={cn("text-xs", row.hasLead ? "text-muted-foreground" : "font-medium text-warning-foreground")}>{row.hasLead ? "Lead accepted" : "No lead accepted"}</span> : null}
        {urgent ? <span className="text-xs font-semibold text-destructive-foreground">Starts {until(row.startsAt, now).text}</span> : null}
      </span>
      {row.crew.length > 0 ? <span className="text-xs text-muted-foreground">Crew: {row.crew.map((member) => `${member.name}${row.requiredCrew > 1 && member.role ? ` (${member.role})` : ""}`).join(", ")}</span> : null}
      {row.offers.length > 0 ? (
        <span className="grid gap-0.5 text-xs text-muted-foreground">
          {row.offers.map((offer) => (
            <span key={offer.assignmentId}>
              Offer to {offer.name}: answer due {whenLabel(offer.respondBy, now, timezone)}
            </span>
          ))}
        </span>
      ) : null}
      {undelivered.length > 0 ? (
        <span className="flex items-start gap-1.5 text-xs font-medium text-destructive-foreground">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            {undelivered.map((offer) => `${offer.name}: ${offer.text ? (DELIVERY[offer.text.status]?.label ?? offer.text.status) : "no text planned"}`).join(" · ")}. A contact problem, not a decline.
          </span>
        </span>
      ) : null}
      <span className="grid gap-0.5 border-t border-border pt-2 text-xs">
        <span className="text-strong">{nextOf(row, now, timezone)}</span>
        <span className="text-muted-foreground">With: {ownerOf(row)}</span>
      </span>
    </button>
  );
}

/** What the range is called in the middle of a sentence. */
const when = (range: Range, timezone: string) => (range.mode === "today" ? "today" : range.mode === "tomorrow" ? "tomorrow" : range.mode === "week" ? "this week" : `on ${dayName(range.from, timezone)}`);

/** What Dispatch says about the range, from its rows: how many places are open, and what each is waiting for. */
export function dayInWords(rows: readonly JobRow[], when: string, { paused = false, partial = false }: { paused?: boolean; partial?: boolean } = {}) {
  const live = rows.filter((row) => row.status !== "cancelled" && row.group !== "closed");
  // The ones waiting on a person first, then the ones nobody has been asked for, then the ones already asked.
  const order = (row: JobRow) => (row.group === "awaiting_approval" ? 0 : row.offers.length ? 2 : 1);
  const short = live.filter((row) => row.status === "scheduled" && row.openPlaces > 0).sort((a, b) => order(a) - order(b) || a.startsAt - b.startsAt);
  const places = short.reduce((all, row) => all + row.openPlaces, 0);
  const n = (count: number) => (count === 1 ? "One" : count === 2 ? "Two" : count === 3 ? "Three" : count === 4 ? "Four" : count === 5 ? "Five" : count.toLocaleString("en-US"));
  const title = places ? `${n(places)} ${places === 1 ? "place" : "places"} to fill ${when}.` : live.length ? `Everyone’s covered ${when}.` : rows.length ? `Nothing left to do ${when}.` : `Nothing booked ${when}.`;
  const count = (group: JobRow["group"]) => short.filter((row) => row.group === group).length;
  const [yours, asked] = [count("awaiting_approval"), count("offers_out")];
  const rest = short.length - yours - asked;
  const said: string[] = [];
  if (yours) said.push(`${n(yours)} ${yours === 1 ? "needs" : "need"} your yes.`);
  if (asked) said.push(`${n(asked)} ${asked === 1 ? "is" : "are"} waiting for a cleaner to answer.`);
  if (rest) said.push(`Nobody’s been asked for ${rest === 1 ? "one" : n(rest).toLowerCase()} yet.`);
  if (!short.length && live.length) said.push(live.length === 1 ? "The visit has the cleaners it needs." : `All ${live.length.toLocaleString("en-US")} visits have the cleaners they need.`);
  if (!rows.length) said.push("Add a visit, and I’ll find who can take it.");
  if (paused) said.push("I’m paused, so I won’t ask anyone.");
  if (partial) said.push("This counts only the visits loaded so far.");
  return { title, lines: said, short };
}

/** One gap, for a narrow page where the day's lanes don't fit: who, when, what it's waiting for, and the way in. */
function GapCard({ row, timezone, onOpen }: { row: JobRow; timezone: string; onOpen: () => void }) {
  const asked = row.offers[0];
  return (
    <li className="grid gap-3 rounded-2xl border border-border bg-card p-4 shadow-(--panel-shadow)">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <p className="min-w-0 text-base font-semibold text-strong">{row.customer ?? "Unknown customer"}</p>
        <p className="shrink-0 text-sm text-muted-foreground tabular-nums">
          {clock(row.startsAt, timezone)} to {clock(row.endsAt, timezone)}
        </p>
      </div>
      <div className="flex items-center gap-3">
        {asked ? <ClientMark name={asked.name} type="person" size="sm" /> : null}
        <p className={cn("min-w-0 flex-1 text-sm font-medium", row.group === "awaiting_approval" ? "text-strong" : asked ? "text-muted-foreground" : "text-destructive-foreground")}>
          {gapWords(row)}
          {asked ? `, until ${clock(Math.min(...row.offers.map((offer) => offer.respondBy)), timezone)}` : ""}
        </p>
        <Button size="sm" variant={asked ? "outline" : "primary"} className="min-h-11" onClick={onOpen}>
          {row.group === "awaiting_approval" ? "Decide" : asked ? "See it" : "Find someone"}
        </Button>
      </div>
    </li>
  );
}

const LAYOUTS = [
  { id: "day", label: "Day", icon: CalendarIcon },
  { id: "board", label: "Board", icon: Kanban },
  { id: "list", label: "List", icon: LayoutList },
] as const;

/**
 * Dispatch Board. It opens on the day itself: Dispatch says how many places are open, and under it each cleaner's day
 * with the open visits in the first lane. The board and the list are two layouts of the same rows, with the filters. A
 * card opens the visit; nothing here is dragged, because a group is a fact about the record, and moving a card must
 * never invent an acceptance, a check-in or a completion.
 */
export function DispatchBoardScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  // `?open=<visit>` opens the visit beside the board; `?job=` is the older name, still read.
  const { openId, open: openJob, close } = useOpenRecord({ legacy: "job" });
  const range = useRange(now, timezone, "today");
  const [layout, setLayout] = useState<(typeof LAYOUTS)[number]["id"]>("day");
  const span = now ? { companyId, from: range.from, to: range.to } : ("skip" as const);
  const day = useQuery(api.dispatchViews.schedule, layout === "day" ? span : "skip");
  // One page at a time, so a range with thousands of visits is not cut off at a fixed number.
  const paged = usePaginatedQuery(api.dispatchViews.boardPage, layout === "day" ? "skip" : span, { initialNumItems: 100 });
  const totals = useQuery(api.dispatchViews.rangeTotal, layout === "day" ? "skip" : span);
  const team = useQuery(api.overview.team, { companyId });
  const paused = team?.departments.some((department) => department.agents.some((agent) => agent.agent === "dispatch" && agent.state === "paused")) ?? false;
  const board = layout === "day" ? (day ? { jobs: day.jobs } : undefined) : paged.status === "LoadingFirstPage" ? undefined : { jobs: paged.results };
  const partial = layout === "day" ? Boolean(day?.truncated) : paged.status !== "Exhausted" && paged.status !== "LoadingFirstPage";
  const [adding, setAdding] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [filters, setFilters] = useState({ group: "all", service: "all", cleaner: "all", urgency: "all" });
  const set = (key: keyof typeof filters) => (value: string) => setFilters((current) => ({ ...current, [key]: value }));
  const active = Object.values(filters).filter((value) => value !== "all").length;

  const jobs = board?.jobs ?? [];
  const payments = usePayments(jobs.map((row) => row.jobId));
  const services = [...new Set(jobs.map((row) => row.serviceType))].sort();
  const cleaners = [...new Map(jobs.flatMap((row) => [...row.crew, ...row.offers]).map((person) => [person.cleanerId, person.name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const shown = jobs
    .filter((row) => filters.group === "all" || row.group === filters.group)
    .filter((row) => filters.service === "all" || row.serviceType === filters.service)
    .filter((row) => filters.cleaner === "all" || [...row.crew, ...row.offers].some((person) => person.cleanerId === filters.cleaner))
    .filter((row) => filters.urgency === "all" || isUrgent(row, now))
    .sort((a, b) => a.startsAt - b.startsAt);
  const filtered = shown.length !== jobs.length;
  const words = dayInWords(jobs, when(range, timezone), { paused, partial });
  const yours = words.short.find((row) => row.group === "awaiting_approval") ?? null;

  const empty = (
    <Panel>
      <p className="py-6 text-center text-sm font-medium text-strong">No visits are scheduled in this range ({range.label.toLowerCase()}).</p>
      <p className="pb-4 text-center text-xs text-muted-foreground">An empty board means nothing is scheduled here. It does not say anything about other days.</p>
    </Panel>
  );
  const dayView =
    day === undefined ? (
      <Skeleton className="h-96 rounded-3xl" />
    ) : day.cleaners.length === 0 && jobs.length === 0 ? (
      empty
    ) : (
      <div className="grid gap-4">
        {words.short.length ? (
          <ul aria-label="Places to fill" className="grid gap-2.5 @3xl/main:hidden">
            {words.short.map((row) => (
              <GapCard key={row.jobId} row={row} timezone={timezone} onOpen={() => openJob(row.jobId)} />
            ))}
          </ul>
        ) : null}
        <Panel flush className="overflow-hidden rounded-3xl">
          {range.mode === "week" ? (
            <WeekGrid data={day} days={Array.from({ length: 8 }, (_, index) => addLocalDays(range.from, index, timezone))} timezone={timezone} onOpen={openJob} />
          ) : (
            <DayLanes data={day} from={range.from} to={range.to} timezone={timezone} onOpen={openJob} />
          )}
        </Panel>
        {day.truncated || day.cleanersTruncated ? <Incomplete what={day.truncated ? "visits" : "cleaners"} shown={day.truncated ? day.jobs.length : undefined} total={day.truncated ? day.total : undefined} /> : null}
      </div>
    );

  return (
    <>
      <PageHeader
        title="Dispatch Board"
        actions={
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            Add a visit
          </Button>
        }
      />
      {board === undefined ? (
        <Skeleton className="mb-4 h-44 rounded-3xl" />
      ) : (
        <AgentPanel
          agent="dispatch"
          title={words.title}
          className="mb-4"
          action={
            yours ? (
              <Button variant="primary" className="min-h-11" onClick={() => openJob(yours.jobId)}>
                Decide now
                <ArrowRight aria-hidden />
              </Button>
            ) : null
          }
        >
          {words.lines.join(" ")}
        </AgentPanel>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <RangePicker range={range} />
        <div className="flex flex-wrap items-center gap-2">
          {layout === "day" ? null : (
            <Button variant="outline" size="sm" aria-expanded={filtering} aria-controls="board-filters" onClick={() => setFiltering(!filtering)}>
              <FunnelIcon aria-hidden />
              Filters{active ? ` · ${active}` : ""}
            </Button>
          )}
          <div role="tablist" aria-label="Layout" className={trayGroup}>
            {LAYOUTS.map((option) => (
              <button
                key={option.id}
                type="button"
                role="tab"
                aria-selected={layout === option.id}
                onClick={() => setLayout(option.id)}
                className={cn("inline-flex items-center gap-1 rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-2.5 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-500", layout === option.id ? trayOn : "text-muted-foreground hover:text-strong")}
              >
                <option.icon className="size-3.5" aria-hidden />
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      {layout !== "day" && filtering ? (
        <div id="board-filters" className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card px-3 py-2.5">
          <Filter label="Staffing" value={filters.group} onChange={set("group")} options={[{ id: "all", label: "All" }, ...GROUPS.map((group) => ({ id: group.id, label: group.label }))]} />
          <Filter label="Service" value={filters.service} onChange={set("service")} options={[{ id: "all", label: "All" }, ...services.map((service) => ({ id: service, label: service }))]} />
          <Filter label="Cleaner" value={filters.cleaner} onChange={set("cleaner")} options={[{ id: "all", label: "Anyone" }, ...cleaners.map(([id, name]) => ({ id, label: name }))]} />
          <Filter label="Urgency" value={filters.urgency} onChange={set("urgency")} options={[{ id: "all", label: "All" }, { id: "urgent", label: "Short, starts within a day" }]} />
          {active ? (
            <Button variant="ghost" size="sm" onClick={() => setFilters({ group: "all", service: "all", cleaner: "all", urgency: "all" })}>
              Clear
            </Button>
          ) : null}
        </div>
      ) : null}

      {layout !== "day" && board && totals && (paged.status !== "Exhausted" || totals.atLeast) ? (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-warning-foreground">
          <span>
            Showing {board.jobs.length.toLocaleString()} of {totals.atLeast ? "more than " : ""}
            {totals.total.toLocaleString()} visits in this range, earliest first. Groups and filters cover only what is loaded.
          </span>
          {paged.status === "CanLoadMore" ? (
            <Button variant="outline" size="xs" onClick={() => paged.loadMore(100)}>
              Load 100 more
            </Button>
          ) : paged.status === "LoadingMore" ? (
            <span className="text-xs">Loading…</span>
          ) : null}
        </div>
      ) : null}

      {layout === "day" ? null : <StaffingStrip rows={jobs} partial={partial} />}

      <RecordSplit
        openId={openId}
        label="Visit"
        onClose={close}
        record={openId ? <JobRecord jobId={openId} /> : null}
        list={
          layout === "day" ? (
              dayView
            ) : board === undefined ? (
              <div className="grid gap-3 md:grid-cols-3">
                <Skeleton className="h-40 rounded-2xl" />
                <Skeleton className="h-40 rounded-2xl" />
                <Skeleton className="h-40 rounded-2xl" />
              </div>
            ) : jobs.length === 0 ? (
              empty
            ) : shown.length === 0 ? (
              <Panel>
                <p className="py-6 text-center text-sm text-muted-foreground">No visit in this range matches the filters. {jobs.length} are hidden by them.</p>
              </Panel>
            ) : layout === "list" ? (
              <div className={cn("grid gap-2.5", openId ? "@7xl/main:grid-cols-2" : "lg:grid-cols-2 2xl:grid-cols-3")}>
                {shown.map((row) => (
                  <Card key={row.jobId} row={row} now={now} timezone={timezone} onOpen={() => openJob(row.jobId)} selected={row.jobId === openId} payment={payments.get(row.jobId)} />
                ))}
              </div>
            ) : (
              <div className={cn("overflow-x-auto pb-2", openId ? "" : "-mx-3 px-3 sm:-mx-6 sm:px-6")}>
                <div className="flex min-w-max gap-3">
                  {GROUPS.filter((group) => filters.group === "all" || group.id === filters.group).map((group) => {
                    const rows = shown.filter((row) => row.group === group.id);
                    return (
                      // An empty column keeps its place and words but takes less room, so the columns with visits stay in view.
                      <section key={group.id} aria-label={group.label} className={cn("flex shrink-0 flex-col rounded-2xl border border-border bg-muted/60", rows.length ? "w-[19rem]" : "w-[12.5rem]")}>
                        <header className="border-b border-border px-3.5 py-2.5">
                          <h2 className="flex items-center justify-between gap-2 text-sm font-semibold text-strong">
                            {group.label}
                            <span className="tabular-nums text-muted-foreground">{rows.length}</span>
                          </h2>
                          <p className={cn("mt-0.5 text-2xs leading-snug text-muted-foreground", !rows.length && "line-clamp-3")} title={rows.length ? undefined : group.hint}>{group.hint}</p>
                        </header>
                        <div className="grid gap-2 p-2.5">
                          {rows.length === 0 ? <p className="px-1 py-3 text-xs text-muted-foreground">None{filtered ? " match the filters" : ""}.</p> : rows.map((row) => <Card key={row.jobId} row={row} now={now} timezone={timezone} onOpen={() => openJob(row.jobId)} selected={row.jobId === openId} compact payment={payments.get(row.jobId)} />)}
                        </div>
                      </section>
                    );
                  })}
                </div>
              </div>
            )
        }
      />
      <p className="mt-5 max-w-3xl text-xs leading-relaxed text-muted-foreground">
        Open a visit to see who Dispatch would ask and why, approve or change a proposal, offer an open place, take the visit over or hand it back.
      </p>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add a visit" description="A visit is a promise to the customer. It is staffed only when every cleaner it needs has accepted.">
        <NewVisitForm onDone={() => setAdding(false)} />
      </Modal>
    </>
  );
}
