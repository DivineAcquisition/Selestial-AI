/**
 * A plan bought from setup, and what may follow it. Pure rules; convex/setup.ts keeps the row and convex/billing.ts calls
 * in when Autumn's record changes.
 *
 * The browser decides nothing here. Coming back from a payment page, a stored marker or a URL can't start a build: only
 * Autumn's own record showing this company on the plan this purchase was for can, and only once. If the owner's answers
 * changed since they accepted the plan, or they closed or left the purchase before it was paid, the plan they paid for
 * is theirs all the same, and they build from their current answers themselves. A plan bought anywhere else (Plan &
 * Usage, an invitation) never matches, so it never starts a build.
 */
import type { Doc } from "../../_generated/dataModel";
import { fingerprint } from "../activation/plan";
import { companyIncludesAgent, type PlanId } from "../billing/catalog";
import { activeSelection } from "./coverage";
import { agentOfPriority } from "./outcomes";

export type Attempt = NonNullable<Doc<"companySetups">["attempt"]>;

/** How long after it is started a purchase may still build by itself once it's paid. Later, the plan counts and the owner builds. */
export const ATTEMPT_MS = 24 * 60 * 60 * 1000;
/** Times the build after a payment is tried before it is left to the owner's "Retry setup". */
export const BUILD_TRIES = 3;

/** Purchase stages where nothing has been sent to billing, so closing the purchase really closes it. */
export const NOT_SENT = ["previewing", "awaiting_confirmation"] as const;
/** Stages where the purchase is under way: starting again would risk a second one. */
export const UNDER_WAY = ["previewing", "awaiting_confirmation", "submitting", "card_needed", "checking_card", "payment_needed"] as const;

/** What a build reads from setup: the choices and answers, and the confirmed facts. Not where the owner is, or when. */
export function setupInputsKey(setup: Pick<Doc<"companySetups">, "priority" | "secondary" | "deferred" | "answers">, facts: readonly Pick<Doc<"companyFacts">, "key" | "value" | "state">[], companyName: string): string {
  const answers = Object.entries(setup.answers).sort(([a], [b]) => (a < b ? -1 : 1));
  const confirmed = facts.filter((row) => row.state === "confirmed").map((row) => [row.key, row.value]).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  return fingerprint(JSON.stringify([setup.priority ?? null, [...setup.secondary].sort(), [...(setup.deferred ?? [])].sort(), answers, confirmed, companyName]));
}

export type Next =
  /** Not this purchase, or nothing proven yet: leave everything as it is. */
  | { kind: "wait" }
  | { kind: "build" }
  | { kind: "resume"; note: string }
  | { kind: "failed"; note: string }
  /** The plan it bought is gone again (refunded, cancelled, a trial that ended) before anything was built from it. */
  | { kind: "ended" };

/**
 * What to do about a setup purchase after billing's record was read. `verified` is the company's plan as Autumn reported
 * it, `stage` the purchase's own stage ("done" only once billing accepted it), `inputsKey` the answers as they are now.
 */
export function afterSync(attempt: Attempt, input: { verified: PlanId | null; bonuses?: readonly { agent: string }[]; stage: string; unconfirmed?: boolean; problem?: string; inputsKey: string; setup: Pick<Doc<"companySetups">, "priority" | "secondary" | "deferred">; built: boolean; now: number }): Next {
  // "Your plan is active, there's nothing more to pay" is said only while billing still shows a plan.
  if ((attempt.state === "verified" || attempt.state === "resume") && input.verified === null) return { kind: "ended" };
  if (attempt.state === "verified" || attempt.state === "built" || attempt.state === "resume") return { kind: "wait" };
  const paid = input.stage === "done" && input.verified === attempt.plan;
  if (!paid) {
    // Refused, with nothing charged. A result billing never confirmed is not a refusal: it may still turn out paid.
    if (attempt.state === "open" && input.stage === "failed" && !input.unconfirmed) return { kind: "failed", note: input.problem ?? "The payment didn't go through. Nothing was charged." };
    return { kind: "wait" };
  }
  if (attempt.state === "canceled") return { kind: "resume", note: "You closed this purchase, and the payment still went through. Your plan is active. Build your workspace when you're ready; there's nothing more to pay." };
  if (attempt.state === "failed" || input.now > attempt.expiresAt) return { kind: "resume", note: "Your payment was confirmed later than expected. Your plan is active. Check your answers, then build your workspace." };
  if (attempt.inputsKey !== input.inputsKey) return { kind: "resume", note: "Your plan is active. You changed your answers after choosing it, so nothing was built from the older ones. Check them, then build your workspace." };
  const lead = input.setup.priority;
  if (!lead || !companyIncludesAgent(input.verified, input.bonuses, agentOfPriority(lead))) return { kind: "resume", note: "Your plan is active, but it doesn't include what you chose first. Choose another outcome to start with." };
  return { kind: "build" };
}

/** What the plan had to cover when the owner accepted it. */
export const selectionOf = (setup: Pick<Doc<"companySetups">, "priority" | "secondary" | "deferred">) => activeSelection({ priority: setup.priority ?? null, secondary: setup.secondary, deferred: setup.deferred });
