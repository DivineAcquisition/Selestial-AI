/**
 * The words of the invoice and reminder messages Selestial prepares. Written by code from the record,
 * never by a model, so every amount and date in them is the one on the invoice. The pay link is
 * "{link}": it is made at the moment the message is sent, so a voided invoice never sends a live link.
 *
 * The Owner may edit any draft before approving it. These are the starting words.
 */
import type { Doc } from "../../_generated/dataModel";
import { dollars } from "./money";
import type { FinanceMessageStage } from "./schema";
import { greetingName, knownFirstName } from "../greeting";
import { signedAs } from "../messaging/smsVoice";

export type TemplateInput = {
  company: string;
  /** The name the Owner gave the assistant, if they did. Texts use it; emails are from the business. */
  assistant?: string | null;
  customer: string;
  invoice: Pick<Doc<"invoices">, "number" | "memo">;
  /** What the pay page asks for right now. */
  requestedCents: number;
  /** The total, for the first message. */
  totalCents: number;
  /** What will still be owed once the amount asked for now is paid: net of credits, payments and money on its way. */
  restCents: number;
  deposit: boolean;
  /** "Thursday, Nov 21" on the company's clock, or null when there is no due date. */
  dueWords: string | null;
  /** What the invoice is for, from its first line. */
  forWhat: string | null;
  now: number;
  dueAt: number | null;
};

const firstName = (name: string) => {
  // An invoice for someone known only by a number or an address greets nobody by it.
  if (!knownFirstName(name)) return greetingName(name);
  const first = name.trim().split(/\s+/)[0] ?? "";
  // "The Hollis family" or "Oak Hill Dental" read better whole.
  return /^(the|mr|mrs|ms|dr)\.?$/i.test(first) || name.split(/\s+/).length > 2 ? name.trim() : first;
};

const DAY = 86_400_000;

function lateWords(now: number, dueAt: number | null): string {
  if (dueAt === null) return "is now past due";
  const days = Math.max(1, Math.floor((now - dueAt) / DAY));
  return days === 1 ? "was due yesterday" : `is ${days} days past due`;
}

export function emailFor(stage: FinanceMessageStage, input: TemplateInput): { subject: string; body: string } {
  const amount = dollars(input.requestedCents);
  const number = input.invoice.number ?? "your invoice";
  const hello = `Hi ${firstName(input.customer)},`;
  const sign = `Thank you,\n${input.company}`;
  const what = input.forWhat ? ` for ${input.forWhat}` : "";
  const memo = input.invoice.memo ? `\n\n${input.invoice.memo}` : "";
  const due = input.dueWords ? `, due ${input.dueWords}` : "";
  switch (stage) {
    case "invoice":
      return {
        subject: `${input.deposit ? "Deposit request" : "Invoice"} ${number} from ${input.company}`,
        body: input.deposit
          ? `${hello}\n\nHere is your invoice ${number}${what}. To confirm your booking, a deposit of ${amount} is due${input.dueWords ? ` by ${input.dueWords}` : " now"}. The rest (${dollars(input.restCents)}) is due after your service.\n\nView and pay securely: {link}${memo}\n\n${sign}`
          : `${hello}\n\nHere is your invoice ${number}${what}: ${amount}${due}.\n\nView and pay securely: {link}${memo}\n\n${sign}`,
      };
    case "before_due":
      return {
        subject: `Reminder: ${number} is due ${input.dueWords ?? "soon"}`,
        body: `${hello}\n\nA friendly reminder that ${amount} for ${number}${what} is due ${input.dueWords ?? "soon"}.\n\nView and pay: {link}\n\nIf you've already paid, thank you, and please ignore this.\n\n${sign}`,
      };
    case "overdue_1":
    case "overdue_7":
    case "overdue_14":
    case "manual": {
      const late = input.dueAt !== null && input.now > input.dueAt;
      return {
        subject: late ? `${number} ${lateWords(input.now, input.dueAt)}` : `Reminder about ${number}`,
        body: late
          ? `${hello}\n\n${lateAsk(stage).lead} ${amount} for ${number}${what} ${lateWords(input.now, input.dueAt)}. ${lateAsk(stage).ask}\n\nYou can pay here: {link}\n\nIf you've already paid or have a question about this invoice, just reply to this email.\n\n${sign}`
          : `${hello}\n\nA reminder that ${amount} for ${number}${what} is ${input.dueWords ? `due ${input.dueWords}` : "open"}.\n\nView and pay: {link}\n\n${sign}`,
      };
    }
  }
}

/** Friendly first, a little firmer each time, and always polite. It never names a fee: a dispute is the Owner's. */
function lateAsk(stage: FinanceMessageStage): { lead: string; ask: string } {
  switch (stage) {
    case "overdue_7":
      return { lead: "A reminder that", ask: "Could you take care of it this week?" };
    case "overdue_14":
      return { lead: "We still need payment:", ask: "Please pay it now, or reply so we can sort it out." };
    default:
      return { lead: "Quick note that", ask: "It's easy to miss, so here's the link." };
  }
}

/** A text: short, says who it is from and which clean it is for, and how to stop texts. */
export function textFor(stage: FinanceMessageStage, input: TemplateInput): string {
  const amount = dollars(input.requestedCents);
  const number = input.invoice.number ?? "your invoice";
  const stop = "Reply STOP to stop texts.";
  const hello = `Hi ${firstName(input.customer)}, it's ${signedAs(input.company, input.assistant)}.`;
  const what = input.forWhat ? ` for your ${input.forWhat} (${number})` : ` for ${number}`;
  switch (stage) {
    case "invoice":
      return `${hello} Here's ${input.deposit ? `the ${amount} deposit` : `your invoice, ${amount},`}${what}${input.dueWords ? `, due ${input.dueWords}` : ""}. View and pay: {link} ${stop}`;
    case "before_due":
      return `${hello} A heads up that ${amount}${what} is due ${input.dueWords ?? "soon"}. You can pay here: {link} ${stop}`;
    default: {
      const late = input.dueAt !== null && input.now > input.dueAt;
      if (!late) return `${hello} ${amount}${what} is ready to pay: {link} Already paid? Please ignore this. ${stop}`;
      const { lead, ask } = lateAsk(stage);
      return `${hello} ${lead} ${amount}${what} ${lateWords(input.now, input.dueAt)}. ${ask} {link} Already paid, or have a question? Just reply. ${stop}`;
    }
  }
}

/** The step of the schedule, not how late the invoice is: the message itself says that. */
export const STAGE_WORDS: Record<FinanceMessageStage, string> = {
  invoice: "Invoice",
  before_due: "Due-soon note",
  overdue_1: "1-day reminder",
  overdue_7: "7-day reminder",
  overdue_14: "14-day reminder",
  manual: "Reminder",
};
