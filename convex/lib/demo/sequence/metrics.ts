/**
 * How booked calls turn out (docs/sales/demo-follow-up.md, "What it counts"). One chain is one booking however often it
 * moved, and Selestial's own tests are left out. Attendance is only what a person recorded: calls with no record are
 * shown as such and never count as either. A difference between groups is not a cause, and nothing here says it is.
 */
import type { Doc } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { DEMO_FOCUS_WORDS } from "../booking";
import { bookingOf, stepsOf } from "./engine";

export type Line = { label: string; booked: number; attended: number; noShows: number; hostMissed: number; unrecorded: number; canceled: number; replied: number; customers: number };
const empty = (label: string): Line => ({ label, booked: 0, attended: 0, noShows: 0, hostMissed: 0, unrecorded: 0, canceled: 0, replied: 0, customers: 0 });

/** Attended out of those whose attendance is known: attended, or a no-show a person confirmed. */
export const showRate = (line: Pick<Line, "attended" | "noShows">): number | null => (line.attended + line.noShows ? line.attended / (line.attended + line.noShows) : null);

export async function sequenceMetrics(ctx: QueryCtx, since: number, now: number) {
  const chains = (
    await ctx.db
      .query("demoChains")
      .withIndex("by_start", (q) => q.gte("startTime", since))
      .order("desc")
      .take(250)
  ).filter((chain) => !chain.test && chain.occurrence > 0);
  const all = empty("All bookings");
  const byFocus = new Map<string, Line>();
  const bySource = new Map<string, Line>();
  const byReminder = new Map<string, Line>();
  let reschedules = 0;
  for (const chain of chains) {
    const booking = await bookingOf(ctx, chain);
    const steps = await stepsOf(ctx, chain._id);
    const reply = await ctx.db
      .query("demoReplies")
      .withIndex("by_chain", (q) => q.eq("chainId", chain._id))
      .filter((q) => q.and(q.neq(q.field("kind"), "unverified"), q.neq(q.field("kind"), "opt_out")))
      .first();
    const prospect = await ctx.db
      .query("prospects")
      .withIndex("by_email", (q) => q.eq("email", chain.email))
      .first();
    reschedules += Math.max(0, chain.occurrence - 1);
    const reminder = steps.find((step) => step.kind === "join" && step.occurrence === chain.occurrence && (step.state === "sent" || step.state === "delivered"));
    const line = (map: Map<string, Line>, label: string) => map.get(label) ?? map.set(label, empty(label)).get(label)!;
    for (const row of [all, line(byFocus, booking?.focus ? DEMO_FOCUS_WORDS[booking.focus] : "Not answered"), line(bySource, chain.source ?? "Unknown"), line(byReminder, reminder ? (reminder.channel === "sms" ? "Text" : "Email") : "None from Selestial")]) count(row, chain, now, reply !== null, prospect?.stage === "customer_paid");
  }
  const held = all.attended + all.noShows + all.hostMissed;
  const over = held + all.unrecorded;
  const lines = (map: Map<string, Line>) => [...map.values()].sort((a, b) => b.booked - a.booked).map((line) => ({ ...line, showRate: showRate(line) }));
  return { all: { ...all, showRate: showRate(all) }, reschedules, attendanceRecorded: over ? held / over : null, byFocus: lines(byFocus), bySource: lines(bySource), byReminder: lines(byReminder) };
}

function count(line: Line, chain: Doc<"demoChains">, now: number, replied: boolean, customer: boolean) {
  line.booked += 1;
  if (chain.state === "attended") line.attended += 1;
  else if (chain.state === "no_show") line.noShows += 1;
  else if (chain.state === "host_missed") line.hostMissed += 1;
  else if (chain.state === "canceled") line.canceled += 1;
  else if (chain.endTime < now) line.unrecorded += 1;
  if (replied) line.replied += 1;
  if (customer) line.customers += 1;
}
