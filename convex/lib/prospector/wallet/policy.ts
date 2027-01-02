/**
 * What the proposed separate Prospector credits cost and come with (docs/prospector/08-five-views.md, "The wallet"). Pure.
 *
 * A policy is a version, and a version never changes: work is priced once, when it is asked for, and keeps that version to the end. A
 * new price is a new version added below (wallet.test.ts holds each one to its fingerprint). None is approved: `approved` is null, and the switch
 * can't open on a backend with live billing (release.ts), so these are numbers to test with, not prices anyone is charged.
 */
import type { Task } from "../../billing/rateCards";

export const PRODUCTS = ["enrich_basic", "find_and_verify", "verify_address", "research_standard", "research_deep", "custom_search", "ai_intro", "ai_follow_up", "reply_classification", "manual_draft"] as const;
export type Product = (typeof PRODUCTS)[number];

export const PACKS = ["pack_500", "pack_1000", "pack_2500"] as const;
export type PackId = (typeof PACKS)[number];
export type Pack = { credits: number; cents: number; currency: "usd" };

export type Policy = {
  version: string;
  /** Who approved charging it, and when. Null: proposed, so it is only ever used against a sandbox. */
  approved: { by: string; on: string } | null;
  prices: Record<Product, number>;
  /** Once per company, while its plan's free trial runs. */
  trial: number;
  /** Each billing month on a paid plan. What isn't used ends with the month. */
  included: number;
  packs: Record<PackId, Pack>;
  autoRefill: false;
};

export const POLICIES: readonly Policy[] = [
  {
    version: "wallet-2027-01p",
    approved: null,
    prices: { enrich_basic: 3, find_and_verify: 12, verify_address: 2, research_standard: 10, research_deep: 25, custom_search: 30, ai_intro: 2, ai_follow_up: 1, reply_classification: 1, manual_draft: 0 },
    trial: 50,
    included: 500,
    packs: { pack_500: { credits: 500, cents: 2900, currency: "usd" }, pack_1000: { credits: 1000, cents: 4900, currency: "usd" }, pack_2500: { credits: 2500, cents: 10900, currency: "usd" } },
    autoRefill: false,
  },
];

/** What new work is priced at. Work already priced keeps its own. */
export const POLICY = POLICIES.at(-1)!;
export const policyNamed = (version: string): Policy | null => POLICIES.find((policy) => policy.version === version) ?? null;

/**
 * What counts as a useful result, product by product: only that is charged. `sold` is whether anything in Selestial asks for it today; the
 * rest have a proposed price and nothing that could charge it.
 */
export const USEFUL: Record<Product, { words: string; result: string; sold: boolean }> = {
  enrich_basic: { words: "Business researched", result: "A suitable business, with at least one new fact on record.", sold: true },
  find_and_verify: { words: "Contact found and checked", result: "A new person's address that is verified and may be written to. Finding and checking are one charge.", sold: true },
  verify_address: { words: "Address checked", result: "An address you already had, verified and fit to write to.", sold: true },
  research_standard: { words: "Company research", result: "A finished report with dated sources.", sold: false },
  research_deep: { words: "Deep research", result: "A finished report with dated sources.", sold: false },
  custom_search: { words: "Custom search", result: "At least one new business that fits what was asked.", sold: false },
  ai_intro: { words: "First email written by AI", result: "A new draft that passed every check.", sold: false },
  ai_follow_up: { words: "Follow-up written by AI", result: "A new draft that passed every check.", sold: false },
  reply_classification: { words: "Reply read by AI", result: "A new reading of one reply.", sold: false },
  manual_draft: { words: "Email written by hand", result: "Free.", sold: true },
};

/** Which product one of the worker's paid steps is. The check of an address found a moment ago is part of finding it. */
export function productFor(task: Task, partOfFinding = false): Product | null {
  switch (task) {
    case "prospector_account_research":
      return "enrich_basic";
    case "prospector_email_lookup":
      return "find_and_verify";
    case "prospector_email_verification":
      return partOfFinding ? "find_and_verify" : "verify_address";
    default:
      return null;
  }
}

/** What one business found through to a verified address uses at most. */
export const throughPrice = (policy: Policy = POLICY) => policy.prices.enrich_basic + policy.prices.find_and_verify;

/** What was paid, held against what the pack costs. The provider's event decides the company and the amount; the pack list decides the rest. */
export function packFor(event: { packId: string; cents: number; currency: string }, policy: Policy = POLICY): { ok: true; packId: PackId; pack: Pack } | { ok: false; why: string } {
  const packId = PACKS.find((id) => id === event.packId);
  if (!packId) return { ok: false, why: "No pack has that id." };
  const pack = policy.packs[packId];
  if (event.currency.toLowerCase() !== pack.currency) return { ok: false, why: `Paid in ${event.currency.slice(0, 8)}, and the pack is priced in ${pack.currency}.` };
  if (event.cents !== pack.cents) return { ok: false, why: `Paid ${event.cents} cents, and the pack costs ${pack.cents}.` };
  return { ok: true, packId, pack };
}

/** A pack's margin at an assumed cost per credit, before every other expense. For the release decision, never for a screen. */
export function packMargin(pack: Pack, costPerCreditMicros: number): number {
  const cost = (pack.credits * costPerCreditMicros) / 10_000;
  return (pack.cents - cost) / pack.cents;
}
