"use client";

import { usePaginatedQuery, useQuery } from "convex/react";
import { useState } from "react";

import { Side, TRACE, Who, WHITE, FOCUS } from "@/components/app/agreements/look";
import { RecordBeside } from "@/components/app/records/beside";
import { FiltersButton } from "@/components/app/records/list";
import { useOpenRecord } from "@/components/app/agentic/record-split";
import { Box, FIGURE, linkText, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { JobRecord } from "@/components/app/detail-panel";
import { Modal } from "@/components/app/modal";
import { StatusBadge, usePayments, type VisitPayment } from "@/components/app/payment-badge";
import { NewVisitForm } from "@/components/app/screens/forms";
import { useNow } from "@/components/app/use-now";
import { Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { initialsOf } from "@/lib/app/agreement-words";
import { boardTitle, clashesIn, flagsOf, isShort, spanWords, standingOf, yourMoveOrder, type Move, type Standing } from "@/lib/app/dispatch-day";
import { dayName } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { DispatchHead, Filter, useRange, type JobRow } from "./shared";

const DAY = 24 * 60 * 60 * 1000;
const SEAT = "grid size-8.5 shrink-0 place-items-center rounded-full border-2 border-dashed border-[#a78bfa] text-[0.72rem] font-semibold text-figure dark:text-brand-200";

/** Who said yes, who was asked (a dashed ring), and the places nobody was asked for (a dashed plus). */
function Seats({ row }: { row: JobRow }) {
  const free = Math.max(0, row.openPlaces - row.offers.length);
  const all = [...row.crew.map((member) => ({ kind: "yes", name: member.name })), ...row.offers.map((offer) => ({ kind: "asked", name: offer.name })), ...Array.from({ length: free }, () => ({ kind: "free", name: "" }))];
  if (!all.length) return null;
  const shown = all.length > 4 ? all.slice(0, 3) : all;
  const said = [row.crew.length ? `${row.crew.map((member) => member.name).join(", ")} said yes` : null, row.offers.length ? `${row.offers.map((offer) => offer.name).join(", ")} asked` : null, free ? `${free} still to find` : null];
  return (
    <span className="flex shrink-0 items-center gap-1" role="img" aria-label={said.filter(Boolean).join(". ")}>
      {shown.map((seat, index) =>
        seat.kind === "yes" ? (
          <Who key={index} name={seat.name} className="size-8.5 text-[0.72rem]" />
        ) : (
          <span key={index} className={SEAT}>
            {seat.kind === "asked" ? initialsOf(seat.name) : <Plus className="size-3.5" aria-hidden />}
          </span>
        ),
      )}
      {all.length > shown.length ? <span className="text-sm font-semibold text-muted-foreground">+{all.length - shown.length}</span> : null}
    </span>
  );
}

type Card = { row: JobRow; standing: Standing };

/** One visit: when, who, whose it is, and what it waits for. The whole card opens it; its press says why you would. */
function VisitCard({ row, standing, now, timezone, dated, first, selected, payment, onOpen }: Card & { now: number; timezone: string; /** The range has more than one day. */ dated: boolean; first: boolean; selected: boolean; payment?: VisitPayment; onOpen: () => void }) {
  const needs = standing.move === "yours" || standing.move === "nobody";
  const name = row.customer ?? "Unknown customer";
  return (
    <li className={cn("relative grid gap-2.5 rounded-3xl p-4 transition-colors hover:bg-white dark:hover:bg-white/[.08]", WHITE, (first || selected) && TRACE, standing.move === "finished" && "opacity-70")}>
      <div className="flex min-h-8.5 flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <p className={cn("text-sm font-semibold tracking-[-0.01em] tabular-nums", FIGURE)}>
          {dated ? <span className="block">{dayName(row.startsAt, timezone)}</span> : null}
          {spanWords(row.startsAt, row.endsAt, timezone)}
        </p>
        <Seats row={row} />
      </div>
      <div className="min-w-0">
        <h3 className="text-base leading-snug font-semibold tracking-[-0.02em] text-strong">
          <button type="button" data-conversation={row.jobId} aria-current={selected || undefined} onClick={onOpen} className="cursor-pointer text-left wrap-anywhere after:absolute after:inset-0 after:rounded-3xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-brand-500">
            {name}
          </button>
        </h3>
        <p className={cn("mt-0.5 text-sm leading-snug", standing.bad ? "font-medium text-destructive-foreground" : needs ? cn("font-medium", FIGURE) : "text-muted-foreground")}>{standing.say}</p>
        {flagsOf(row, now, timezone).map((flag) => (
          <p key={flag.say} className={cn("mt-0.5 text-sm leading-snug font-medium", flag.bad ? "text-destructive-foreground" : FIGURE)}>
            {flag.say}
          </p>
        ))}
      </div>
      {payment ? (
        <span className="justify-self-start">
          <StatusBadge label={payment.label} tone={payment.tone} title={payment.next} />
        </span>
      ) : null}
      {standing.press ? (
        <Button variant={first ? "primary" : "outline"} className="relative min-h-11 w-full" aria-label={`${standing.press}: ${name}`} onClick={onOpen}>
          {standing.press}
        </Button>
      ) : null}
    </li>
  );
}

const COLUMNS: { move: Move; label: string }[] = [
  { move: "yours", label: "Your move" },
  { move: "nobody", label: "Nobody asked" },
  { move: "asking", label: "Asking" },
  { move: "covered", label: "Covered" },
];
/** A column shows this many before it asks. What is covered needs nobody, so it asks sooner. */
const SHOWN: Record<Move, number> = { yours: 30, nobody: 30, asking: 30, covered: 6, finished: 0 };

const EVERYTHING = { service: "all", cleaner: "all", soon: "all" };

/**
 * Dispatch Board: whose move it is. Four columns, each worked out from the record: the ones waiting on a person here, the ones
 * nobody was asked for, the ones asked and not answered, and the ones covered. A card opens its visit. Nothing is dragged,
 * because moving a card must never invent a yes, a check-in or a finished visit.
 */
export function DispatchBoardScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  // `?open=<visit>` opens the visit beside the board; `?job=` is the older name, still read.
  const { openId, open: openJob, close } = useOpenRecord({ legacy: "job" });
  const range = useRange(now, timezone, "today");
  const span = now ? { companyId, from: range.from, to: range.to } : ("skip" as const);
  // One page at a time, so a range with thousands of visits is not cut off at a fixed number.
  const paged = usePaginatedQuery(api.dispatchViews.boardPage, span, { initialNumItems: 100 });
  const totals = useQuery(api.dispatchViews.rangeTotal, span);
  const team = useQuery(api.overview.team, { companyId });
  const paused = team?.departments.some((department) => department.agents.some((agent) => agent.agent === "dispatch" && agent.state === "paused")) ?? false;
  const loading = paged.status === "LoadingFirstPage";
  const [adding, setAdding] = useState(false);
  const [narrowing, setNarrowing] = useState(false);
  const [only, setOnly] = useState(EVERYTHING);
  const [all, setAll] = useState<Move[]>([]);

  const jobs = paged.results;
  const payments = usePayments(jobs.map((row) => row.jobId));
  const services = [...new Set(jobs.map((row) => row.serviceType))].sort();
  const cleaners = [...new Map(jobs.flatMap((row) => [...row.crew, ...row.offers]).map((person) => [person.cleanerId, person.name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const shown = jobs
    .filter((row) => only.service === "all" || row.serviceType === only.service)
    .filter((row) => only.cleaner === "all" || [...row.crew, ...row.offers].some((person) => person.cleanerId === only.cleaner))
    .filter((row) => only.soon === "all" || (isShort(row) && row.startsAt - now < DAY));
  const narrowed = Object.values(only).some((value) => value !== "all");
  // Clashes are read from every visit loaded, so narrowing the board never hides one.
  const clashes = clashesIn(jobs, timezone);
  const cards = shown.map((row): Card => ({ row, standing: standingOf(row, clashes.get(row.jobId), timezone, now) }));
  const of = (move: Move) => cards.filter((card) => card.standing.move === move).sort((a, b) => (move === "yours" ? yourMoveOrder(a.row, b.row) : a.row.startsAt - b.row.startsAt));
  const yours = jobs.filter((row) => standingOf(row, clashes.get(row.jobId), timezone, now).move === "yours").length;
  const finished = of("finished");
  const firstId = of("yours")[0]?.row.jobId ?? null;
  const dated = range.mode === "week";
  const draw = (card: Card) => <VisitCard key={card.row.jobId} {...card} now={now} timezone={timezone} dated={dated} first={!openId && card.row.jobId === firstId} selected={card.row.jobId === openId} payment={payments.get(card.row.jobId)} onOpen={() => openJob(card.row.jobId)} />;
  const more = (move: Move) => setAll((open) => (open.includes(move) ? open.filter((row) => row !== move) : [...open, move]));

  return (
    <>
      <DispatchHead page="/app/agents/dispatch/dispatch-board" title={loading ? "Looking at your visits." : boardTitle(jobs, yours, range.when)} range={range}>
        <FiltersButton count={[only.service, only.cleaner, only.soon].filter((value) => value !== "all").length} onPress={() => setNarrowing(true)} />
        <Button variant="primary" size="lg" onClick={() => setAdding(true)}>
          <Plus aria-hidden />
          New visit
        </Button>
      </DispatchHead>

      {paused ? <Small className="mb-4 font-medium text-strong">Dispatch is paused, so it won’t ask anyone.</Small> : null}
      {narrowed ? (
        <Small className="mb-4">
          Showing {shown.length.toLocaleString("en-US")} of {jobs.length.toLocaleString("en-US")}.{" "}
          <button type="button" className={linkText} onClick={() => setOnly(EVERYTHING)}>
            Show everything
          </button>
        </Small>
      ) : null}
      {!loading && totals && (paged.status !== "Exhausted" || totals.atLeast) ? (
        <div className={cn("mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5 text-sm text-strong", WHITE)}>
          <span role="status">
            These are the first {jobs.length.toLocaleString("en-US")} of {totals.atLeast ? "more than " : ""}
            {totals.total.toLocaleString("en-US")} visits. The rest aren’t counted here yet.
          </span>
          {paged.status === "Exhausted" ? null : (
            <Button variant="outline" size="sm" loading={paged.status === "LoadingMore"} onClick={() => paged.loadMore(100)}>
              Load 100 more
            </Button>
          )}
        </div>
      ) : null}

      <RecordBeside back="Dispatch Board"
        openId={openId}
        label="Visit"
        onClose={close}
        record={openId ? <JobRecord jobId={openId} /> : null}
        list={
          loading ? (
            <div className="grid gap-3 @3xl/main:grid-cols-4">
              {[0, 1, 2, 3].map((index) => (
                <Skeleton key={index} className="h-44 rounded-3xl" />
              ))}
            </div>
          ) : jobs.length === 0 ? (
            <Box className="grid justify-items-start gap-3">
              <Small>Add a visit, and Dispatch finds who can take it.</Small>
              <Button variant="primary" size="lg" onClick={() => setAdding(true)}>
                <Plus aria-hidden />
                Add the first one
              </Button>
            </Box>
          ) : (
            <div className="grid gap-5">
              <div className={cn("grid items-start gap-x-3.5 gap-y-6", openId ? "@7xl/main:grid-cols-2" : "@2xl/main:grid-cols-2 @4xl/main:grid-cols-4")}>
                {COLUMNS.map(({ move, label }) => {
                  const rows = of(move);
                  const open = all.includes(move) ? rows : rows.slice(0, SHOWN[move]);
                  return (
                    // An empty column keeps its place on a computer. On a phone there is no place to keep.
                    <section key={move} aria-label={label} className={cn("min-w-0", !rows.length && "@max-2xl/main:hidden")}>
                      <h2 className="mb-2.5 flex items-baseline gap-2 px-1 text-base font-semibold tracking-[-0.02em] text-strong">
                        {label} <span className="text-sm font-normal text-muted-foreground tabular-nums">{rows.length}</span>
                      </h2>
                      {rows.length ? <ul className="grid gap-2.5">{open.map(draw)}</ul> : null}
                      {rows.length > SHOWN[move] ? (
                        <Button variant="outline" size="lg" className="mt-2.5 w-full" onClick={() => more(move)}>
                          {all.includes(move) ? "Show fewer" : `See all ${rows.length}`}
                        </Button>
                      ) : null}
                    </section>
                  );
                })}
              </div>
              {finished.length ? (
                <section aria-label="Finished or cancelled" className="grid gap-2.5">
                  <button type="button" aria-expanded={all.includes("finished")} onClick={() => more("finished")} className={cn(linkText, "justify-self-start px-1", FOCUS)}>
                    {all.includes("finished") ? "Hide" : "See"} {finished.length} finished or cancelled
                  </button>
                  {all.includes("finished") ? <ul className={cn("grid gap-2.5", openId ? "@7xl/main:grid-cols-2" : "@2xl/main:grid-cols-2 @4xl/main:grid-cols-4")}>{finished.map(draw)}</ul> : null}
                </section>
              ) : null}
            </div>
          )
        }
      />

      <Side open={narrowing} onClose={() => setNarrowing(false)} title="Filters">
        <div className="grid justify-items-start gap-4">
          <Filter label="Work" value={only.service} onChange={(service) => setOnly({ ...only, service })} options={[{ id: "all", label: "Any" }, ...services.map((service) => ({ id: service, label: service }))]} />
          <Filter label="Cleaner" value={only.cleaner} onChange={(cleaner) => setOnly({ ...only, cleaner })} options={[{ id: "all", label: "Anyone" }, ...cleaners.map(([id, name]) => ({ id, label: name }))]} />
          <Filter label="Starting" value={only.soon} onChange={(soon) => setOnly({ ...only, soon })} options={[{ id: "all", label: "Any time" }, { id: "soon", label: "Within a day, still short" }]} />
          <Button variant="primary" size="lg" onClick={() => setNarrowing(false)}>
            Show {shown.length.toLocaleString("en-US")} {shown.length === 1 ? "visit" : "visits"}
          </Button>
        </div>
      </Side>
      <Modal open={adding} onClose={() => setAdding(false)} title="Add a visit" description="A visit is a promise to the customer. It is staffed only when every cleaner it needs has accepted.">
        <NewVisitForm onDone={() => setAdding(false)} />
      </Modal>
    </>
  );
}
