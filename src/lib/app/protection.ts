/**
 * Payment Protection's three presets, as the booking rules hold them (docs/finance/payment-protection.md). A preset is only a
 * quick way to set the payment policies and one switch: what is saved, and what every form uses, are the policies themselves.
 */
import type { PaymentPolicy } from "../../../convex/lib/booking/schema";
import { dueNow } from "../../../convex/lib/booking/settings";

export type Preset = "protected" | "card_on_file" | "traditional";
export type HoldRule = NonNullable<PaymentPolicy["hold"]>;
export const DEFAULT_HOLD: HoldRule = { leadHours: 48, declined: "pay_link" };

const isDeposit = (policy: PaymentPolicy) => policy.kind === "deposit_percent" || policy.kind === "deposit_fixed";

export function presetOf(policies: readonly PaymentPolicy[], on: boolean | undefined): Preset {
  if (!on) return "traditional";
  if (policies.some((policy) => policy.hold && isDeposit(policy))) return "protected";
  return policies.some((policy) => policy.hold) ? "card_on_file" : "traditional";
}

export const holdOf = (policies: readonly PaymentPolicy[]): HoldRule => policies.find((policy) => policy.hold)?.hold ?? DEFAULT_HOLD;

const without = ({ hold, ...policy }: PaymentPolicy): PaymentPolicy => (void hold, policy);

/** The policies a preset leaves. Amounts the Owner already chose stay as they are; a deposit or a card-only policy is added only when there is none. */
export function withPreset(policies: readonly PaymentPolicy[], preset: Preset, hold: HoldRule): PaymentPolicy[] {
  if (preset === "traditional") return policies.map(without);
  if (preset === "protected") {
    const next = policies.map((policy) => (isDeposit(policy) ? { ...policy, hold } : without(policy)));
    return next.some(isDeposit) ? next : [...next, { id: "protected-deposit", label: "Protected deposit", kind: "deposit_percent", percent: 25, balanceTerms: "Held on your card before the visit and collected after it.", hold }];
  }
  const next = policies.map((policy) => (policy.kind === "none" ? { ...policy, hold } : without(policy)));
  return next.some((policy) => policy.kind === "none") ? next : [...next, { id: "card-on-file", label: "Card on file", kind: "none", balanceTerms: "Held on your card before the visit and collected after it.", hold }];
}

/** One visit's price, split the way checkout would. The same arithmetic, never a copy of it. */
export function splitOf(policy: PaymentPolicy, totalCents: number): { todayCents: number; heldCents: number } {
  const todayCents = dueNow(policy, totalCents);
  return { todayCents, heldCents: policy.hold ? totalCents - todayCents : 0 };
}

/** What one policy asks of a customer, in one line. */
export function effectOf(policy: PaymentPolicy, on: boolean): string {
  const today = policy.kind === "none" ? "Nothing today" : policy.kind === "full" ? "The full price today" : policy.kind === "deposit_percent" ? `${policy.percent}% today` : `$${((policy.cents ?? 0) / 100).toFixed(2)} today`;
  if (!on || !policy.hold || policy.kind === "full") return `${today}.${policy.kind === "full" ? "" : ` ${policy.balanceTerms}`}`;
  return `${today}, the rest held ${policy.hold.leadHours} hours before the visit and collected after the review.`;
}
