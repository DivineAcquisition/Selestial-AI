"use client";

/**
 * Setup on Home, for the Owner: one headline with verified counts and one recommended step, then what is ready to review,
 * what is in the way with its fix, and what is still running, from the same server answer the setup wizard and each
 * agent's page read (convex/setupStatus.ts). It is live: work that finished while the Owner was away is simply there.
 * Hiding it keeps a small link, and opening it again rebuilds nothing.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";

import { AgentAvatar } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { ArrowRight, Sparkles, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuietly } from "@/lib/app/report-failure";

import { api } from "../../../../convex/_generated/api";
import { ClassicContinuation } from "./classic-continuation";
import { AccessLine } from "./existing";
import { groupsOf } from "./results";
import { avatarOf, EvidenceRow, IssueList, RetryButton, StagePill, useStageAnnouncements, type Overview } from "./status-parts";

/** The most rows of each kind on Home; the rest are one press away in setup. */
const SHOWN = 4;

export function SetupContinuation() {
  const quietly = useQuietly();
  const { busy, error, run, again } = useRun({ repeatable: true });
  const { companyId, role } = useCompany();
  const owner = role === "owner";
  const view = useQuery(api.setup.state, owner ? { companyId } : "skip");
  // A Recruiter-only company has its own guided setup; the full-platform one never appears beside it.
  const general = owner && view !== undefined && view.recruiter === null && !view.scope.recruiterOnly;
  const own = general && view.workspace;
  const status = useQuery(api.setupStatus.overview, own ? { companyId } : "skip");
  const purchase = useQuery(api.setup.purchase, own ? { companyId } : "skip");
  const dismiss = useMutation(api.setupProgress.dismissChecklist);
  const reopen = useMutation(api.setup.reopen);
  const opened = useMutation(api.setup.opened);
  // Which row was pressed, kept for the funnel; the press itself is the link, and it opens either way.
  // eslint-disable-next-line selestial/no-silent-failure -- nobody asked for this record, and nothing on screen depends on it
  const noteOpened = (key: string) => quietly(opened({ companyId, key }), "setup.home.opened");
  if (general && !view.workspace) return <ClassicContinuation />;
  if (!own) return null;
  const hidden = view.setup ? view.setup.checklistDismissed : view.reviewHidden;
  if (status === undefined && !hidden) return <Skeleton className="h-40 rounded-2xl" />;
  if (hidden || status === undefined) {
    return (
      <div className="grid gap-2 text-xs text-muted-foreground">
        <button type="button" disabled={busy} className="min-h-11 justify-self-start rounded font-medium text-brand-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500 sm:min-h-0" onClick={() => void run(() => reopen({ companyId }))}>
          {view.setup ? "Show setup progress" : "Review your company setup"}
        </button>
        <FormError message={error} onRetry={again} busy={busy} />
      </div>
    );
  }
  // Finished, with nothing waiting: setup steps aside on its own.
  if (status.owner.state === "complete" && !status.counts.drafts && !status.counts.decisions && !status.counts.agents.needYou && !status.counts.running) return null;
  return <SetupHomeView status={status} purchaseWords={purchase && purchase.state !== "built" && purchase.state !== "review" ? purchase.words : null} onHide={() => void run(() => dismiss({ companyId }))} onOpened={noteOpened} problem={<FormError message={error} onRetry={again} busy={busy} />} />;
}

export function SetupHomeView({ status, purchaseWords, onHide, onOpened, problem = null }: { status: Overview; purchaseWords: string | null; onHide: () => void; onOpened: (key: string) => void; /** Why it couldn't be hidden, with Retry. */ problem?: React.ReactNode }) {
  const said = useStageAnnouncements(status.outcomes);
  const none = status.owner.state === "none";
  const groups = groupsOf(status.outcomes);
  // One from each agent before a second from any, so a long list from one never hides what another needs.
  const queue = groups.open.flatMap((row, order) => row.evidence.filter((item) => item.state === "draft" || item.state === "decision").map((item, turn) => ({ row, item, turn, order }))).sort((a, b) => a.turn - b.turn || a.order - b.order);
  const blockers = [...groups.needsYou.filter((row) => row.stage !== "ready_for_review"), ...groups.alsoNeeds];
  const quiet = groups.inProgress.filter((row) => row.running > 0 || row.stage === "queued");
  const accessNeeds = status.access.action !== null;
  return (
    <section className="grid gap-4 glass-card rounded-2xl border-brand-500/35 p-4 sm:p-5" aria-labelledby="setup-continue" data-setup-home={status.owner.state}>
      <p className="sr-only" role="status" aria-live="polite">
        {said}
      </p>
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-state-selected text-brand-600" aria-hidden>
          <Sparkles className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="setup-continue" className="font-display text-lg font-semibold break-words text-strong">
            {none ? "Review your company setup" : status.headline}
          </h2>
          <p className="text-sm text-muted-foreground">{none ? (status.onRecord.length ? `On record: ${status.onRecord.flatMap((row) => row.items.map((item) => item.label.toLowerCase())).slice(0, 5).join(", ")}.` : "Nothing is on record yet.") : (purchaseWords ?? (queue.length && !status.counts.running ? "Open each one and change what you like. Nothing is published or sent until you do it." : `${status.summary}.`.replace(/\.\.$/, ".")))}</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label={none ? "Hide this" : "Hide setup progress"} onClick={onHide}>
          <X aria-hidden />
        </Button>
      </div>

      {problem}
      {none || accessNeeds ? <AccessLine access={status.access} compact /> : null}

      <div className="flex flex-wrap items-center gap-2">
        {status.next && !purchaseWords ? (
          <Button variant="primary" className="min-h-11" render={<Link href={status.next.href} />} onClick={() => onOpened("home_next")}>
            {status.next.label}
            <ArrowRight aria-hidden />
          </Button>
        ) : null}
        <Button variant={status.next && !purchaseWords ? "outline" : "primary"} className="min-h-11" render={<Link href={none ? "/app/setup" : status.owner.built ? "/app/setup?step=result" : `/app/setup?step=${status.owner.step ?? "outcome"}`} />}>
          {none ? "Review my setup" : status.owner.built ? "Open setup" : "Continue setup"}
        </Button>
      </div>

      {queue.length ? (
        <div className="grid gap-2">
          <h3 className="text-sm font-semibold text-strong">
            Ready for your review <span className="font-normal text-muted-foreground tabular-nums">({queue.length})</span>
          </h3>
          <ul className="grid gap-1.5 lg:grid-cols-2">
            {queue.slice(0, SHOWN).map(({ row, item }) => (
              <EvidenceRow key={item.key} item={item} by={row.agentName} />
            ))}
          </ul>
          {queue.length > SHOWN ? (
            <Link href="/app/setup?step=result" className="inline-flex min-h-11 items-center justify-self-start rounded text-sm font-medium text-brand-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500 sm:min-h-0">
              See all {queue.length}
            </Link>
          ) : null}
        </div>
      ) : null}

      {blockers.length ? (
        <div className="grid gap-2">
          <h3 className="text-sm font-semibold text-strong">In the way</h3>
          <ul className="grid gap-2">
            {blockers.slice(0, SHOWN).map((row) => (
              <li key={row.id} className="grid gap-2 rounded-xl border border-border px-3.5 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <AgentAvatar agent={avatarOf(row)} size="xs" />
                  <span className="min-w-0 flex-1 basis-40 font-medium text-strong">{row.agentName}</span>
                  {row.stage !== "ready_for_review" ? <StagePill outcome={row} /> : null}
                </div>
                {row.issues.length ? (
                  <IssueList outcome={row} />
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 flex-1 basis-48 text-muted-foreground">{row.words}</p>
                    {row.next ? (
                      <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" render={<Link href={row.next.href} />}>
                        {row.next.label}
                      </Button>
                    ) : null}
                    {row.retry ? <RetryButton retry={row.retry} stage={row.stage} /> : null}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {quiet.length || groups.deferred.length || groups.settled.length ? (
        <ul className="flex flex-wrap gap-2 border-t border-border pt-3" aria-label="Everything else your team is on">
          {[...quiet, ...groups.settled, ...groups.deferred].map((row) => (
            <li key={row.id} className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs text-strong">
              <AgentAvatar agent={avatarOf(row)} size="xs" />
              {row.agentName}
              <StagePill outcome={row} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
