/**
 * What a change does to money and work, each in one sentence a person can act on (docs/recurring/02-changes.md). Pure, so the
 * page, an agent and a test all say the same. An amount the person may not see is left out of the words, not hidden.
 */
import { longDate } from "../booking/repeat";
import type { Basis, Collect } from "./schema";

export type Effect = { code: "visits" | "billing" | "owed" | "on_its_way" | "holds" | "benefits" | "in_progress" | "continues"; words: string; /** Something they should not miss. */ stop?: true };
export type EffectFacts = {
  kind: "skip" | "pause" | "resume" | "end" | "series";
  basis: Basis;
  collect: Collect;
  today: string;
  from: string;
  until: string | null;
  months: string[];
  cents: number | null;
  visits: number;
  inProgress: number;
  holds: number;
  owedCents: number | null;
  onItsWayCents: number | null;
  benefits: number;
};

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function effectsOf(f: EffectFacts): Effect[] {
  const out: Effect[] = [];
  const gone = f.kind === "skip" || f.kind === "pause" || f.kind === "end";
  if (gone) out.push({ code: "visits", words: f.visits ? `${many(f.visits, "booked visit")} ${f.visits === 1 ? "is" : "are"} taken off the schedule.` : "No visit is booked in that time, so none is taken off." });
  if (f.inProgress) out.push({ code: "in_progress", words: `${many(f.inProgress, "visit")} under way now ${f.inProgress === 1 ? "goes" : "go"} on and ${f.inProgress === 1 ? "is" : "are"} billed as usual.` });
  if (gone) out.push(...billing(f));
  if (f.kind === "resume") out.push({ code: "billing", words: f.basis === "monthly_fee" ? "The fee starts again on its next monthly date. The time that was paused is never charged afterwards." : "Visits are billed again as they are done. Nothing is charged for the time that was paused." });
  if (f.kind === "series") out.push({ code: "billing", words: "The price stays as it is. Visits already done, billed or paid for don't change." });
  if (gone && f.holds) out.push({ code: "holds", words: `${many(f.holds, "card hold")} for ${f.holds === 1 ? "a visit that comes" : "visits that come"} off ${f.holds === 1 ? "is" : "are"} let go. The bank decides when the client sees it.` });
  if (gone && f.benefits > 0) out.push({ code: "benefits", words: `${many(f.benefits, "included visit")} kept for ${f.benefits === 1 ? "that day goes" : "those days go"} back to the client's membership.` });
  // A pause or an end never forgives, and never asks again for, what is already owed.
  if (gone && f.owedCents) out.push({ code: "owed", words: `${usd(f.owedCents)} for work already billed is still owed. This doesn't change it.` });
  if (gone && f.onItsWayCents) out.push({ code: "on_its_way", words: `${usd(f.onItsWayCents)} is already on its way from the bank and isn't stopped by this.`, stop: true });
  return out;
}

function billing(f: EffectFacts): Effect[] {
  const amount = f.cents !== null ? ` ${usd(f.cents)}` : "";
  if (f.basis === "contract_fee") {
    if (f.kind === "skip") return [{ code: "billing", words: "The contract's monthly fee stays the same. A skipped visit doesn't lower it." }];
    return [{ code: "continues", stop: true, words: f.kind === "pause" ? "The contract's monthly fee doesn't stop by itself: the agreement says what is owed during a pause. A month paused from its first day to its last isn't drafted, and waits for you to decide. Any other month is." : "The contract's last month is billed as the agreement says a part month is." }];
  }
  if (f.basis === "monthly_fee") {
    if (f.kind === "skip") return [{ code: "billing", words: "The month's fee stays the same. A skipped visit doesn't lower it." }];
    if (!f.months.length) return [{ code: "billing", words: `No monthly fee falls in that time${f.kind === "end" ? ", so there is nothing more to bill" : ""}. The month already billed isn't refunded by this.` }];
    const shown = f.months.slice(0, 3).map(longDate).join(", ");
    return [{ code: "billing", words: `The${amount} fee isn't charged on ${shown}${f.months.length > 3 || !f.until ? " or after, until service starts again" : ""}. The month already billed isn't refunded by this.`.replace("or after, until service starts again", f.kind === "end" ? "or after" : "or after, until service starts again") }];
  }
  if (f.basis === "month_of_visits") return [{ code: "billing", words: "Visits that don't happen are left out of the month's invoice. Visits already done stay on it." }];
  return [{ code: "billing", words: `Nothing is billed for ${f.visits === 1 ? "a visit that doesn't" : "visits that don't"} happen.${f.collect === "card" ? " The saved card isn't charged for them." : ""}` }];
}
