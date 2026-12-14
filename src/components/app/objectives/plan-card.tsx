"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { AgentAvatar, AGENT_NAME, type AgentId } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { FormError, messageOf } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { HealthBadge, Progress } from "./parts";

/**
 * The live plan card, read from the records each time it is shown: in chat beside the reply, and on a draft's page.
 * It shows what is eligible and from where, what stays with the person, what would wait for approval and how much
 * agent work it may use. Start is offered only when nothing blocks it, and starts the revision on screen.
 */
export function ObjectivePlanCard({ objectiveId, compact = false }: { objectiveId: Id<"objectives">; compact?: boolean }) {
  const { companyId } = useCompany();
  const data = useQuery(api.objectives.plan, { companyId, objectiveId });
  const start = useMutation(api.objectives.start);
  const cancel = useMutation(api.objectives.cancel);
  const [busy, setBusy] = useState<"start" | "discard" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState(!compact);

  if (data === undefined) return <Skeleton className="h-48 rounded-2xl" />;
  const { objective, revision, result } = data;
  if (!result.ok)
    return (
      <div className="rounded-2xl border border-border bg-card p-4 text-sm">
        <p className="font-medium text-strong">{objective.title}</p>
        <p className="mt-1 text-muted-foreground">{result.why}</p>
      </div>
    );
  const card = result.card;
  const draft = objective.state === "draft";
  const run = async (kind: "start" | "discard") => {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "start") await start({ companyId, objectiveId, revision });
      else await cancel({ companyId, objectiveId, note: "Discarded before starting." });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  };

  return (
    <article aria-labelledby={`plan-${objectiveId}`} className="rounded-2xl border border-brand-500/20 bg-card p-4 shadow-xs sm:p-5">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={`plan-${objectiveId}`} className="font-heading text-base tracking-tight text-strong">
            {card.title}
          </h3>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
            <AgentAvatar agent={card.lead as AgentId} size="xs" />
            {card.deadline ? `By ${card.deadline.words}` : "No deadline"} · {AGENT_NAME[card.lead as AgentId]} leads
          </p>
        </div>
        <HealthBadge row={objective} />
      </header>

      {!draft ? <Progress className="mt-3" actual={objective.actual} target={objective.target} unit={objective.unit} /> : null}

      <p className="mt-3 text-sm text-foreground">{card.summary}</p>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What I&apos;ll do first</h4>
          <p className="mt-1 text-sm">{card.firstSteps}</p>
        </div>
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What stays with you</h4>
          <ul className="mt-1 grid gap-0.5 text-sm">
            {card.withYou.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </div>

      {card.needs.length > 0 ? (
        <ul className="mt-3 grid gap-1.5" aria-label={card.needs.every((need) => need.kind === "note") ? "Worth knowing" : "Before this can start"}>
          {card.needs.map((need) => (
            <li key={need.words} className={need.kind === "note" ? "rounded-lg bg-muted/50 px-3 py-2 text-sm" : "rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning-foreground"}>
              {need.words}
              {"href" in need && need.href ? (
                <>
                  {" "}
                  <Link href={need.href} className="font-medium underline">
                    Open
                  </Link>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <button type="button" onClick={() => setDetails((open) => !open)} aria-expanded={details} className="mt-3 text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">
        {details ? "Hide details" : "Show records, scope, approvals and usage"}
      </button>
      {details ? (
        <div className="mt-2 grid gap-3 rounded-xl bg-muted/40 p-3 text-sm">
          <dl className="grid gap-1">
            {card.facts.map((fact) => (
              <div key={fact.label} className="flex justify-between gap-3">
                <dt className="text-muted-foreground">
                  {fact.label} <span className="text-xs">({fact.source})</span>
                </dt>
                <dd className="font-medium tabular-nums">{fact.value}</dd>
              </div>
            ))}
          </dl>
          <ul className="grid gap-0.5 text-muted-foreground">
            {card.scopeWords.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {card.approvals.length ? (
            <div>
              <p className="font-medium">Waits for your approval</p>
              <ul className="mt-0.5 list-disc pl-5">
                {card.approvals.map((row) => (
                  <li key={row.action}>{row.label}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p>
              <span className="font-medium">Waits for your approval: </span>
              Nothing beyond what&apos;s listed above as yours.
            </p>
          )}
          <p>
            <span className="font-medium">Usage: </span>
            {card.usage.words}
          </p>
        </div>
      ) : null}

      <FormError message={error} />
      <footer className="mt-4 flex flex-wrap gap-2">
        {draft ? (
          <>
            <Button variant="primary" size="sm" disabled={!card.canStart || busy !== null} loading={busy === "start"} onClick={() => void run("start")}>
              Start objective
            </Button>
            <Button size="sm" render={<Link href={objective.href} />}>
              {compact ? "Review plan" : "Adjust"}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy !== null} loading={busy === "discard"} onClick={() => void run("discard")}>
              Discard
            </Button>
          </>
        ) : (
          <Button size="sm" render={<Link href={objective.href} />}>
            Open objective
          </Button>
        )}
      </footer>
      {draft ? <p className="mt-2 text-xs text-muted-foreground">Saved as a draft. Not started: nothing runs and nothing is sent until you press Start objective.</p> : null}
    </article>
  );
}
