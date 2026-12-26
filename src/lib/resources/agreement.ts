/**
 * The cleaning service agreement, as the visitor fills it in. The wording itself comes from the server (agreement-text.ts);
 * this file only knows the blanks. What's typed stays in the browser.
 */
export const AGREEMENT_KINDS = ["regular", "once"] as const;
export type AgreementKind = (typeof AGREEMENT_KINDS)[number];
export const KIND_LABEL: Record<AgreementKind, string> = { regular: "Regular cleaning", once: "One-time clean" };

/** Every blank: what a screen reader calls it, and what stands in its place until it's filled. */
export const BLANK: Record<string, { label: string; hint: string }> = {
  companyName: { label: "Your company’s legal name", hint: "your company" },
  counterpartyName: { label: "Customer’s full name", hint: "customer’s name" },
  serviceName: { label: "Which clean", hint: "standard clean" },
  serviceAddress: { label: "Address", hint: "address" },
  scopeSummary: { label: "What’s included", hint: "the rooms and tasks" },
  exclusions: { label: "What’s not included", hint: "such as inside the oven" },
  serviceStandard: { label: "How you’ll both know it’s done", hint: "such as every task on the checklist" },
  frequency: { label: "How often", hint: "every two weeks" },
  serviceWindow: { label: "Days and times", hint: "Tuesdays, 9am to 1pm" },
  visitDurationHours: { label: "Hours a visit", hint: "hours" },
  pricePerVisitCents: { label: "Price a visit", hint: "$ price" },
  paymentDueDays: { label: "Days to pay", hint: "days" },
  paymentMethod: { label: "How they’ll pay", hint: "card or bank transfer" },
  rateChangeNoticeDays: { label: "Days’ notice before a price change", hint: "days" },
  suppliesBy: { label: "Who brings supplies", hint: "the Company" },
  specialProducts: { label: "Products they want or don’t want", hint: "none" },
  accessMethod: { label: "How you get in", hint: "such as a lockbox. Not the code" },
  alarmPets: { label: "Alarms, pets, rooms to leave", hint: "none" },
  rescheduleNoticeHours: { label: "Hours’ notice to move a visit free", hint: "hours" },
  lateCancelFeeCents: { label: "Fee for a late change", hint: "$ fee" },
  lockoutFeeCents: { label: "What happens if you can’t get in", hint: "such as the late fee" },
  concernWindowHours: { label: "Hours to report a problem", hint: "hours" },
  correctiveRemedy: { label: "What you’ll do about it", hint: "such as come back and redo it" },
  additionalWorkApproval: { label: "How extra work is agreed", hint: "by text, before it’s done" },
  damageReportHours: { label: "Hours to report damage", hint: "hours" },
  startDate: { label: "Start date", hint: "date" },
  termMonths: { label: "How many months", hint: "months" },
  terminationNoticeDays: { label: "Days’ notice to end it", hint: "days" },
  governingState: { label: "State", hint: "state" },
  companySigner: { label: "Who signs for you", hint: "your name and title" },
  counterpartySigner: { label: "Who signs for them", hint: "customer’s name" },
};

export type AgreementClause = { key: string; title: string; body: string; note: string | null };
export type AgreementText = { kind: AgreementKind; clauses: AgreementClause[] };
export type Filled = Record<string, string>;

/** A clause's words and blanks in order: "The price is ", {{price}}, " per visit." */
export function pieces(body: string): { text: string; blank: string | null }[] {
  return body
    .split(/(\{\{\w+\}\})/)
    .filter(Boolean)
    .map((part) => {
      const blank = /^\{\{(\w+)\}\}$/.exec(part)?.[1] ?? null;
      return { text: blank ? "" : part, blank };
    });
}

export const blanksOf = (text: AgreementText): string[] => [...new Set(text.clauses.flatMap((clause) => pieces(clause.body).flatMap((piece) => (piece.blank ? [piece.blank] : []))))];

export function clauseText(body: string, filled: Filled): string {
  return pieces(body)
    .map((piece) => (piece.blank ? filled[piece.blank]?.trim() || `[${BLANK[piece.blank].hint}]` : piece.text))
    .join("");
}

export function agreementText(text: AgreementText, filled: Filled, heading: string | null): string {
  return [...(heading ? [heading, ""] : []), `Cleaning service agreement: ${KIND_LABEL[text.kind].toLowerCase()}`, "", ...text.clauses.flatMap((clause, index) => [`${index + 1}. ${clause.title}`, clauseText(clause.body, filled), ""]), "Company: ____________________  Date: __________", "", "Customer: ___________________  Date: __________"].join("\n");
}
