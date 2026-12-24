"use client";

/**
 * The top of an agent's own pages, the same on its home (components/app/agent-workspace) and its operations page
 * (components/app/agent-overview.tsx): its portrait, its name and department, what it is responsible for in one
 * sentence, how it stands now, and what this person may do next. Under it, three facts and no more: what is open, what
 * needs a person, and the last result. Each is the record's own (convex/overview.ts, convex/agentOutcomes.ts) and
 * opens it; one that can't be established is left out rather than shown as zero.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import type { ReactNode } from "react";

import { AgentProfilePortrait, type AgentId, STATE } from "@/components/app/agent";
import { canManage, useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { useNow } from "@/components/app/use-now";
import { CheckCircle2, CircleDashed, Hand } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { ago, until, whenLabel } from "@/lib/app/format";
import { agentById, departmentLabel, linkTo } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Agent } from "../../../convex/lib/statuses";
import type { AgentState } from "../../../convex/overview";

/** How an agent stands, in words with their icon. Colour only repeats them. */
export function AgentStateChip({ state }: { state: AgentState }) {
  const look = STATE[state];
  const Icon = look.icon ?? CircleDashed;
  return (
    <span data-agent-state={state} className={cn("inline-flex min-h-6 items-center gap-1 rounded-full px-2 text-xs font-medium whitespace-nowrap", state === "needs_you" ? "bg-warning/12 text-warning-foreground" : "bg-muted text-muted-foreground")}>
      <Icon className="size-3.5" aria-hidden />
      {look.label}
    </span>
  );
}

export function AgentProfileHeader({ agent, title, heading = "h1", lead, status, actions, children }: { agent: string; title: ReactNode; heading?: "h1" | "p"; lead?: ReactNode; status?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  const entry = agentById(agent);
  const Title = heading;
  return (
    <header data-agent-profile={agent} className="glass-hero overflow-hidden">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3 px-4 py-4 sm:px-5">
        <AgentProfilePortrait agent={agent as AgentId} />
        <div className="min-w-0 flex-[1_1_10rem]">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Title className="min-w-0 font-heading type-page break-words text-strong">{title}</Title>
            {status}
          </div>
          {entry ? <p className="text-xs font-medium text-muted-foreground">{departmentLabel(entry.department)}</p> : null}
          {lead ? <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-pretty text-foreground">{lead}</p> : null}
        </div>
        {actions ? <div className="flex max-w-full flex-wrap items-center gap-2 max-sm:w-full">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}

const cell = "flex min-h-16 min-w-0 flex-col gap-0.5 bg-card px-4 py-3 text-left sm:px-5";
const pressable = "transition-colors duration-150 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500";

function Fact({ label, icon: Icon, tone, value, detail, onOpen, href }: { label: string; icon: typeof Hand; tone?: "attention" | "done"; value: string; detail?: string | null; onOpen?: () => void; href?: string | null }) {
  const body = (
    <>
      <span className={cn("flex items-center gap-1.5 text-xs font-semibold", tone === "attention" ? "text-warning-foreground" : "text-muted-foreground")}>
        <Icon className={cn("size-3.5 shrink-0", tone === "done" && "text-success")} aria-hidden />
        {label}
      </span>
      <span className="line-clamp-2 text-sm font-medium text-strong wrap-anywhere">{value}</span>
      {detail ? <span className="text-xs text-muted-foreground wrap-anywhere">{detail}</span> : null}
    </>
  );
  if (href)
    return (
      <Link href={href} className={cn(cell, pressable)}>
        {body}
      </Link>
    );
  return onOpen ? (
    <button type="button" onClick={onOpen} className={cn(cell, pressable)}>
      {body}
    </button>
  ) : (
    <div className={cell}>{body}</div>
  );
}

/** Finished, or confirmed by a record someone else made. Nothing still being tried or waited on is a result. */
const RESULT = new Set(["completed", "verified"]);

/** What is open, what needs a person and the last result, for one agent. The queries are the ones Home and the dock read. */
export function AgentFacts({ agent }: { agent: Agent }) {
  const { companyId, timezone, role } = useCompany();
  const now = useNow();
  const open = useDetail();
  const team = useQuery(api.overview.team, { companyId });
  const decisions = useQuery(api.overview.decisions, now ? { companyId, asOf: now } : "skip");
  const outcomes = useQuery(api.agentOutcomes.recent, canManage(role) ? { companyId, agent, limit: 6 } : "skip");
  const row = team?.departments.flatMap((department) => department.agents).find((each) => each.agent === agent);
  if (!team || !decisions) return <Skeleton className="h-16 rounded-none" />;
  const mine = decisions.filter((decision) => decision.agent === agent);
  const first = mine[0];
  const due = first ? until(first.deadline, now) : null;
  const work = row?.lines.find((line) => line.status !== "needs_decision");
  const total = row ? row.counts.open + row.counts.waiting : 0;
  const result = outcomes?.find((each) => RESULT.has(each.state));
  return (
    <div data-agent-facts className={cn("grid gap-px border-t border-(--glass-line) bg-(--glass-line)", canManage(role) ? "@2xl/main:grid-cols-3" : "@2xl/main:grid-cols-2")}>
      <Fact
        label={mine.length ? `Needs you · ${mine.length}` : "Needs you"}
        icon={Hand}
        tone={mine.length ? "attention" : undefined}
        value={first?.title ?? "Nothing is waiting on you"}
        detail={first && due ? (due.late ? due.text : `Decide ${whenLabel(first.deadline, now, timezone)}`) : null}
        onOpen={mine.length === 1 ? () => open(first!.ref) : undefined}
        href={mine.length > 1 ? linkTo("approvals") : null}
      />
      {row ? (
        <Fact
          label={total ? `Open work · ${total}` : "Open work"}
          icon={CircleDashed}
          value={row.state === "paused" ? "Paused by the owner" : (work?.title ?? (total ? `${total} ${total === 1 ? "task" : "tasks"} open` : "Nothing open"))}
          detail={work && row.state !== "paused" ? (work.status === "waiting" ? "Waiting on a response" : `Next: ${work.nextAction ?? "not set"} · due ${whenLabel(work.dueAt, now, timezone)}`) : null}
          onOpen={work ? () => open({ kind: "task", id: work.taskId }) : undefined}
        />
      ) : null}
      {canManage(role) ? (
        outcomes === undefined ? (
          <Skeleton className="h-full min-h-16 rounded-none" />
        ) : (
          <Fact
            label="Latest result"
            icon={CheckCircle2}
            tone={result ? "done" : undefined}
            value={result?.summary ?? "No finished work recorded yet"}
            detail={result ? `${result.state === "verified" ? "Verified" : "Done, still being checked"} · ${ago(result.updatedAt, now, timezone)}` : null}
          />
        )
      ) : null}
    </div>
  );
}

/** The operations page's header, drawn where that page's own title goes (components/app/agent-overview.tsx). */
export function AgentOperationsHeader({ agent, title, lead, actions }: { agent: string; title: ReactNode; lead?: ReactNode; actions?: ReactNode }) {
  const { companyId } = useCompany();
  const team = useQuery(api.overview.team, { companyId });
  const state = team?.departments.flatMap((department) => department.agents).find((row) => row.agent === agent)?.state;
  return (
    <AgentProfileHeader agent={agent} title={title} lead={lead} status={state ? <AgentStateChip state={state} /> : null} actions={actions}>
      <AgentFacts agent={agent as Agent} />
    </AgentProfileHeader>
  );
}
