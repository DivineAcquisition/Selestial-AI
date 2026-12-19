"use client";

import Link from "next/link";
import { useState } from "react";

import { AgentAvatar, STATE } from "@/components/app/agent";
import { type AgentAccess, isLocked, LockMark, useUpgrade } from "@/components/app/billing/entitlements";
import { ActivityFeed } from "@/components/app/overview/activity-feed";
import { presenceLine, type TeamAgent, type TeamDepartment } from "@/components/app/overview/team-at-work";
import { ChevronDown, Users, X } from "@/components/icons";
import { BorderBeam } from "@/components/ui/border-beam";
import { linkTo } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

import type { Described, EventRef } from "../../../convex/lib/eventWords";

/** One line for the whole team: what is moving, what is waiting, what is with you. */
export function teamLine(agents: TeamAgent[]): string {
  const built = agents.filter((agent) => agent.state !== "not_built");
  if (built.length === 0) return "No agent is working yet";
  if (built.every((agent) => agent.state === "paused")) return "Your team is paused";
  const total = (key: "open" | "waiting" | "needsDecision") => built.reduce((sum, agent) => sum + agent.counts[key], 0);
  const parts = [total("needsDecision") ? `${total("needsDecision")} with you` : "", total("open") ? `${total("open")} in progress` : "", total("waiting") ? `${total("waiting")} waiting` : ""].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "Nothing open right now";
}

/**
 * The team console. It stays on every page: closed, it shows who is working and whether anything is
 * with you; open, it shows what each agent is doing right now and the last things the team did.
 */
export function AgentDock({ departments, access, activity, now, timezone, onOpen, launcher, onChat, onTalk }: { departments: TeamDepartment[]; access?: AgentAccess[]; activity?: Described[]; now: number; timezone: string; onOpen: (ref: EventRef) => void; launcher?: React.ReactNode; onChat?: (agent: string) => void; onTalk?: () => void }) {
  const [open, setOpen] = useState(false);
  const upgrade = useUpgrade();
  // An agent outside the plan is never shown as working: it sits apart, locked, and opens the upgrade.
  const lockOf = (agent: string) => access?.find((row) => row.agent === agent && isLocked(row)) ?? null;
  const everyone = departments.flatMap((department) => department.agents);
  const locked = everyone.flatMap((agent) => {
    const row = lockOf(agent.agent);
    return row && agent.state !== "not_built" ? [{ agent, row }] : [];
  });
  const agents = everyone.filter((agent) => !lockOf(agent.agent));
  const built = agents.filter((agent) => agent.state !== "not_built");
  const later = agents.filter((agent) => agent.state === "not_built");
  const needsYou = built.some((agent) => agent.state === "needs_you");
  const working = built.some((agent) => agent.state === "working");
  const pick = (ref: EventRef) => {
    setOpen(false);
    onOpen(ref);
  };

  return (
    // It sits in the corner, above any bar fixed to the bottom and any save bar stuck there, and inside the
    // phone's safe area. Below a modal it is covered like the rest of the page (globals.css, overlay layers).
    // On a phone it is one small round button in the corner (not a bar across the page), and it holds both ways in:
    // the team and agent chat. Beside an open chat panel on a wide screen it moves left of the panel.
    <div data-agent-dock className="pointer-events-none fixed right-(--app-dock-offset) bottom-[calc(var(--app-dock-offset)+max(var(--app-bottom-bar),var(--app-dock-lift))+env(safe-area-inset-bottom))] left-(--app-dock-offset) z-floating flex flex-col items-end gap-2 sm:left-auto xl:right-[calc(var(--app-panel-width)+var(--app-dock-offset))]">
      {open ? (
        <section aria-label="Your team" className="live-enter pointer-events-auto flex max-h-[min(34rem,calc(100dvh-var(--app-chrome-height)-var(--app-dock-size)-var(--app-dock-offset)*3-max(var(--app-bottom-bar),var(--app-dock-lift))))] w-full flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-[0_24px_60px_-20px_rgba(81,38,199,0.35)] sm:w-[23rem]">
          <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div>
              <h2 className="font-heading text-base tracking-tight text-strong">Your team</h2>
              <p className="text-xs text-muted-foreground">{teamLine(agents)}</p>
            </div>
            {onTalk ? (
              <button type="button" onClick={() => (setOpen(false), onTalk())} className="ml-auto inline-flex min-h-11 items-center gap-1 rounded-full border border-brand-500/40 px-3 text-xs font-medium text-brand-300 hover:bg-brand-500/10 focus-visible:outline-2 focus-visible:outline-brand-500 sm:hidden">
                Talk to your agents
              </button>
            ) : null}
            <button type="button" onClick={() => setOpen(false)} aria-label="Close the team console" className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
              <X className="size-4" aria-hidden />
            </button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <ul className="grid gap-1 p-2">
              {built.map((agent) => {
                const first = agent.lines[0];
                const body = (
                  <>
                    <AgentAvatar agent={agent.agent} state={agent.state} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-1.5 text-sm">
                        <span className="font-medium text-strong">{agent.name}</span>
                        <span className={cn("text-xs", agent.state === "needs_you" ? "font-medium text-warning-foreground" : "text-muted-foreground")}>{STATE[agent.state].label}</span>
                      </span>
                      <span className={cn("block text-xs leading-relaxed text-muted-foreground", agent.state === "working" && "live-shimmer-text")}>{presenceLine(agent, now, timezone)}</span>
                    </span>
                  </>
                );
                return (
                  <li key={agent.agent} className="group/row relative">
                    {onChat && agent.state !== "paused" ? (
                      <button type="button" onClick={() => (setOpen(false), onChat(agent.agent))} aria-label={`Chat with ${agent.name}`} className="absolute top-2 right-2 z-10 inline-flex h-7 items-center gap-1 rounded-full border border-brand-500/40 bg-card px-2.5 text-2xs font-medium text-brand-300 opacity-0 transition-opacity group-hover/row:opacity-100 hover:bg-brand-500/10 focus-visible:opacity-100 [@media(hover:none)]:h-9 [@media(hover:none)]:opacity-100">
                        Chat
                      </button>
                    ) : null}
                    {first ? (
                      <button type="button" onClick={() => pick({ kind: "task", id: first.taskId })} className="flex w-full items-start gap-3 rounded-xl px-2 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500">
                        {body}
                      </button>
                    ) : (
                      <div className="flex items-start gap-3 px-2 py-2">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
            {locked.length > 0 ? (
              <div className="border-t border-border px-2 py-2">
                <p className="px-2 pb-1 text-xs font-semibold text-muted-foreground">Expand your AI team</p>
                <ul className="grid gap-0.5">
                  {locked.map(({ agent, row }) => (
                    <li key={agent.agent}>
                      <button type="button" onClick={() => upgrade(row)} className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left opacity-70 hover:bg-muted hover:opacity-100 focus-visible:outline-2 focus-visible:outline-brand-500">
                        <span className="grayscale">
                          <AgentAvatar agent={agent.agent} state="not_built" size="sm" />
                        </span>
                        <span className="min-w-0 flex-1 text-sm font-medium text-strong">{agent.name}</span>
                        <LockMark access={row} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {later.length > 0 ? (
              <p className="flex flex-wrap items-center gap-1.5 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
                {later.map((agent) => (
                  <AgentAvatar key={agent.agent} agent={agent.agent} state="not_built" size="xs" />
                ))}
                {later.map((agent) => agent.name).join(", ")}: not built yet
              </p>
            ) : null}
            <div className="border-t border-border px-4 py-3">
              <p className="text-xs font-semibold text-muted-foreground">Latest</p>
              <div className="mt-1">{activity ? <ActivityFeed events={activity.slice(0, 6)} now={now} timezone={timezone} onOpen={pick} empty="Nothing has happened yet." /> : null}</div>
            </div>
          </div>
          <footer className="border-t border-border px-4 py-2.5">
            <Link href={linkTo("settings") ?? "/app"} onClick={() => setOpen(false)} className="text-xs font-medium text-brand-300 underline-offset-4 hover:underline">
              Agent permissions and pause are in Settings
            </Link>
          </footer>
        </section>
      ) : null}

      <div className="flex max-w-full items-center gap-2">
      {launcher ? <span className={cn("contents", onTalk && "max-sm:hidden")}>{launcher}</span> : null}
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-label={`Your team: ${teamLine(agents)}`}
        className={cn(
          "pointer-events-auto relative inline-flex h-(--app-dock-size) max-w-full items-center gap-2.5 overflow-hidden rounded-full border bg-card py-1.5 pr-3.5 pl-4 text-sm shadow-[0_12px_32px_-12px_rgba(81,38,199,0.45)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500",
          onTalk && "max-sm:w-(--app-dock-size) max-sm:justify-center max-sm:px-0",
          needsYou ? "border-warning/60" : "border-brand-500/40",
        )}
      >
        {needsYou || working ? <BorderBeam size={50} duration={needsYou ? 6 : 4} colorFrom={needsYou ? "#f0b45c" : "#6838ef"} colorTo="#b39eff" borderWidth={2} /> : null}
        {onTalk ? (
          <span aria-hidden className="relative sm:hidden">
            <Users className="size-5 text-brand-300" />
            {needsYou ? <span className="absolute -top-0.5 -right-1 size-2.5 rounded-full border-2 border-card bg-warning" /> : null}
          </span>
        ) : null}
        <span className={cn("min-w-0 text-left leading-tight", onTalk && "max-sm:hidden")}>
          <span className="block text-xs font-semibold text-strong">Your team</span>
          <span className={cn("block truncate text-2xs", needsYou ? "font-medium text-warning-foreground" : "text-muted-foreground")}>{teamLine(agents)}</span>
        </span>
        <ChevronDown className={cn("size-3.5 text-muted-foreground transition-transform", open ? "" : "rotate-180", onTalk && "max-sm:hidden")} aria-hidden />
      </button>
      </div>
    </div>
  );
}
