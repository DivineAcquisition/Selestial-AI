"use client";

/**
 * The plan step: which plan covers everything the Owner chose, and why, beside the others that would leave something out.
 * Every amount comes from the server (setup.planReview); the exact charge, with tax and any proration, is billing's own
 * answer in the purchase itself, before anything is confirmed. A cheaper plan never drops an outcome quietly: choosing
 * it says which ones are set aside, and does that only when the Owner presses it.
 */
import { Check, ShieldCheck, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import type { FunctionReturnType } from "convex/server";
import type { api } from "../../../../convex/_generated/api";
import { OUTCOMES } from "../../../../convex/lib/setup/outcomes";
import { AGENT_NAMES } from "../../../../convex/lib/texting/businessState";

export type Review = NonNullable<FunctionReturnType<typeof api.setup.planReview>>;
export type PlanOption = Review["options"][number];

const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents % 100 ? 2 : 0 });
const names = (ids: readonly (keyof typeof OUTCOMES)[]) => {
  const list = ids.map((id) => AGENT_NAMES[OUTCOMES[id].agent as keyof typeof AGENT_NAMES]);
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
};

function priceWords(option: PlanOption): string {
  if (option.discountMonths) return `${money(option.firstMonthlyCents)} a month for ${option.discountMonths} months, then ${money(option.monthlyCents)}`;
  return `${money(option.monthlyCents)} a month`;
}
function todayWords(option: PlanOption, upgrading: boolean): string {
  if (upgrading) return "Prorated for the days left this month. Billing shows the exact amount before you confirm.";
  if (option.trialDays) return `Nothing due today: free for ${option.trialDays} days, then ${money(option.firstMonthlyCents)}.`;
  return `${money(option.dueTodayCents ?? option.firstMonthlyCents)} due today, plus any sales tax.`;
}

export function PlanReview({ review, busy, onChoose, children }: { review: Review | null | undefined; busy: boolean; onChoose: (option: PlanOption) => void; children?: React.ReactNode }) {
  if (review === undefined) return <Skeleton className="h-56 rounded-2xl" />;
  if (!review || !review.needsPlan) return null;
  return (
    <section className="grid gap-3" aria-labelledby="plan-step">
      <div>
        <h2 id="plan-step" className="text-base font-semibold text-strong">
          {review.upgrading ? "Upgrade to cover everything" : "The plan for what you chose"}
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{review.words}</p>
      </div>
      {!review.billingReady ? <p className="rounded-xl bg-muted/50 px-3 py-2.5 text-sm text-strong">Plans can’t be bought right now. Your answers and preview are saved.</p> : null}
      <ul className="grid gap-3 sm:grid-cols-2">
        {[...review.options].sort((a, b) => Number(b.recommended) - Number(a.recommended)).map((option) => (
          <li key={option.plan} className={cn("grid content-start gap-2.5 rounded-2xl border bg-card p-4", option.recommended ? "border-brand-500" : "border-border")}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-lg font-semibold text-strong">{option.name}</h3>
              {option.recommended ? <span className="rounded-full bg-state-selected px-2.5 py-0.5 text-xs font-semibold text-brand-700">Covers everything</span> : null}
            </div>
            <p className="text-sm font-medium text-strong">{priceWords(option)}</p>
            <ul className="grid gap-1 text-sm">
              {option.covers.map((id) => (
                <li key={id} className="flex gap-2 text-strong">
                  <Check className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-hidden />
                  {OUTCOMES[id].title}
                </li>
              ))}
              {option.leavesOut.map((id) => (
                <li key={id} className="flex gap-2 text-muted-foreground">
                  <X className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>
                    {OUTCOMES[id].title} <span className="text-xs">(not included)</span>
                  </span>
                </li>
              ))}
            </ul>
            <dl className="grid gap-1 border-t border-border pt-2 text-xs text-muted-foreground">
              <div>
                <dt className="sr-only">Today</dt>
                <dd>{todayWords(option, review.upgrading)}</dd>
              </div>
              <div>
                <dt className="sr-only">Renewal</dt>
                <dd>Renews every month until you cancel.</dd>
              </div>
              <div>
                <dt className="sr-only">Credits</dt>
                <dd>{option.includedCredits.toLocaleString("en-US")} AI credits a month. This setup’s drafts use none.</dd>
              </div>
            </dl>
            {option.leavesOut.length ? (
              <Button variant="outline" className="h-auto min-h-11 whitespace-normal py-2.5 sm:h-auto" disabled={busy || !review.billingReady} onClick={() => onChoose(option)}>
                Set aside {names(option.leavesOut)}, and choose {option.name}
              </Button>
            ) : (
              <Button variant={option.recommended ? "primary" : "outline"} className="min-h-11" loading={busy && option.recommended} disabled={busy || !review.billingReady} onClick={() => onChoose(option)}>
                Review {option.name}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {review.unavailable.length ? <p className="text-sm text-muted-foreground">No plan you can buy today includes {names(review.unavailable)}. {review.unavailable.length === 1 ? "It stays" : "They stay"} in your setup for later.</p> : null}
      <p className="flex gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>
          Next you’ll see the exact total, tax and renewal date before you agree to anything.{review.holdCents ? ` A ${money(review.holdCents)} hold checks your card and is released right away; it’s never charged.` : ""} Your answers and preview are kept if you stop.
        </span>
      </p>
      {children}
    </section>
  );
}
