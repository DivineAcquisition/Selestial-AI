"use client";

/**
 * Buildings, the front page (docs/commercial/04-pages.md): what Dispatch needs from a person this week, then every building with
 * the one picked open beside the list, its next open shift step by step. On a phone the list is the page and a press opens the
 * building's own. `?open=<building>` opens one from anywhere; `?view=list` and `?view=week` are every building in one list, or by day.
 */
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Answer, FOCUS, TRACE, WHITE } from "@/components/app/agreements/look";
import { RecordGuard, useOpenRecord } from "@/components/app/agentic/record-split";
import { BookVisit } from "@/components/app/clients/directory";
import { Box, H2, listBox, listRow, MoreMenu, Pills, Small } from "@/components/app/clients/look";
import type { MenuAction } from "@/components/app/clients/menu";
import { canManage, useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { ChevronLeft, ChevronRight, Phone, Plus, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { boardSays, needsPerson, rankOf, rowSays, waitingForYou, type Board, type BoardRow, type WeekShift } from "@/lib/app/building-words";
import { BUILDINGS_PATH, clientPath, CLIENTS_PATH, NEW_CLIENT_PATH, propertyPath } from "@/lib/app/clients";
import { phoneWords } from "@/lib/app/client-words";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Doors, fillHref } from "./doors";
import { AllBuildings } from "./everyone";
import { Agent, Flow, Mark, NEED, pic, Tell } from "./look";
import { OtherShift } from "./other";
import { ShiftWork } from "./shift";

export const LIST_PATH = `${BUILDINGS_PATH}?view=list`;

/** Whether there is room for a building beside the list: the page's own width, so a folded sidebar counts. */
function useBeside() {
  const marker = useRef<HTMLSpanElement>(null);
  const [beside, setBeside] = useState(false);
  useEffect(() => {
    const node = marker.current;
    const page = node?.parentElement;
    if (!node || !page) return;
    const read = () => setBeside(getComputedStyle(node).display !== "none");
    const watch = new ResizeObserver(read);
    watch.observe(page);
    return () => watch.disconnect();
  }, []);
  return { beside, marker: <span ref={marker} aria-hidden className="hidden @4xl/main:block" /> };
}

export function BuildingsScreen() {
  const { companyId } = useCompany();
  const now = useNow();
  const view = useSearchParams().get("view");
  const board = useStableQuery(api.commercialFacilities.board, now ? { companyId, asOf: now } : "skip");
  if (board === undefined)
    return (
      <div className="grid gap-4" aria-busy="true" aria-label="Loading buildings">
        <Answer title="Buildings" />
        <Skeleton className="h-96 rounded-3xl" />
      </div>
    );
  if (!board.allowed) return <Locked why={board.why} />;
  if (!board.rows.length) return <NoneYet />;
  return view === "list" || view === "week" ? <AllBuildings board={board} view={view} now={now} /> : <Front board={board} now={now} />;
}

/** The dots of a week: a day covered, one that needs someone, one that was asked for, or no shift. The words beside them say it. */
export function WeekDots({ row, days, className }: { row: BoardRow; days: readonly string[]; className?: string }) {
  return (
    <span aria-hidden className={cn("flex gap-1", className)}>
      {days.map((date) => {
        const states = row.week.filter((shift) => shift.date === date).map((shift) => shift.state);
        const need = states.some(needsPerson);
        const moving = states.includes("waiting") || states.includes("looking");
        return <span key={date} className={cn("size-2.5 rounded-full", !states.length ? "bg-[#e7e2f4] dark:bg-white/10" : need ? "border-2 border-brand-500 bg-white dark:bg-transparent" : moving ? "bg-[#c3b0fb]" : states.every((state) => state === "later") ? "bg-later-soft dark:bg-brand-500/40" : "bg-brand-500")} />;
      })}
    </span>
  );
}

/** The shift a building opens on: what needs a person first, then what is moving, then the next one. */
export function shiftToShow<S extends Pick<WeekShift, "state" | "startsAt">>(week: readonly S[]): S | null {
  return [...week].sort((a, b) => rankOf(a.state) - rankOf(b.state) || a.startsAt - b.startsAt)[0] ?? null;
}

function Front({ board, now }: { board: Board; now: number }) {
  const { supervisor } = useCompany();
  const mayDecide = board.canManage;
  const queue = waitingForYou(board.rows, board.days);
  const needing = new Set(queue.map(({ row }) => row.propertyId as string));
  const [only, setOnly] = useState<"need" | "all">("all");
  const [jobId, setJobId] = useState<string | null>(null);
  const [booking, setBooking] = useState<{ customerId?: string; propertyId?: string } | null>(null);
  const record = useOpenRecord();
  const { beside, marker } = useBeside();
  const at = needing.size ? only : "all";
  const rows = at === "need" ? board.rows.filter((row) => needing.has(row.propertyId)) : board.rows;
  const wanted = record.openId ?? (beside ? ((queue[0]?.row ?? board.rows[0])!.propertyId as string) : null);
  const shown = wanted ? (board.rows.find((row) => row.propertyId === wanted) ?? null) : null;
  const week = shown ? shown.week.filter((shift) => board.days.includes(shift.date)) : [];
  const shift = week.find((row) => row.jobId === jobId) ?? shiftToShow(week);
  const step = shift ? queue.findIndex((item) => item.shift.jobId === shift.jobId) : -1;
  const go = (next: number) => {
    const item = queue[(next + queue.length) % queue.length]!;
    setJobId(item.shift.jobId);
    record.open(item.row.propertyId);
  };
  const menu: MenuAction[] = [
    { label: "Every building in one list", href: LIST_PATH },
    { label: "The week, day by day", href: `${BUILDINGS_PATH}?view=week` },
    ...(supervisor ? [] : [{ label: "Contracts", href: `${CLIENTS_PATH}/contracts` }, { label: "Book a visit", onSelect: () => setBooking({}) }, { label: "Add a building", href: NEW_CLIENT_PATH }]),
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {marker}
      <Answer page={BUILDINGS_PATH} title={boardSays(board.rows, board.days)} actions={<MoreMenu label="More for buildings" actions={menu} />} />
      <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-5", shown && "@4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]")}>
        <section aria-label="Every building" className="grid min-w-0 gap-3">
          {needing.size ? (
            <Pills
              label="Which buildings"
              at={at}
              onPick={setOnly}
              items={[
                { id: "need" as const, label: mayDecide ? "Needs you" : "Needs a yes", count: needing.size },
                { id: "all" as const, label: "All", count: board.rows.length },
              ]}
            />
          ) : null}
          <ul aria-label="Buildings" className={listBox}>
            {rows.map((row) => {
              const says = rowSays(row, board.days, now, { alone: needing.size < 2, mayDecide });
              const on = beside && shown?.propertyId === row.propertyId;
              return (
                <li key={row.propertyId} className={listRow}>
                  <Link
                    href={propertyPath(row.customerId, row.propertyId)}
                    aria-current={on ? "true" : undefined}
                    onClick={(event) => {
                      if (!beside || event.metaKey || event.ctrlKey || event.shiftKey) return;
                      event.preventDefault();
                      setJobId(null);
                      record.open(row.propertyId);
                    }}
                    className={cn("flex items-center gap-3 px-4 py-3", FOCUS, "focus-visible:-outline-offset-2", on ? "bg-brand-500/[.09] dark:bg-brand-500/25" : "hover:bg-brand-500/[.045] dark:hover:bg-white/5")}
                  >
                    <Mark name={row.name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.95rem] font-semibold tracking-[-0.02em] text-strong">{row.name}</span>
                      <span className={cn("flex min-w-0 items-center gap-1.5 text-sm", says.need ? NEED : "text-muted-foreground")}>
                        {says.working ? <Agent className="size-4.5" /> : null}
                        <span className="truncate">{says.say}</span>
                      </span>
                    </span>
                    <WeekDots row={row} days={board.days} className="hidden shrink-0 @xs/main:flex" />
                    <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300 @4xl/main:hidden" />
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <p className="text-sm text-muted-foreground">{board.more > 0 ? `${board.more} more are not shown. Open them from Clients.` : ""}</p>
          </div>
        </section>
        {shown ? (
          <aside aria-label="Building" data-testid="record-panel" className="min-w-0 scroll-mt-20 [overflow-wrap:anywhere]">
            {record.openId ? (
              <button type="button" onClick={record.close} className={cn("mb-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1 text-sm font-medium text-muted-foreground hover:text-strong @4xl/main:hidden", FOCUS)}>
                <X aria-hidden className="size-4" /> Close
              </button>
            ) : null}
            <RecordGuard key={shown.propertyId} onClose={record.close}>
              <Panel
                row={shown}
                week={week}
                shift={shift}
                now={now}
                mayDecide={mayDecide}
                onBook={() => setBooking({ customerId: shown.customerId, propertyId: shown.propertyId })}
                stepper={
                  queue.length > 1 && step >= 0 ? (
                    <div className="flex items-center justify-between gap-3">
                      <Button variant="ghost" className="pointer-coarse:h-11" onClick={() => go(step - 1)}>
                        <ChevronLeft aria-hidden />
                        Back
                      </Button>
                      <span aria-live="polite" className="text-sm font-medium text-muted-foreground">
                        {step + 1} of {queue.length}
                      </span>
                      <Button variant="ghost" className="pointer-coarse:h-11" onClick={() => go(step + 1)}>
                        Next one
                        <ChevronRight aria-hidden />
                      </Button>
                    </div>
                  ) : null
                }
              />
            </RecordGuard>
          </aside>
        ) : null}
      </div>
      <Tell about={shown ? [{ table: "properties", id: shown.propertyId }] : undefined} chips={chipsFor(shift ?? queue[0]?.shift ?? null, queue.length)} />
      <BookVisit booking={booking} onClose={() => setBooking(null)} />
    </div>
  );
}

/** Two things worth asking about what is on the page. */
function chipsFor(shift: WeekShift | null, needing: number): string[] {
  const pick = shift?.picks[0]?.name?.split(" ")[0];
  const asked = shift?.people.find((person) => person.stage === "offered")?.name.split(" ")[0];
  if (pick) return [`Why ${pick}?`, needing > 1 ? "Which one is most urgent?" : "What did you fill this week?"];
  if (shift?.state === "waiting" && asked) return [`Who is next if ${asked} says no?`, "What did you fill this week?"];
  return ["Who is working tonight?", "What did you fill this week?"];
}

/** One building beside the list: its shift that matters most, the next one, and a door to every part. */
function Panel({ row, week, shift, now, mayDecide, onBook, stepper }: { row: BoardRow; week: readonly WeekShift[]; shift: WeekShift | null; now: number; mayDecide: boolean; onBook: () => void; stepper: React.ReactNode }) {
  const { companyId, role, supervisor } = useCompany();
  const view = useStableQuery(api.commercialFacilities.view, { companyId, propertyId: row.propertyId as Id<"properties">, asOf: now });
  const checks = useStableQuery(api.commercialInspections.forProperty, { companyId, propertyId: row.propertyId as Id<"properties">, asOf: now });
  const contact = view?.allowed ? (view.managerContact ?? view.billingContact) : null;
  const place = { customerId: row.customerId as string, propertyId: row.propertyId as string };
  const second = shiftToShow(week.filter((item) => item.jobId !== shift?.jobId && item.state !== "done"));
  const due = checks?.allowed ? checks.visits.filter((visit) => visit.due && visit.inspection?.status !== "complete").length : 0;
  const traced = shift !== null && shift.state !== "covered" && shift.state !== "done" && shift.state !== "later";
  const menu: MenuAction[] = [
    ...(supervisor ? [] : [{ label: "Book a visit", onSelect: onBook }, { label: `Open ${row.client}`, href: clientPath(row.customerId) }]),
    { label: "What happened here", href: `${propertyPath(row.customerId, row.propertyId)}?part=history` },
    { label: "Closed days", href: `${propertyPath(row.customerId, row.propertyId)}?part=shifts` },
  ];
  return (
    <Box label={row.name} className="grid gap-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Mark name={row.name} className="size-14 text-lg" />
        <div className="min-w-0 flex-1 basis-40">
          <h2 className="text-2xl leading-tight font-semibold tracking-[-0.04em] text-strong">{row.name}</h2>
          <Small>
            {row.address}, {row.city}
          </Small>
        </div>
        <div className="flex gap-2">
          {contact?.phone ? <CallPress name={contact.name} phone={contact.phone} /> : null}
          <MoreMenu label="More about this building" actions={menu} />
        </div>
      </div>
      <div className={cn("grid gap-5 rounded-2xl p-4.5", WHITE, traced && TRACE)}>{shift ? <ShiftWork key={shift.jobId} jobId={shift.jobId} people={shift.people} mayDecide={mayDecide} fillHref={fillHref(place, shift.jobId)} /> : <Small>{row.planned ? "Service hasn’t started here yet." : "No shifts in the next 7 days."}</Small>}</div>
      {stepper}
      {second ? <OtherShift shift={second} place={place} timezone={row.timezone} now={now} mayDecide={mayDecide} className="py-2.5" /> : null}
      <Doors place={place} narrow waiting={{ shifts: week.filter((item) => needsPerson(item.state)).length, checks: canManage(role) || supervisor ? due : 0 }} />
      <Link href={propertyPath(row.customerId, row.propertyId)} className={buttonClasses({ variant: "outline", size: "lg" })}>
        Open the whole page
      </Link>
    </Box>
  );
}

export const CallPress = ({ name, phone }: { name: string; phone: string }) => (
  <a href={`tel:${phone}`} aria-label={`Call ${name}, ${phoneWords(phone)}`} title={`${name}, ${phoneWords(phone)}`} className={cn("grid size-10 shrink-0 place-items-center rounded-full text-brand-300 pointer-coarse:size-11", WHITE, FOCUS, "hover:bg-white dark:hover:bg-white/10")}>
    <Phone className="size-4.5" aria-hidden />
  </a>
);

// ── Before there is anything to show ──────────────────────────────────────────────────────────────

const START = [
  { key: "sales", agent: "sales", label: "Sales writes the bid" },
  { key: "dispatch", agent: "dispatch", label: "Dispatch fills shifts" },
  { key: "quality", agent: "quality", label: "Quality checks visits" },
  { key: "retention", agent: "retention", label: "Retention minds the contract" },
] as const;

function NoneYet() {
  const { supervisor } = useCompany();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Answer page={BUILDINGS_PATH} title={supervisor ? "No buildings yet." : "Add your first building."} />
      <Box trace label="How a building starts" className="grid gap-8 @3xl/main:p-9">
        <Flow big label="Who does what at a building" stops={START.map((row) => ({ key: row.key, picture: pic.agent(row.agent), label: row.label, at: "next" as const }))} />
        {supervisor ? null : (
          <div className="flex flex-wrap justify-center gap-2">
            <Link href="/app/agents/sales/new?mode=proposal&from=clients" className={buttonClasses({ variant: "primary", size: "lg" })}>
              Write a bid
            </Link>
            <Link href={NEW_CLIENT_PATH} className={buttonClasses({ variant: "outline", size: "lg" })}>
              <Plus aria-hidden />
              Add one you already clean
            </Link>
          </div>
        )}
        <Small className="text-center text-balance">An office or commercial site shows here once it has recurring service, or a crew of its own.</Small>
      </Box>
      <Tell agent="sales" chips={["What do I need for a bid?", "How do I bring in my list of buildings?"]} />
    </div>
  );
}

function Locked({ why }: { why: string }) {
  const { role } = useCompany();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Answer page={BUILDINGS_PATH} title="Not on your plan yet." />
      <Box label="Building crews and shift coverage" className="flex flex-wrap items-center gap-x-5 gap-y-4">
        <Agent className="size-14" />
        <div className="min-w-0 flex-1 basis-56">
          <H2>Building crews and shift coverage</H2>
          <Small className="mt-1">{why} Your visits and their crews stay as they are.</Small>
        </div>
        {role === "owner" ? (
          <Link href="/app/settings/billing?tab=plan" className={buttonClasses({ variant: "outline", size: "lg" })}>
            See plans
          </Link>
        ) : null}
      </Box>
    </div>
  );
}
