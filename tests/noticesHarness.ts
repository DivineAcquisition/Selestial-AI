/** What the notice tests share: a company whose notices are on, a client who can be reached, and what each person was sent. */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import type { RuleKey } from "../convex/lib/notices/catalog";
import type { RuleChoice } from "../convex/lib/notices/schema";
import { mockEmails } from "../convex/lib/messaging/email";
import { mockOutbox } from "../convex/lib/messaging/provider";
import { accepted, flush, setup } from "./dispatchHarness";
import { dispatchJob, HOUR, JOB_START, NOW, type T } from "./harness";

export const MINUTE = 60_000;
export const CLIENT_PHONE = "+15125550188";
export const CLIENT_EMAIL = "dana@example.com";
export const BOOKED = NOW - 22 * HOUR;

/** Notices as the Owner of this company chose them, on a deployment that has released them. */
export async function chooseNotices(t: T, companyId: Id<"companies">, rules: Partial<Record<RuleKey, RuleChoice>> = {}, state: "off" | "preview" | "on" = "on") {
  process.env.VISIT_NOTICES = "on";
  await t.run(async (ctx) => {
    const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId && row.role === "owner")!;
    const now = await ctx.db.query("noticeSettings").withIndex("by_company", (q) => q.eq("companyId", companyId)).first();
    if (now) await ctx.db.patch(now._id, { state, rules, revision: now.revision + 1 });
    else await ctx.db.insert("noticeSettings", { companyId, state, rules, revision: 1, updatedAt: Date.now(), updatedBy: member._id });
  });
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** A company with one client who agreed to texts and email about their service. */
export async function reachable(options: { names?: ("Lena" | "Rosa" | "Mia")[]; phone?: string | null; email?: string | null; rules?: Partial<Record<RuleKey, RuleChoice>>; state?: "off" | "preview" | "on" } = {}) {
  const s = await setup(options.names ?? ["Lena", "Rosa"]);
  const phone = options.phone === undefined ? CLIENT_PHONE : options.phone;
  const email = options.email === undefined ? null : options.email;
  await s.t.run((ctx) => ctx.db.patch(s.place.customerId, { ...(phone ? { phone } : {}), ...(email ? { email } : {}) }));
  for (const channel of ["sms", "email"] as const) {
    if (channel === "sms" ? phone : email) await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: s.place.customerId }, channel, category: "operational", status: "granted", source: "web_form", evidence: "Agreed on the booking form." });
  }
  await chooseNotices(s.t, s.companyId, options.rules, options.state);
  return { ...s, customerId: s.place.customerId };
}

/** The same, with a visit Lena has accepted. */
export async function visit(options: Parameters<typeof reachable>[0] & { arrivalWindowMinutes?: number; startsAt?: number; requiredCrew?: number } = {}) {
  // Two days before, 8 AM in Chicago: known in time for a day-before reminder, and an hour a cleaner may be texted.
  vi.setSystemTime(BOOKED);
  const s = await reachable(options);
  const startsAt = options.startsAt ?? JOB_START;
  const a = await accepted(s, { startsAt, endsAt: startsAt + 2 * HOUR });
  await s.t.run((ctx) => ctx.db.patch(a.jobId, { arrivalWindowMinutes: options.arrivalWindowMinutes ?? 30, ...(options.requiredCrew ? { requiredCrew: options.requiredCrew } : {}) }));
  return { ...s, ...a, startsAt };
}

/** A visit nobody has taken, at any time and on any day: a client is reminded of theirs all the same. */
export async function uncrewed(bookedAt: number, startsAt: number, options: Parameters<typeof reachable>[0] = {}) {
  vi.setSystemTime(bookedAt);
  const s = await reachable(options);
  const jobId = await dispatchJob(s.as, s.companyId, s.place, { startsAt, endsAt: startsAt + 2 * HOUR });
  await s.t.run((ctx) => ctx.db.patch(jobId, { arrivalWindowMinutes: 30 }));
  return { ...s, jobId };
}

export const textsTo = (phone = CLIENT_PHONE) => mockOutbox.filter((row) => row.to === phone && row.result !== "failed").map((row) => row.body);
export const emailsTo = (address = CLIENT_EMAIL) => mockEmails.filter((row) => row.to === address && row.result === "accepted");

export async function obligations(t: T, companyId: Id<"companies">, rule?: RuleKey) {
  return (await t.run((ctx) => ctx.db.query("noticeObligations").collect())).filter((row) => row.companyId === companyId && (!rule || row.rule === rule)).sort((a, b) => a._creationTime - b._creationTime);
}
export async function openTasks(t: T, companyId: Id<"companies">, title: RegExp) {
  return (await t.run((ctx) => ctx.db.query("tasks").collect())).filter((row) => row.companyId === companyId && row.status !== "done" && row.status !== "cancelled" && title.test(row.title));
}

/** Looks at one visit for the reminder it is due now, as Dispatch's own round does. */
export async function look(s: Pick<Setup, "t">, jobId: Id<"jobs">, at: number) {
  vi.setSystemTime(at);
  await s.t.mutation(internal.notices.remind, { jobId });
  await flush(s.t);
}
/** Moves time on and lets whatever was due in it happen. */
export async function pass(t: T, ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await flush(t);
}
