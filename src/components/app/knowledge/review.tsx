"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { GapAnswer, UseSuggestion } from "@/components/app/knowledge/gap";
import { StateBadge, ToneBadge } from "@/components/app/knowledge/shared";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { SegmentedControl, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/app/agentic";
import { entryPath, PLAYBOOK_PATHS, REVIEW_FILTERS, sourcePath, whenTime } from "@/lib/app/knowledge";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Item = NonNullable<ReturnType<typeof useQuery<typeof api.knowledgeBase.reviews>>>[number];

/** Needs review: new entries and changes to approve, sources that went away, conflicts, unanswered questions and Playbook differences. */
export function NeedsReview() {
  const { companyId } = useCompany();
  const [status, setStatus] = useState<"open" | "closed">("open");
  const [kind, setKind] = useState<string>("");
  const items = useQuery(api.knowledgeBase.reviews, { companyId, status, kind: kind || undefined });
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SegmentedControl
          label="Show"
          hideLabel
          density="compact"
          value={status}
          onChange={setStatus}
          options={[
            { id: "open", label: "Waiting" },
            { id: "closed", label: "Decided" },
          ]}
        />
        <div className="w-full sm:w-60">
          <Select aria-label="Kind of item" value={kind} options={REVIEW_FILTERS.filter((f) => f.id).map((f) => ({ value: f.id, label: f.label }))} emptyLabel="Everything" placeholder="Everything" onValueChange={(v) => setKind(v ?? "")} />
        </div>
      </div>
      {items === undefined ? (
        <Skeleton className="h-60 rounded-2xl" />
      ) : items.length === 0 ? (
        <EmptyState caughtUp={status === "open"} title={status === "open" ? "Nothing needs review" : "Nothing decided yet"} detail={status === "open" ? "New drafts, changed sources, conflicts and questions Selestial couldn't answer show up here." : "Decisions on review items are kept here."} />
      ) : (
        <ul className="grid gap-3">
          {items.map((item) => (
            <ReviewCard key={item.id} item={item} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ReviewCard({ item }: { item: Item }) {
  const { companyId, timezone } = useCompany();
  const resolve = useMutation(api.knowledgeBase.resolveReview);
  const { busy, error, run } = useRun();
  const d = item.detail;
  const open = item.status === "open";
  const decide = (outcome: "resolved" | "dismissed", note?: string) => run(() => resolve({ companyId, reviewId: item.id as Id<"knowledgeReviews">, outcome, note }));
  return (
    <li className="grid gap-3 rounded-2xl border border-border bg-card px-4 py-3.5 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-strong">
            {item.title}
            {item.priority === "blocking" ? <ToneBadge tone="error">Stopping agent work</ToneBadge> : null}
            {!open ? <ToneBadge tone="neutral">{item.status === "resolved" ? "Resolved" : "Dismissed"}</ToneBadge> : null}
          </p>
          {item.entry ? (
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm">
              <Link href={entryPath(item.entry.id)} className="font-medium text-brand-600 hover:underline">
                {item.entry.title}
              </Link>
              <StateBadge state={item.entry.state} />
            </p>
          ) : null}
        </div>
        <span className="text-xs text-muted-foreground">{whenTime(item.updatedAt, timezone)}</span>
      </div>

      {d.kind === "policy_proposal" ? (
        <div className="grid gap-2 text-sm">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">Setting</dt>
            <dd className="text-strong">{d.label}</dd>
            <dt className="text-muted-foreground">Playbook now</dt>
            <dd className="text-strong">{d.current}</dd>
            <dt className="text-muted-foreground">The document says</dt>
            <dd className="font-semibold text-strong">{d.proposed}</dd>
            <dt className="text-muted-foreground">Affects</dt>
            <dd className="text-strong">{d.affects}</dd>
          </dl>
          <blockquote className="border-l-2 border-brand-500/40 pl-3 text-muted-foreground">&ldquo;{d.quote}&rdquo;</blockquote>
          <p className="text-xs text-muted-foreground">Company knowledge never changes a Playbook. If the document is right, change it on the Playbook page; Care uses the Playbook.</p>
        </div>
      ) : d.kind === "gap" ? (
        <div className="grid gap-1 text-sm">
          <p className="text-strong">&ldquo;{d.question}&rdquo;</p>
          <p className="text-xs text-muted-foreground">
            Asked {d.occurrences} time{d.occurrences === 1 ? "" : "s"}
            {d.agents.length ? ` by ${d.agents.join(", ")}` : ""}
            {d.affects.length ? ` · ${d.affects.map((a) => a.label).join(", ")}` : ""}
          </p>
        </div>
      ) : d.kind === "correction" ? (
        <div className="grid gap-1 text-sm">
          <p className="text-muted-foreground">
            Selestial said: <span className="text-strong">{d.original}</span>
          </p>
          <p className="text-muted-foreground">
            Corrected to: <span className="font-medium text-strong">{d.corrected}</span>
          </p>
          {d.context ? <p className="text-xs text-muted-foreground">{d.context}</p> : null}
        </div>
      ) : d.kind === "suggestion" ? (
        <div className="grid gap-1 text-sm">
          <p className="text-strong">{d.text}</p>
          <p className="text-xs text-muted-foreground">
            From {d.from}
            {d.evidence.length ? ` · ${d.evidence.map((e) => e.label).join(", ")}` : ""}
            {d.uncertainty ? ` · ${d.uncertainty}` : ""}
          </p>
        </div>
      ) : (
        <p className="text-sm text-strong">{item.line}</p>
      )}

      {item.other ? (
        <p className="text-sm">
          Other entry:{" "}
          <Link href={entryPath(item.other.id)} className="font-medium text-brand-600 hover:underline">
            {item.other.title}
          </Link>
        </p>
      ) : null}
      {item.source ? (
        <p className="text-xs text-muted-foreground">
          From{" "}
          <Link href={sourcePath(item.source.id)} className="font-medium text-brand-600 hover:underline">
            {item.source.label}
          </Link>
        </p>
      ) : null}
      {item.resolution && !open ? <p className="text-xs text-muted-foreground">{item.resolution}</p> : null}

      {open ? (
        <div className="flex flex-wrap items-center gap-2">
          {item.entry && ["proposal", "revision", "source_lost", "review_due", "correction", "suggestion"].includes(item.kind) ? (
            <Link href={entryPath(item.entry.id)} className={buttonVariants({ variant: "primary", size: "sm" })}>
              {item.kind === "source_lost" ? "Keep or archive" : item.kind === "review_due" ? "Open it" : "Review and approve"}
            </Link>
          ) : null}
          {d.kind === "policy_proposal" && PLAYBOOK_PATHS[d.target] ? (
            <Link href={PLAYBOOK_PATHS[d.target]} className={buttonVariants({ variant: "primary", size: "sm" })}>
              Open Care&apos;s Playbook
            </Link>
          ) : null}
          {d.kind === "gap" && item.can.approve ? <GapAnswer reviewId={item.id} question={d.question} /> : null}
          {d.kind === "suggestion" && !item.entry && item.can.approve ? <UseSuggestion reviewId={item.id} /> : null}
          {d.kind === "source_changed" && item.source && item.can.approve ? <GoAhead sourceId={item.source.id} needs={d.needs} credits={d.credits} /> : null}
          {item.can.resolve && d.kind === "source_changed" ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => decide("dismissed", "Not now.")}>
              Not now
            </Button>
          ) : item.can.resolve ? (
            <>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => decide("resolved", d.kind === "policy_proposal" ? "Settled on the Playbook page." : d.kind === "review_due" && !d.expired ? "Confirmed still right." : undefined)}>
                {d.kind === "policy_proposal" ? "Done" : d.kind === "review_due" && !d.expired ? "Still right" : "Resolved"}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => decide("dismissed")}>
                Dismiss
              </Button>
            </>
          ) : null}
          <FormError message={error} />
        </div>
      ) : null}
    </li>
  );
}

/**
 * The go-ahead for paid work on a changed source: reading or transcribing it, or drafting its changes with Selestial.
 * Nothing is charged until this is pressed, and nothing is charged if the work fails.
 */
function GoAhead({ sourceId, needs, credits }: { sourceId: string; needs: "reading" | "drafting" | "transcribing"; credits: number }) {
  const { companyId } = useCompany();
  const confirmReading = useMutation(api.knowledgeSources.confirmReading);
  const draft = useMutation(api.knowledgeSources.draft);
  const { busy, error, run, setError } = useRun();
  const cost = `${credits} credit${credits === 1 ? "" : "s"}`;
  const charged = (work: () => Promise<{ ok: boolean; message?: string }>) =>
    run(async () => {
      const done = await work();
      if (!done.ok) setError(done.message ?? "That didn't go through. Nothing was charged.");
    });
  return (
    <>
      {needs === "drafting" ? (
        <>
          <Button size="sm" disabled={busy} onClick={() => void charged(() => draft({ companyId, sourceId, how: "selestial" }))}>
            Draft the changes · {cost}
          </Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void charged(() => draft({ companyId, sourceId, how: "plain" }))}>
            Split by headings · free
          </Button>
        </>
      ) : (
        <Button size="sm" disabled={busy} onClick={() => void charged(() => confirmReading({ companyId, sourceId }))}>
          {needs === "transcribing" ? "Transcribe it" : "Read it"} · {cost}
        </Button>
      )}
      <FormError message={error} />
    </>
  );
}
