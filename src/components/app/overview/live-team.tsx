"use client";

import { NightArc, type nightEvents } from "@/components/art/night";
import { AgentAvatar, STATE } from "@/components/app/agent";
import { ChevronRight } from "@/components/icons";
import { useHighlights } from "@/components/motion/changes";
import { LiveStatus } from "@/components/motion/live";
import { Skeleton } from "@/components/ui/skeleton";
import { greeting } from "@/lib/app/format";
import { cn } from "@/lib/utils";
import type { Described, EventRef } from "../../../../convex/lib/eventWords";
import { ActivityFeed } from "./activity-feed";
import { workLine, type TeamAgent } from "./team-at-work";

type Props = {
  firstName: string | null;
  now: number;
  timezone: string;
  connected: boolean;
  agents?: TeamAgent[];
  events?: Described[];
  decisions?: number;
  onOpen: (ref: EventRef) => void;
};

// An open task is not proof that an agent is executing a tool right now.
function TaskList({ agents, now, timezone, onOpen }: Pick<Props, "agents" | "now" | "timezone" | "onOpen">) {
  const visible = agents?.filter((agent) => agent.state !== "clear" && agent.state !== "not_built") ?? [];
  // A paused agent should never displace open work from the preview.
  const rows = visible.sort((a, b) => Number(a.state === "paused") - Number(b.state === "paused")).slice(0, 3);
  const key = (agent: TeamAgent) => [agent.agent, agent.state, agent.lines[0]?.taskId, agent.lines[0]?.status].join("/");
  const list = useHighlights(new Map(rows.map((agent) => [agent.agent, key(agent)])));
  if (!agents) return <Skeleton className="h-32 rounded-xl" />;
  if (!rows.length) return <p className="py-4 text-sm text-muted-foreground">No open agent tasks right now.</p>;
  return (
    <ol ref={list} className="-mx-2 grid gap-0.5">
      {rows.map((agent) => {
        const task = agent.state === "paused" ? undefined : agent.lines[0];
        const body = (
          <>
            <AgentAvatar agent={agent.agent} size="sm" state={agent.state === "working" ? undefined : agent.state} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 text-sm font-semibold text-strong">
                {agent.name}
                <LiveStatus value={agent.state}>
                  <span
                    className={cn(
                      "text-2xs font-medium",
                      agent.state === "needs_you" ? "text-warning-foreground" : "text-muted-foreground",
                    )}
                  >
                    {agent.state === "working" ? "Open task" : STATE[agent.state].label}
                  </span>
                </LiveStatus>
              </span>
              {task && (
                <>
                  <span className="line-clamp-2 text-sm text-foreground wrap-anywhere">{task.title}</span>
                  <span className="block text-xs text-muted-foreground wrap-anywhere">{workLine(task, now, timezone)}</span>
                </>
              )}
            </span>
          </>
        );
        const layout = "flex w-full min-w-0 items-start gap-2.5 rounded-lg px-2 py-2 text-left";
        return (
          <li key={agent.agent} data-highlight={key(agent)} className="min-w-0 rounded-xl">
            {task ? (
              <button
                type="button"
                className={cn(layout, "hover:bg-overlay/[0.04] focus-visible:outline-2 focus-visible:outline-brand-500")}
                onClick={() => onOpen({ kind: "task", id: task.taskId })}
              >
                {body}
                <ChevronRight aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              </button>
            ) : (
              <div className={layout}>{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Two spheres of glass, lit like the agents' portraits (violet-glass.css .glass-sphere): a large one, and one beside it. */
function Spheres({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none relative shrink-0 select-none print:hidden forced-colors:hidden", className)}>
      <span className="glass-sphere top-0 left-0 aspect-square h-full" />
      <span data-sphere="second" className="glass-sphere right-0 bottom-0 aspect-square h-3/5" />
    </div>
  );
}

/**
 * Home's header: who it is for, whether updates are live, and (while the decisions are not beside the activity)
 * a jump to them. Compact on purpose: the work starts right under it.
 *
 * Its surface is the workspace's one feature panel (glass-hero), with the pair of glass spheres that stands for a
 * person and their team in a column of its own, so the words wrap beside it and never under it. It is decoration
 * (aria-hidden, never in a pointer's way), shrinks before the words wrap, and steps aside below 17rem of page.
 */
export function HomeHeader({ firstName, now, timezone, connected, decisions, night = [], onOpen }: Pick<Props, "firstName" | "now" | "timezone" | "connected" | "decisions" | "onOpen"> & { night?: ReturnType<typeof nightEvents> }) {
  // The morning after a night the agents worked: the same greeting, inside what they did (art/night.tsx).
  if (night.length)
    return (
      <header className="glass-hero overflow-hidden px-4 pt-3.5 pb-3.5 @2xl/main:px-6 @4xl/main:pt-12 @4xl/main:pb-0">
        <NightArc events={night} timezone={timezone} onOpen={onOpen}>
          <h1 id="live-team-title" className="min-w-0 font-heading type-display break-words text-strong @max-lg/main:text-[1.625rem] @max-lg/main:leading-8">
            {greeting(now, timezone)}
            {firstName ? ", " + firstName : ""}.
          </h1>
          <p role="status" className="mt-1 flex items-start gap-2 text-sm text-muted-foreground">
            <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", connected ? "bg-success" : "bg-warning")} />
            {connected ? "Your team worked while you were off" : "Reconnecting · Updates may be delayed"}
          </p>
          {!!decisions && (
            <a href="#decisions" className="mt-3 inline-flex min-h-control-sm w-fit items-center gap-1.5 rounded-full border border-warning/25 bg-warning/12 px-3.5 text-sm font-semibold text-warning-foreground hover:bg-warning/20 focus-visible:outline-2 focus-visible:outline-brand-500 max-sm:min-h-11">
              {decisions} {decisions === 1 ? "thing needs" : "things need"} you <span aria-hidden>↓</span>
            </a>
          )}
        </NightArc>
      </header>
    );
  return (
    <header className="glass-hero grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-4 py-3.5 @2xl/main:gap-x-8 @2xl/main:py-4 @2xl/main:pr-8 @2xl/main:pl-6">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
      <div className="min-w-0">
        <h1 id="live-team-title" className="min-w-0 font-heading type-display break-words text-strong @max-lg/main:text-[1.625rem] @max-lg/main:leading-8">
          {greeting(now, timezone)}
          {firstName ? ", " + firstName : ""}.
        </h1>
        <p role="status" className="mt-1 flex items-start gap-2 text-sm text-muted-foreground">
          <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", connected ? "bg-success" : "bg-warning")} />
          {connected ? "Live updates" : "Reconnecting · Updates may be delayed"}
        </p>
      </div>
      {!!decisions && (
        // Beside the activity on a wide page the decisions are already in view; on a narrower one this jumps to them.
        <a href="#decisions" className="inline-flex min-h-control-sm items-center gap-1.5 rounded-full max-sm:min-h-11 border border-warning/25 bg-warning/12 px-3.5 text-sm font-semibold text-warning-foreground hover:bg-warning/20 focus-visible:outline-2 focus-visible:outline-brand-500 @5xl/main:hidden">
          Review {decisions} {decisions === 1 ? "decision" : "decisions"} <span aria-hidden>↓</span>
        </a>
      )}
      </div>
      <Spheres className="hidden h-12 w-16 @[17rem]/main:block @2xl/main:-my-1 @2xl/main:h-24 @2xl/main:w-36" />
    </header>
  );
}

/**
 * The leading column of Home: the agents' open tasks, then the latest things they did, each a row that names who,
 * what, which record and when, and opens the record. Nothing here is simulated: an open task is labelled open, not
 * "running", and the updates are the company's own events.
 */
export function AgentActivity(props: Pick<Props, "agents" | "events" | "now" | "timezone" | "onOpen">) {
  const { now, timezone, events, onOpen } = props;
  const recent = events?.filter((event) => event.actor.agent && event.described).slice(0, 5);
  const link = "inline-flex min-h-8 items-center gap-1 rounded-md text-sm font-medium text-brand-300 hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-500";
  return (
    <section aria-labelledby="agent-activity-title" className="min-w-0">
      {/* The same heading line as "Needs you" beside it, so both columns start together. */}
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 id="agent-activity-title" className="font-heading text-lg text-strong">Agent activity</h2>
        <a className={link} href="#team">
          View team <span aria-hidden>↓</span>
        </a>
      </div>
      <div className="rounded-2xl border border-(--panel-border) bg-card shadow-(--panel-shadow)">
      <div className="grid gap-1 px-4 pt-3.5 sm:px-5">
        <h3 className="text-xs font-semibold text-muted-foreground">Open tasks</h3>
        <TaskList {...props} />
      </div>
      {/* A short preview while the decisions follow below; the full five beside them on a wide page. */}
      <div className="mt-2 grid gap-1 border-t border-border px-4 pt-3 pb-2 sm:px-5 @max-5xl/main:[&_ol>li:nth-child(n+4)]:hidden">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-muted-foreground">Latest agent updates</h3>
          <a className={link} href="#activity">
            All activity <span aria-hidden>↓</span>
          </a>
        </div>
        {recent === undefined ? (
          <Skeleton className="h-32 rounded-xl" />
        ) : recent.length ? (
          <ActivityFeed events={recent} now={now} timezone={timezone} onOpen={onOpen} />
        ) : (
          <p className="py-4 text-sm text-muted-foreground">No agent updates in recent activity.</p>
        )}
      </div>
      </div>
    </section>
  );
}
