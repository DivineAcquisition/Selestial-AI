"use client";

/**
 * What the team prepared, after the build: the first useful thing with a direct way to open it, then everything else by
 * what the Owner has to do about it. Results show as they arrive, so one part still running or failed never hides
 * another that is ready, and nothing says "ready" over an empty list.
 */
import Link from "next/link";

import { SettingUp, TeamBloom, type SetupAgent } from "@/components/art/setup-team";
import { AgentAvatar } from "@/components/app/agent";
import { ArrowRight } from "@/components/icons";
import { Button } from "@/components/ui/button";

import { avatarOf, EvidenceRow, IssueList, RetryButton, StagePill, useStageAnnouncements, type Outcome, type Overview } from "./status-parts";

const NEEDS: Outcome["stage"][] = ["awaiting_input", "awaiting_connection", "failed", "removed", "paused", "needs_plan", "no_room", "unavailable"];

export function groupsOf(outcomes: readonly Outcome[]) {
  const rows = outcomes.filter((row) => row.chosen).sort((a, b) => Number(b.primary) - Number(a.primary));
  const open = rows.filter((row) => row.stage === "ready_for_review");
  const drafted = (row: Outcome) => row.evidence.some((item) => item.state === "draft");
  return {
    /** Everything with something to open now, the first outcome leading. */
    open,
    ready: open.filter(drafted),
    // Only decisions, and no draft: that's the Owner's to do, not something to read.
    needsYou: rows.filter((row) => NEEDS.includes(row.stage) || (row.stage === "ready_for_review" && !drafted(row))),
    // Ready with a part still waiting: the waiting part is the Owner's too, listed under its own heading.
    alsoNeeds: rows.filter((row) => row.stage === "ready_for_review" && row.issues.length > 0),
    inProgress: rows.filter((row) => row.stage === "processing" || row.stage === "queued" || row.stage === "planned"),
    settled: rows.filter((row) => row.stage === "done" || row.stage === "checked"),
    deferred: rows.filter((row) => row.stage === "deferred"),
  };
}

/** Each chosen agent as the pictures draw it: what it made, that it is working, or that it is waiting for the Owner. */
function picture(outcomes: readonly Outcome[]): SetupAgent[] {
  return outcomes
    .filter((row) => row.chosen && row.stage !== "deferred")
    .sort((a, b) => Number(b.primary) - Number(a.primary))
    .map((row) => {
      const running = row.stage === "processing" || row.stage === "queued" || row.stage === "planned";
      const made = row.evidence.find((item) => item.state === "draft" || item.state === "reviewed" || item.state === "published");
      return {
        id: row.id,
        agent: avatarOf(row),
        name: row.agentName,
        state: running ? "running" : made || row.stage === "done" || row.stage === "checked" ? "done" : "needs_you",
        words: running ? `${row.agentName} is on it` : made ? made.label : row.stage === "done" || row.stage === "checked" ? `${row.agentName} is ready` : `${row.agentName} needs you`,
      };
    });
}

/**
 * The end of setup, in one look. While agents work, the company's mark fills as each really finishes; then the team, and
 * one button: the first thing there is to open. Everything else is a press away under it.
 */
export function ResultScreen({ status, onOpen }: { status: Overview; onOpen: (href: string, key: string) => void }) {
  const groups = groupsOf(status.outcomes);
  const agents = picture(status.outcomes);
  const working = groups.inProgress.length > 0;
  const lead = groups.open[0] ?? null;
  const first = lead?.evidence.find((item) => item.state === "draft") ?? lead?.evidence.find((item) => item.state === "decision") ?? lead?.evidence[0] ?? null;
  const done = agents.filter((row) => row.state !== "running").length;
  const title = working ? "Your team is setting up." : lead ? "You’ve got a team." : status.headline;
  const line = working ? `${done} of ${agents.length} done. You can close this: we’ll let you know.` : lead && first ? `${lead.agentName} has something ready for you: ${first.label}.` : (status.summary ?? "");
  return (
    <div className="grid justify-items-center gap-7">
      {working ? (
        <div className="w-full">
          <SettingUp agents={agents} />
        </div>
      ) : lead ? (
        <TeamBloom agents={agents.map((row) => row.agent)} />
      ) : null}
      <header className="grid max-w-2xl gap-3 text-center">
        <h1 id="step-heading" tabIndex={-1} className="font-display text-[1.9rem] leading-[1.1] font-semibold tracking-[-0.03em] text-balance text-strong outline-none sm:text-[2.75rem]">
          {title}
        </h1>
        <p className="text-base text-balance text-muted-foreground sm:text-lg">{line}</p>
      </header>
      {first ? (
        <Button variant="primary" size="lg" className="min-h-12 w-full max-w-xs" onClick={() => onOpen(first.state === "decision" && first.fix ? first.fix.href : first.href, first.kind)}>
          {first.state === "decision" ? (first.fix?.label ?? "Decide") : "See it"}
          <ArrowRight aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}

function Group({ id, title, count, children }: { id: string; title: string; count: number; children: React.ReactNode }) {
  if (!count) return null;
  return (
    <section className="grid gap-2" aria-labelledby={id}>
      <h3 id={id} className="text-sm font-semibold text-strong">
        {title} <span className="font-normal text-muted-foreground tabular-nums">({count})</span>
      </h3>
      <ul className="grid gap-2">{children}</ul>
    </section>
  );
}

function Card({ outcome, children }: { outcome: Outcome; children?: React.ReactNode }) {
  return (
    <li className="grid gap-2 rounded-xl border border-border bg-card p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <AgentAvatar agent={avatarOf(outcome)} size="xs" />
        <p className="min-w-0 flex-1 basis-40 text-sm font-medium text-strong">{outcome.title}</p>
        <StagePill outcome={outcome} />
      </div>
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-strong">{outcome.agentName}.</span> {outcome.words}
      </p>
      {children}
    </li>
  );
}

export function TeamResults({ status, onOpen, onTakeUp, busy }: { status: Overview; onOpen: (href: string, key: string) => void; onTakeUp: (outcome: Outcome) => void; busy: boolean }) {
  const groups = groupsOf(status.outcomes);
  const said = useStageAnnouncements(status.outcomes);
  const lead = groups.open[0] ?? null;
  const first = lead?.evidence.find((item) => item.state === "draft") ?? lead?.evidence.find((item) => item.state === "decision") ?? lead?.evidence[0] ?? null;
  const others = groups.ready.filter((row) => row !== lead);
  const needsYou = groups.needsYou.filter((row) => row !== lead);
  return (
    <div className="grid gap-6">
      <p className="sr-only" role="status" aria-live="polite">
        {said}
      </p>
      {lead && first ? (
        <article className="grid gap-3 glass-card rounded-2xl border-brand-500/35 p-4 sm:p-5" aria-labelledby="lead-result">
          <header className="flex flex-wrap items-start gap-3">
            <AgentAvatar agent={avatarOf(lead)} size="sm" />
            <div className="min-w-0 flex-1 basis-44">
              <p className="text-xs font-medium text-muted-foreground">{lead.agentName} · open this first</p>
              <h2 id="lead-result" className="font-display text-xl font-semibold break-words text-strong">
                {first.label}
              </h2>
            </div>
            <StagePill outcome={lead} />
          </header>
          <p className="text-sm text-strong">{lead.words}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => onOpen(first.state === "decision" && first.fix ? first.fix.href : first.href, first.kind)}>
              {first.state === "decision" ? (first.fix?.label ?? "Decide") : "Open draft"}
              <ArrowRight aria-hidden />
            </Button>
          </div>
          {lead.evidence.length > 1 ? (
            <ul className="grid gap-1.5" aria-label={`Everything ${lead.agentName} prepared`}>
              {lead.evidence
                .filter((item) => item !== first)
                .map((item) => (
                  <EvidenceRow key={item.key} item={item} onOpen={onOpen} />
                ))}
            </ul>
          ) : null}
          <IssueList outcome={lead} onOpen={onOpen} />
        </article>
      ) : null}

      <Group id="group-ready" title={lead ? "Also ready for review" : "Ready for review"} count={others.length}>
        {others.map((row) => (
          <Card key={row.id} outcome={row}>
            <ul className="grid gap-1.5">
              {row.evidence.map((item) => (
                <EvidenceRow key={item.key} item={item} onOpen={onOpen} />
              ))}
            </ul>
            <IssueList outcome={row} onOpen={onOpen} />
          </Card>
        ))}
      </Group>

      <Group id="group-needs" title="Needs you" count={needsYou.length}>
        {needsYou.map((row) => (
          <Card key={row.id} outcome={row}>
            {row.evidence.length ? (
              <ul className="grid gap-1.5">
                {row.evidence.map((item) => (
                  <EvidenceRow key={item.key} item={item} onOpen={onOpen} />
                ))}
              </ul>
            ) : null}
            <IssueList outcome={row.stage === "ready_for_review" ? row : { ...row, issues: [] }} onOpen={onOpen} />
            <div className="flex flex-wrap items-center gap-2 empty:hidden">
              {row.next && row.stage !== "ready_for_review" ? (
                <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" render={<Link href={row.next.href} />} onClick={(event) => { event.preventDefault(); onOpen(row.next!.href, row.id); }}>
                  {row.next.label}
                </Button>
              ) : null}
              {row.retry && row.stage !== "ready_for_review" ? <RetryButton retry={row.retry} stage={row.stage} /> : null}
            </div>
          </Card>
        ))}
      </Group>

      <Group id="group-progress" title="In progress" count={groups.inProgress.length}>
        {groups.inProgress.map((row) => (
          <Card key={row.id} outcome={row} />
        ))}
      </Group>

      <Group id="group-settled" title="Done" count={groups.settled.length}>
        {groups.settled.map((row) => (
          <Card key={row.id} outcome={row}>
            {row.evidence.length ? (
              <ul className="grid gap-1.5">
                {row.evidence.map((item) => (
                  <EvidenceRow key={item.key} item={item} onOpen={onOpen} />
                ))}
              </ul>
            ) : null}
          </Card>
        ))}
      </Group>

      <Group id="group-deferred" title="Set aside" count={groups.deferred.length}>
        {groups.deferred.map((row) => (
          <Card key={row.id} outcome={row}>
            <Button variant="outline" size="sm" className="min-h-11 justify-self-start sm:min-h-8" loading={busy} disabled={busy} onClick={() => onTakeUp(row)}>
              Take it up again
            </Button>
          </Card>
        ))}
      </Group>
    </div>
  );
}
