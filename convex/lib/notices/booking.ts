/**
 * What a customer is told about a booking beyond its confirmation email, which Booking and Sales go on sending as they
 * did: a text when it is confirmed, word that a held time is about to end, and word that it did. Everything here reads what
 * those systems already decided. Nothing here confirms a booking, holds a time, extends one, or asks for money.
 */
import { formatCents } from "../services/words";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { agreementGate } from "../booking/agreementGate";
import { greetingName } from "../greeting";
import { publicIdentity } from "../messaging/identity";
import { paidUpFront } from "../sales/invoices";
import { owe } from "./engine";
import { longDay, shortClock, visitPageLink, visitVars, whenOf, windowWords } from "./facts";
import { running } from "./settings";

const MINUTE = 60_000;

/** What the record says was paid, and what is left. Never an estimate, and nothing about a refund. */
function paidWords(paidCents: number, totalCents: number | null): string {
  if (totalCents === null) return "Nothing is due today.";
  if (paidCents <= 0) return `Nothing was due when you booked. The total is ${formatCents(totalCents)}.`;
  const left = totalCents - paidCents;
  return left > 0 ? `Paid ${formatCents(paidCents)}, with ${formatCents(left)} due later.` : `Paid ${formatCents(paidCents)}.`;
}

/**
 * A booking became visits. The text goes once for the purchase, and names both visits when two were sold together. Where a
 * confirmation already goes to them by text (Sales, in a text conversation), this one stands aside.
 */
export async function textConfirmed(
  ctx: MutationCtx,
  company: Doc<"companies">,
  input: { customerId: Id<"customers">; jobIds: Id<"jobs">[]; sessionId?: Id<"bookingSessions">; bookingId?: Id<"bookings">; paidCents: number; totalCents: number | null; alreadyTexted?: boolean },
): Promise<void> {
  if (!(await running(ctx, company._id, "booking_confirmed"))) return;
  const customer = await ctx.db.get(input.customerId);
  const jobs = (await Promise.all(input.jobIds.map((id) => ctx.db.get(id)))).filter((job): job is Doc<"jobs"> => job !== null && job.status === "scheduled");
  const first = jobs[0];
  if (!customer || !first || first.migration?.held) return;
  const vars = await visitVars(ctx, company, customer, first);
  const second = jobs[1] ? (await whenOf(ctx, company, jobs[1])).when : null;
  await owe(ctx, {
    company,
    rule: "booking_confirmed",
    moment: `${input.sessionId ?? input.bookingId ?? first._id}`,
    customer,
    jobId: first._id,
    ...(input.sessionId ? { bookingSessionId: input.sessionId } : {}),
    ...(input.bookingId ? { bookingId: input.bookingId } : {}),
    visitAt: first.startsAt,
    expiresAt: first.startsAt,
    vars: vars && { ...vars, ...(second ? { when: `${vars.when}, and ${second}` } : {}), paid: paidWords(input.paidCents, input.totalCents) },
    careLinkId: await visitPageLink(ctx, company, first, { kind: "system" }),
    actor: { kind: "system" },
    ...(input.alreadyTexted ? { met: { owner: { kind: "notices", name: "Sales" }, why: "Sales confirmed it by text." } } : {}),
  });
}

/** Held times waiting on a deposit that end within the company's lead time. Read once a sweep, soonest first. */
export async function holdsEnding(ctx: MutationCtx, now: number): Promise<number> {
  const holds = await ctx.db
    .query("capacityHolds")
    .withIndex("by_status_expires", (q) => q.eq("status", "held").gt("expiresAt", now).lte("expiresAt", now + 24 * 60 * MINUTE))
    .take(200);
  let told = 0;
  for (const hold of holds) {
    const found = await running(ctx, hold.companyId, "hold_expiring");
    if (!found) continue;
    const lead = (found.rule.minutes ?? 240) * MINUTE;
    // Not yet; or held for less than twice the lead, so the message that asked for the deposit is still fresh.
    if (hold.expiresAt - now > lead || hold.expiresAt - hold.createdAt < 2 * lead) continue;
    if (await aboutHold(ctx, hold, "hold_expiring")) told += 1;
  }
  return told;
}

/** One notice about a hold, from the booking as it is now. */
export async function aboutHold(ctx: MutationCtx, hold: Doc<"capacityHolds">, rule: "hold_expiring" | "hold_released"): Promise<boolean> {
  if (!(await running(ctx, hold.companyId, rule))) return false;
  const booking = await ctx.db.get(hold.bookingId);
  const company = await ctx.db.get(hold.companyId);
  const customer = booking ? await ctx.db.get(booking.customerId) : null;
  if (!booking || !company || !customer || booking.status === "cancelled" || booking.status === "confirmed") return false;
  const invoice = booking.invoiceId ? await ctx.db.get(booking.invoiceId) : null;
  const pay = booking.requirements.payment;
  // Only while a deposit or full payment is really what it waits for, and the page behind the link would take it.
  if ((pay.policy !== "deposit" && pay.policy !== "full") || !invoice || invoice.status !== "open" || paidUpFront(booking, invoice)) return false;
  if (rule === "hold_expiring" && !(await agreementGate(ctx, invoice)).open) return false;
  // Card money on its way isn't "unpaid": saying so would ask them to pay twice.
  if (invoice.totals.processingCents > 0) return false;
  const identity = await publicIdentity(ctx, company);
  const tz = company.timezone;
  const visit = { startsAt: booking.slot.startsAt, arrivalWindowMinutes: booking.slot.arrivalWindowMinutes };
  const vars = identity.name ? { first_name: greetingName(customer.name), company: identity.name, when: `${longDay(visit.startsAt, tz)}, ${windowWords(visit, tz)}`, deadline: `${shortClock(hold.expiresAt, tz)} on ${longDay(hold.expiresAt, tz)}` } : null;
  const row = await owe(ctx, { company, rule, moment: `${hold._id}`, customer, bookingId: booking._id, expiresAt: rule === "hold_expiring" ? hold.expiresAt - 10 * MINUTE : visit.startsAt, vars, actor: { kind: "system" } });
  return row !== null;
}
