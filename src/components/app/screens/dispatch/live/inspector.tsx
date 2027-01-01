"use client";

/**
 * One visit over the day it belongs to (Dispatch › Live Jobs). The first screen answers who and where, how it stands,
 * what is next with who owns it, and who has arrived; the four sections under it hold the rest. Choosing another visit
 * swaps what it shows without closing it: the header stays where it is, and everything typed, revealed or loaded for the
 * last visit goes with it.
 *
 * It is drawn in one sheet over the page, from the right or, on a phone, from the bottom (../live-jobs.tsx). There is
 * one subscription, api.fieldOps.visit for the open visit; until it answers, the day's own row for that visit is shown,
 * never another's.
 */
import { Component, useEffect, useId, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";
import { useMutation } from "convex/react";

import { canManage, useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FormError, useRun } from "@/components/app/form";
import { ArrowUpRight, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CircleDashed, Clock, TriangleAlert, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { clock, dayName, localDate } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../../../convex/_generated/api";
import type { Id } from "../../../../../../convex/_generated/dataModel";
import { askedWords, CrewMember } from "./crew";
import { ProgressTab, QualityTab, VisitTab } from "./drawer";
import { exceptionOf, firstName, nextOf, onSite, presence, primaryOf, stateOf, tasksWords, timeOf, type Member, type Presence, type Primary, type Row, type State, type Tab, type VisitData } from "./glance";
import { ActivityTab } from "./timeline";
import { ClientKnows } from "./told";

const TABS: { id: Tab; label: string }[] = [
  { id: "visit", label: "Visit" },
  { id: "progress", label: "Progress" },
  { id: "quality", label: "Quality" },
  { id: "activity", label: "Activity" },
];

/** Where the visit sits in the list as it is filtered now. */
export type Position = { at: number; of: number; previous: (() => void) | null; next: (() => void) | null; /** It is not in the list: what hides it, and the way back to seeing it there. */ outside: { words: string; back: { label: string; go: () => void } | null } | null };
/** Asked before something typed here is thrown away. */
export type Asking = { discard: () => void; keep: () => void };
/** The keyboard's way in, for whoever opened the visit. */
export type InspectorHandle = { focus: () => void };

type Props = {
  jobId: Id<"jobs">;
  /** The visit as the day's list has it, shown until the visit's own detail answers. */
  day: Row | null;
  now: number;
  position: Position | null;
  /** Opens the day this visit is on, when the page is showing another. */
  onDay: (day: string) => void;
  viewedDay: string;
  tab: Tab;
  onTab: (tab: Tab) => void;
  onClose: () => void;
  asking: Asking | null;
  /** Inside a dialog the name is the dialog's title. */
  dialog?: boolean;
  ref?: Ref<InspectorHandle>;
};

/** Ids are the server's. Something that cannot be one is not worth asking about, and says so like any other missing visit. */
const looksLikeId = (id: string) => /^[a-z0-9_;-]{6,64}$/i.test(id);

export function VisitInspector({ ref, ...props }: Props) {
  const head = useRef<HTMLHeadingElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => head.current?.focus({ preventScroll: true }) }), []);
  return (
    <Guard jobId={props.jobId} fallback={(retry) => <Unavailable {...props} head={head} retry={retry} />}>
      {looksLikeId(props.jobId) ? <Inspector {...props} head={head} /> : <Unavailable {...props} head={head} retry={null} />}
    </Guard>
  );
}

/** A visit that can't be opened says so in its own place. The day behind it carries on. Another visit starts clean. */
class Guard extends Component<{ jobId: string; fallback: (retry: () => void) => ReactNode; children: ReactNode }, { failed: string | null; jobId: string }> {
  state = { failed: null as string | null, jobId: this.props.jobId };
  static getDerivedStateFromError() {
    return { failed: "yes" };
  }
  static getDerivedStateFromProps(props: { jobId: string }, state: { jobId: string }) {
    return props.jobId === state.jobId ? null : { failed: null, jobId: props.jobId };
  }
  render() {
    return this.state.failed ? this.props.fallback(() => this.setState({ failed: null })) : this.props.children;
  }
}

// ── The frame ───────────────────────────────────────────────────────────────────────────────────────

// A long name or address wraps. Cut short, it would hide who the visit is for or when the crew is due.
const TITLE = "mt-0.5 line-clamp-2 break-words font-heading text-lg leading-6 font-semibold tracking-tight text-strong outline-none";

function Name({ head, dialog, children }: { head: Ref<HTMLHeadingElement>; dialog?: boolean; children: ReactNode }) {
  return dialog ? (
    <SheetTitle ref={head} tabIndex={-1} className={TITLE}>
      {children}
    </SheetTitle>
  ) : (
    <h2 ref={head} tabIndex={-1} className={TITLE}>
      {children}
    </h2>
  );
}

/** Previous and next follow the list as it is filtered. At either end the button stays, so the keyboard never loses its place. */
function Steps({ position }: { position: Position | null }) {
  const button = "inline-flex size-8 items-center justify-center rounded-lg text-strong hover:bg-state-hover focus-visible:outline-2 focus-visible:outline-brand-500 aria-disabled:cursor-default aria-disabled:text-fg-disabled aria-disabled:hover:bg-transparent pointer-coarse:size-11";
  if (!position) return <span className="h-8 pointer-coarse:h-11" />;
  return (
    <div className="flex min-w-0 items-center gap-0.5">
      <button type="button" aria-label="Previous visit" aria-disabled={!position.previous} onClick={() => position.previous?.()} className={button}>
        <ChevronLeft aria-hidden className="size-4" />
      </button>
      <button type="button" aria-label="Next visit" aria-disabled={!position.next} onClick={() => position.next?.()} className={button}>
        <ChevronRight aria-hidden className="size-4" />
      </button>
      {position.outside ? null : (
        <span className="ml-1 text-xs text-muted-foreground tabular-nums">
          {position.at} of {position.of}
        </span>
      )}
    </div>
  );
}

function Bar({ position, onClose }: Pick<Props, "position" | "onClose">) {
  return (
    <div className="-mx-1.5 flex items-center justify-between">
      <Steps position={position} />
      <button type="button" aria-label="Close the visit" onClick={onClose} className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-strong hover:bg-state-hover focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:size-11">
        <X aria-hidden className="size-4.5" />
      </button>
    </div>
  );
}

/** Asked where the person is about to lose something, in the visit itself, so there is never a dialog over a dialog. */
function Discard({ asking }: { asking: Asking }) {
  const keep = useRef<HTMLButtonElement>(null);
  const words = useId();
  // Once, as it appears. An update meanwhile never takes the keyboard back from the other button.
  useEffect(() => keep.current?.focus({ preventScroll: true }), []);
  return (
    <div
      role="group"
      aria-labelledby={words}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        asking.keep();
      }}
      className="mt-2 grid gap-2 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-3"
    >
      <p id={words} className="text-sm text-strong">
        What you typed here isn’t saved.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button ref={keep} variant="primary" size="sm" onClick={asking.keep}>
          Keep editing
        </Button>
        <Button variant="outline" size="sm" onClick={asking.discard}>
          Discard it
        </Button>
      </div>
    </div>
  );
}

function Unavailable({ head, position, onClose, dialog, retry }: Props & { head: Ref<HTMLHeadingElement>; retry: (() => void) | null }) {
  return (
    <div className="flex h-full min-h-0 flex-col" data-visit-state="unavailable">
      <header className="border-b border-line px-4 pt-2.5 pb-3">
        <Bar position={position} onClose={onClose} />
        <Name head={head} dialog={dialog}>
          This visit isn’t available
        </Name>
      </header>
      <div role="status" className="grid gap-3 p-4 text-sm leading-relaxed text-fg-secondary">
        <p>It may have been removed, the link may be incomplete, or it may be one you don’t have access to.</p>
        <div className="flex flex-wrap gap-2">
          {retry ? (
            <Button variant="outline" size="sm" onClick={retry}>
              Try again
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}

function Inspector({ jobId, day, now: minute, position, onDay, viewedDay, tab, onTab, onClose, asking, dialog, head }: Props & { head: Ref<HTMLHeadingElement> }) {
  const { companyId, timezone } = useCompany();
  // The last answer is kept while the next minute's loads, and only ever for the visit it is about.
  const answer = useStableQuery(api.fieldOps.visit, minute ? { companyId, jobId, asOf: minute } : "skip");
  const data = answer?.row.jobId === jobId ? answer : undefined;
  // This minute, or the moment the answer is from when that is later: nothing recorded is ever after "Now".
  const now = Math.max(minute, data?.asOf ?? 0);
  const row = data?.row ?? (day?.jobId === jobId ? day : null);
  const at = (time: number) => clock(time, timezone);
  const itsDay = row ? localDate(row.startsAt, timezone) : null;
  const elsewhere = itsDay !== null && itsDay !== viewedDay;
  const outside = elsewhere ? { words: `This visit is on ${dayName(row!.startsAt, timezone)}.`, back: { label: "Show that day", go: () => onDay(itsDay) } } : (position?.outside ?? null);
  return (
    <div className="flex h-full min-h-0 flex-col" data-visit-state={data ? "ready" : "loading"}>
      <header className="border-b border-line px-4 pt-2.5 pb-3">
        <Bar position={position} onClose={onClose} />
        <Name head={head} dialog={dialog}>
          {row ? (row.customer ?? "Unknown customer") : "Loading the visit"}
        </Name>
        {row ? (
          <>
            <p className="text-sm break-words text-fg-secondary tabular-nums">
              {row.serviceType}, {at(row.startsAt)} to {at(row.endsAt)}
            </p>
            <p className="text-sm break-words text-fg-secondary tabular-nums">
              {row.field.street ?? row.field.propertyLabel ?? "No address"} · arrive {row.arrivalEndsAt > row.startsAt ? `${at(row.startsAt)} to ${at(row.arrivalEndsAt)}` : `at ${at(row.startsAt)}`}
            </p>
            <p role="status" className="sr-only">
              {row.customer ?? "Unknown customer"}. {stateOf(row, now).words}.
            </p>
          </>
        ) : (
          <Skeleton className="mt-1.5 h-4 w-2/3" />
        )}
        {outside ? (
          <p role="status" className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-surface-secondary px-2.5 py-1.5 text-xs text-strong">
            {outside.words}
            {outside.back ? (
              <button type="button" onClick={outside.back.go} className="font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                {outside.back.label}
              </button>
            ) : null}
          </p>
        ) : null}
        {asking ? <Discard asking={asking} /> : null}
      </header>
      {/* Keyed to the visit: its scroll, open rows, forms, revealed link and photos all start again with the next one. */}
      {row ? <Body key={jobId} row={row} data={data} now={now} tab={tab} onTab={onTab} /> : <Waiting />}
    </div>
  );
}

function Waiting() {
  return (
    <div className="grid gap-3 p-4">
      <Skeleton className="h-28 rounded-2xl" />
      <Skeleton className="h-20" />
      <Slow />
    </div>
  );
}

/** Said once a wait is longer than a person expects, with the page's own notice saying when the connection is down. */
function Slow() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 6_000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <p role="status" className="text-xs text-muted-foreground">
      {slow ? "This is taking longer than usual. It opens as soon as it arrives." : <span className="sr-only">Loading</span>}
    </p>
  );
}

// ── The first screen ────────────────────────────────────────────────────────────────────────────────

const STATE_LOOK: Record<State["tone"], string> = { live: "text-strong", plain: "text-strong", good: "text-success-foreground", wait: "text-warning-foreground", bad: "text-warning-foreground" };

function StateWords({ state }: { state: State }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 font-semibold", STATE_LOOK[state.tone])}>
      {state.tone === "bad" || state.tone === "wait" ? <TriangleAlert aria-hidden className="size-4" /> : state.tone === "good" ? <CheckCircle2 aria-hidden className="size-4" /> : <span aria-hidden className={cn("size-2 rounded-full", state.tone === "live" ? "bg-brand-500 shadow-[0_0_0_3px_rgb(104_56_239/0.18),0_0_12px_rgb(104_56_239/0.6)]" : "border-2 border-current opacity-60")} />}
      {state.words}
    </span>
  );
}

function Body({ row, data, now, tab, onTab }: { row: Row; data: VisitData | undefined; now: number; tab: Tab; onTab: (tab: Tab) => void }) {
  const { timezone } = useCompany();
  const body = useRef<HTMLDivElement>(null);
  const [member, setMember] = useState<string | null>(null);

  /** Opens a section and puts the keyboard on what was asked for. Nothing else moves the tabs or the page. */
  const show = (to: Tab, focus: string | null) => {
    flushSync(() => onTab(to));
    const panel = body.current?.querySelector<HTMLElement>(`[data-panel="${to}"]`);
    const target = (focus ? panel?.querySelector<HTMLElement>(`[data-focus="${focus}"]`) : null) ?? null;
    if (target) {
      target.scrollIntoView({ block: "start" });
      (target.querySelector<HTMLElement>("button, a[href], input") ?? target).focus({ preventScroll: true });
    } else {
      body.current?.querySelector('[role="tablist"]')?.scrollIntoView({ block: "start" });
      body.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    }
  };
  const showMember = (assignmentId: string) => {
    flushSync(() => setMember(assignmentId));
    const at = body.current?.querySelector<HTMLElement>(`[data-member="${assignmentId}"]`);
    at?.scrollIntoView({ block: "nearest" });
    at?.querySelector<HTMLElement>("[data-member-tools] button, [data-member-tools] a[href]")?.focus({ preventScroll: true });
  };

  return (
    <div ref={body} data-visit-scroll className="relative min-h-0 flex-1 scroll-pt-14 overflow-y-auto overscroll-contain pb-[max(1rem,env(safe-area-inset-bottom))]">
      <p className="flex items-center justify-between gap-3 border-b border-line-subtle bg-surface-canvas px-4 py-2 text-sm text-fg-secondary tabular-nums [overflow-anchor:none]">
        <StateWords state={stateOf(row, now)} />
        <span className="truncate">
          {row.crew.length || row.field.dims.execution !== "canceled" ? `${onSite(row)} · ` : ""}
          {tasksWords(row)}
        </span>
      </p>

      <NextAction row={row} data={data} now={now} onSection={show} onMember={showMember} />
      {data?.notices ? <ClientKnows notices={data.notices} now={now} timezone={timezone} /> : null}

      <section className="grid gap-1 px-4 pt-4 pb-3">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-sm font-semibold text-strong">Crew</h3>
          <span className="text-xs text-muted-foreground tabular-nums">
            {row.acceptedCrew} of {row.requiredCrew} accepted
          </span>
        </div>
        <Crew row={row} data={data} now={now} open={member} onOpen={setMember} />
        {row.noShows.length + row.drops.length > 0 ? (
          <p className="text-xs text-muted-foreground">Came off this visit: {[...row.noShows.map((r) => `${r.name} (no-show)`), ...row.drops.map((r) => `${r.name} (could not attend)`)].join(", ")}.</p>
        ) : null}
      </section>
      <section aria-label="Checklist progress" className="border-t border-line-subtle px-4 pt-3 pb-4">
        <Tasks row={row} />
      </section>

      <Tabs id={`visit-${row.jobId}`} tab={tab} onTab={onTab} body={body} />
      {TABS.map((t) => (
        <div key={t.id} role="tabpanel" id={`visit-${row.jobId}-${t.id}`} aria-labelledby={`visit-${row.jobId}-${t.id}-tab`} data-panel={t.id} hidden={tab !== t.id} className="px-4 py-4">
          {data === undefined ? (
            tab === t.id ? (
              <div className="grid gap-3">
                <Skeleton className="h-24" />
                <Slow />
              </div>
            ) : null
          ) : t.id === "visit" ? (
            <VisitTab data={data} timezone={timezone} />
          ) : t.id === "progress" ? (
            <ProgressTab data={data} timezone={timezone} />
          ) : t.id === "quality" ? (
            <QualityTab data={data} timezone={timezone} />
          ) : (
            <ActivityTab data={data} now={now} timezone={timezone} />
          )}
        </div>
      ))}
    </div>
  );
}

/** The largest thing on the first screen: what is next, who does it and when, what is in the way, and the one action worth offering. */
function NextAction({ row, data, now, onSection, onMember }: { row: Row; data: VisitData | undefined; now: number; onSection: (tab: Tab, focus: string | null) => void; onMember: (assignmentId: string) => void }) {
  const { role, timezone } = useCompany();
  const open = useDetail();
  const manager = canManage(role);
  const next = nextOf(row, data?.hold ?? null);
  const exception = exceptionOf(row, now, timezone);
  const action = primaryOf(row, manager, now);
  // The to-do behind what the client still has to be told is shown with that, below, and once.
  const waiting = data?.waiting.filter((task) => task.taskId !== data.notices?.responsible?.taskId) ?? [];
  const others = row.field.attention.filter((a) => !exception?.covers.includes(a.code));
  const when = next?.when ? `${next.when.as === "at" ? "" : `${next.when.as} `}${timeOf(next.when.at, now, timezone)}` : null;
  return (
    <section aria-label="Next action" className="border-b border-line-subtle px-4 py-4 [overflow-anchor:none]">
      <div className="grid gap-3 rounded-2xl border border-brand-500/25 bg-brand-soft/55 p-4 shadow-[0_0_0_4px_rgb(104_56_239/0.05),0_16px_32px_-24px_rgb(104_56_239/0.6)] dark:bg-brand-soft/25">
        <div>
          <h3 className="text-xs font-semibold text-brand-700 dark:text-brand-300">
            Next action{next ? ` · ${next.owner}` : ""}
            {when ? <span className="tabular-nums"> · {when}</span> : null}
          </h3>
          <p className="mt-1 font-heading text-base leading-6 font-semibold text-strong">{next?.words ?? "Nothing is waiting on anyone"}</p>
          {next?.hold ? <p className="mt-1 text-sm text-warning-foreground">{next.hold}</p> : null}
          {exception ? (
            <p className="mt-1 text-sm break-words text-strong/85 tabular-nums">
              {exception.title}.{exception.words ? ` ${exception.words}` : ""}
            </p>
          ) : null}
          {others.length ? (
            <ul className="mt-1.5 grid gap-1 text-sm text-strong/85">
              {others.map((a) => (
                <li key={a.code + a.words} className="flex gap-2">
                  <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
                  {a.words}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PrimaryAction action={action} row={row} onSection={onSection} onMember={onMember} />
          {action?.kind === "record" ? null : (
            <Button variant="outline" size="sm" onClick={() => open({ kind: "job", id: row.jobId })}>
              Open the full visit <ArrowUpRight aria-hidden />
            </Button>
          )}
        </div>
        {!manager && row.crew.some((m) => m.checkedInAt === null && m.arrival !== "not_due" && m.arrival !== "due") ? <p className="text-xs text-muted-foreground">An Owner or Manager can text or call them.</p> : null}
      </div>
      {waiting.length ? (
        <div className="mt-3 grid gap-1.5">
          <h3 className="text-xs font-semibold text-muted-foreground">Waiting on a person</h3>
          <ul className="grid gap-1.5">
            {waiting.map((task) => (
              <li key={task.taskId}>
                <button type="button" onClick={() => open({ kind: "task", id: task.taskId })} className="grid w-full gap-0.5 rounded-lg border border-border bg-background px-3 py-2 text-left text-sm hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
                  <span className="font-medium text-strong">{task.title}</span>
                  {task.question ? <span className="text-xs leading-relaxed text-muted-foreground">{task.question}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function PrimaryAction({ action, row, onSection, onMember }: { action: Primary | null; row: Row; onSection: (tab: Tab, focus: string | null) => void; onMember: (assignmentId: string) => void }) {
  const open = useDetail();
  if (!action) return null;
  if (action.kind === "text") return <TextCleaner key={action.member.assignmentId} member={action.member} label={action.label} />;
  const go = {
    record: () => open({ kind: "job", id: row.jobId }),
    approval: () => action.kind === "approval" && open({ kind: "approval", id: action.id as Id<"approvals"> }),
    member: () => action.kind === "member" && onMember(action.member.assignmentId),
    section: () => action.kind === "section" && onSection(action.tab, action.focus),
  }[action.kind];
  return (
    <Button variant="primary" size="sm" onClick={go}>
      {action.label}
    </Button>
  );
}

/** Text a cleaner, with what it does said before it goes. While one is going, another press does nothing (useRun). */
function TextCleaner({ member, label }: { member: Member; label: string }) {
  const { companyId } = useCompany();
  const ask = useMutation(api.dispatchOps.askCleaner);
  const { busy, error, run, setError } = useRun();
  const [asked, setAsked] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const send = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  const name = firstName(member.name);
  useEffect(() => {
    if (sent) said.current?.focus({ preventScroll: true });
    else if (asked) send.current?.focus({ preventScroll: true });
  }, [asked, sent]);
  const back = () => {
    flushSync(() => {
      setAsked(false);
      setError(null);
    });
    opener.current?.focus({ preventScroll: true });
  };
  if (sent)
    return (
      <p ref={said} tabIndex={-1} role="status" className="w-full text-sm font-medium text-strong outline-none">
        {sent}
      </p>
    );
  if (!asked)
    return (
      <Button ref={opener} variant="primary" size="sm" onClick={() => setAsked(true)}>
        {label}
      </Button>
    );
  return (
    <div
      role="group"
      aria-label={`Confirm: text ${member.name}`}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        back();
      }}
      className="grid w-full gap-2 rounded-xl border border-brand-500/30 bg-card p-3"
    >
      <p className="text-sm text-strong">
        Text {name} now? It asks them to check in, send a new ETA, or say they can’t come. Only {name} gets it.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          ref={send}
          variant="primary"
          size="sm"
          loading={busy}
          onClick={() =>
            void run(async () => {
              const answer = await ask({ companyId, assignmentId: member.assignmentId });
              // One that did not go is not done: what stopped it is said here, and it can be tried again.
              if (answer.problem) return setError(askedWords(answer));
              setSent(askedWords(answer));
            })
          }
        >
          Send the text
        </Button>
        <Button variant="ghost" size="sm" onClick={back}>
          Never mind
        </Button>
      </div>
      <FormError message={error} />
    </div>
  );
}

const MARK: Record<Presence["kind"], string> = {
  here: "bg-brand-500 text-white",
  done: "bg-success text-white",
  coming: "border border-dashed border-warning bg-warning/10 text-warning-foreground",
  missing: "border border-destructive bg-destructive/10 text-destructive-foreground",
  later: "border border-line-strong bg-card text-muted-foreground",
};
const STANDS: Record<Presence["kind"], string> = { here: "text-strong", done: "text-strong", coming: "text-warning-foreground", missing: "text-destructive-foreground", later: "text-muted-foreground" };

/** Everyone on the visit and every open place, each with where they are. Opening a person shows the office's own arrival tools. */
function Crew({ row, data, now, open, onOpen }: { row: Row; data: VisitData | undefined; now: number; open: string | null; onOpen: (assignmentId: string | null) => void }) {
  const { timezone } = useCompany();
  const unasked = Math.max(0, row.openPlaces - row.offers.length);
  return (
    <ul className="divide-y divide-line-subtle">
      {row.crew.map((m) => (
        <CrewRow key={m.assignmentId} row={row} member={m} data={data} now={now} timezone={timezone} shown={open === m.assignmentId} onOpen={onOpen} />
      ))}
      {row.offers.map((o) => (
        <OpenPlace key={o.assignmentId} note={`Offered to ${o.name} at ${timeOf(o.offeredAt, now, timezone)}, not accepted`} words={`Answer by ${timeOf(o.respondBy, now, timezone)}`} />
      ))}
      {row.field.dims.execution === "scheduled" || row.field.dims.execution === "in_progress" ? Array.from({ length: unasked }, (_, i) => <OpenPlace key={i} note="Nobody has the offer" words="Open" />) : null}
      {row.crew.length + row.offers.length === 0 && row.openPlaces === 0 ? <li className="py-2 text-sm text-muted-foreground">Nobody was on this visit.</li> : null}
    </ul>
  );
}

function CrewRow({ row, member: m, data, now, timezone, shown, onOpen }: { row: Row; member: Member; data: VisitData | undefined; now: number; timezone: string; shown: boolean; onOpen: (assignmentId: string | null) => void }) {
  const tools = useId();
  const p = presence(m, row, now, timezone);
  // Their tools are there from the first time they are opened, and stay while folded: a note half written is not lost.
  const [kept, setKept] = useState(shown);
  if (shown && !kept) setKept(true);
  return (
    <li data-member={m.assignmentId} className="scroll-my-14">
      <button type="button" aria-expanded={shown} aria-controls={tools} onClick={() => onOpen(shown ? null : m.assignmentId)} className="flex w-full items-center gap-3 rounded-lg py-2 text-left hover:bg-state-hover focus-visible:outline-2 focus-visible:outline-brand-500">
        <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold", MARK[p.kind])}>
          {p.kind === "here" || p.kind === "done" ? <Check className="size-4" /> : p.kind === "coming" ? <Clock className="size-4" /> : p.kind === "missing" ? <TriangleAlert className="size-4" /> : m.name.split(" ").map((part) => part[0]).slice(0, 2).join("")}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-strong">
            {m.name}
            {m.role && row.requiredCrew > 1 ? <span className="font-normal text-muted-foreground"> · {m.role}</span> : null}
          </span>
          {p.note ? <span className="block text-xs break-words text-muted-foreground tabular-nums">{p.note}</span> : null}
        </span>
        <span className={cn("max-w-[45%] shrink-0 text-right text-sm font-semibold tabular-nums", STANDS[p.kind])}>{p.words}</span>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-fast) motion-reduce:transition-none", shown && "rotate-180")} />
      </button>
      <ul id={tools} data-member-tools hidden={!shown} className="pt-1 pb-3">
        {shown || kept ? <CrewMember bare job={row} member={m} now={now} timezone={timezone} hold={data?.hold ?? null} review={data?.review.find((entry) => entry.assignmentId === m.assignmentId) ?? null} /> : null}
      </ul>
    </li>
  );
}

function OpenPlace({ note, words }: { note: string; words: string }) {
  return (
    <li className="flex items-center gap-3 py-2">
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full border border-dashed border-line-strong text-muted-foreground">
        <CircleDashed className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-strong">Open place</span>
        <span className="block text-xs text-muted-foreground tabular-nums">{note}</span>
      </span>
      <span className="max-w-[45%] shrink-0 text-right text-sm font-semibold text-strong tabular-nums">{words}</span>
    </li>
  );
}

/** "3 of 12 tasks done", from what the crew marked. It says how far the list is, never that the visit is finished. */
function Tasks({ row }: { row: Row }) {
  const { done, skipped, total } = row.checklist;
  if (total === 0) return <p className="text-sm text-muted-foreground">No checklist on this visit.</p>;
  return (
    <div className="grid gap-1.5">
      <p className="flex items-baseline justify-between text-sm">
        <span className="font-semibold text-strong tabular-nums">
          {done} of {total} tasks done
        </span>
        {skipped ? <span className="text-xs text-muted-foreground tabular-nums">{skipped} skipped</span> : null}
      </p>
      <div role="progressbar" aria-label="Checklist" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={`${done} of ${total} tasks done${skipped ? `, ${skipped} skipped` : ""}`} className="flex h-2 overflow-hidden rounded-full bg-surface-tertiary">
        <span className="block h-full bg-brand-500 transition-[width] duration-(--duration-slow) motion-reduce:transition-none" style={{ width: `${(done / total) * 100}%` }} />
        <span className="block h-full bg-line-strong" style={{ width: `${(skipped / total) * 100}%` }} />
      </div>
    </div>
  );
}

// ── The sections ────────────────────────────────────────────────────────────────────────────────────

function Tabs({ id, tab, onTab, body }: { id: string; tab: Tab; onTab: (tab: Tab) => void; body: React.RefObject<HTMLDivElement | null> }) {
  const strip = useRef<HTMLDivElement>(null);
  /** A section chosen from further down starts at its top; Activity starts with "Now" in view. An update never moves anything. */
  const choose = (next: Tab, focus: boolean) => {
    flushSync(() => onTab(next));
    const scroller = body.current;
    const top = strip.current;
    if (scroller && top) {
      const panel = scroller.querySelector<HTMLElement>(`[data-panel="${next}"]`)!;
      const start = panel.offsetTop - top.offsetHeight;
      if (scroller.scrollTop > start) scroller.scrollTo(0, start);
      if (next === "activity") {
        const mark = panel.querySelector<HTMLElement>("[data-now]");
        if (mark) {
          const box = scroller.getBoundingClientRect();
          const under = mark.getBoundingClientRect().bottom + 96 - box.bottom;
          if (under > 0) scroller.scrollBy(0, under);
        }
      }
    }
    if (focus) strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
  };
  return (
    <div
      ref={strip}
      role="tablist"
      aria-label="Visit details"
      onKeyDown={(event) => {
        const i = TABS.findIndex((t) => t.id === tab);
        const to = event.key === "ArrowRight" ? i + 1 : event.key === "ArrowLeft" ? i - 1 + TABS.length : event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : null;
        if (to === null) return;
        event.preventDefault();
        choose(TABS[to % TABS.length]!.id, true);
      }}
      className="sticky top-0 z-10 flex gap-1 border-b border-line bg-card px-2"
    >
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={`${id}-${t.id}-tab`}
          aria-controls={`${id}-${t.id}`}
          aria-selected={tab === t.id}
          tabIndex={tab === t.id ? 0 : -1}
          onClick={() => choose(t.id, false)}
          className={cn("-mb-px border-b-2 px-2.5 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 pointer-coarse:py-3", tab === t.id ? "border-brand-500 text-strong" : "border-transparent text-muted-foreground hover:text-strong")}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
