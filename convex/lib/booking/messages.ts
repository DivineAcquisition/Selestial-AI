/**
 * Messages to a customer about their own booking: the confirmation, the "request received" note, and a
 * recovery note a person chose to send. Planned as `messages` rows and sent through the same door as
 * every other message (convex/messaging.ts), so the one sending policy decides: suspension, sender
 * setup, a usable address, the do-not-contact list, recorded permission and quiet hours. A refusal is
 * recorded with its reason and is visible on the booking; it never blocks the booking itself.
 *
 * The private link is "{link}" until the moment of sending. Then this message gets a token of its own
 * (convex/lib/booking/tokens.ts) and only its hash is kept, so a stored message never holds a working link, and a second
 * message never closes the first one's.
 */
import { payToken, payUrl } from "../finance/payLinks";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { normalAddress } from "../compliance/recipients";
import { siteOrigin } from "../dispatch/links";
import { recordEvent, type Actor } from "../events";
import { greetingName } from "../greeting";
import { emailProvider } from "../messaging/email";
import { messageByKey, type SendIntent } from "../messaging/outbox";
import { checkSend, type PolicyCode } from "../messaging/policy";
import { ownMailbox } from "./mailbox";
import { bookingSettingsOf } from "./settings";
import { DEFAULT_BALANCE_TERMS } from "./outcome";
import { customerName, load, summaryOf } from "./session";
import { cadenceWords } from "./summary";
import { issueBookingLink } from "./tokens";
import { publicName } from "../messaging/identity";
import { startingState } from "../messaging/planning";
import { longDay, windowWords } from "../notices/facts";

type Purpose = "booking_confirmation" | "booking_request_received" | "booking_recovery" | "booking_code";

/**
 * A confirmation or a "request received" note is about the customer's own booking: operational. A
 * reminder to finish an abandoned booking is marketing, so it needs the customer's recorded permission
 * for marketing email and counts toward the company's weekly marketing limit.
 */
export function bookingIntent(customerId: Id<"customers">, purpose: Purpose): SendIntent {
  return { category: purpose === "booking_recovery" ? "marketing" : "operational", origin: "manual", recipient: { kind: "customer", id: customerId } };
}

/** How often and what the price is for, for anything but one visit. The same words as the customer's page. */
async function cadenceLine(ctx: MutationCtx, session: Doc<"bookingSessions">, company: Doc<"companies">): Promise<string> {
  if (!session.quote || session.inArea === false) return "";
  const summary = await summaryOf(ctx, session, await load(ctx, session, company));
  return summary && summary.cadence.kind !== "one_time" ? `${summary.name}: ${cadenceWords(summary.cadence, session.quote.totalCents)}.` : "";
}

/** A time as the customer agreed to it: the day and the arrival window, never one time where a window was promised. */
const whenOf = (time: { startsAt: number; windowMinutes: number }, tz: string) => `${longDay(time.startsAt, tz)}, ${windowWords({ startsAt: time.startsAt, arrivalWindowMinutes: time.windowMinutes }, tz)}`;

function compose(purpose: Purpose, session: Doc<"bookingSessions">, company: string, tz: string, paidCents: number, cadence: string, service: string | null): { subject: string; body: string; facts?: { label: string; value: string }[] } {
  const first = greetingName(session.contact?.firstName);
  // Two visits sold together are confirmed together, so both are named.
  const times = [session.schedule, session.quote?.pair ? session.followUp : undefined].filter((time) => time !== undefined);
  const when = times.length
    ? times.map((time) => whenOf(time, tz)).join(", and for ")
    : null;
  const credit = session.quote?.creditCents ?? 0;
  const after = (session.quote?.grandTotalCents ?? 0) - credit;
  if (purpose === "booking_confirmation") {
    return {
      subject: times.length === 1 ? `Your ${new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long" }).format(new Date(times[0].startsAt))} cleaning is confirmed with ${company}` : `Your booking with ${company} is confirmed`,
      facts: [...(service ? [{ label: "Service", value: service }] : []), ...times.map((time, i) => ({ label: times.length > 1 ? `Arrival, visit ${i + 1}` : "Arrival", value: whenOf(time, tz) }))],
      body: [`Hi ${first},`, "", `Your booking with ${company} is confirmed${when ? ` for ${when}` : ""}.`, cadence, session.quote?.grandTotalCents ? `Total: $${(session.quote.grandTotalCents / 100).toFixed(2)}.` : "", credit > 0 ? `Your credit: $${(credit / 100).toFixed(2)}.` : "", paidCents > 0 ? `Paid: $${(paidCents / 100).toFixed(2)}.${after > paidCents ? ` Due later: $${((after - paidCents) / 100).toFixed(2)}.` : ""}` : credit > 0 && after <= 0 ? "Your credit paid for all of it." : session.quote?.grandTotalCents ? `Nothing was due when you booked. ${session.quote.policy?.balanceTerms || DEFAULT_BALANCE_TERMS}` : "", ...(session.invoiceId ? ["", "Your invoice, with what is paid and what is left:", "{invoice}"] : []), "", "See your booking and update access details here:", "{link}", "", "This link is private to you. Please don't forward it."].filter((line, i, all) => line !== "" || all[i - 1] !== "").join("\n"),
    };
  }
  if (purpose === "booking_request_received") {
    return { subject: `${company} received your request`, body: [`Hi ${first},`, "", `${company} received your request and will reply soon with next steps. No time is reserved yet, and nothing was charged.`, ...(cadence ? ["", `You asked for ${cadence}`] : []), "", "You can see what you sent here:", "{link}"].join("\n") };
  }
  return { subject: `Finish your booking with ${company}`, body: [`Hi ${first},`, "", `You started a booking with ${company}. Your answers are saved, and you can pick up where you left off here:`, "{link}", "", "If you no longer need it, you can ignore this message."].join("\n") };
}

/** Plans one booking message and hands it to the sender. Asked twice with the same key, it answers with the first. */
export async function queueBookingMessage(ctx: MutationCtx, input: { sessionId: Id<"bookingSessions">; purpose: Purpose; dedupeKey: string; actor?: Actor }): Promise<Doc<"messages"> | null> {
  const session = (await ctx.db.get(input.sessionId))!;
  if (session.test || !session.customerId) return null;
  const existing = await messageByKey(ctx, session.companyId, input.dedupeKey);
  if (existing) return existing;
  const company = (await ctx.db.get(session.companyId))!;
  const customer = (await ctx.db.get(session.customerId))!;
  const settings = await bookingSettingsOf(ctx, company);
  const name = await publicName(ctx, company);
  // What was received, read from the payment itself.
  const payment = session.paymentId ? await ctx.db.get(session.paymentId) : null;
  const service = input.purpose === "booking_confirmation" ? ((await summaryOf(ctx, session, await load(ctx, session, company)))?.name ?? null) : null;
  const { subject, body, facts } = compose(input.purpose, session, name, company.timezone, payment?.status === "succeeded" ? payment.amountCents : 0, input.purpose === "booking_recovery" ? "" : await cadenceLine(ctx, session, company), service);
  return plan(ctx, { company, customer, session, purpose: input.purpose, subject, body, facts, dedupeKey: input.dedupeKey, replyTo: settings.profile.email ?? undefined, actor: input.actor });
}

/** The code a customer asked for to use their credit, to the email on their own record. The code itself is never stored. */
export async function queueCreditCode(ctx: MutationCtx, input: { session: Doc<"bookingSessions">; company: Doc<"companies">; customer: Doc<"customers">; codeId: Id<"bookingCodes">; code: string }): Promise<void> {
  const settings = await bookingSettingsOf(ctx, input.company);
  const name = await publicName(ctx, input.company);
  await plan(ctx, {
    ...input,
    purpose: "booking_code",
    subject: `Your ${name} code`,
    body: `Your code is {code}.\n\nType it on ${name}'s booking page to use your credit. It works for 10 minutes. If you didn't ask for it, you can ignore this email: nothing was changed or used.`,
    dedupeKey: `booking-code:${input.codeId}`,
    replyTo: settings.profile.email ?? undefined,
  });
}

/** Asks the sending policy, writes the message with its intent, and hands it to the sender. */
async function plan(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; customer: Doc<"customers">; session: Doc<"bookingSessions">; purpose: Purpose; subject: string; body: string; facts?: { label: string; value: string }[]; dedupeKey: string; replyTo?: string; actor?: Actor; code?: string },
): Promise<Doc<"messages">> {
  const { company, customer, session, subject, body, replyTo } = input;
  const to = normalAddress("email", customer.email);
  const provider = (await ownMailbox(ctx, company._id)) ? { name: "gmail" } : emailProvider();
  const intent = bookingIntent(customer._id, input.purpose);
  const now = Date.now();
  let problem: string | null = null;
  let code: PolicyCode | null = null;
  let retryAt: number | undefined;
  if (!to) problem = "There is no valid email address for this customer.";
  else if (!provider) problem = "Email isn't connected for Selestial yet.";
  else {
    const answer = await checkSend(ctx, { companyId: company._id, channel: "email", to, now, ...intent, ...(input.code ? { requestedCode: true } : {}) });
    if (!answer.ok) {
      problem = answer.words;
      code = answer.code;
      retryAt = answer.retryAt;
    }
  }
  const start = startingState({ problem, code: code, retryAt, now });
  const status = start.status;
  const messageId = await ctx.db.insert("messages", {
    companyId: company._id,
    purpose: input.purpose,
    channel: "email",
    subject,
    ...(replyTo ? { replyTo } : {}),
    customerId: customer._id,
    bookingSessionId: session._id,
    to: status === "not_sent" ? undefined : (to ?? undefined),
    body,
    ...(input.facts?.length ? { frame: { facts: input.facts } } : {}),
    dedupeKey: input.dedupeKey,
    status,
    attempts: 0,
    provider: provider?.name,
    problem: problem ?? undefined,
    ...start.fields,
    queuedAt: now,
  });
  if (status !== "not_sent" && to) await ctx.db.insert("sendIntents", { companyId: company._id, messageId, channel: "email", address: to, at: now, ...intent });
  await recordEvent(ctx, { companyId: company._id, type: `message.${status}`, actor: input.actor ?? { kind: "system" }, subject: { table: "messages", id: messageId }, data: { purpose: input.purpose, channel: "email", ...(code ? { policy: code } : {}) } });
  if (status === "queued") await ctx.scheduler.runAfter(0, internal.messaging.deliver, { messageId, ...(input.code ? { code: input.code } : {}) });
  if (status === "held") await ctx.scheduler.runAt(retryAt!, internal.messaging.deliver, { messageId });
  return (await ctx.db.get(messageId))!;
}

/**
 * At the moment of sending: the booking must still be one this message is true about. A fresh emailed
 * link is issued now; the stored message keeps "{link}".
 */
export async function bookingClaim(ctx: MutationCtx, message: Doc<"messages">): Promise<{ problem: string } | { body: string; fromName: string }> {
  const session = message.bookingSessionId ? await ctx.db.get(message.bookingSessionId) : null;
  const company = await ctx.db.get(message.companyId);
  if (!session || !company || session.companyId !== company._id) return { problem: "The booking no longer exists." };
  if (session.revokedAt) return { problem: "The booking's link was revoked before the message went out." };
  if (message.purpose === "booking_confirmation" && session.status !== "confirmed") return { problem: "The booking was no longer confirmed when the message was due." };
  if (message.purpose === "booking_request_received" && session.status === "confirmed") return { problem: "The booking was already confirmed when this note was due, so it wasn't sent." };
  if (message.purpose === "booking_recovery" && session.status !== "active") return { problem: "The booking was already finished when the reminder was due, so it wasn't sent." };
  const token = await issueBookingLink(ctx, session, message);
  // A reminder opens the link for three more days and counts as a change to the session, so the week-old sweep does not
  // mark it abandoned while the link it sent is still open: it could then be changed but never confirmed (platform
  // review P2-079).
  if (message.purpose === "booking_recovery") await ctx.db.patch(session._id, { expiresAt: Math.max(session.expiresAt, Date.now() + 3 * 24 * 60 * 60_000), updatedAt: Date.now() });
  // The unsubscribe link and the mailing address are in the footer (convex/messaging.ts). A reminder written before
  // that carried them in its words: those two lines come off, so nothing is said twice.
  // The booking's own invoice, with what was paid and what is left. A voided one, or no way to sign a link: the line comes off.
  const invoice = session.invoiceId ? await ctx.db.get(session.invoiceId) : null;
  const pay = invoice && invoice.status !== "draft" && invoice.status !== "void" ? await payToken(invoice) : null;
  const written = pay ? message.body.replaceAll("{invoice}", payUrl(pay)) : message.body.replace(/\n+Your invoice[^\n]*\n\{invoice\}/, "");
  const words = written.replace(/\n+Stop marketing email from [^\n]*\{unsubscribe\}[^]*$/, "");
  return { body: words.replaceAll("{link}", `${siteOrigin()}/b/resume#${token}`), fromName: await publicName(ctx, company) };
}

export { customerName };
