"use client";

/**
 * "Your AI team": one row per chosen agent, live from the server's records. Before the build each row says what that agent
 * will prepare, from the Owner's own details; after it, what actually happened. A row opens to its evidence, what it
 * needs and what the agent may do next. The rows move only when a record changes.
 */
import Link from "next/link";
import { useId, useState } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { relative } from "@/components/app/activation/shared";
import { useNow } from "@/components/app/use-now";
import { ChevronDown, ShieldCheck, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { avatarOf, EvidenceRow, IssueList, RetryButton, StagePill, useStageAnnouncements, type Outcome, type Overview } from "./status-parts";

const READINESS: Record<Outcome["readiness"]["state"], string> = { ready: "Can act on its own", asks_first: "Asks you first", blocked: "Can prepare; can't send yet", off: "Switched off", paused: "Paused", no_plan: "Not on your plan" };

export function TeamRow({ outcome, planned, open, onToggle, onOpen }: { outcome: Outcome; planned?: string; open: boolean; onToggle: () => void; onOpen?: (href: string, key: string) => void }) {
  const now = useNow();
  const id = `${useId()}-${outcome.id}`;
  // Before there is anything to report, what this agent will prepare says more than the plan it needs.
  const words = planned && !outcome.evidence.length && (outcome.stage === "planned" || outcome.stage === "needs_plan") ? planned : outcome.words;
  return (
    <li className={cn("rounded-xl border bg-white", outcome.stage === "ready_for_review" ? "border-[#6838ef]/35" : outcome.stage === "failed" ? "border-destructive/30" : "border-border")}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-brand-500">
        <AgentAvatar agent={avatarOf(outcome)} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-medium text-strong">{outcome.agentName}</span>
            <StagePill outcome={outcome} />
            {outcome.primary ? <span className="text-2xs font-semibold text-[#5126c7]">First</span> : null}
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{words}</span>
        </span>
        <ChevronDown className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
      </button>
      {open ? (
        <div id={id} className="grid gap-2 border-t border-border px-3 py-2.5">
          {outcome.evidence.length ? (
            <ul className="grid gap-1.5">
              {outcome.evidence.map((item) => (
                <EvidenceRow key={item.key} item={item} onOpen={onOpen} />
              ))}
            </ul>
          ) : null}
          <IssueList outcome={outcome} onOpen={onOpen} />
          {outcome.stage === "removed" && outcome.retry ? <RetryButton retry={outcome.retry} stage="removed" /> : null}
          {!outcome.evidence.length && !outcome.issues.length && outcome.next ? (
            <Button variant="outline" size="sm" className="min-h-11 justify-self-start sm:min-h-8" render={<Link href={outcome.next.href} />}>
              {outcome.next.label}
            </Button>
          ) : null}
          {outcome.running && outcome.evidence.length ? <p className="text-xs text-muted-foreground">{outcome.running === 1 ? "One more part is" : `${outcome.running} more parts are`} still being prepared.</p> : null}
          {outcome.outdated ? <p className="text-xs text-strong">Your answers changed after this was made. Update your workspace to refresh the drafts you haven’t edited.</p> : null}
          {outcome.readiness.label && outcome.stage !== "deferred" ? (
            <p className="flex gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                <span className="font-medium text-strong">{READINESS[outcome.readiness.state]}.</span> {outcome.readiness.words}{" "}
                {outcome.readiness.next ? (
                  <Link href={outcome.readiness.next.href} className="font-medium text-[#5126c7] underline-offset-2 hover:underline">
                    {outcome.readiness.next.label}
                  </Link>
                ) : null}
              </span>
            </p>
          ) : null}
          {outcome.lastChangeAt && now ? <p className="text-2xs text-muted-foreground">Updated {relative(outcome.lastChangeAt, now)}</p> : null}
        </div>
      ) : null}
    </li>
  );
}

const teamCount = (rows: Outcome[]) => {
  const aside = rows.filter((row) => row.stage === "deferred").length;
  const on = rows.length - aside;
  return `${on === 1 ? "1 agent" : `${on} agents`}${aside ? ` · ${aside} set aside` : ""}`;
};

export function TeamPanel({ status, planned = {}, onOpen, heading = "Your AI team", announce = true, children }: { status: Overview | undefined; planned?: Partial<Record<string, string>>; onOpen?: (href: string, key: string) => void; heading?: string; /** Off where the results beside it already say each change. */ announce?: boolean; children?: React.ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const said = useStageAnnouncements(status?.outcomes);
  const rows = (status?.outcomes ?? []).filter((row) => row.chosen).sort((a, b) => Number(b.primary) - Number(a.primary));
  return (
    <section aria-label={heading} className="grid gap-3">
      <div className="flex items-center gap-2">
        <Sparkles className="size-4 text-[#6838ef]" aria-hidden />
        <h2 className="text-sm font-semibold text-strong">{heading}</h2>
        {status && rows.length ? <span className="ml-auto text-xs text-muted-foreground tabular-nums">{teamCount(rows)}</span> : null}
      </div>
      {announce ? (
        <p className="sr-only" role="status" aria-live="polite">
          {said}
        </p>
      ) : null}
      {status === undefined ? (
        // Nothing is said about the team until the server answers: an unknown state never reads as ready.
        <div className="grid gap-2" aria-busy="true" aria-label="Loading your team">
          <Skeleton className="h-14 rounded-xl" />
          <Skeleton className="h-14 rounded-xl" />
        </div>
      ) : rows.length ? (
        <ul className="grid gap-2">
          {rows.map((row) => (
            <TeamRow key={row.id} outcome={row} planned={planned[row.id]} open={open === row.id} onToggle={() => setOpen(open === row.id ? null : row.id)} onOpen={onOpen} />
          ))}
        </ul>
      ) : (
        <p className="rounded-xl bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">Choose what you’d like help with, and the agents who’ll do it appear here.</p>
      )}
      {children}
    </section>
  );
}
