/**
 * What a customer is told about a hold on their card (docs/finance/payment-protection.md). Each kind is said once for one
 * revision of the visit, by email, or by text to somebody with no email who agreed to texts, through the same door and the same
 * sending policy as every other message: permission, the do-not-contact list, quiet hours. A hold is never worded as a payment.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { bookingSettingsOf } from "../booking/settings";
import { greetingName } from "../greeting";
import { addressFor, queueProtectionMessage, type Channel } from "./outbox";
import { dollars } from "./money";
import type { HoldState } from "./holdRules";

export type HoldNotice = "scheduled" | "authorized" | "action_required" | "released" | "collected";

/** The states in which each notice is still true when it is finally sent. */
export const TRUE_IN: Record<HoldNotice, readonly HoldState[]> = {
  scheduled: ["scheduled", "authorizing"],
  authorized: ["authorized", "expiring"],
  action_required: ["action_required"],
  released: ["released", "expired", "not_needed"],
  collected: ["captured"],
};

type Facts = { company: string; first: string; day: string; amount: string; placedOn: string; methodLabel: string; problem: string; canUpdate: boolean };

export function noticeWords(stage: HoldNotice, f: Facts): { subject: string; body: string; text: string } {
  const hi = `Hi ${f.first},`;
  const page = "See it, change your card or stop it here:\n{protect}";
  switch (stage) {
    case "scheduled":
      return {
        subject: `Your ${f.day} cleaning with ${f.company}: a card hold is planned`,
        body: [hi, "", `As you agreed, ${f.company} will place a temporary hold of up to ${f.amount} on your ${f.methodLabel} around ${f.placedOn}. Nothing is charged then. After your finished visit is reviewed, ${f.company} collects what you owe, up to that amount.`, "", page].join("\n"),
        text: `${f.company}: a temporary hold of up to ${f.amount} is planned for around ${f.placedOn}, for your ${f.day} cleaning. Nothing is charged then. Details: {protect}`,
      };
    case "authorized":
      return {
        subject: `A temporary hold for your ${f.day} cleaning`,
        body: [hi, "", `${f.company} placed a temporary hold of ${f.amount} on your ${f.methodLabel} for your cleaning on ${f.day}. This is not a payment and not a receipt: the money is still yours, and your bank has set it aside. After your finished visit is reviewed, ${f.company} collects what you owe, up to that amount, and the rest is let go.`, "", page].join("\n"),
        text: `${f.company}: a temporary hold of ${f.amount} is on your ${f.methodLabel} for your ${f.day} cleaning. It isn't a payment. Details: {protect}`,
      };
    case "action_required":
      return {
        subject: `Your card needs attention before your ${f.day} cleaning`,
        body: [hi, "", `${f.company} couldn't place the temporary hold for your cleaning on ${f.day}. ${f.problem} Nothing was charged${f.canUpdate ? ", and your visit is still booked" : ""}.`, "", "Update or approve your card, or arrange to pay another way, here:\n{protect}"].join("\n"),
        text: `${f.company}: we couldn't place the card hold for your ${f.day} cleaning. Nothing was charged and your visit is still booked. Update your card: {protect}`,
      };
    case "released":
      return {
        subject: `The hold for your ${f.day} cleaning was released`,
        body: [hi, "", `${f.company} released the temporary hold for your cleaning on ${f.day}. No money was taken from it. Your bank decides when it stops showing on your account.`].join("\n"),
        text: `${f.company}: the temporary hold for your ${f.day} cleaning was released. No money was taken from it.`,
      };
    case "collected":
      return {
        subject: `Receipt: ${f.amount} paid to ${f.company}`,
        body: [hi, "", `${f.company} collected ${f.amount} from your ${f.methodLabel} for your cleaning on ${f.day}, from the hold you agreed to. Anything held beyond that was let go.`, "", "Your invoice:\n{link}"].join("\n"),
        text: `${f.company}: ${f.amount} was collected from your ${f.methodLabel} for your ${f.day} cleaning. Your invoice: {link}`,
      };
  }
}

export const noticeKey = (hold: Pick<Doc<"paymentHolds">, "_id" | "revision" | "attempts">, stage: HoldNotice) => `hold:${hold._id}:${hold.revision}:${stage}`;

/** The hold and the kind a stored notice is about, from its key. */
export function noticeOf(dedupeKey: string): { holdId: string; revision: number; stage: HoldNotice } | null {
  const [kind, holdId, revision, stage] = dedupeKey.split(":");
  return kind === "hold" && holdId && stage && stage in TRUE_IN ? { holdId, revision: Number(revision), stage: stage as HoldNotice } : null;
}

export async function queueHoldNotice(ctx: MutationCtx, hold: Doc<"paymentHolds">, stage: HoldNotice): Promise<void> {
  const invoice = hold.invoiceId ? await ctx.db.get(hold.invoiceId) : null;
  const customer = await ctx.db.get(hold.customerId);
  const company = await ctx.db.get(hold.companyId);
  const authorization = await ctx.db.get(hold.authorizationId);
  // A plan's visit has no invoice until its hold is due: its own confirmation said how it is paid.
  if (!invoice || !customer || !company || !authorization) return;
  const settings = await bookingSettingsOf(ctx, company);
  const long = new Intl.DateTimeFormat("en-US", { timeZone: company.timezone, weekday: "long", month: "long", day: "numeric" });
  const cap = invoice.bookingSessionId ? (authorization.firstMaxCents ?? authorization.maxCents) : authorization.maxCents;
  const amount = stage === "collected" ? hold.capturedCents! : stage === "authorized" ? (hold.capturableCents ?? hold.authorizedCents ?? 0) : cap;
  const words = noticeWords(stage, {
    company: settings.profile.displayName.trim() || company.name,
    first: greetingName(customer.name),
    day: long.format(new Date(hold.visitStartsAt)),
    placedOn: long.format(new Date(hold.dueAt)),
    amount: dollars(amount),
    methodLabel: hold.methodLabel ?? "card",
    problem: hold.refusal === "authentication" ? "Your bank wants you to approve it yourself." : hold.refusal === "no_card" ? "There is no card saved for it." : "Your bank didn't approve it.",
    canUpdate: true,
  });
  const channel: Channel = addressFor(customer, "email") ? "email" : "sms";
  await queueProtectionMessage(ctx, { company, invoice, customer, channel, ...(channel === "email" ? { subject: words.subject, body: words.body } : { body: words.text }), replyTo: settings.profile.email ?? null, dedupeKey: noticeKey(hold, stage), actor: { kind: "system" } });
}
