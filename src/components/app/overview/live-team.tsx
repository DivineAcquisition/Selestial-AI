"use client";

import { AgentAvatar, STATE } from "@/components/app/agent";
import { ChevronRight } from "@/components/icons";
import { useHighlights } from "@/components/motion/changes";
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
  if (!rows.length) return <p className="py-5 text-sm text-muted-foreground">No open agent tasks right now.</p>;
  return (
    <ol ref={list} className="mt-2 grid gap-1">
      {rows.map((agent) => {
        const task = agent.state === "paused" ? undefined : agent.lines[0];
        const body = (
          <>
            <AgentAvatar agent={agent.agent} size="md" state={agent.state === "working" ? undefined : agent.state} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 text-sm font-semibold text-strong">
                {agent.name}
                <span
                  className={cn(
                    "text-xs font-medium",
                    agent.state === "needs_you" ? "text-warning-foreground" : "text-muted-foreground",
                  )}
                >
                  {agent.state === "working" ? "Open task" : STATE[agent.state].label}
                </span>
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
        const layout = "flex w-full min-w-0 items-center gap-3 rounded-xl px-2 py-2.5 text-left";
        return (
          <li key={agent.agent} data-highlight={key(agent)} className="min-w-0 rounded-xl">
            {task ? (
              <button
                type="button"
                className={cn(layout, "hover:bg-brand-500/5 focus-visible:outline-2 focus-visible:outline-brand-500")}
                onClick={() => onOpen({ kind: "task", id: task.taskId })}
              >
                {body}
                <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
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

export function LiveTeam(props: Props) {
  const { firstName, now, timezone, connected, decisions, events, onOpen } = props;
  const recent = events?.filter((event) => event.actor.agent && event.described).slice(0, 3);
  const jump =
    "inline-flex min-h-9 items-center gap-1 rounded-lg text-xs font-medium hover:underline focus-visible:outline-2 focus-visible:outline-brand-500";
  const link = cn(jump, "text-brand-300 dark:text-brand-200");
  return (
    <section
      aria-labelledby="live-team-title"
      className="min-w-0 rounded-2xl border border-brand-500/20 bg-card bg-linear-to-br from-brand-500/8 via-transparent to-transparent p-4 sm:p-5"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 id="live-team-title" className="min-w-0 font-heading text-2xl tracking-tight break-words text-strong">
          {greeting(now, timezone)}
          {firstName ? ", " + firstName : ""}.
        </h1>
        <div className="flex flex-wrap items-center gap-3">
          <span role="status" className="inline-flex items-center gap-2 text-xs text-muted-foreground">
            <span aria-hidden className={cn("size-2 rounded-full", connected ? "bg-success" : "bg-warning")} />
            {connected ? "Live updates" : "Reconnecting · Updates may be delayed"}
          </span>
          {!!decisions && (
            <a href="#decisions" className={cn(jump, "bg-warning/10 px-3 font-semibold text-warning-foreground")}>
              Review {decisions} {decisions === 1 ? "decision" : "decisions"} ↓
            </a>
          )}
        </div>
      </header>
      <div className="mt-3 grid gap-3 @3xl/main:grid-cols-2">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-strong">Agent activity</h2>
            <a className={link} href="#team">
              View team ↓
            </a>
          </div>
          <TaskList {...props} />
        </div>
        <div className="min-w-0 border-t border-border pt-2 @3xl/main:border-t-0 @3xl/main:border-l @3xl/main:pt-0 @3xl/main:pl-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-strong">Latest agent updates</h2>
            <a className={link} href="#activity">
              Activity log ↓
            </a>
          </div>
          {recent === undefined ? (
            <Skeleton className="h-32 rounded-xl" />
          ) : recent.length ? (
            <ActivityFeed events={recent} now={now} timezone={timezone} onOpen={onOpen} />
          ) : (
            <p className="py-5 text-sm text-muted-foreground">No agent updates in recent activity.</p>
          )}
        </div>
      </div>
    </section>
  );
}
