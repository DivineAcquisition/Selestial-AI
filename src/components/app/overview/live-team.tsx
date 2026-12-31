"use client";

import { TeamArc, type TeamDay } from "@/components/art/night";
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
                      agent.state === "needs_you" ? "text-state-selected-ink" : "text-muted-foreground",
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

/**
 * Home's header: who it is for, whether updates are live, how many things need them, and the team on its arc
 * (art/night.tsx) with what each last did. The same shape all day, so Home looks like itself on a quiet afternoon too.
 */
export function HomeHeader({ firstName, now, timezone, connected, decisions, day, onOpen }: Pick<Props, "firstName" | "now" | "timezone" | "connected" | "decisions" | "onOpen"> & { day: TeamDay }) {
  return (
    <header className="glass-hero overflow-hidden px-4 pt-3.5 pb-3.5 @2xl/main:px-6 @4xl/main:pt-12 @4xl/main:pb-0">
      <TeamArc day={day} timezone={timezone} onOpen={onOpen} brief={!!decisions}>
        <h1 id="live-team-title" className="min-w-0 font-heading type-display break-words text-strong @max-lg/main:text-[1.625rem] @max-lg/main:leading-8">
          {greeting(now, timezone)}
          {firstName ? ", " + firstName : ""}.
        </h1>
        <p role="status" className="mt-1 flex items-start gap-2 text-sm text-muted-foreground">
          <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", connected ? "bg-success" : "bg-warning")} />
          {connected ? (day.part === "night" ? "Your team worked while you were off" : "Live updates") : "Reconnecting · Updates may be delayed"}
        </p>
        {!!decisions && (
          <a href="#decisions" className="mt-3 inline-flex min-h-control-sm w-fit items-center gap-1.5 rounded-full border border-brand-500/30 bg-card px-3.5 text-sm font-semibold text-state-selected-ink hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand-500 max-sm:min-h-11">
            {decisions} {decisions === 1 ? "thing needs" : "things need"} you <span aria-hidden>↓</span>
          </a>
        )}
      </TeamArc>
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
