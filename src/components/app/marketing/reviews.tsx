"use client";

/**
 * A campaign's weekly reviews: the verdict, the evidence it rests on (each line labelled), what Marketing
 * recommends, and the question it suggests asking another agent. A review is a recommendation: Marketing changes
 * nothing in an ad account, and a person decides whether to send a suggested question.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Check, Hand, RotateCcw } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { BasisTag, dollars, type CampaignDetail } from "./shared";

type Review = CampaignDetail["reviews"][number];

export const VERDICT_LABEL: Record<string, string> = { too_early: "Too early to tell", no_data: "Nothing to judge", keep: "Worth keeping", improve: "Needs improving", stop: "Worth stopping" };
const VERDICT_TONE: Record<string, string> = { keep: "border-success/40 bg-success/10 text-success-foreground", improve: "border-warning/40 bg-warning/10 text-warning-foreground", stop: "border-destructive/40 bg-destructive/10 text-destructive-foreground", no_data: "border-border bg-muted text-muted-foreground", too_early: "border-border bg-muted text-muted-foreground" };
const STATE_WORDS: Record<string, string> = { acknowledged: "You read it", dismissed: "Set aside" };

export function CampaignReviews({ reviews, campaignId, canEdit, canReview }: { reviews: readonly Review[]; campaignId: Id<"marketingCampaigns">; canEdit: boolean; canReview: boolean }) {
  const { companyId } = useCompany();
  const reviewNow = useMutation(api.marketingReviews.reviewNow);
  const { busy, error, run } = useRun();
  const [said, setSaid] = useState<string | null>(null);
  return (
    <section aria-labelledby="reviews" className="grid gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="reviews" className="text-sm font-semibold text-strong">
            Weekly reviews
          </h3>
          <p className="text-xs text-muted-foreground">Every Monday, from what the platform reported and what your records show. A recommendation only: Marketing changes nothing in your ad accounts.</p>
        </div>
        {canReview ? (
          <Button
            size="sm"
            variant="outline"
            loading={busy}
            onClick={() =>
              void run(async () => {
                setSaid(null);
                const out = await reviewNow({ companyId, campaignId });
                setSaid(out.id ? `Reviewed: ${VERDICT_LABEL[out.verdict] ?? out.verdict}.` : out.recommendation);
              })
            }
          >
            <RotateCcw className="size-4" aria-hidden /> Review now
          </Button>
        ) : null}
      </div>
      {said ? (
        <p role="status" className="text-xs text-muted-foreground">
          {said}
        </p>
      ) : null}
      <FormError message={error} />
      {reviews.length ? (
        <ul className="grid gap-3">
          {reviews.map((r) => (
            <ReviewCard key={r.id} review={r} canEdit={canEdit} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No review yet. The first comes once the campaign has run a week with results to judge.</p>
      )}
    </section>
  );
}

function ReviewCard({ review: r, canEdit }: { review: Review; canEdit: boolean }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.marketingReviews.decideReview);
  const handOff = useMutation(api.marketingReviews.handOffFromReview);
  const { busy, error, run } = useRun();
  const m = r.metrics;
  return (
    <li className="grid gap-2.5 rounded-xl border border-border p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-strong">Week of {r.week}</span>
        <span className={cn("rounded-full border px-2 py-0.5 text-xs font-medium", VERDICT_TONE[r.verdict] ?? VERDICT_TONE.no_data)}>{VERDICT_LABEL[r.verdict] ?? r.verdict}</span>
        {r.state !== "open" ? <span className="text-xs text-muted-foreground">{STATE_WORDS[r.state]}</span> : null}
      </div>
      <p className="text-sm text-strong">{r.recommendation}</p>
      {r.findings.length ? (
        <ul className="grid gap-1.5">
          {r.findings.map((f) => (
            <li key={f.statement} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-foreground">
              <span>{f.statement}</span>
              <BasisTag basis={f.basis} />
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Reported: {dollars(m.spendCents)} spent, {m.clicks.toLocaleString("en-US")} clicks, {m.platformLeads} platform leads. Matched: {m.inquiries} inquiries, {m.qualified} qualified, {m.booked} booked, {m.completed} completed.
      </p>
      {r.suggestedHandoff ? (
        <div className="grid gap-2 rounded-lg border border-brand-500/30 bg-brand-500/[0.05] p-3">
          <p className="text-sm text-strong">
            <span className="font-medium">A question for {r.suggestedHandoff.toName}: </span>
            {r.suggestedHandoff.request}
          </p>
          {r.handoffSent ? (
            <p className="flex items-center gap-1.5 text-xs text-success-foreground">
              <Check className="size-3.5" aria-hidden /> Sent to {r.suggestedHandoff.toName}. Their answer shows under “Asked of other agents”.
            </p>
          ) : canEdit ? (
            <Button size="sm" variant="outline" className="justify-self-start" loading={busy} onClick={() => void run(() => handOff({ companyId, reviewId: r.id }))}>
              <Hand className="size-4" aria-hidden /> Ask {r.suggestedHandoff.toName}
            </Button>
          ) : null}
        </div>
      ) : null}
      {canEdit && r.state === "open" ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => decide({ companyId, reviewId: r.id, decision: "acknowledged" }))}>
            I&apos;ve read it
          </Button>
          <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => decide({ companyId, reviewId: r.id, decision: "dismissed" }))}>
            Set aside
          </Button>
        </div>
      ) : null}
      <FormError message={error} />
    </li>
  );
}
