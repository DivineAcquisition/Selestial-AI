"use client";

/**
 * Every building in one list (`/app/buildings?view=list`): its client, what its week needs, the next shift and who answers for
 * it. The week (`?view=week`) is the same buildings by day, with who is on each shift; on a phone, one day at a time.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Answer, FOCUS, WHITE } from "@/components/app/agreements/look";
import { Box, listBox, listRow, Pills, Small } from "@/components/app/clients/look";
import { ChevronRight, Search } from "@/components/icons";
import { hours, nightAndHours, needsPerson, rankOf, rowSays, waitingForYou, type Board, type BoardRow, type WeekShift } from "@/lib/app/building-words";
import { BUILDINGS_PATH, propertyPath } from "@/lib/app/clients";
import { plural } from "@/lib/app/client-words";
import { shiftTime } from "@/lib/app/shifts";
import { cn } from "@/lib/utils";

import { fillHref, partHref } from "./doors";
import { Agent, Crew, Mark, NEED, Tell } from "./look";

const hrefOf = (row: BoardRow, shift: WeekShift) => (shift.open > 0 ? fillHref(row, shift.jobId) : partHref(row, "shifts"));

export function AllBuildings({ board, view, now }: { board: Board; view: "list" | "week"; now: number }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const rows = words ? board.rows.filter((row) => `${row.name} ${row.client} ${row.address} ${row.city} ${row.supervisor ?? ""}`.toLowerCase().includes(words)) : board.rows;
  const unnamed = board.rows.find((row) => !row.supervisor);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer page={BUILDINGS_PATH} name={view === "week" ? "The week ahead" : "Every building"} title={view === "week" ? undefined : `${plural(board.rows.length + board.more, "building")}.`} actions={<Pills label="Show buildings as" at={view} onPick={(next) => router.replace(`${BUILDINGS_PATH}?view=${next}`, { scroll: false })} items={[{ id: "list", label: "List" }, { id: "week", label: "Week" }]} />} />
      <label className="relative block">
        <span className="sr-only">Find a building</span>
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-4.5 z-10 size-5 -translate-y-1/2 text-brand-300" />
        <input type="search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Building, client or city" className={cn("h-13 w-full rounded-2xl pr-4 pl-12 text-base text-strong placeholder:text-muted-foreground", WHITE, FOCUS)} />
      </label>
      {!rows.length ? (
        <Box className="text-center">
          <Small>No building matches “{q.trim()}”.</Small>
        </Box>
      ) : view === "week" ? (
        <Week board={board} rows={rows} />
      ) : (
        <List board={board} rows={rows} now={now} />
      )}
      {board.more > 0 ? <Small className="px-1">{board.more} more are not shown. Open them from Clients.</Small> : null}
      <Tell chips={["Which ones have no regular crew?", unnamed ? `Who looks after ${unnamed.name}?` : "Which building needs the most help?"]} />
    </div>
  );
}

function List({ board, rows, now }: { board: Board; rows: readonly BoardRow[]; now: number }) {
  const alone = new Set(waitingForYou(board.rows, board.days).map(({ row }) => row.propertyId)).size < 2;
  return (
    <ul aria-label="Buildings" className={listBox}>
      {rows.map((row) => {
        const says = rowSays(row, board.days, now, { alone, mayDecide: board.canManage });
        return (
          <li key={row.propertyId} className={listRow}>
            <Link href={propertyPath(row.customerId, row.propertyId)} className={cn("grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 px-4 py-3 hover:bg-brand-500/[.045] dark:hover:bg-white/5 @3xl/main:grid-cols-[auto_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] @3xl/main:px-5", FOCUS, "focus-visible:-outline-offset-2")}>
              <Mark name={row.name} />
              <span className="min-w-0">
                <span className="block truncate text-[0.95rem] font-semibold tracking-[-0.02em] text-strong">{row.name}</span>
                <span className="block truncate text-sm text-muted-foreground">
                  {row.client}, {row.city}
                </span>
              </span>
              <span className={cn("col-start-2 row-start-2 flex min-w-0 items-center gap-1.5 text-sm @3xl/main:col-start-3 @3xl/main:row-start-1", says.need ? NEED : "text-muted-foreground")}>
                {says.working ? <Agent className="size-5" /> : null}
                <span className="min-w-0">
                  {says.say}
                  {row.alerted ? <span className="block text-xs font-normal text-muted-foreground">Your team was told it’s short</span> : null}
                </span>
              </span>
              <span className="col-start-2 text-sm text-muted-foreground @3xl/main:col-start-auto">{row.next ? nightAndHours(row.next, now, row.timezone) : "None booked"}</span>
              <span className="hidden min-w-0 text-sm @3xl/main:block">
                <span className="block truncate text-strong">{row.supervisor ?? "Nobody answers for it"}</span>
                <span className="block truncate text-muted-foreground">{row.hasTeam ? plural(row.regulars, "regular") : "No regular crew"}</span>
              </span>
              <ChevronRight aria-hidden className="col-start-3 row-span-3 row-start-1 size-4 text-brand-300 @3xl/main:col-start-auto @3xl/main:row-span-1 @3xl/main:row-start-auto" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

const dayOf = (date: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(new Date(`${date}T12:00:00Z`));
function spoken(row: BoardRow, shift: WeekShift, companyTimezone: string): string {
  const on = shift.people.filter((person) => person.stage !== "offered").map((person) => person.name);
  const empty = Math.max(0, shift.open - shift.offersOut);
  const asked = shift.open - empty;
  return [`${row.name}, ${shiftTime(shift, row.timezone, companyTimezone)}`, on.length ? `${on.join(", ")} on it` : "nobody on it", empty ? `${empty} ${empty === 1 ? "place" : "places"} open` : null, asked ? `${asked} asked, no answer yet` : null].filter(Boolean).join(": ");
}

function Week({ board, rows }: { board: Board; rows: readonly BoardRow[] }) {
  const all = rows.flatMap((row) => row.week.map((shift) => ({ row, shift })));
  const [picked, setPicked] = useState<string | null>(null);
  const date = picked ?? all.filter(({ shift }) => needsPerson(shift.state)).map(({ shift }) => shift.date).sort()[0] ?? board.days[0]!;
  const list = all.filter(({ shift }) => shift.date === date).sort((a, b) => rankOf(a.shift.state) - rankOf(b.shift.state) || a.shift.startsAt - b.shift.startsAt);
  return (
    <>
      <div className={cn("hidden overflow-x-auto rounded-3xl p-4 @3xl/main:block", WHITE)}>
        <table className="w-full table-fixed border-separate border-spacing-1">
          <caption className="sr-only">Who is on each building’s shifts over the next seven days</caption>
          <colgroup>
            <col className="w-44" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Building</span>
              </th>
              {board.days.map((day, i) => (
                <th key={day} scope="col" className="pb-2 text-center">
                  <span className={cn("mx-auto grid w-11 rounded-2xl py-1.5 leading-tight", i === 0 && "bg-brand-500 text-white")}>
                    <span className={cn("text-xs font-medium", i ? "text-muted-foreground" : "text-white")}>{dayOf(day, { weekday: "short" })}</span>
                    <span className={cn("text-lg font-semibold tracking-[-0.04em]", i > 0 && "text-strong")}>{dayOf(day, { day: "numeric" })}</span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.propertyId}>
                <th scope="row" className="py-1.5 text-left font-normal">
                  <Link href={propertyPath(row.customerId, row.propertyId)} className={cn("flex items-center gap-2.5 rounded-xl", FOCUS)}>
                    <Mark name={row.name} className="size-9" />
                    <span className="min-w-0 text-sm leading-tight font-semibold tracking-[-0.02em] text-strong hover:underline">{row.name}</span>
                  </Link>
                </th>
                {board.days.map((day) => {
                  const shifts = row.week.filter((shift) => shift.date === day);
                  return (
                    <td key={day} className="p-0">
                      {shifts.length ? (
                        <span className="grid gap-1">
                          {shifts.map((shift) => (
                            <Link key={shift.jobId} href={hrefOf(row, shift)} data-shift={shift.state} aria-label={spoken(row, shift, board.companyTimezone)} title={hours(shift, row.timezone)} className={cn("grid min-h-15 w-full place-items-center rounded-2xl hover:bg-brand-500/[.06] dark:hover:bg-white/5", FOCUS)}>
                              <span className="relative">
                                <Crew people={shift.people} open={shift.state === "later" ? 0 : shift.open} offersOut={shift.offersOut} size="size-8" />
                                {shift.state === "later" ? <span className="text-xs text-muted-foreground">Later</span> : null}
                                {needsPerson(shift.state) || shift.state === "waiting" || shift.state === "looking" ? <Agent tone={needsPerson(shift.state) ? "you" : undefined} className="absolute -top-3.5 -right-4 size-5.5" /> : null}
                              </span>
                            </Link>
                          ))}
                        </span>
                      ) : (
                        <>
                          <span aria-hidden className="mx-auto block h-0.5 w-3 rounded-full bg-[#ddd6ee] dark:bg-white/15" />
                          <span className="sr-only">No shift</span>
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-3 @3xl/main:hidden">
        <div role="group" aria-label="Day" className="grid grid-cols-7 gap-1.5">
          {board.days.map((day) => {
            const states = all.filter(({ shift }) => shift.date === day).map(({ shift }) => shift.state);
            const on = day === date;
            const need = states.some(needsPerson);
            return (
              <button key={day} type="button" aria-pressed={on} aria-label={`${dayOf(day, { weekday: "long" })} ${dayOf(day, { day: "numeric" })}${need ? ", needs someone" : states.length ? "" : ", no shifts"}`} onClick={() => setPicked(day)} className={cn("grid min-h-15 cursor-pointer content-center justify-items-center rounded-2xl", on ? "bg-brand-500 text-white" : WHITE, FOCUS)}>
                <span className={cn("text-xs", !on && "text-muted-foreground")}>{dayOf(day, { weekday: "short" })}</span>
                <span className="text-lg leading-tight font-semibold tracking-[-0.03em]">{dayOf(day, { day: "numeric" })}</span>
                <span aria-hidden className={cn("mt-0.5 size-1.5 rounded-full", need ? (on ? "bg-white dark:bg-white" : "bg-brand-500") : "bg-transparent")} />
              </button>
            );
          })}
        </div>
        {list.length ? (
          <ul aria-label={dayOf(date, { weekday: "long" })} className={listBox}>
            {list.map(({ row, shift }) => (
              <li key={shift.jobId} className={listRow}>
                <Link href={hrefOf(row, shift)} aria-label={spoken(row, shift, board.companyTimezone)} className={cn("flex items-center gap-3 px-4 py-3", FOCUS, "focus-visible:-outline-offset-2")}>
                  <Mark name={row.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.95rem] font-semibold tracking-[-0.02em] text-strong">{row.name}</span>
                    <span className="block text-sm text-muted-foreground">{hours(shift, row.timezone)}</span>
                  </span>
                  <Crew people={shift.people} open={shift.state === "later" ? 0 : shift.open} offersOut={shift.offersOut} />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <Box className="text-center">
            <Small>
              No shifts {date === board.days[0] ? "today" : dayOf(date, { weekday: "long" })}.
            </Small>
          </Box>
        )}
      </div>
    </>
  );
}
