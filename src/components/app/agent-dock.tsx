"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef } from "react";

import { AgentAvatar, STATE } from "@/components/app/agent";
import type { useAgentNews } from "@/components/app/agent-news";
import { HandoffChip, handoffOf } from "@/components/app/agentic/handoff";
import { type AgentAccess, isLocked, LockMark, useUpgrade } from "@/components/app/billing/entitlements";
import { ActivityFeed } from "@/components/app/overview/activity-feed";
import { presenceLine, type TeamAgent, type TeamDepartment } from "@/components/app/overview/team-at-work";
import { usePhone } from "@/components/app/use-phone";
import { ArrowRight, ChevronDown, ChevronRight, CircleDashed, Clock, Hand, MessageSquareText, WifiOff, X } from "@/components/icons";
import { DURATION } from "@/components/motion/live";
import { useCalm } from "@/components/motion/preferences";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ago, until, whenLabel } from "@/lib/app/format";
import { agentById, hrefFor, linkTo } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

import type { Described, EventRef } from "../../../convex/lib/eventWords";
import type { AgentState, Decision } from "../../../convex/overview";

/**
 * One line for the whole team: what is open, what is waiting, what is with you. An open item can be yours to do, so it
 * isn't called in progress. Beside a count of every decision, "with you" (tasks alone) is left to that count.
 */
export function teamLine(agents: TeamAgent[], decisionsShown = false): string {
  const built = agents.filter((agent) => agent.state !== "not_built");
  if (built.length === 0) return "No agent is working yet";
  if (built.every((agent) => agent.state === "paused")) return "Your team is paused";
  const total = (key: "open" | "waiting" | "needsDecision") => built.reduce((sum, agent) => sum + agent.counts[key], 0);
  const parts = [!decisionsShown && total("needsDecision") ? `${total("needsDecision")} with you` : "", total("open") ? `${total("open")} open` : "", total("waiting") ? `${total("waiting")} waiting` : ""].filter(Boolean);
  if (parts.length > 0) return parts.join(" · ");
  return decisionsShown ? "Nothing else open" : "Nothing open right now";
}

/** What needs a person first, then work under way, then what is quiet. */
const ORDER: AgentState[] = ["needs_you", "working", "waiting", "paused", "clear", "not_built"];
export const byUrgency = (a: TeamAgent, b: TeamAgent) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state);

/** The company's agents as the plan has them. An agent outside the plan is never shown as working: it sits apart, locked. */
export function rosterOf(departments: TeamDepartment[], access?: AgentAccess[]) {
  const lockOf = (agent: string) => access?.find((row) => row.agent === agent && isLocked(row)) ?? null;
  const everyone = departments.flatMap((department) => department.agents.map((agent) => ({ agent, department: department.name })));
  const locked = everyone.flatMap(({ agent }) => {
    const row = lockOf(agent.agent);
    return row && agent.state !== "not_built" ? [{ agent, row }] : [];
  });
  const open = everyone.filter(({ agent }) => !lockOf(agent.agent));
  const built = open.filter(({ agent }) => agent.state !== "not_built").sort((a, b) => byUrgency(a.agent, b.agent));
  return { built, later: open.filter(({ agent }) => agent.state === "not_built").map(({ agent }) => agent), locked };
}

type News = ReturnType<typeof useAgentNews>;
export type DockStatus = "live" | "loading" | "reconnecting" | "unavailable";
type DockProps = {
  /** Undefined while the team, or what the plan includes, isn't known yet. */
  departments?: TeamDepartment[];
  access?: AgentAccess[];
  activity?: Described[];
  /** Every decision waiting on this person: proposals and tasks, the same number the header and Approvals show. */
  decisionCount?: number;
  /** The decisions themselves. Asked for only while the console is open. */
  decisions?: Decision[];
  now: number;
  timezone: string;
  status?: DockStatus;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpen: (ref: EventRef) => void;
  /** Agent chat's round button, drawn as the leading part of the same control. */
  launcher?: React.ReactNode;
  onChat?: (agent: string) => void;
  news?: News;
};

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500";
const row = `rounded-xl text-left transition-colors duration-150 hover:bg-muted ${focusRing}`;
const heading = "flex items-center justify-between gap-2 px-4 pt-3 pb-1 text-xs font-semibold text-muted-foreground";
/** At most this many decisions are listed; the rest are one press away in Approvals. */
const MAX_DECISIONS = 4;

/** One decision: who asks, what for, and when it is needed. Pressing opens the record; nothing is approved here. */
function DecisionRow({ decision, now, timezone, onPick }: { decision: Decision; now: number; timezone: string; onPick: (ref: EventRef) => void }) {
  const due = until(decision.deadline, now);
  return (
    <li>
      <button type="button" data-dock-decision={decision.ref.id} onClick={() => onPick(decision.ref)} className={cn(row, "flex min-h-11 w-full items-start gap-3 px-2 py-2")}>
        <AgentAvatar agent={decision.agent} size="md" />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm font-medium text-strong wrap-anywhere">{decision.title}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            {decision.agentName}
            <span className={cn("inline-flex items-center gap-1", due.late ? "font-medium text-destructive-foreground" : due.soon ? "font-medium text-warning-foreground" : null)}>
              <Clock className="size-3" aria-hidden />
              {due.late ? due.text : `Decide ${whenLabel(decision.deadline, now, timezone)}`}
            </span>
          </span>
        </span>
        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
    </li>
  );
}

/** One agent: its page behind the portrait, the task it is on behind the words, and a chat button that is always in view. */
function AgentRow({ agent, department, now, timezone, onPick, onChat, onLeave }: { agent: TeamAgent; department: string; now: number; timezone: string; onPick: (ref: EventRef) => void; onChat?: (agent: string) => void; onLeave: () => void }) {
  const first = agent.state === "paused" ? undefined : agent.lines[0];
  const entry = agentById(agent.agent);
  const page = entry ? hrefFor(entry.overview) : null;
  const look = STATE[agent.state];
  const Icon = look.icon ?? CircleDashed;
  const quiet = !first;
  const words = (
    <>
      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm">
        <span className="font-medium text-strong">{agent.name}</span>
        <span className={cn("inline-flex items-center gap-1 text-xs", agent.state === "needs_you" ? "font-medium text-warning-foreground" : "text-muted-foreground")}>
          <Icon className="size-3" aria-hidden />
          {look.label}
        </span>
      </span>
      <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground wrap-anywhere">{quiet ? (agent.state === "paused" ? `Paused by the owner · ${department}` : department) : presenceLine(agent, now, timezone)}</span>
    </>
  );
  return (
    <li data-dock-agent={agent.agent} data-state={agent.state} className="flex items-start gap-1">
      {page ? (
        <Link href={page} onClick={onLeave} aria-label={`Open ${agent.name}`} className={cn(row, "inline-flex size-11 shrink-0 items-center justify-center rounded-full")}>
          <AgentAvatar agent={agent.agent} state={agent.state} size="md" />
        </Link>
      ) : (
        <span className="inline-flex size-11 shrink-0 items-center justify-center">
          <AgentAvatar agent={agent.agent} state={agent.state} size="md" />
        </span>
      )}
      {first ? (
        <button type="button" onClick={() => onPick({ kind: "task", id: first.taskId })} className={cn(row, "min-h-11 min-w-0 flex-1 px-1.5 py-1")}>
          {words}
        </button>
      ) : (
        <div className="min-h-11 min-w-0 flex-1 px-1.5 py-1">{words}</div>
      )}
      {onChat && agent.state !== "paused" ? (
        <button type="button" onClick={() => (onLeave(), onChat(agent.agent))} aria-label={`Chat with ${agent.name}`} title={`Chat with ${agent.name}`} className={cn(row, "inline-flex size-11 shrink-0 items-center justify-center rounded-full text-brand-300 hover:bg-brand-500/10")}>
          <MessageSquareText className="size-[18px]" aria-hidden />
        </button>
      ) : null}
    </li>
  );
}

/** The console's reading surface: decisions, then open and waiting work, then the quiet agents, then what just happened. */
function Console({ roster, activity, decisionCount, decisions, now, timezone, status, onPick, onChat, onLeave }: Pick<DockProps, "activity" | "decisionCount" | "decisions" | "now" | "timezone" | "status" | "onChat"> & { roster: ReturnType<typeof rosterOf>; onPick: (ref: EventRef) => void; onLeave: () => void }) {
  const upgrade = useUpgrade();
  const approvals = linkTo("approvals");
  const { built, locked, later } = roster;
  const busy = built.filter(({ agent }) => agent.state === "needs_you" || agent.state === "working" || agent.state === "waiting");
  const quiet = built.filter(({ agent }) => agent.state === "paused" || agent.state === "clear");
  const included = useMemo(() => new Set<string>(built.map(({ agent }) => agent.agent)), [built]);
  const events = activity?.filter((event) => !event.actor.agent || included.has(event.actor.agent));
  const shared = { now, timezone, onPick, onChat, onLeave };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-card pb-1" data-dock-body>
      {status === "reconnecting" ? (
        <p className="flex items-start gap-2 border-b border-border px-4 py-2.5 text-xs text-muted-foreground">
          <WifiOff className="mt-px size-3.5 shrink-0" aria-hidden />
          Reconnecting. This is the last update received, and it may be out of date.
        </p>
      ) : null}

      {decisionCount ? (
        <section aria-labelledby="dock-decisions" className="border-b border-border pb-2">
          <div className={heading}>
            <h3 id="dock-decisions" className="inline-flex items-center gap-1.5 text-warning-foreground">
              <Hand className="size-3.5" aria-hidden />
              Needs your decision
            </h3>
            {approvals ? (
              <Link href={approvals} onClick={onLeave} className={cn("-my-1 inline-flex min-h-8 items-center gap-1 rounded-md font-medium text-brand-300 underline-offset-4 hover:underline", focusRing)}>
                {decisionCount > MAX_DECISIONS ? `All ${decisionCount}` : "Approvals"}
                <ArrowRight className="size-3" aria-hidden />
              </Link>
            ) : null}
          </div>
          {decisions ? (
            <ul className="grid gap-0.5 px-2">
              {decisions.slice(0, MAX_DECISIONS).map((decision) => (
                <DecisionRow key={decision.ref.id} decision={decision} now={now} timezone={timezone} onPick={onPick} />
              ))}
            </ul>
          ) : (
            <Skeleton className="mx-4 my-1 h-12 rounded-xl" />
          )}
        </section>
      ) : null}

      {busy.length > 0 ? (
        <section aria-labelledby="dock-open">
          <h3 id="dock-open" className={heading}>
            Open work
          </h3>
          <ul className="grid gap-0.5 px-2">
            {busy.map(({ agent, department }) => (
              <AgentRow key={agent.agent} agent={agent} department={department} {...shared} />
            ))}
          </ul>
        </section>
      ) : null}

      {quiet.length > 0 ? (
        <section aria-labelledby="dock-quiet" className={busy.length ? "mt-1 border-t border-border" : undefined}>
          <h3 id="dock-quiet" className={heading}>
            {quiet.some(({ agent }) => agent.state === "paused") ? "Paused or nothing open" : "Nothing open"}
          </h3>
          <ul className="grid gap-0.5 px-2">
            {quiet.map(({ agent, department }) => (
              <AgentRow key={agent.agent} agent={agent} department={department} {...shared} />
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="dock-latest" className="mt-1 border-t border-border px-4 pb-2">
        <h3 id="dock-latest" className={cn(heading, "px-0")}>
          Latest
        </h3>
        {events ? <ActivityFeed events={events.slice(0, 6)} now={now} timezone={timezone} onOpen={onPick} empty="Nothing has happened yet." /> : <Skeleton className="h-20 rounded-xl" />}
      </section>

      {locked.length > 0 ? (
        <section aria-labelledby="dock-locked" className="border-t border-border px-2 pb-2">
          <h3 id="dock-locked" className={cn(heading, "px-2")}>
            Expand your AI team
          </h3>
          <ul className="grid gap-0.5">
            {locked.map(({ agent, row: access }) => (
              <li key={agent.agent}>
                <button type="button" onClick={() => upgrade(access)} className={cn(row, "flex min-h-11 w-full items-center gap-3 px-2 py-1.5")}>
                  <AgentAvatar agent={agent.agent} state="not_built" size="sm" />
                  <span className="min-w-0 flex-1 text-sm font-medium text-strong">{agent.name}</span>
                  <LockMark access={access} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {later.length > 0 ? (
        <p className="flex flex-wrap items-center gap-1.5 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
          {later.map((agent) => (
            <AgentAvatar key={agent.agent} agent={agent.agent} state="not_built" size="xs" />
          ))}
          {later.map((agent) => agent.name).join(", ")}: not built yet
        </p>
      ) : null}
    </div>
  );
}

/** A line about something that just happened, above the dock. It is read out once by the dock's one status region. */
function NewsLine({ news, now, timezone, onOpen }: { news: News; now: number; timezone: string; onOpen: (ref: EventRef) => void }) {
  const calm = useCalm();
  const { lead, more, clear, hold } = news;
  const handoff = lead ? handoffOf(lead.type) : null;
  return (
    <AnimatePresence>
      {lead ? (
        <motion.div
          key="news"
          data-dock-news={lead.id}
          onPointerEnter={() => hold(true)}
          onPointerLeave={() => hold(false)}
          onFocus={() => hold(true)}
          onBlur={(event) => event.currentTarget.contains(event.relatedTarget) || hold(false)}
          initial={calm ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: DURATION.enter, ease: [0.2, 0, 0, 1] }}
          className="glass-frame pointer-events-auto flex w-full items-start gap-2.5 rounded-2xl p-2.5 sm:w-[23rem]"
        >
          <AgentAvatar agent={lead.actor.agent!} size="md" />
          <div className="min-w-0 flex-1 text-sm leading-snug">
            <p className="line-clamp-3 wrap-anywhere">
              <span className="font-medium text-strong">{lead.actor.label}</span> <span className="text-foreground">{lead.text}</span> {handoff ? <HandoffChip handoff={handoff} person="A person" /> : null}
            </p>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              {ago(lead.at, now, timezone)}
              {more ? <span>· {more} more in Latest</span> : null}
              <button type="button" onClick={() => (clear(), onOpen(lead.ref))} className={cn("-my-1 inline-flex min-h-8 items-center gap-1 rounded-md font-medium text-brand-300 underline-offset-4 hover:underline max-sm:min-h-11", focusRing)}>
                Review
                <ArrowRight className="size-3" aria-hidden />
              </button>
            </p>
          </div>
          <button type="button" onClick={clear} aria-label="Dismiss this update" className={cn(row, "inline-flex size-8 shrink-0 items-center justify-center text-muted-foreground max-sm:size-11")}>
            <X className="size-4" aria-hidden />
          </button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

const OVERLAYS = "[role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox']";

/**
 * The team dock. It stays on every page as one control: agent chat on its leading edge, then who has work and how much
 * is waiting on this person. Open, it is the console: what needs a decision, what each agent has open, and the last
 * things the team did. On a phone the console is a sheet. Nothing in it needs a hover, and nothing in it decides
 * anything: a decision opens its record.
 */
export function AgentDock({ departments, access, activity, decisionCount, decisions, now, timezone, status = "live", open, onOpenChange, onOpen, launcher, onChat, news }: DockProps) {
  const id = useId();
  const phone = usePhone();
  const calm = useCalm();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const roster = useMemo(() => rosterOf(departments ?? [], access), [departments, access]);
  const agents = roster.built.map(({ agent }) => agent);
  const known = departments !== undefined && status !== "loading" && status !== "unavailable";
  const waiting = decisionCount ?? 0;
  const faces = [...agents].filter((agent) => agent.state !== "paused").slice(0, 3);
  const line = !known ? (status === "unavailable" ? "Status isn’t available" : "Loading your team") : teamLine(agents, decisionCount !== undefined);

  const close = useCallback(() => {
    onOpenChange(false);
    trigger.current?.focus();
  }, [onOpenChange]);
  // Leaving through a link, a record or a chat: what opens next takes the focus.
  const leave = () => onOpenChange(false);
  const pick = (ref: EventRef) => {
    leave();
    onOpen(ref);
  };

  const floating = open && !phone && known;
  useEffect(() => {
    if (floating) panel.current?.focus({ preventScroll: true });
  }, [floating]);
  useEffect(() => {
    if (!floating) return;
    const onKey = (event: KeyboardEvent) => {
      // Only the topmost surface closes: a dialog, sheet or menu over the console takes its own Escape.
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector(OVERLAYS)) return;
      event.preventDefault();
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [floating, close]);

  const body = known ? <Console roster={roster} activity={activity} decisionCount={decisionCount} decisions={decisions} now={now} timezone={timezone} status={status} onPick={pick} onChat={onChat} onLeave={leave} /> : null;
  const settings = linkTo("settings");
  const foot = settings ? (
    <footer className="border-t border-(--glass-line) px-4 py-2.5 max-sm:pb-[calc(0.625rem+env(safe-area-inset-bottom))]">
      <Link href={settings} onClick={leave} className={cn("inline-flex min-h-6 items-center rounded-md text-xs font-medium text-brand-300 underline-offset-4 hover:underline max-sm:min-h-11", focusRing)}>
        Agent permissions and pause are in Settings
      </Link>
    </footer>
  ) : null;
  const summary = (
    <p className="text-xs text-muted-foreground">
      {waiting ? <span className="font-medium text-warning-foreground">{waiting} to decide · </span> : null}
      {line}
    </p>
  );
  const shut = (
    <button type="button" onClick={close} aria-label="Close the team console" className={cn(row, "inline-flex size-9 shrink-0 items-center justify-center text-muted-foreground hover:text-strong max-sm:size-11")}>
      <X className="size-4" aria-hidden />
    </button>
  );

  return (
    // It sits in the corner, above any bar fixed to the bottom and any save bar stuck there, and inside the
    // phone's safe area. Below a modal it is covered like the rest of the page (globals.css, overlay layers).
    <div data-team-dock className="pointer-events-none fixed right-(--app-dock-offset) bottom-[calc(var(--app-dock-offset)+max(var(--app-bottom-bar),var(--app-dock-lift))+env(safe-area-inset-bottom))] left-(--app-dock-offset) z-floating flex flex-col items-end gap-2 print:hidden sm:left-auto">
      {floating ? (
        <motion.section
          ref={panel}
          id={id}
          tabIndex={-1}
          aria-label="Your team"
          data-dock-console
          initial={calm ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: DURATION.enter, ease: [0.2, 0, 0, 1] }}
          style={{ transformOrigin: "bottom right" }}
          className="glass-frame pointer-events-auto flex max-h-[min(38rem,calc(100dvh-var(--app-chrome-height)-var(--app-dock-size)-var(--app-dock-offset)*3-max(var(--app-bottom-bar),var(--app-dock-lift))))] w-[25rem] max-w-full flex-col overflow-hidden rounded-[1.25rem] outline-none"
        >
          <header className="flex items-center justify-between gap-3 border-b border-(--glass-line) py-2.5 pr-2.5 pl-4">
            <div className="min-w-0">
              <h2 className="font-heading text-base tracking-tight text-strong">Your team</h2>
              {summary}
            </div>
            {shut}
          </header>
          {body}
          {foot}
        </motion.section>
      ) : null}
      {phone ? (
        <Sheet open={open && known} onOpenChange={onOpenChange}>
          <SheetPopup side="bottom" id={id} finalFocus={trigger} showCloseButton={false} data-dock-console className="glass-frame max-h-[85dvh] rounded-t-[1.25rem]">
            <div className="flex items-center justify-between gap-3 border-b border-(--glass-line) py-2 pr-2 pl-4">
              <div className="min-w-0">
                <SheetTitle className="font-heading text-base leading-6 tracking-tight text-strong">Your team</SheetTitle>
                {summary}
              </div>
              {shut}
            </div>
            {body}
            {foot}
          </SheetPopup>
        </Sheet>
      ) : null}

      {news && !open ? <NewsLine news={news} now={now} timezone={timezone} onOpen={onOpen} /> : null}
      <p role="status" className="sr-only">
        {news?.lead ? `${news.lead.actor.label} ${news.lead.text}${news.more ? ` And ${news.more} more.` : ""}` : ""}
      </p>

      {/* Agent chat and the console are one capsule: the same height, one edge, one shadow. */}
      <div role="group" aria-label="Agent chat and your team" className={cn("group/dock pointer-events-auto flex h-(--app-dock-size) max-w-full items-center glass-control shadow-(--raised-shadow)", waiting > 0 && "border-warning/60")}>
        {launcher}
        <button
          ref={trigger}
          type="button"
          onClick={() => onOpenChange(!open)}
          disabled={!known}
          aria-expanded={open}
          aria-controls={floating ? id : undefined}
          aria-haspopup={phone ? "dialog" : undefined}
          data-dock-trigger
          className="inline-flex h-full min-w-0 items-center gap-2.5 rounded-full py-1 pr-3.5 pl-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-default"
        >
          {faces.length ? (
            <span aria-hidden className="flex shrink-0 -space-x-2 pl-0.5">
              {faces.map((agent, index) => (
                <AgentAvatar
                  key={agent.agent}
                  agent={agent.agent}
                  state={agent.state === "needs_you" ? "needs_you" : undefined}
                  size="sm"
                  className={cn("transition-transform duration-150 motion-reduce:transition-none pointer-fine:group-hover/dock:-translate-y-px", index > 0 && "max-[24rem]:hidden")}
                />
              ))}
            </span>
          ) : null}
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-xs font-semibold text-strong">{status === "reconnecting" ? "Reconnecting" : "Your team"}</span>
            <span className="block truncate text-2xs text-muted-foreground">{line}</span>
          </span>
          {waiting ? (
            <span data-dock-decisions className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-warning/15 px-2 text-xs font-semibold text-warning-foreground tabular-nums">
              <Hand className="size-3.5" aria-hidden />
              {waiting}
              <span className="sr-only">{waiting === 1 ? " decision needs you" : " decisions need you"}</span>
            </span>
          ) : null}
          <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none", open ? "" : "rotate-180")} aria-hidden />
        </button>
      </div>
    </div>
  );
}
