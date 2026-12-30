"use client";

/**
 * What gets done at a building, and when: work that lost its day and a change someone proposed come first, then the month, the
 * day pressed in words, and every task promised. A visit already made shows its own checklist; one not booked yet says so.
 */
import { useState } from "react";

import { FOCUS, RoundPress, Side, Who } from "@/components/app/agreements/look";
import { Box, H2, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { Amend, DecideOwed, period, Proposed, type Contract, type ContractSite, type Owed } from "@/components/app/sales/contract-panel";
import { monthAfter, monthGrid } from "@/components/app/sales/scope-calendar";
import { ChevronLeft, ChevronRight, ListChecks } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { night, plural, upper } from "@/lib/app/building-words";
import { dayKey } from "@/lib/app/client-words";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { aheadOf } from "./building";
import { closedDays } from "./details";
import { Agent, AgentLine, HAIR, NEED, Row } from "./look";
import { column, Named, PartPage, two, type Site } from "./site";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const words = (date: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(new Date(`${date}T12:00:00Z`));
const about = (minutes: number) => (minutes < 60 ? `About ${minutes} minutes` : `About ${plural(Math.round(minutes / 30) / 2, "hour")}`);

export function Tasks({ site, contract }: { site: Site; contract: Contract | null | undefined }) {
  const { view, now } = site;
  const here = contract?.sites.find((row) => row.key === view.contract?.siteKey) ?? null;
  const [said, setSaid] = useState<string | null>(null);
  const [panel, setPanel] = useState<{ kind: "amend" } | { kind: "owed"; row: Owed } | { kind: "change"; version: number } | null>(null);
  if (!view.contract || (contract !== undefined && !here)) return <Listed site={site} />;
  if (!contract || !here) return <PartPage site={site} at="work" title="One moment.">{null}</PartPage>;
  const manage = contract.role !== "office";
  const mine = (row: { siteKey: string }) => row.siteKey === here.key;
  const lost = contract.owed.filter((row) => mine(row) && row.state === "needs_decision");
  const waiting = contract.changes.filter((row) => mine(row) && row.state === "proposed");
  const agreed = contract.changes.filter((row) => mine(row) && row.upcoming);
  const closed = aheadOf(view.shifts, now).filter((shift) => shift.closed && shift.status === "scheduled");
  const today = dayKey(now, view.timezone);
  const next = here.visits.find((visit) => visit.date >= today && visit.jobId) ?? here.visits.find((visit) => visit.date >= today);
  const day = next ? night(atNoon(next.date), now, "UTC") : null;
  const count = next?.tasks.length ?? 0;
  const done = (text: string) => {
    setSaid(text);
    setPanel(null);
  };
  const change = panel?.kind === "change" ? waiting.find((row) => row.version === panel.version) : undefined;
  return (
    <PartPage site={site} at="work" title={next && count && day ? `${plural(count, "task")} ${day === "today" ? "tonight" : /^[A-Z]/.test(day) ? `on ${day}` : day}.` : `${plural(here.tasks.length, "task")} promised.`} actions={manage && here.started ? <Button size="lg" variant="outline" onClick={() => setPanel({ kind: "amend" })}>Change the tasks</Button> : undefined} tell={{ chips: ["What is due this month?", "Which tasks take the longest?"] }}>
      {said ? (
        <p role="status" className="rounded-2xl bg-brand-500/[.07] px-4 py-3 text-sm text-strong dark:bg-brand-500/20">
          {said}
        </p>
      ) : null}
      <Waiting site={site} closed={closed} lost={manage ? lost : []} onOwed={(row) => setPanel({ kind: "owed", row })} />
      {waiting.map((row) => (
        <Row stack key={row.version} picture={<Who name={row.by ?? "Someone"} className="size-10" />} title={`${upper(row.reason.replace(/[.\s]+$/, ""))}, from ${words(row.effectiveFrom, { month: "long", day: "numeric" })}`} detail={contract.role === "owner" ? "A change to the tasks. It waits for you and the client." : "A change to the tasks. It waits for the Owner."} right={contract.role === "owner" ? <Button variant="outline" className="pointer-coarse:h-11" onClick={() => setPanel({ kind: "change", version: row.version })}>Decide</Button> : undefined} />
      ))}
      {agreed.map((row) => (
        <Small key={row.version} className="px-1">
          <span className="font-medium text-strong">Changes from {words(row.effectiveFrom, { month: "long", day: "numeric" })}.</span> {upper(row.reason.replace(/[.\s]+$/, ""))}. The month shows it from that day; the list is what applies today.
        </Small>
      ))}
      {here.started ? <Month site={here} contract={contract} today={today} first={next?.date ?? today} /> : <NotStarted site={here} />}
      <OwedList rows={contract.owed.filter((row) => mine(row) && row.state !== "needs_decision")} />
      <Side wide open={panel?.kind === "amend"} onClose={() => setPanel(null)} title="Change the tasks" lead="You see which visits change before you propose it. Visits keep today’s tasks until the Owner approves.">
        {panel?.kind === "amend" ? <Amend contract={contract} site={here} onDone={done} /> : null}
      </Side>
      <Side open={panel?.kind === "owed"} onClose={() => setPanel(null)} title={panel?.kind === "owed" ? `When should “${panel.row.task}” happen?` : "Move it"} lead={panel?.kind === "owed" ? `${period(panel.row.period)}, due ${words(panel.row.dueDate, { weekday: "long", month: "long", day: "numeric" })}` : undefined}>
        {panel?.kind === "owed" ? <DecideOwed owed={panel.row} site={here} onDone={done} /> : null}
      </Side>
      <Side open={Boolean(change)} onClose={() => setPanel(null)} title="Change to the tasks">
        {change ? (
          <ul>
            <Proposed contract={contract} change={change} onDone={done} />
          </ul>
        ) : null}
      </Side>
    </PartPage>
  );
}
const atNoon = (date: string) => Date.parse(`${date}T12:00:00Z`);

/** Work Dispatch can't place by itself: a visit booked on a day they are closed, and monthly work that lost its visit. */
function Waiting({ site, closed, lost, onOwed }: { site: Site; closed: ReturnType<typeof aheadOf>; lost: Owed[]; onOwed: (row: Owed) => void }) {
  const { supervisor } = useCompany();
  const open = useDetail();
  const [first, ...rest] = [
    ...closed.map((shift) => ({ key: shift.jobId as string, title: `They’re closed on ${words(dayKey(shift.startsAt, site.view.timezone), { weekday: "long", month: "long", day: "numeric" })}`, detail: `${upper(shift.closed!)}. A visit is booked that day: move it, or cancel it.`, act: supervisor ? null : { label: "Open the visit", run: () => open({ kind: "job", id: shift.jobId }) } })),
    ...closedDays(site.client?.detail).map((row) => ({ key: row.id as string, title: `They’re closed on ${words(row.date, { weekday: "long", month: "long", day: "numeric" })}`, detail: "No visit is booked that day. Agree another day with the client, or skip it.", act: { label: site.mayDecide ? "Decide" : "Open it", run: () => open({ kind: "task", id: row.id }) } })),
    ...lost.map((row) => ({ key: row._id as string, title: `“${row.task}” lost its day`, detail: `${period(row.period)}, due ${words(row.dueDate, { month: "long", day: "numeric" })}.${row.reason ? ` ${upper(row.reason.replace(/[.\s]+$/, ""))}.` : ""} Move it to a visit, or say the client agreed to skip it.`, act: { label: "Decide", run: () => onOwed(row) } })),
  ];
  if (!first) return null;
  return (
    <>
      <Box trace label="Dispatch asks" className="flex flex-wrap items-center gap-x-6 gap-y-4 p-4.5 @2xl/main:p-5">
        <div className="min-w-0 flex-1 basis-64">
          <AgentLine title={first.title} state={site.mayDecide ? "Needs you" : "With an Owner or Manager"} tone={site.mayDecide ? "you" : "wait"} as="h2" />
          <Small className="mt-2">{first.detail}</Small>
        </div>
        {first.act ? (
          <Button variant={site.mayDecide ? "primary" : "outline"} size="lg" className="max-sm:w-full" onClick={first.act.run}>
            {first.act.label}
          </Button>
        ) : null}
      </Box>
      {rest.map((row) => (
        <Row
          stack
          key={row.key}
          picture={<Agent tone="you" className="size-10" />}
          title={row.title}
          detail={row.detail}
          right={
            row.act ? (
              <Button variant="outline" className="pointer-coarse:h-11" onClick={row.act.run}>
                {row.act.label}
              </Button>
            ) : undefined
          }
        />
      ))}
    </>
  );
}

function Month({ site, contract, today, first }: { site: ContractSite; contract: Contract; today: string; first: string }) {
  const { companyId, supervisor } = useCompany();
  const open = useDetail();
  const [month, setMonth] = useState(first.slice(0, 7));
  const [picked, setPicked] = useState<string | null>(null);
  const data = useStableQuery(api.commercialContracts.month, { companyId, contractId: contract._id, siteKey: site.key, month });
  const days = new Map((data?.days ?? []).map((day) => [day.date, day]));
  const date = [picked, first, data?.days[0]?.date].find((at): at is string => Boolean(at && days.has(at))) ?? null;
  const day = date ? days.get(date)! : null;
  const rare = new Set(site.tasks.filter((task) => task.recurrence.kind !== "every_visit" && task.recurrence.kind !== "weekdays").map((task) => task.id));
  const when = new Map(site.tasks.map((task) => [task.id, task.when]));
  const did = day?.tasks.filter((task) => task.state === "done").length ?? 0;
  const turn = (by: number) => monthAfter(month, by);
  return (
    <div className={two}>
      <Box label={words(`${month}-01`, { month: "long", year: "numeric" })} className="p-3 @2xl/main:p-5">
        <div className="mb-3 flex items-center justify-between gap-2 px-1">
          <H2>{words(`${month}-01`, month.slice(0, 4) === today.slice(0, 4) ? { month: "long" } : { month: "long", year: "numeric" })}</H2>
          <span className="flex gap-2">
            <RoundPress icon={ChevronLeft} label={words(`${turn(-1)}-01`, { month: "long" })} onPress={() => setMonth(turn(-1))} />
            <RoundPress icon={ChevronRight} label={words(`${turn(1)}-01`, { month: "long" })} onPress={() => setMonth(turn(1))} />
          </span>
        </div>
        <div className="grid grid-cols-7 gap-1.5 text-center" aria-busy={data === undefined}>
          {DAYS.map((name) => (
            <span key={name} aria-hidden className="pb-1 text-xs font-medium text-muted-foreground">
              {name}
            </span>
          ))}
          {monthGrid(month).map((at, i) => {
            if (!at) return <span key={`blank-${i}`} aria-hidden />;
            const visit = days.get(at);
            const number = Number(at.slice(8));
            if (!visit)
              return (
                <span key={at} className="grid h-14 place-content-center text-base text-muted-foreground">
                  {number}
                </span>
              );
            const on = at === date;
            const special = visit.tasks.some((task) => task.id && rare.has(task.id));
            return (
              <button
                key={at}
                type="button"
                aria-pressed={on}
                aria-label={`${words(at, { weekday: "long", month: "long", day: "numeric" })}: ${visit.exception ?? (visit.tasks.map((task) => task.label).join(", ") || "no tasks due")}${visit.planned ? ", not booked yet" : ""}`}
                onClick={() => setPicked(at)}
                className={cn("relative grid h-14 cursor-pointer content-center justify-items-center rounded-2xl", FOCUS, on ? "bg-brand-500 text-white" : visit.planned ? "border border-dashed border-[#c3b0fb] text-strong hover:bg-brand-500/[.05] dark:border-brand-400/50 dark:hover:bg-white/5" : "bg-brand-500/[.07] text-strong hover:bg-brand-500/12 dark:bg-brand-500/20 dark:hover:bg-brand-500/30")}
              >
                <span className="text-base leading-none font-semibold">{number}</span>
                <span className={cn("mt-1 text-[0.7rem] leading-none", on ? "text-white" : "text-muted-foreground")}>{visit.exception ? "None" : visit.tasks.length}</span>
                {special && !visit.exception ? <span aria-hidden className={cn("absolute top-1.5 right-1.5 size-1.5 rounded-full", on ? "bg-white dark:bg-white" : "bg-brand-500")} /> : null}
              </button>
            );
          })}
        </div>
        {data?.days.length === 0 ? <Small className="mt-3 px-1">No visits this month.</Small> : null}
      </Box>
      <div className={column}>
        {day ? (
          <Named title={day.date === today ? "Tonight" : words(day.date, { weekday: "long", month: "short", day: "numeric" })} action={day.minutes && !day.exception ? <span className="text-sm text-muted-foreground">{about(day.minutes)}</span> : undefined}>
            <div aria-live="polite">
              {day.exception ? (
                <Small>No visit. {day.exception}</Small>
              ) : day.tasks.length ? (
                <ul>
                  {day.tasks.map((task, i) => {
                    const special = task.id !== null && rare.has(task.id);
                    return (
                      <li key={`${task.id}-${i}`} className={cn("flex items-center gap-3 py-2 text-[0.95rem] font-medium text-strong", HAIR)}>
                        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", special ? "bg-brand-500" : "bg-[#c3b0fb]")} />
                        <span className="min-w-0 flex-1">{task.label}</span>
                        {special ? <span className={cn("text-right text-sm", NEED)}>{often(when.get(task.id!) ?? "")}</span> : null}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <Small>No tasks due.</Small>
              )}
            </div>
            {did ? <Small>{did === day.tasks.length ? "All done" : `${did} of ${day.tasks.length} done`}</Small> : null}
            {day.planned ? <Small>Not booked yet. This is what was promised for that day.</Small> : null}
            {day.jobId && !supervisor ? (
              <Button variant="ghost" size="sm" className="-ml-3 justify-self-start pointer-coarse:h-11" onClick={() => open({ kind: "job", id: day.jobId! })}>
                Open the visit
              </Button>
            ) : null}
          </Named>
        ) : null}
        <All site={site} />
      </div>
    </div>
  );
}
/** "First Friday of each month" as its short name. The whole of it is in the list of every task. */
const often = (when: string) => (/quarter/.test(when) ? "Once a quarter" : /month/.test(when) ? "Once a month" : when);

function All({ site }: { site: ContractSite }) {
  return (
    <Named title={`All ${plural(site.tasks.length, "task")}`}>
      <ul aria-label="Every task and when it is done">
        {site.tasks.map((task) => (
          <li key={task.id} className={cn("flex items-baseline justify-between gap-4 py-2 text-sm", HAIR)}>
            <span className="min-w-0 font-medium text-strong">
              {task.task}
              {task.zone || task.instruction ? <span className="block font-normal text-muted-foreground">{[task.zone, task.instruction].filter(Boolean).join(". ")}</span> : null}
            </span>
            <span className="max-w-[55%] text-right text-muted-foreground">{task.when}</span>
          </li>
        ))}
      </ul>
    </Named>
  );
}
const NotStarted = ({ site }: { site: ContractSite }) => (
  <>
    <All site={site} />
    <Small className="px-1">Visits show here by day once service starts.</Small>
  </>
);

/** Monthly and quarterly work that has its day, is done, was moved, or the client agreed to skip. */
function OwedList({ rows }: { rows: Owed[] }) {
  if (!rows.length) return null;
  return (
    <Named title="Monthly and quarterly work">
      <ul>
        {rows.map((row) => (
          <li key={row._id} className={cn("flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5 text-sm", HAIR)}>
            <span className="min-w-0">
              <span className="font-medium text-strong">{row.task}</span>
              <span className="block text-muted-foreground">
                {period(row.period)}, due {words(row.dueDate, { month: "short", day: "numeric" })}
                {row.reason ? `. ${row.reason}` : ""}
              </span>
            </span>
            <span className="text-muted-foreground">{row.words}</span>
          </li>
        ))}
      </ul>
    </Named>
  );
}

/** A building without a contract keeps its own short list, written on the place itself. */
function Listed({ site }: { site: Site }) {
  const list = (site.client?.detail.property.details as { taskSchedule?: { task: string; frequency: string }[] } | undefined)?.taskSchedule ?? [];
  const edit = site.client?.onEdit;
  return (
    <PartPage site={site} at="work" title={list.length ? `${plural(list.length, "task")} here.` : "No task list yet."} actions={edit && list.length ? <Button size="lg" variant="outline" onClick={edit}>Change the tasks</Button> : undefined} tell={{ chips: ["What should we do here each visit?", "What do offices like this need?"] }}>
      {list.length ? (
        <Named title="What gets done">
          <ul>
            {list.map((row) => (
              <li key={row.task} className={cn("flex items-baseline justify-between gap-4 py-2 text-sm", HAIR)}>
                <span className="font-medium text-strong">{row.task}</span>
                <span className="text-right text-muted-foreground">{row.frequency}</span>
              </li>
            ))}
          </ul>
        </Named>
      ) : (
        <Row icon={ListChecks} trace title="Write down what gets done here" detail="A contract from Sales brings its own list, by day." onPress={edit} />
      )}
    </PartPage>
  );
}
