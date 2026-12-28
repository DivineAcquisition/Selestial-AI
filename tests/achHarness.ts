/**
 * A cleaning company ready to pay two contractors by company-funded ACH, over the real backend with only Stripe replaced
 * (tests/fakeStripeAch.ts). Fictional people and amounts: Ana is owed $350 and Ben $230, and the buffer is $2 a transfer,
 * so a run for both needs $584.00. Selestial puts in nothing.
 */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { fakeStripeAch } from "./fakeStripeAch";
import { company, dispatchCleaner, dispatchJob, dispatchPlace, start, type T } from "./harness";

export const HOUR = 3_600_000;
export const MIN = 60_000;
export const DAY = 24 * HOUR;
/** Tue 2 Mar 2027, 10:00 in Chicago: when the work was done. */
export const JOB = Date.UTC(2027, 2, 2, 16, 0);
/** The following Tuesday, 09:00 in Chicago. */
export const AFTER = Date.UTC(2027, 2, 9, 15, 0);
export const PERIOD = { from: "2027-03-01", to: "2027-03-07" };
export const DEPLOYMENT = "https://ach-test.convex.cloud";

type As = ReturnType<T["withIdentity"]>;

/** A completed job worked by one cleaner, so Team Pay works out their pay (50% of the price). */
export async function worked(t: T, as: As, companyId: Id<"companies">, cleanerId: Id<"cleaners">, payCents: number, startsAt = JOB) {
  const place = await dispatchPlace(as, companyId);
  const priceCents = payCents * 2;
  const jobId = await dispatchJob(as, companyId, place, { priceCents, startsAt, endsAt: startsAt + 2 * HOUR });
  await t.run(async (ctx) => {
    await ctx.db.patch(jobId, { status: "completed", requiredCrew: 1 });
    for (const a of await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId)).collect()) await ctx.db.patch(a._id, { status: "cancelled" });
    const checkIn = startsAt + 5 * MIN;
    await ctx.db.insert("assignments", { companyId, jobId, cleanerId, status: "accepted", scope: "x", payCents, offeredAt: startsAt - 48 * HOUR, respondBy: startsAt - 24 * HOUR, respondedAt: startsAt - 47 * HOUR, role: "lead", checkIn: { at: checkIn }, completion: { submittedAt: checkIn + 2 * HOUR, incomplete: false } });
  });
  return jobId;
}

export async function approveAll(as: As, companyId: Id<"companies">) {
  await as.mutation(api.teamPay.refresh, { companyId });
  const rows = (await as.query(api.teamPay.overview, { companyId, filter: "review" })).rows.filter((r) => r.bindsTo);
  if (rows.length) await as.mutation(api.teamPay.approveMany, { companyId, items: rows.map((r) => ({ earningId: r.id, bindsTo: r.bindsTo! })) });
}

export async function directDeposit(t: T, companyId: Id<"companies">, cleanerId: Id<"cleaners">, memberId: Id<"members">, status: "recorded" | "confirmed" = "confirmed") {
  return t.run(async (ctx) => {
    for (const row of await ctx.db.query("payoutPreferences").withIndex("by_company_cleaner", (q) => q.eq("companyId", companyId).eq("cleanerId", cleanerId)).collect()) await ctx.db.patch(row._id, { status: "replaced" });
    return ctx.db.insert("payoutPreferences", { companyId, cleanerId, method: "bank_transfer", status, recordedAt: Date.now(), recordedBy: { kind: "member", memberId } });
  });
}

/** Runs what is due now, and what that sets off, without moving the clock on to the next watchdog or poll. */
export async function runDue(t: T) {
  for (let i = 0; i < 400; i += 1) {
    await vi.advanceTimersByTimeAsync(1);
    await t.finishInProgressScheduledFunctions();
    const due = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).some((f) => (f.state.kind === "pending" && f.scheduledTime <= Date.now()) || f.state.kind === "inProgress"));
    if (!due) return;
  }
  throw new Error("Scheduled work never settled.");
}

/** Moves the clock on in steps, running everything as it comes due. */
export async function later(t: T, ms: number, step = 5 * MIN) {
  for (let left = ms; left > 0; left -= step) {
    await vi.advanceTimersByTimeAsync(Math.min(step, left));
    await runDue(t);
  }
}

export async function achCompany(options: { availableCents?: number; feeCents?: number; t?: T; subject?: string; name?: string } = {}) {
  const t = options.t ?? start({ limits: true });
  const { as, companyId } = await company(t, options.subject ?? "owner-a", options.name ?? "Alpha Cleaning");
  const ownerId = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === companyId)!._id);
  const ana = await dispatchCleaner(as, companyId, "Ana Lopez");
  const ben = await dispatchCleaner(as, companyId, "Ben Ortiz");
  await worked(t, as, companyId, ana, 35000);
  await worked(t, as, companyId, ben, 23000);
  await approveAll(as, companyId);
  const preferences = { [ana]: await directDeposit(t, companyId, ana, ownerId), [ben]: await directDeposit(t, companyId, ben, ownerId) };

  const stripe = fakeStripeAch({ company: companyId, availableCents: options.availableCents ?? 58400, feeCents: options.feeCents });
  stripe.enroll(ana, "ana", { last4: "1111" });
  stripe.enroll(ben, "ben", { last4: "2222" });
  const config = {
    company: companyId as string, deployment: DEPLOYMENT, account: stripe.account, mode: "test" as "test" | "live", reserveCents: 200, maxRunCents: 100_000,
    destinations: { [ana]: { recipient: "acct_ana", bank: "usba_ana", preference: preferences[ana] as string }, [ben]: { recipient: "acct_ben", bank: "usba_ben", preference: preferences[ben] as string } } as Record<string, { recipient: string; bank: string; preference: string }>,
  };
  const configure = (change: Partial<typeof config> = {}) => {
    Object.assign(config, change);
    vi.stubEnv("ACH_CONFIG_" + companyId, JSON.stringify(config));
  };
  vi.stubEnv("CONVEX_CLOUD_URL", DEPLOYMENT);
  vi.stubEnv("ACH_SEND", "test");
  vi.stubEnv("ACH_KEY_" + companyId, "rk_test_fake_secret_value");
  vi.stubGlobal("fetch", stripe.request);
  configure();

  const refresh = async () => {
    const asked = await as.mutation(api.payAch.refresh, { companyId });
    await runDue(t);
    return asked;
  };
  type Ask = { who?: Id<"cleaners">[]; at?: number; asOf?: number };
  const ask = ({ who = [ana, ben], at, asOf = Date.now() }: Ask = {}) => ({ companyId, cleanerIds: who, ...PERIOD, route: "live_provider" as const, asOf, ...(at !== undefined ? { scheduledFor: at } : {}) });
  const preview = (input: Ask = {}) => as.query(api.payRelease.preview, ask(input));
  let keys = 0;
  /** Reviews and approves exactly what was reviewed, like the screen does. */
  const approve = async (input: Ask & { clientKey?: string } = {}) => {
    const args = ask(input);
    const p = await as.query(api.payRelease.preview, args);
    return as.mutation(api.payRelease.release, { ...args, bindsTo: p.bindsTo, clientKey: input.clientKey ?? `ach-run-key-${(keys += 1)}`, confirmed: true });
  };
  const payments = () => t.run((ctx) => ctx.db.query("teamPayments").withIndex("by_company_status", (q) => q.eq("companyId", companyId)).collect());
  const paymentOf = async (cleanerId: Id<"cleaners">) => (await payments()).filter((p) => p.cleanerId === cleanerId).at(-1)!;
  const runs = () => as.query(api.payRelease.batches, { companyId });
  const view = () => as.query(api.payRelease.view, { companyId, ...PERIOD, asOf: Date.now() });
  const ready = async (cleanerId: Id<"cleaners">) => (await view()).contractors.find((w) => w.cleanerId === cleanerId)!.readyCents;
  const notices = () => t.run(async (ctx) => (await ctx.db.query("memberNotices").collect()).filter((n) => n.companyId === companyId && n.dedupeKey.startsWith("ach:")));
  const cancel = (batchId: Id<"payReleaseBatches">) => as.mutation(api.payRelease.cancelScheduled, { companyId, batchId, reason: "Changed my mind" });
  const pump = () => t.mutation(internal.payRelease.pumpAch, { companyId });
  return { t, as, companyId, ownerId, ana, ben, stripe, config, configure, refresh, preview, approve, ask, payments, paymentOf, runs, view, ready, notices, cancel, pump, preferences };
}
export type AchCompany = Awaited<ReturnType<typeof achCompany>>;

/** What was sent for each contractor, as Stripe was asked: amount and bank, in order. */
export const asked = (s: AchCompany) => s.stripe.posts().map((c) => {
  const body = c.body as { amount: { value: number }; to: { payout_method: string } };
  return [body.to.payout_method, body.amount.value] as const;
});

/** Fifty contractors, each owed for `jobs` jobs copied from Ana's own, all enrolled: the largest run there can be. */
export async function crowd(s: AchCompany, jobs: number): Promise<Id<"cleaners">[]> {
  s.configure({ maxRunCents: 1_000_000_000 });
  const everyone = [s.ana, s.ben];
  for (let i = everyone.length; i < 50; i += 1) {
    const id = await dispatchCleaner(s.as, s.companyId, `Cleaner ${String(i).padStart(2, "0")}`);
    s.stripe.enroll(id, `c${i}`, { last4: String(3000 + i) });
    s.configure({ destinations: { ...s.config.destinations, [id]: { recipient: `acct_c${i}`, bank: `usba_c${i}`, preference: await directDeposit(s.t, s.companyId, id, s.ownerId) } } });
    everyone.push(id);
  }
  for (const cleanerId of everyone)
    await s.t.run(async (ctx) => {
      const { _id: earningId, _creationTime: made, ...earning } = (await ctx.db.query("earnings").collect()).find((e) => e.cleanerId === s.ana)!;
      const { _id: oldJob, _creationTime: madeJob, ...job } = (await ctx.db.get(earning.jobId))!;
      const { _id: oldAssignment, _creationTime: madeAssignment, ...assignment } = (await ctx.db.get(earning.assignmentId))!;
      void [earningId, made, oldJob, madeJob, oldAssignment, madeAssignment];
      const already = cleanerId === s.ana || cleanerId === s.ben ? 1 : 0;
      for (let i = already; i < jobs; i += 1) {
        const jobId = await ctx.db.insert("jobs", job);
        const assignmentId = await ctx.db.insert("assignments", { ...assignment, jobId, cleanerId });
        await ctx.db.insert("earnings", { ...earning, jobId, assignmentId, cleanerId });
      }
    });
  await s.refresh();
  return everyone;
}
