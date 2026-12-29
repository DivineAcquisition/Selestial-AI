/**
 * Two prices from the engine as one, and which days the second visit may fall on. The offer itself is in pairs.ts.
 */
import { sha256 } from "../agreements/hash";
import { dayNumber, dayString } from "../services/engine";
import { canonical } from "../services/store";
import type { PairOffer } from "./pairs";
import type { SessionQuote } from "./schema";

/** The days the second visit may fall on, on the company's calendar. */
export function secondDays(first: string, pair: Pick<PairOffer, "minDays" | "maxDays">): { from: string; through: string } {
  const day = dayNumber(first)!;
  return { from: dayString(day + pair.minDays), through: dayString(day + pair.maxDays) };
}

export function inWindow(first: string, second: string, pair: Pick<PairOffer, "minDays" | "maxDays">): boolean {
  const { from, through } = secondDays(first, pair);
  return second >= from && second <= through;
}

const WORST = ["incomplete", "walkthrough", "estimate", "firm"] as const;

/**
 * One price from two. Tax is worked out once on everything taxable, the way the invoice does it, so the amount accepted
 * is the amount invoiced to the cent; the second visit carries what the rounding leaves.
 */
export function joinQuotes(pair: PairOffer, first: SessionQuote, second: SessionQuote, money: { taxRateBps: number; firstTaxable: boolean; secondTaxable: boolean; policy: SessionQuote["policy"]; dueNow: (totalCents: number) => number }): SessionQuote {
  const outcome = WORST[Math.min(WORST.indexOf(first.outcome), WORST.indexOf(second.outcome))]!;
  const priced = first.totalCents !== null && second.totalCents !== null;
  const rate = (cents: number) => (money.taxRateBps > 0 ? Math.round((cents * money.taxRateBps) / 10_000) : 0);
  const taxCents = priced ? rate((money.firstTaxable ? first.totalCents! : 0) + (money.secondTaxable ? second.totalCents! : 0)) : 0;
  const firstTax = priced && money.firstTaxable ? rate(first.totalCents!) : 0;
  const totalCents = priced ? first.totalCents! + second.totalCents! : null;
  const grandTotalCents = totalCents === null ? null : totalCents + taxCents;
  const dueNowCents = outcome === "firm" && grandTotalCents !== null ? money.dueNow(grandTotalCents) : 0;
  const waits = [first, second].filter((quote) => quote.outcome !== "firm");
  const { awaitingDate, taxLabel, ...rest } = first;
  void awaitingDate;
  return {
    ...rest,
    ...(taxCents ? { taxLabel: taxLabel ?? second.taxLabel ?? "Tax" } : {}),
    outcome,
    ...(waits.length && waits.every((quote) => quote.awaitingDate) ? { awaitingDate: true } : {}),
    reasons: [...new Set([...first.reasons, ...second.reasons])],
    missing: [...new Set([...first.missing, ...second.missing])],
    per: "two visits",
    lines: [...first.lines.map((line) => ({ ...line, visit: 1 })), ...second.lines.map((line) => ({ ...line, key: `second:${line.key}`, visit: 2 }))],
    totalCents,
    taxCents,
    grandTotalCents,
    dueNowCents,
    balanceCents: (grandTotalCents ?? 0) - dueNowCents,
    policy: money.policy,
    inputHash: sha256(canonical({ pair: pair.id, first: first.inputHash, second: second.inputHash })),
    termsHash: sha256(canonical({ pair: [pair.name, pair.minDays, pair.maxDays], first: first.termsHash, second: second.termsHash, amounts: [totalCents, taxCents, grandTotalCents, dueNowCents], balance: money.policy ? [money.policy.kind, money.policy.balanceTerms] : null })),
    pair: {
      id: pair.id,
      name: pair.name,
      minDays: pair.minDays,
      maxDays: pair.maxDays,
      first: { totalCents: first.totalCents ?? 0, taxCents: firstTax, taxable: money.firstTaxable },
      second: {
        serviceKey: second.serviceKey,
        serviceId: second.serviceId,
        versionId: second.versionId,
        version: second.version,
        input: second.input,
        totalCents: second.totalCents ?? 0,
        taxCents: taxCents - firstTax,
        taxable: money.secondTaxable,
        elapsedMinutes: second.elapsedMinutes,
        crew: second.crew,
        windowMinutes: second.windowMinutes,
      },
    },
  };
}
