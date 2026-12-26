"use client";

/**
 * Buildings (docs/commercial/04-pages.md): how many places are open this week, then every office and commercial site by the
 * next seven days, with who is on each shift. An offer that is out isn't cover until it is accepted. The list view keeps the
 * client, the city, the next shift and who answers for each building.
 */
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { EmptyState } from "@/components/app/agentic";
import { LayoutToggle } from "@/components/app/agentic/list-toolbar";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FormError, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { Headline } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { ArrowLeft, X } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CLIENTS_PATH, propertyPath } from "@/lib/app/clients";
import { shiftTime } from "@/lib/app/shifts";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { BuildingMark, firstName, Offers, Places, useFound, whyWords } from "./cover";

type Board = Extract<FunctionReturnType<typeof api.commercialFacilities.board>, { allowed: true }>;
type Row = Board["rows"][number];
type Shift = Row["week"][number];

const day = (date: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(new Date(`${date}T12:00:00Z`));
const and = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
/** Places nobody has been asked to fill. */
const toFill = (shift: Shift) => Math.max(0, shift.open - shift.offersOut);
const stateOf = (shift: Shift) => (shift.open === 0 ? "covered" : toFill(shift) === 0 ? "asked" : "open");

/** The answer: places to fill first, then answers still out, then all covered. */
export function boardTitle(rows: Row[], days: string[]): string {
  const shifts = rows.flatMap((row) => row.week).filter((shift) => days.includes(shift.date));
  const open = shifts.reduce((sum, shift) => sum + toFill(shift), 0);
  const waiting = shifts.reduce((sum, shift) => sum + shift.open - toFill(shift), 0);
  if (open > 0) return `${open} ${open === 1 ? "spot" : "spots"} open this week.`;
  if (waiting > 0) return `Waiting on ${waiting} ${waiting === 1 ? "answer" : "answers"}.`;
  return shifts.length > 0 ? "Every shift is covered." : "No shifts this week.";
}

function spoken(row: Row, shift: Shift, companyTimezone: string): string {
  const on = shift.people.filter((person) => person.stage !== "offered").map((person) => person.name);
  const asked = shift.open - toFill(shift);
  return [`${row.name}, ${shiftTime(shift, row.timezone, companyTimezone)}`, on.length ? `${and(on)} on it` : "nobody on it", toFill(shift) ? `${toFill(shift)} ${toFill(shift) === 1 ? "place" : "places"} open` : null, asked ? `${asked} asked, no answer yet` : null].filter(Boolean).join(": ");
}

const CELL = { covered: "bg-success/8 hover:bg-success/14", asked: "bg-brand-soft hover:brightness-97", open: "bg-destructive/10 hover:bg-destructive/16" } as const;

function Week({ board, picked, onPick }: { board: Board; picked: string | null; onPick: (jobId: string) => void }) {
  return (
    <div className="hidden overflow-x-auto rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) @3xl/main:block">
      <table className="w-full table-fixed border-separate border-spacing-1.5 text-sm">
        <caption className="sr-only">Who is on each building’s shifts over the next seven days</caption>
        <colgroup>
          <col className="w-48" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Building</span>
            </th>
            {board.days.map((date, index) => (
              <th key={date} scope="col" className={cn("rounded-xl py-2 text-center text-sm font-medium whitespace-nowrap", index === 0 ? "bg-brand-soft text-brand-300" : "text-muted-foreground")}>
                {index === 0 ? "Today" : `${day(date, { weekday: "short" })} ${day(date, { day: "numeric" })}`}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {board.rows.map((row) => (
            <tr key={row.propertyId}>
              <th scope="row" className="p-0 text-left font-normal">
                <Link href={propertyPath(row.customerId, row.propertyId)} className="flex min-w-0 items-center gap-3 rounded-xl py-1 pe-1 focus-visible:outline-2 focus-visible:outline-brand-500">
                  <BuildingMark name={row.name} />
                  <span className="min-w-0 leading-tight font-semibold text-strong hover:underline">{row.name}</span>
                </Link>
              </th>
              {board.days.map((date) => {
                const shifts = row.week.filter((shift) => shift.date === date);
                return (
                  <td key={date} className="p-0 align-middle">
                    <span className="grid gap-1.5">
                      {shifts.map((shift) => (
                        <button key={shift.jobId} type="button" data-shift={stateOf(shift)} aria-pressed={picked === shift.jobId} aria-label={spoken(row, shift, board.companyTimezone)} onClick={() => onPick(shift.jobId)} className={cn("grid min-h-16 w-full place-items-center rounded-2xl px-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-brand-500", CELL[stateOf(shift)])}>
                          <Places people={shift.people} open={shift.open} offersOut={shift.offersOut} max={3} />
                        </button>
                      ))}
                      {shifts.length === 0 ? <span className="sr-only">No shift</span> : null}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The same week for a phone: a day at a time, the buildings that need someone first. */
function OneDay({ board, picked, onPick }: { board: Board; picked: string | null; onPick: (jobId: string | null) => void }) {
  const all = board.rows.flatMap((row) => row.week.map((shift) => ({ row, shift })));
  const [date, setDate] = useState(() => all.filter(({ shift }) => toFill(shift) > 0).map(({ shift }) => shift.date).sort()[0] ?? board.days[0]);
  const rank = { open: 0, asked: 1, covered: 2 } as const;
  const list = all.filter(({ shift }) => shift.date === date).sort((a, b) => rank[stateOf(a.shift)] - rank[stateOf(b.shift)] || a.shift.startsAt - b.shift.startsAt);
  return (
    <div className="grid gap-4 @3xl/main:hidden">
      <div role="group" aria-label="Day" className="grid grid-cols-7 gap-1.5">
        {board.days.map((at) => {
          const states = all.filter(({ shift }) => shift.date === at).map(({ shift }) => stateOf(shift));
          const on = at === date;
          const dot = states.includes("open") ? "bg-destructive" : states.includes("asked") ? "bg-brand-400" : states.length ? "bg-success" : null;
          return (
            <button key={at} type="button" aria-pressed={on} aria-label={`${day(at, { weekday: "long" })} ${day(at, { day: "numeric" })}${states.includes("open") ? ", needs someone" : states.length ? "" : ", no shifts"}`} onClick={() => { setDate(at); onPick(null); }} className={cn("grid min-h-16 place-content-center justify-items-center rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", on ? "bg-[linear-gradient(180deg,#7a4ff2,#5a2bdc)] text-white" : "border border-border bg-card text-strong")}>
              <span className={cn("text-xs", !on && "text-muted-foreground")}>{day(at, { weekday: "short" })}</span>
              <span className="text-lg leading-tight font-semibold tabular-nums">{day(at, { day: "numeric" })}</span>
              <span aria-hidden className={cn("mt-1 size-1.5 rounded-full", dot ?? "bg-transparent", on && dot && "ring-2 ring-white")} />
            </button>
          );
        })}
      </div>
      {list.length ? (
        <ul className="divide-y divide-border rounded-[1.35rem] border border-border bg-card px-3.5">
          {list.map(({ row, shift }) => (
            <li key={shift.jobId}>
              <button type="button" aria-expanded={picked === shift.jobId} aria-label={spoken(row, shift, board.companyTimezone)} onClick={() => onPick(picked === shift.jobId ? null : shift.jobId)} className="flex w-full items-center gap-3 py-3 text-left focus-visible:outline-2 focus-visible:outline-brand-500">
                <BuildingMark name={row.name} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-strong">{row.name}</span>
                  <span className="block text-sm text-muted-foreground">{timeOnly(shift, row.timezone)}</span>
                </span>
                <Places people={shift.people} open={shift.open} offersOut={shift.offersOut} max={3} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-[1.35rem] border border-dashed border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">No shifts {day(date, { weekday: "long" })}.</p>
      )}
    </div>
  );
}

const timeOnly = (shift: { startsAt: number; endsAt: number }, timezone: string) => {
  const at = (value: number) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(value)).replace(":00", "");
  return `${at(shift.startsAt)} to ${at(shift.endsAt)}`;
};

/** One shift, opened from the week: who is on it, and who could take what is open. */
function ShiftCard({ board, row, shift, onClose }: { board: Board; row: Row; shift: Shift; onClose: () => void }) {
  const openJob = useDetail();
  const fill = board.canManage && toFill(shift) > 0;
  const found = useFound(fill ? shift.jobId : null);
  const words = { accepted: "accepted", offered: "asked, no answer yet", clocked_in: "clocked in", completed: "reported done" } as const;
  return (
    <section aria-label={`${row.name}, ${shiftTime(shift, row.timezone, board.companyTimezone)}`} className="grid gap-4 rounded-[1.35rem] border border-brand-500/45 bg-card p-4 shadow-(--elevation-xs) sm:p-5">
      <div className="flex items-start gap-3.5">
        <BuildingMark name={row.name} className="size-12" />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-tight font-semibold tracking-[-0.02em] text-strong">{row.name}</h2>
          <p className="text-sm text-muted-foreground">{shiftTime(shift, row.timezone, board.companyTimezone)}</p>
          <p className="mt-1.5 text-sm text-strong">{shift.people.length ? shift.people.map((person) => `${person.name} ${words[person.stage]}`).join(", ") : "Nobody on it yet"}</p>
        </div>
        <Button size="icon-sm" variant="ghost" className="max-sm:size-11" aria-label="Close this shift" onClick={onClose}>
          <X aria-hidden />
        </Button>
      </div>
      {fill ? <Offers jobId={shift.jobId} found={found} first={3} /> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="max-sm:h-11" onClick={() => openJob({ kind: "job", id: shift.jobId })}>
          Open the visit
        </Button>
        <Button size="sm" variant="ghost" className="max-sm:h-11" render={<Link href={propertyPath(row.customerId, row.propertyId)} />}>
          Open the building
        </Button>
      </div>
    </section>
  );
}

/** Dispatch's best answer for the first place to fill. Offering takes a held press, and the place stays open until they accept. */
function Suggestion({ row, shift, onMore }: { row: Row; shift: Shift; onMore: () => void }) {
  const { companyId } = useCompany();
  const found = useFound(shift.jobId);
  const ask = useMutation(api.commercialFacilities.ask);
  const { busy, error, run } = useRun();
  if (found === undefined || found === null) return null;
  const best = found.candidates[0];
  const when = day(shift.date, { weekday: "long" });
  return (
    <section aria-label="Dispatch" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[1.35rem] border border-border bg-card p-4 shadow-(--elevation-xs)">
      <AgentAvatar agent="dispatch" className="size-11" />
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-semibold text-strong">{best ? `${firstName(best.name)} can take ${when} at ${row.name}` : `Nobody ready can take ${when} at ${row.name}`}</p>
        <p className="text-sm text-muted-foreground">{best ? whyWords(best) : "See why the building’s own people can’t."}</p>
      </div>
      {best ? <HoldButton label={`Hold to offer it to ${firstName(best.name)}`} holdingLabel="Keep holding" busy={busy} className="max-sm:w-full" onConfirm={() => void run(() => ask({ companyId, jobId: shift.jobId, cleanerId: best.cleanerId as Id<"cleaners"> }))} /> : null}
      <Button size="sm" variant="ghost" className="max-sm:h-11" onClick={onMore}>
        {best ? "Who else" : "See why"}
      </Button>
      {error ? (
        <div className="basis-full">
          <FormError message={error} />
        </div>
      ) : null}
    </section>
  );
}

function Cover({ row }: { row: Row }) {
  if (row.shifts === 0) return <span className="text-sm text-muted-foreground">{row.planned ? "Not started yet" : "No shifts in the next 7 days"}</span>;
  if (row.covered === row.shifts)
    return (
      <span>
        <Badge variant="success" size="sm">
          {row.shifts === 1 ? "Covered" : `All ${row.shifts} covered`}
        </Badge>
      </span>
    );
  return (
    <span className="flex flex-wrap gap-1.5">
      {row.short ? (
        <Badge variant={row.alerted ? "error" : "warning"} size="sm">
          {row.short} {row.short === 1 ? "shift needs" : "shifts need"} someone
        </Badge>
      ) : null}
      {row.waiting ? (
        <Badge variant="info" size="sm">
          {row.waiting} waiting on an answer
        </Badge>
      ) : null}
      {row.covered ? (
        <Badge variant="outline" size="sm">
          {row.covered} covered
        </Badge>
      ) : null}
    </span>
  );
}

function List({ board }: { board: Board }) {
  return (
    <ul className="grid gap-3" aria-label="Buildings">
      {board.rows.map((row) => (
        <li key={row.propertyId} className="relative grid gap-3 rounded-[1.35rem] border border-border bg-card p-4 transition-colors hover:border-brand-500/40 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
          <div className="flex min-w-0 items-center gap-3">
            <BuildingMark name={row.name} />
            <div className="min-w-0">
              <Link href={propertyPath(row.customerId, row.propertyId)} className="font-semibold text-strong after:absolute after:inset-0 after:rounded-[1.35rem] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-brand-500">
                {row.name}
              </Link>
              <p className="text-sm text-muted-foreground">
                {row.client} · {row.city}
              </p>
            </div>
          </div>
          <div className="min-w-0 text-sm">
            <p className="text-xs text-muted-foreground">Next shift</p>
            <p className="text-strong">{row.next ? shiftTime(row.next, row.timezone, board.companyTimezone) : "None booked"}</p>
          </div>
          <div className="grid min-w-0 gap-1">
            <Cover row={row} />
            <p className="text-xs text-muted-foreground">
              {row.supervisor ? `${row.supervisor} answers for it` : "Nobody answers for it yet"} · {row.hasTeam ? `${row.regulars} regular${row.regulars === 1 ? "" : "s"}` : "no regular crew"}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function BuildingsScreen() {
  const { companyId } = useCompany();
  const now = useNow();
  const params = useSearchParams();
  const [layout, setLayout] = useState<"week" | "list">(params.get("view") === "list" ? "list" : "week");
  const [picked, setPicked] = useState<string | null>(null);
  const board = useStableQuery(api.commercialFacilities.board, now ? { companyId, asOf: now } : "skip");
  const allowed = board?.allowed ? board : null;
  const shifts = allowed ? allowed.rows.flatMap((row) => row.week.filter((shift) => allowed.days.includes(shift.date)).map((shift) => ({ row, shift }))) : [];
  const first = shifts.filter(({ shift }) => toFill(shift) > 0).sort((a, b) => a.shift.startsAt - b.shift.startsAt)[0];
  const open = shifts.find(({ shift }) => shift.jobId === picked);
  const show = (next: "week" | "list") => {
    setLayout(next);
    const url = new URL(window.location.href);
    if (next === "list") url.searchParams.set("view", "list");
    else url.searchParams.delete("view");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  };
  return (
    <>
      <Link href={CLIENTS_PATH} className="mb-3 inline-flex min-h-9 w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-strong">
        <ArrowLeft aria-hidden className="size-4" /> Clients
      </Link>
      <Headline
        over="Buildings"
        title={allowed && allowed.rows.length ? boardTitle(allowed.rows, allowed.days) : allowed ? "No buildings yet." : "Buildings"}
        actions={allowed?.rows.length ? <LayoutToggle label="Show buildings as" value={layout} options={[{ id: "week", label: "Week" }, { id: "list", label: "List" }]} onChange={show} /> : undefined}
      />
      {board === undefined ? (
        <Skeleton className="h-96 rounded-[1.75rem]" />
      ) : !board.allowed ? (
        <EmptyState art="home" title="Building crews and shift coverage" detail={`${board.why} Your visits and their crews stay as they are.`} />
      ) : board.rows.length === 0 ? (
        <EmptyState art="home" title="Your first building shows here" detail="An office or commercial site shows here once it has recurring service, or a crew of its own on its property page." />
      ) : (
        <div className="grid gap-4">
          {layout === "list" ? (
            <List board={board} />
          ) : (
            <>
              <Week board={board} picked={picked} onPick={(jobId) => setPicked(picked === jobId ? null : jobId)} />
              <OneDay board={board} picked={picked} onPick={setPicked} />
              {open ? <ShiftCard key={open.shift.jobId} board={board} row={open.row} shift={open.shift} onClose={() => setPicked(null)} /> : null}
              {first && board.canManage && picked !== first.shift.jobId ? <Suggestion key={first.shift.jobId} row={first.row} shift={first.shift} onMore={() => setPicked(first.shift.jobId)} /> : null}
            </>
          )}
          {board.more > 0 ? <p className="text-sm text-muted-foreground">{board.more} more are not shown. Open them from Clients.</p> : null}
        </div>
      )}
    </>
  );
}
