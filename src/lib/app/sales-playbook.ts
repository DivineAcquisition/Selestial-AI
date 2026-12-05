/**
 * What a change to the Sales Playbook does, in the owner's words, for the review shown before saving. It compares the
 * saved settings with the edited ones field by field (never by serializing, so field order cannot matter) and says
 * nothing it cannot read from the two.
 *
 * Structural types only: the screen passes `api.salesInquiries.playbook`'s settings. Pure and dependency-free.
 */
import { sequenceWords } from "./follow-up";

type Deposit = { kind: "none" } | { kind: "percent"; percent: number } | { kind: "fixed"; cents: number };

export type PlaybookShape = {
  voice: { tone: string; signature: string | null };
  eligibility: { kinds: readonly string[]; textInquiries: boolean; commercialNeedsWalkthrough: boolean };
  answers: readonly { id: string; topic: string; question: string; answer: string }[];
  followUp: { missingInfoHours: readonly number[]; quoteHours: readonly number[]; bookingHours: readonly number[] };
  discounts: { maxPercent: number; reasons: readonly string[] };
  booking: { agreementRequired: boolean; deposit: Deposit; holdMinutes: number; minimumNoticeHours: number };
  quotes: { validDays: number; paymentTerms: string; cancellationTerms: string; reviewAboveCents: number | null };
  escalation: { keywords: readonly string[] };
};

const TONE_WORDS: Record<string, string> = { warm: "Warm", direct: "Direct", formal: "Formal" };
const KIND_WORDS: Record<string, string> = { residential: "homes", short_term_rental: "short-term rentals", commercial: "commercial spaces" };

const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const same = (a: readonly (string | number)[], b: readonly (string | number)[]) => a.length === b.length && a.every((value, index) => value === b[index]);
const clean = (list: readonly string[]) => list.map((value) => value.trim()).filter(Boolean);

export function depositWords(deposit: Deposit): string {
  if (deposit.kind === "percent") return `${deposit.percent}% of the quote`;
  if (deposit.kind === "fixed") return dollars(deposit.cents);
  return "no deposit";
}

export function playbookChanges(before: PlaybookShape, after: PlaybookShape): string[] {
  const out: string[] = [];
  if (before.voice.tone !== after.voice.tone) out.push(`Tone: ${TONE_WORDS[before.voice.tone] ?? before.voice.tone} → ${TONE_WORDS[after.voice.tone] ?? after.voice.tone}`);
  const sigBefore = before.voice.signature?.trim() || null;
  const sigAfter = after.voice.signature?.trim() || null;
  if (sigBefore !== sigAfter) out.push(sigAfter ? `Messages signed “${sigAfter}”` : "Signature restored to your company name (emails) and none on texts");

  const kinds = (list: readonly string[]) => list.map((kind) => KIND_WORDS[kind] ?? kind).join(", ") || "nothing";
  if (!same([...before.eligibility.kinds].sort(), [...after.eligibility.kinds].sort())) out.push(`Sales handles: ${kinds(after.eligibility.kinds)}`);
  if (before.eligibility.textInquiries !== after.eligibility.textInquiries) out.push(after.eligibility.textInquiries ? "A first text from an unknown number is treated as an inquiry" : "A first text from an unknown number is no longer treated as an inquiry");
  if (before.eligibility.commercialNeedsWalkthrough !== after.eligibility.commercialNeedsWalkthrough) out.push(after.eligibility.commercialNeedsWalkthrough ? "Commercial work is quoted after a walkthrough" : "Commercial work is priced from answers, without a walkthrough");

  const seq = (label: string, a: readonly number[], b: readonly number[]) => {
    if (!same(a, b)) out.push(`${label}: ${sequenceWords(b)}`);
  };
  seq("Missing-details reminders", before.followUp.missingInfoHours, after.followUp.missingInfoHours);
  seq("Quote reminders", before.followUp.quoteHours, after.followUp.quoteHours);

  const oldById = new Map(before.answers.map((row) => [row.id, row]));
  const newIds = new Set(after.answers.filter((row) => row.question.trim() && row.answer.trim()).map((row) => row.id));
  const added = after.answers.filter((row) => newIds.has(row.id) && !oldById.has(row.id)).length;
  const removed = before.answers.filter((row) => !newIds.has(row.id)).length;
  const edited = after.answers.filter((row) => {
    const was = oldById.get(row.id);
    return was && newIds.has(row.id) && (was.topic !== row.topic || was.question !== row.question || was.answer !== row.answer);
  }).length;
  if (added || removed || edited) {
    const parts = [added ? `${added} added` : "", edited ? `${edited} edited` : "", removed ? `${removed} removed` : ""].filter(Boolean).join(", ");
    out.push(`Approved answers: ${parts} (${newIds.size} in all)`);
  }

  if (before.discounts.maxPercent !== after.discounts.maxPercent) out.push(after.discounts.maxPercent === 0 ? "Every price change comes to you (discount band 0%)" : `Your team may take up to ${after.discounts.maxPercent}% off without asking (was ${before.discounts.maxPercent}%)`);
  if (!same(clean(before.discounts.reasons), clean(after.discounts.reasons))) out.push("Discount reasons changed");

  if (before.booking.agreementRequired !== after.booking.agreementRequired) out.push(after.booking.agreementRequired ? "A signed agreement is required before the first visit" : "A signed agreement is no longer required before the first visit");
  if (depositWords(before.booking.deposit) !== depositWords(after.booking.deposit)) out.push(`Deposit: ${depositWords(after.booking.deposit)} (was ${depositWords(before.booking.deposit)})`);
  if (before.booking.holdMinutes !== after.booking.holdMinutes) out.push(`A chosen time is held for ${after.booking.holdMinutes} minutes`);
  if (before.booking.minimumNoticeHours !== after.booking.minimumNoticeHours) out.push(`Earliest start: ${after.booking.minimumNoticeHours} hours after booking`);

  if (before.quotes.validDays !== after.quotes.validDays) out.push(`Quotes stay open ${after.quotes.validDays} days (was ${before.quotes.validDays})`);
  if (before.quotes.reviewAboveCents !== after.quotes.reviewAboveCents) out.push(after.quotes.reviewAboveCents === null ? "No extra review by amount" : `You review every quote above ${dollars(after.quotes.reviewAboveCents)}`);
  if (before.quotes.paymentTerms.trim() !== after.quotes.paymentTerms.trim()) out.push("Payment terms changed");
  if (before.quotes.cancellationTerms.trim() !== after.quotes.cancellationTerms.trim()) out.push("Change and cancellation terms changed");

  if (!same(clean(before.escalation.keywords).map((word) => word.toLowerCase()), clean(after.escalation.keywords).map((word) => word.toLowerCase()))) out.push("Hand-over words changed");
  return out;
}

/** Whether the follow-up timing is part of the change, so the review can say how planned reminders are treated. */
export function timingChanged(before: PlaybookShape, after: PlaybookShape): boolean {
  return !same(before.followUp.missingInfoHours, after.followUp.missingInfoHours) || !same(before.followUp.quoteHours, after.followUp.quoteHours);
}
