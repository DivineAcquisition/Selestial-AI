/**
 * What a Sales Playbook save would change, as lines the change review shows. Pure, so the wording is tested
 * once. Money rules are always listed by name, so a discount or deposit change is never hidden in a count.
 */
import type { SalesSettings } from "../../../convex/lib/sales/settings";
import { waitWords } from "./sales-followups";

type Line = { label: string; before?: string; after: string };
type Shape = Pick<SalesSettings, "voice" | "eligibility" | "answers" | "followUp" | "discounts" | "booking" | "quotes" | "escalation">;

const seq = (hours: number[]) => (hours.length ? hours.map(waitWords).join(", then ") : "No reminders");
const deposit = (rule: SalesSettings["booking"]["deposit"], amount?: string) => (rule.kind === "none" ? "No deposit" : rule.kind === "percent" ? `${rule.percent}% of the quote` : `$${amount ?? (rule.cents / 100).toFixed(2)}`);
const KIND_WORDS: Record<string, string> = { residential: "Homes", short_term_rental: "Short-term rentals", commercial: "Commercial spaces" };

export function playbookChanges(before: Shape, after: Shape, text: { reviewAbove: string; depositAmount: string }): Line[] {
  const lines: Line[] = [];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (before.voice.tone !== after.voice.tone) lines.push({ label: "Tone", before: before.voice.tone, after: after.voice.tone });
  if ((before.voice.signature ?? "") !== (after.voice.signature ?? "")) lines.push({ label: "Signature", before: before.voice.signature || "Company name", after: after.voice.signature || "Company name" });
  if (!same([...before.eligibility.kinds].sort(), [...after.eligibility.kinds].sort())) lines.push({ label: "Handles", before: before.eligibility.kinds.map((k) => KIND_WORDS[k] ?? k).join(", ") || "Nothing", after: after.eligibility.kinds.map((k) => KIND_WORDS[k] ?? k).join(", ") || "Nothing" });
  if (before.eligibility.textInquiries !== after.eligibility.textInquiries) lines.push({ label: "First texts from unknown numbers", after: after.eligibility.textInquiries ? "Treated as inquiries" : "Not treated as inquiries" });
  if (before.eligibility.commercialNeedsWalkthrough !== after.eligibility.commercialNeedsWalkthrough) lines.push({ label: "Commercial work", after: after.eligibility.commercialNeedsWalkthrough ? "Quoted after a walkthrough" : "Priced from answers" });
  const named = (rows: Shape["answers"]) => rows.filter((row) => row.question.trim() && row.answer.trim());
  if (!same(named(before.answers), named(after.answers))) lines.push({ label: "Approved answers", before: String(named(before.answers).length), after: String(named(after.answers).length) });
  const follow = [
    ["Quote reminders", "quoteHours"],
    ["Missing-details reminders", "missingInfoHours"],
    ["Booking-step reminders", "bookingHours"],
  ] as const;
  for (const [label, key] of follow) if (!same(before.followUp[key], after.followUp[key])) lines.push({ label, before: seq(before.followUp[key]), after: seq(after.followUp[key]) });
  if (before.discounts.maxPercent !== after.discounts.maxPercent) lines.push({ label: "Discount your team may give without asking", before: `${before.discounts.maxPercent}%`, after: `${after.discounts.maxPercent}%` });
  if (!same(before.discounts.reasons.filter((r) => r.trim()), after.discounts.reasons.filter((r) => r.trim()))) lines.push({ label: "Discount reasons", after: after.discounts.reasons.filter((r) => r.trim()).join(", ") || "None" });
  const beforeReview = before.quotes.reviewAboveCents === null ? "" : (before.quotes.reviewAboveCents / 100).toFixed(2);
  if (beforeReview !== text.reviewAbove.trim()) lines.push({ label: "Review quotes above", before: beforeReview ? `$${beforeReview}` : "No amount", after: text.reviewAbove.trim() ? `$${text.reviewAbove.trim()}` : "No amount" });
  const beforeDeposit = deposit(before.booking.deposit);
  const afterDeposit = deposit(after.booking.deposit, after.booking.deposit.kind === "fixed" ? text.depositAmount : undefined);
  if (beforeDeposit !== afterDeposit) lines.push({ label: "Deposit", before: beforeDeposit, after: afterDeposit });
  if (before.booking.agreementRequired !== after.booking.agreementRequired) lines.push({ label: "Signed agreement before the first visit", after: after.booking.agreementRequired ? "Required" : "Not required" });
  if (before.booking.holdMinutes !== after.booking.holdMinutes) lines.push({ label: "Hold a chosen time for", before: `${before.booking.holdMinutes} min`, after: `${after.booking.holdMinutes} min` });
  if (before.booking.minimumNoticeHours !== after.booking.minimumNoticeHours) lines.push({ label: "Earliest a visit may start", before: `${before.booking.minimumNoticeHours} h`, after: `${after.booking.minimumNoticeHours} h` });
  if (before.quotes.validDays !== after.quotes.validDays) lines.push({ label: "Quotes valid for", before: `${before.quotes.validDays} days`, after: `${after.quotes.validDays} days` });
  if (before.quotes.paymentTerms !== after.quotes.paymentTerms) lines.push({ label: "Payment terms", after: "Edited" });
  if (before.quotes.cancellationTerms !== after.quotes.cancellationTerms) lines.push({ label: "Changes and cancellation", after: "Edited" });
  if (!same(before.escalation.keywords.filter((w) => w.trim()), after.escalation.keywords.filter((w) => w.trim()))) lines.push({ label: "Extra hand-over words", after: String(after.escalation.keywords.filter((w) => w.trim()).length) });
  return lines;
}
