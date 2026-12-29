"use client";

/**
 * The short version of an agreement: its own answers, a line each, with a blank wherever nobody has answered yet. It says nothing
 * the answers don't, and the full words are one press away. Only for the current version, whose answers these are.
 */
import type { ReactNode } from "react";

import { Blank, type Fact, type Signing } from "@/components/app/agreements/paper";
import type { Detail } from "@/components/app/agreements/types";
import type { Q } from "@/components/app/agreements/question";
import { BroomIcon, BriefcaseBusiness, CalendarCheckIcon, CalendarEndIcon, CircleDollarSign, Clock, FileText, MapPin, PaymentCardIcon, RepeatIcon } from "@/components/icons";
import { happened, howOften, shortDay, usd } from "@/lib/app/agreement-words";

const PAID_BY: Record<string, string> = { "card on file with the payment provider": "by card on file", "bank transfer through the payment provider": "by bank transfer", check: "by check", invoice: "by invoice", other: "another way" };
const lower = (text: string) => (/^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text).replace(/\.$/, "");
const Clamp = ({ children }: { children: ReactNode }) => <span className="line-clamp-2">{children}</span>;

export const questionsOf = (detail: Detail) => (detail.sections as { questions: Q[] }[]).flatMap((section) => section.questions);

/** The answers that say who is who. They are at the top and foot of the paper already. */
const NAMES = new Set(["companyName", "companySigner", "counterpartyName", "counterpartySigner", "workerName", "governingState"]);

export function factsOf(detail: Detail, ask?: (key: string) => void): Fact[] {
  const questions = new Map(questionsOf(detail).map((q) => [q.key, q]));
  const terms = detail.terms as Record<string, unknown>;
  const next = (detail.nextQuestions as Q[])[0]?.key;
  const has = (key: string) => questions.has(key);
  const text = (key: string) => (typeof terms[key] === "string" && (terms[key] as string).trim() ? (terms[key] as string).trim() : null);
  const number = (key: string) => (typeof terms[key] === "number" ? (terms[key] as number) : null);
  const blank = (key: string, label: string) => (has(key) ? (
    <Blank now={key === next} onPress={ask ? () => ask(key) : undefined}>
      {label}
    </Blank>
  ) : null);
  const facts: Fact[] = [];
  const add = (fact: Fact | null) => (fact && fact.main ? facts.push(fact) : undefined);
  const today = detail.today;

  if (has("frequency") || has("pricePerVisitCents") || has("serviceWindow")) {
    const hours = number("visitDurationHours");
    if (has("frequency")) add({ icon: RepeatIcon, main: howOften(text("frequency")) ?? blank("frequency", "How often"), aside: hours ? `about ${hours} hour${hours === 1 ? "" : "s"}` : blank("visitDurationHours", "How long"), check: detail.readiness.warnings.some((words) => /monthly total/i.test(words)) });
    if (has("serviceWindow")) add({ icon: Clock, main: text("serviceWindow") ? <Clamp>{text("serviceWindow")![0].toUpperCase() + text("serviceWindow")!.slice(1)}</Clamp> : blank("serviceWindow", "When") });
    const out = text("exclusions");
    if (has("scopeSummary") || has("taskFrequency")) add({ icon: BroomIcon, main: text("scopeSummary") ?? text("taskFrequency") ? <Clamp>{text("scopeSummary") ?? text("taskFrequency")}</Clamp> : blank(has("scopeSummary") ? "scopeSummary" : "taskFrequency", "What's included"), aside: out ? <Clamp>not {lower(out)}</Clamp> : blank("exclusions", "What isn't") });
    const start = text("startDate");
    const months = number("termMonths");
    if (has("startDate")) add({ icon: CalendarCheckIcon, main: start ? `${start <= today ? "Began" : "Starts"} ${shortDay(start, today)}` : blank("startDate", "Start date"), aside: months ? `${months} month${months === 1 ? "" : "s"}${terms.autoRenew === true ? ", then renews" : terms.autoRenew === false ? ", then ends" : ""}` : months === 0 ? null : blank("termMonths", "How many months") });
    if (number("monthlyTotalCents")) add({ icon: CircleDollarSign, main: `${usd(number("monthlyTotalCents")!)} a month`, aside: "billed monthly" });
    const due = number("paymentDueDays");
    const by = text("paymentMethod");
    if (has("paymentDueDays")) add({ icon: PaymentCardIcon, main: due !== null ? (due === 0 ? "Due when invoiced" : `Due in ${due} day${due === 1 ? "" : "s"}`) : blank("paymentDueDays", "Payment due"), aside: by ? (PAID_BY[by] ?? by) : blank("paymentMethod", "How they pay") });
    const notice = number("rescheduleNoticeHours");
    const fee = number("lateCancelFeeCents");
    if (has("rescheduleNoticeHours")) add({ icon: CalendarEndIcon, main: notice !== null ? `${notice} hours to move a visit` : blank("rescheduleNoticeHours", "Notice to move a visit"), aside: fee !== null ? (fee ? `${usd(fee)} after that` : "no late fee") : blank("lateCancelFeeCents", "Late fee") });
    const stop = number("terminationNoticeDays");
    if (stop !== null) add({ icon: CalendarEndIcon, main: `${stop} days to stop it`, aside: "in writing" });
    return facts.slice(0, 8);
  }

  // Any other document: its own questions, in its own order, each answer with what it answers.
  const shown = [...questions.values()].filter((q) => !NAMES.has(q.key)).slice(0, 7);
  for (const q of shown) {
    const value = terms[q.key];
    const said = value === undefined || value === null || value === "" ? null : q.type === "money" ? usd(value as number) : q.type === "bool" ? (value ? "Yes" : "No") : q.type === "date" ? shortDay(String(value), today) : Array.isArray(value) ? value.join(", ") : String(value);
    const icon = q.type === "money" ? CircleDollarSign : q.type === "date" ? CalendarCheckIcon : /address|location/i.test(q.key) ? MapPin : /role|respons/i.test(q.key) ? BriefcaseBusiness : FileText;
    // A yes or no only means something after its question.
    if (said && q.type === "bool") add({ icon, main: q.label, aside: said });
    else add({ icon, main: said ? <Clamp>{said[0].toUpperCase() + said.slice(1)}</Clamp> : blank(q.key, q.label), aside: said ? q.label : null });
  }
  return facts;
}

/** Who has signed this version, for the foot of the paper: the company first, as in the document. */
export function signingsFor(detail: Detail, timezone: string): Signing[] {
  if (detail.externalVerification) return detail.externalVerification.signers.map((name) => ({ name, state: "signed", note: detail.externalVerification!.signedOn ? shortDay(detail.externalVerification!.signedOn, detail.today) : "signed elsewhere" }));
  const request = detail.requests.find((row) => row.version === detail.version.version && ["queued", "sent", "partially_signed", "completed"].includes(row.status));
  if (request)
    return [...request.signers].sort((a, b) => Number(b.role === "company") - Number(a.role === "company")).map((signer) => ({
      name: signer.name,
      state: signer.status === "signed" ? "signed" : signer.status === "bounced" && !detail.signedAhead ? "lost" : signer.name === detail.standing.who ? "next" : "open",
      note: signer.signedAt ? happened(signer.signedAt, detail.today, timezone) : signer.role === "company" && detail.signedAhead ? "signed ahead, added last" : signer.status === "bounced" ? (detail.signedAhead ? "on their onboarding page" : "never arrived") : signer.viewedAt ? `opened ${happened(signer.viewedAt, detail.today, timezone)}` : undefined,
    }));
  return detail.parties.filter((party) => party.signer).map((party, index) => ({ name: party.name, state: detail.workflow === "approved" && index === 0 ? "next" : "open" }));
}
