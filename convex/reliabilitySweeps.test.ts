/**
 * @vitest-environment edge-runtime
 *
 * One company's trouble stays its own (docs/reliability/44-stress-pass.md). Undecided approvals of every company expire in
 * one scheduled run: a proposal whose follow-through fails must not keep all the others waiting for good.
 *
 * And a scheduled job that reads the first rows of a list reaches what is behind them. Some rows keep their place for good
 * (a locked account nobody pays for, a company on hold): once there were as many of those as the job read, nothing after
 * them was ever handled again, for any company.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, dispatchJob, dispatchPlace, finishFileChecks, HOUR, NOW, runSteps, start, startWithLimits, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id, TableNames } from "./_generated/dataModel";
import { admitFile } from "./lib/files/intake";
import { liveQuoteFollowUp } from "./lib/workflows/quoteFollowUp";

const broken = vi.hoisted(() => ({ companyId: null as string | null }));
// What follows an expired Dispatch proposal, failing for one company: a record it needs is not as it should be.
vi.mock("./lib/dispatch/workflow", async (original) => {
  const real = await original<typeof import("./lib/dispatch/workflow")>();
  return { ...real, afterExpiry: async (...args: Parameters<typeof real.afterExpiry>) => { if (args[1].companyId === broken.companyId) throw new Error("A record this needs is missing."); return real.afterExpiry(...args); } };
});

// The same for what follows a text whose send never finished.
vi.mock("./lib/dispatch/delivery", async (original) => {
  const real = await original<typeof import("./lib/dispatch/delivery")>();
  return { ...real, afterMessageFailed: async (...args: Parameters<typeof real.afterMessageFailed>) => { if (args[1].companyId === broken.companyId) throw new Error("A record this needs is missing."); return real.afterMessageFailed(...args); } };
});

// The same for the application link a hiring reminder needs, and for the applicants whose interview reminder was looked at.
const reminded = vi.hoisted(() => [] as string[]);
vi.mock("./lib/recruiter/links", async (original) => {
  const real = await original<typeof import("./lib/recruiter/links")>();
  return { ...real, liveApplicantLink: async (...args: Parameters<typeof real.liveApplicantLink>) => { if (args[1].companyId === broken.companyId) throw new Error("A record this needs is missing."); return real.liveApplicantLink(...args); } };
});
vi.mock("./lib/recruiter/act", async (original) => {
  const real = await original<typeof import("./lib/recruiter/act")>();
  return { ...real, automate: async (...args: Parameters<typeof real.automate>) => { reminded.push(args[1]); return real.automate(...args); } };
});

describe("approvals nobody decided in time", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    broken.companyId = null;
  });

  it("expire for every other company when one company's can't be finished", { timeout: 60_000 }, async () => {
    const t = start();
    const made = [];
    for (const [owner, name] of [["owner-a", "Alpha Cleaning"], ["owner-b", "Bravo Cleaning"], ["owner-c", "Charlie Cleaning"]] as const) {
      const { as, companyId } = await company(t, owner, name);
      const place = await dispatchPlace(as, companyId);
      await dispatchCleaner(as, companyId, "Rosa");
      await dispatchJob(as, companyId, place, {});
      expect(await as.query(api.approvals.list, { companyId })).toHaveLength(1);
      made.push({ as, companyId });
    }
    broken.companyId = made[0]!.companyId;
    vi.setSystemTime(NOW + 48 * HOUR);
    await t.mutation(internal.approvals.expireDue, {});
    const left = async () => t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((row) => row.status === "pending").map((row) => row.companyId));
    expect(await left()).toEqual([made[0]!.companyId]);
    // Its own failure is not swallowed: it is tried in a step of its own, where the failure is recorded for staff.
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions().catch(() => undefined);
    const steps = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.name === "approvals:expireOne"));
    expect(steps.map((row) => row.state.kind)).toEqual(["failed"]);
    // Once what it needs is right again, the next run finishes it.
    broken.companyId = null;
    await t.mutation(internal.approvals.expireDue, {});
    expect(await left()).toEqual([]);
  });
});

const DAY = 24 * HOUR;
/** `count` rows of a table, each made from its place in line, in one write. The table's own rules check them as they are written. */
const rows = <N extends TableNames>(t: T, table: N, count: number, make: (i: number) => object) =>
  t.run(async (ctx) => {
    const ids: Id<N>[] = [];
    for (let i = 0; i < count; i += 1) ids.push(await ctx.db.insert(table, make(i) as never));
    return ids;
  });
/** The rows a sweep has just asked to be worked on, by the step it asked for. */
const asked = (t: T, step: string) => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.name === step).map((row) => row.args[0] as Record<string, unknown>));

describe("sends that never finished", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    broken.companyId = null;
  });

  it("are settled for every other company when what follows one company's can't be done", async () => {
    const t = start();
    const [first, second] = [await company(t, "owner-a", "Alpha Cleaning"), await company(t, "owner-b", "Bravo Cleaning")];
    const send = async (companyId: Id<"companies">, dedupeKey: string) => (await rows(t, "messages", 1, () => ({ companyId, purpose: "missed_call_reply", channel: "sms", to: "+15125550100", body: "Sorry we missed you.", status: "sending", attempts: 1, attemptedAt: NOW - HOUR, dedupeKey, queuedAt: NOW - HOUR })))[0]!;
    const [stuck, other] = [await send(first.companyId, "a"), await send(second.companyId, "b")];
    broken.companyId = first.companyId;
    await t.mutation(internal.messaging.sweepStuck, {});
    const status = async (id: Id<"messages">) => (await t.run((ctx) => ctx.db.get(id)))!.status;
    expect([await status(stuck), await status(other)]).toEqual(["sending", "unconfirmed"]);
    // Once what it needs is right again, the next run settles it.
    broken.companyId = null;
    await t.mutation(internal.messaging.sweepStuck, {});
    expect(await status(stuck)).toBe("unconfirmed");
  });
});

describe("a scheduled job reaches what is behind rows that keep their place in its list", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("asks for the move to $49 past the companies whose move is confirmed and whose first month still runs", async () => {
    const t = start();
    const [done, late] = [await company(t, "owner-a", "Alpha Cleaning"), await company(t, "owner-b", "Bravo Cleaning")];
    await t.action(internal.billing.syncCompany, { companyId: late.companyId });
    const intro = { env: "sandbox" as const, state: "claimed" as const, offerVersion: "1", reservedAt: NOW, reservedUntil: NOW, claimedAt: NOW, updatedAt: NOW };
    await rows(t, "recruiterIntros", 200, () => ({ ...intro, companyId: done.companyId, switchRequestedAt: NOW, switchConfirmedAt: NOW }));
    const [introId] = await rows(t, "recruiterIntros", 1, () => ({ ...intro, companyId: late.companyId, switchNextAt: NOW }));
    await t.run(async (ctx) => ctx.db.patch((await ctx.db.query("billingAccounts").withIndex("by_company_env", (q) => q.eq("companyId", late.companyId)).first())!._id, { plan: "recruiter", autumnPlanId: "recruiter_intro" }));
    await t.mutation(internal.recruiterOffer.sweep, {});
    await runSteps(t, { "recruiterOffer:sweep": internal.recruiterOffer.sweep });
    expect(await asked(t, "recruiterOffer:scheduleSwitch")).toEqual([{ introId }]);
  });

  it("stops the systems of an account locked for 7 days past the accounts nobody ever paid for", async () => {
    const t = start();
    const [gone, unpaid] = [await company(t, "owner-a", "Alpha Cleaning"), await company(t, "owner-b", "Bravo Cleaning")];
    const owed = { env: "sandbox" as const, attempts: 4, amountCents: 29900, currency: "usd", hostedUrl: null, nextAttemptAt: null, events: [], updatedAt: NOW };
    await rows(t, "billingDunning", 200, (i) => ({ ...owed, companyId: gone.companyId, invoiceId: `in_old_${i}`, firstFailedAt: NOW - 90 * DAY, lastFailedAt: NOW - 80 * DAY, lockedAt: NOW - 80 * DAY, stoppedAt: NOW - 73 * DAY, priorPausedAgents: [] }));
    await rows(t, "billingDunning", 1, () => ({ ...owed, companyId: unpaid.companyId, invoiceId: "in_new", firstFailedAt: NOW - 16 * DAY, lastFailedAt: NOW - 10 * DAY, lockedAt: NOW - 8 * DAY }));
    await t.run((ctx) => ctx.db.patch(unpaid.companyId, { billingLockedAt: NOW - 8 * DAY }));
    await t.mutation(internal.billingLock.sweep, {});
    await runSteps(t, { "billingLock:sweep": internal.billingLock.sweep });
    expect(await t.run((ctx) => ctx.db.get(unpaid.companyId))).toMatchObject({ billingStoppedAt: expect.any(Number) });
  });

  it("reminds every company of its team pay review day, past the first 500 with a schedule", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const by = (await t.run((ctx) => ctx.db.query("members").first()))!._id;
    const schedule = { companyId, startOn: "2027-03-01", time: "09:00", updatedBy: by, updatedAt: NOW };
    await rows(t, "payReleaseSettings", 500, () => ({ ...schedule, cadence: "manual" }));
    await rows(t, "payReleaseSettings", 1, () => ({ ...schedule, cadence: "weekly" }));
    vi.setSystemTime(NOW + 6 * HOUR);
    await t.mutation(internal.payRelease.remindSweep, {});
    await runSteps(t, { "payRelease:remindSweep": internal.payRelease.remindSweep });
    expect(await t.run((ctx) => ctx.db.query("payReleaseReminders").collect())).toMatchObject([{ companyId, reviewOn: "2027-03-01", status: "open" }]);
  });

  it("ends complimentary months that are over, past the first 500 founding partners", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const [invitedBy] = await rows(t, "staff", 1, () => ({ email: "staff@example.com", name: "Sam", role: "admin", status: "active", addedAt: NOW, addedBy: "test" }));
    const grant = (i: number) => ({ offerId: "founding", offerVersion: "1", months: 12, email: `partner-${i}@example.com`, contactName: "Dana", companyName: "Alpha", cc: [], publicId: `grant-${i}`, state: "active" as const, invitedAt: NOW, invitedBy, delivery: { state: "sent", at: NOW, sendNumber: 1, attempts: 1, cc: [] }, companyId, log: [], updatedAt: NOW });
    await rows(t, "foundingPartnerGrants", 500, (i) => ({ ...grant(i), endsAt: NOW + 200 * DAY }));
    const [grantId] = await rows(t, "foundingPartnerGrants", 1, () => ({ ...grant(500), endsAt: NOW - DAY }));
    await t.mutation(internal.foundingPartners.sweep, {});
    await runSteps(t, { "foundingPartners:sweep": internal.foundingPartners.sweep });
    expect(await asked(t, "foundingPartners:endPlan")).toEqual([{ grantId }]);
  });

  it("finishes a released partner payout past the ones whose batch is still a draft", async () => {
    const t = start();
    const { partnerId, draft, released } = await t.run(async (ctx) => {
      const by = await ctx.db.insert("staff", { email: "staff@example.com", name: "Sam", role: "admin", status: "active", addedAt: NOW, addedBy: "test" } as never);
      const partnerId = await ctx.db.insert("partners", { userId: "u", issuer: "i", email: "p@example.com", name: "Pat", kind: "individual", channels: [], country: "US", code: "pat", source: "external", status: "active", approvedForPayout: true, termsVersion: 1, payoutsEnabled: true, payoutDetailsSubmitted: true, createdAt: NOW, updatedAt: NOW });
      const batch = { preparedBy: by, createdAt: NOW - 3 * DAY };
      return { partnerId, draft: await ctx.db.insert("partnerPayoutBatches", { ...batch, status: "draft", period: "2027-01" }), released: await ctx.db.insert("partnerPayoutBatches", { ...batch, status: "released", period: "2027-02", releasedAt: NOW - 2 * DAY }) };
    });
    const payout = { partnerId, cents: 7475, status: "reserved" as const, stripeAccountId: "acct_1", attempts: 0, createdAt: NOW - 3 * DAY };
    await rows(t, "partnerPayouts", 100, (i) => ({ ...payout, batchId: draft, idempotencyKey: `draft-${i}`, updatedAt: NOW - 3 * DAY }));
    const [payoutId] = await rows(t, "partnerPayouts", 1, () => ({ ...payout, batchId: released, idempotencyKey: "released", updatedAt: NOW - 2 * DAY }));
    await t.mutation(internal.partners.sweepPayouts, {});
    await runSteps(t, { "partners:sweepPayouts": internal.partners.sweepPayouts });
    expect(await asked(t, "partners:sendPayout")).toEqual([{ payoutId }]);
  });

  it("goes on with a due sales reminder past the ones that stay planned while a person holds the conversation", async () => {
    const t = start();
    const [held, waiting] = [await company(t, "owner-a", "Alpha Cleaning"), await company(t, "owner-b", "Bravo Cleaning")];
    const reminder = async (companyId: Id<"companies">, key: string, dueAt: number) =>
      t.run(async (ctx) => {
        const customerId = await ctx.db.insert("customers", { companyId, name: "Dana Reed", kind: "home", status: "active", createdAt: NOW } as never);
        const opportunityId = await ctx.db.insert("salesOpportunities", { companyId, title: "House cleaning", segment: "residential", customerId, stage: "qualifying", followUps: "on", createdAt: NOW, updatedAt: NOW } as never);
        return ctx.db.insert("salesFollowUps", { companyId, opportunityId, customerId, purpose: "quote", attempt: 1, maxAttempts: 3, dueAt, status: "scheduled", reason: "No answer yet", preview: "Hi", key, basis: {}, createdBy: { kind: "system" }, createdAt: NOW } as never) as Promise<Id<"salesFollowUps">>;
      });
    for (let i = 0; i < 100; i += 1) {
      const followUpId = await reminder(held.companyId, `held-${i}`, NOW - 5 * DAY);
      await t.run(async (ctx) => {
        const { opportunityId } = (await ctx.db.get(followUpId))!;
        await ctx.db.insert("salesRuns", { companyId: held.companyId, opportunityId, trigger: "follow_up_due", key: `follow-up:${followUpId}`, status: "skipped", steps: [], attempt: 1, startedAt: NOW - 5 * DAY, createdAt: NOW - 5 * DAY } as never);
      });
    }
    const followUpId = await reminder(waiting.companyId, "waiting", NOW - DAY);
    await t.mutation(internal.salesAgent.sweep, {});
    await runSteps(t, { "salesAgent:sweep": internal.salesAgent.sweep, "salesAgent:dueReminders": internal.salesAgent.dueReminders });
    expect(await asked(t, "salesFollowUps:due")).toContainEqual({ followUpId });
  });

  it("goes on with Quality's blocked work once a company resumes, past a company that stays paused", async () => {
    const t = start();
    const [paused, resumed] = [await company(t, "owner-a", "Alpha Cleaning"), await company(t, "owner-b", "Bravo Cleaning")];
    await t.run(async (ctx) => {
      await ctx.db.patch(paused.companyId, { pausedAgents: ["quality"], plan: "expand" });
      await ctx.db.patch(resumed.companyId, { plan: "expand" });
    });
    const run = { kind: "completion_submitted" as const, status: "blocked" as const, attempts: 1, checked: [], found: [], next: [], queuedAt: NOW - DAY };
    await rows(t, "qualityRuns", 200, (i) => ({ ...run, companyId: paused.companyId, key: `paused-${i}`, nextAttemptAt: NOW - 2 * DAY }));
    const [runId] = await rows(t, "qualityRuns", 1, () => ({ ...run, companyId: resumed.companyId, key: "resumed", nextAttemptAt: NOW - DAY }));
    await t.mutation(internal.qualityWork.sweep, {});
    await runSteps(t, { "qualityWork:sweep": internal.qualityWork.sweep, "qualityWork:resumeBlocked": internal.qualityWork.resumeBlocked });
    expect(await t.run((ctx) => ctx.db.get(runId!))).toMatchObject({ status: "queued" });
  });

  it("reports booked jobs to Meta for every company that turned it on, past the first 500 connected", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const by = (await t.run((ctx) => ctx.db.query("members").first()))!._id;
    const grant = { companyId, capability: "conversions" as const, status: "connected" as const, appId: "1", site: "test", scopes: [], assets: [], simulated: true, createdAt: NOW, updatedAt: NOW };
    await rows(t, "marketingMetaGrants", 500, () => grant);
    const [grantId] = await rows(t, "marketingMetaGrants", 1, () => ({ ...grant, sending: { on: true, stages: [], agreedBy: by, agreedAt: NOW } }));
    await t.mutation(internal.marketingConversions.sweep, {});
    await runSteps(t, { "marketingConversions:sweep": internal.marketingConversions.sweep });
    expect(await asked(t, "marketingConversions:collect")).toEqual([{ grantId }]);
  });

  it("ends a workflow test that ran its full length, past 200 others that are still running", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const by = (await t.run((ctx) => ctx.db.query("members").first()))!._id;
    const { revision, settings } = await t.run(async (ctx) => liveQuoteFollowUp((await ctx.db.get(companyId))!));
    const [testRunId] = await rows(t, "workflowTestRuns", 1, () => ({ companyId, workflowKey: "sales.quote_follow_up", settings, fingerprint: "x", cases: [], passed: true, by, at: NOW }));
    const test = { companyId, workflowKey: "sales.quote_follow_up" as const, revision, field: "steps", label: "Reminders", before: "2", after: "3", settings, draftVersion: 1, testRunId: testRunId!, status: "running" as const, startedBy: by };
    await rows(t, "workflowTests", 200, () => ({ ...test, startedAt: NOW - DAY }));
    const [testId] = await rows(t, "workflowTests", 1, () => ({ ...test, startedAt: NOW - 61 * DAY }));
    await t.mutation(internal.workflowsTests.guard, {});
    await runSteps(t, { "workflowsTests:guard": internal.workflowsTests.guard, "workflowsTests:guardOne": internal.workflowsTests.guardOne });
    expect(await t.run((ctx) => ctx.db.get(testId!))).toMatchObject({ status: "ended", endReason: "full_length" });
  });

  it("reads a customer's message to Care that waits right behind a thousand of a company that paused it", async () => {
    const t = start();
    const [paused, other] = [await company(t, "owner-a", "Alpha Cleaning"), await company(t, "owner-b", "Bravo Cleaning")];
    await t.run((ctx) => ctx.db.patch(paused.companyId, { pausedAgents: ["customer-care"] }));
    const run = { kind: "read" as const, status: "queued" as const, attempts: 0 };
    await rows(t, "careRuns", 1000, (i) => ({ ...run, companyId: paused.companyId, key: `paused-${i}`, queuedAt: NOW - DAY + i }));
    const [runId] = await rows(t, "careRuns", 1, () => ({ ...run, companyId: other.companyId, key: "waiting", queuedAt: NOW - HOUR }));
    await t.mutation(internal.clientCareWork.sweep, {});
    await runSteps(t, { "clientCareWork:sweepFrom": internal.clientCareWork.sweepFrom });
    expect(await asked(t, "clientCareWork:read")).toEqual([{ runId }]);
  });

  it("goes on preparing Recruiter past companies whose Recruiter ended while theirs was being prepared", async () => {
    const t = start();
    const [ended, paying] = [await company(t, "owner-a", "Alpha Cleaning"), await company(t, "owner-b", "Bravo Cleaning")];
    await t.run((ctx) => ctx.db.patch(paying.companyId, { plan: "recruiter" }));
    const by = (await t.run((ctx) => ctx.db.query("members").first()))!._id;
    const task = { key: "application" as const, version: 1, state: "retrying" as const, attempts: 1, nextAt: NOW - DAY, words: "Trying again.", missing: [], updatedAt: NOW };
    const row = { status: "in_progress" as const, stage: "company" as const, startedBy: by, origin: "purchase" as const, answers: { later: [] }, version: 1, revision: 1, tasks: [task], milestones: { startedAt: NOW - 9 * DAY }, updatedAt: NOW };
    await rows(t, "recruiterOnboardings", 50, () => ({ ...row, companyId: ended.companyId, nextAt: NOW - 2 * DAY }));
    const [onboardingId] = await rows(t, "recruiterOnboardings", 1, () => ({ ...row, companyId: paying.companyId, nextAt: NOW - DAY }));
    await t.mutation(internal.recruiterOnboarding.sweep, {});
    await runSteps(t, { "recruiterOnboarding:sweep": internal.recruiterOnboarding.sweep });
    expect(await asked(t, "recruiterOnboarding:execute")).toEqual([{ onboardingId, key: "application", version: 1 }]);
  });

  it("goes on building a paid company's workspace past 50 that are suspended", async () => {
    const t = start();
    const [suspended, paid] = [await company(t, "owner-a", "Alpha Cleaning"), await company(t, "owner-b", "Bravo Cleaning")];
    await t.run((ctx) => ctx.db.patch(suspended.companyId, { suspendedAt: NOW - DAY }));
    const by = (await t.run((ctx) => ctx.db.query("members").first()))!._id;
    const [intentId] = await rows(t, "billingIntents", 1, () => ({ companyId: paid.companyId, env: "sandbox", kind: "plan_change", stage: "done", memberId: by, createdAt: NOW, updatedAt: NOW }));
    const setup = (companyId: Id<"companies">, at: number) => ({ companyId, status: "entered", step: "plan", methods: [], secondary: [], answers: {}, skipped: [], revision: 1, attempt: { intentId, memberId: by, plan: "operate", revision: 1, inputsKey: "x", selection: [], returnTo: "/app", state: "verified", createdAt: at, expiresAt: at + DAY, verifiedAt: at }, milestones: { startedAt: at }, updatedAt: at }) as never;
    await rows(t, "companySetups", 50, () => setup(suspended.companyId, NOW - 3 * DAY));
    await rows(t, "companySetups", 1, () => setup(paid.companyId, NOW - 2 * DAY));
    await t.mutation(internal.setup.sweepAttempts, {});
    await runSteps(t, { "setup:sweepAttempts": internal.setup.sweepAttempts });
    expect(await asked(t, "setup:runContinue")).toEqual([{ companyId: paid.companyId, intentId }]);
  });

  it("clears who had a conversation open past 500 who still have one open", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const memberId = (await t.run((ctx) => ctx.db.query("members").first()))!._id;
    const [conversationId] = await rows(t, "smsConversations", 1, () => ({ companyId, address: "+15125550100", provider: "quo", sender: "+15125550199", owner: { kind: "agents" }, ownerReason: "New", ownerChangedAt: NOW, createdAt: NOW }));
    const open = { companyId, conversationId: conversationId!, memberId, typing: false };
    await rows(t, "inboxPresence", 500, () => ({ ...open, at: NOW }));
    await rows(t, "inboxPresence", 1, () => ({ ...open, at: NOW - 2 * DAY }));
    await t.mutation(internal.inbox.sweepPresence, {});
    await runSteps(t, { "inbox:sweepPresence": internal.inbox.sweepPresence });
    expect(await t.run(async (ctx) => (await ctx.db.query("inboxPresence").collect()).length)).toBe(500);
  });

  it("renews every Gmail notice that is about to end, past 5,000 mailboxes", async () => {
    vi.stubEnv("GOOGLE_PUBSUB_TOPIC", "projects/test/topics/gmail");
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const by = (await t.run((ctx) => ctx.db.query("members").first()))!._id;
    const mailbox = { companyId, provider: "gmail" as const, address: "jobs@example.com", sources: [], processFrom: NOW, createdBy: by, createdAt: NOW, failures: 0 };
    await rows(t, "mailboxConnections", 5000, () => ({ ...mailbox, status: "disconnected" }));
    const [connectionId] = await rows(t, "mailboxConnections", 1, () => ({ ...mailbox, status: "connected", watchExpiresAt: NOW + HOUR }));
    await t.mutation(internal.recruiterGmailWatch.sweep, {});
    await runSteps(t, { "recruiterGmailWatch:sweep": internal.recruiterGmailWatch.sweep });
    vi.unstubAllEnvs();
    expect(await asked(t, "recruiterGmailWatch:ensure")).toEqual([{ connectionId }]);
  });

  it("reads every custom email domain, past ones the email service never answers for", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const by = (await t.run((ctx) => ctx.db.query("members").first()))!._id;
    const domain = { companyId, status: "pending" as const, authorityConfirmedAt: NOW, requestedBy: by, requestedAt: NOW };
    await rows(t, "emailDomains", 100, (i) => ({ ...domain, domain: `quiet-${i}.example.com`, updatedAt: NOW - 3 * DAY }));
    const [domainId] = await rows(t, "emailDomains", 1, () => ({ ...domain, domain: "alpha.example.com", updatedAt: NOW - DAY }));
    for (let hour = 0; hour < 2; hour += 1) {
      vi.setSystemTime(NOW + hour * HOUR);
      await t.mutation(internal.emailDomains.sweep, {});
    }
    expect(await asked(t, "emailDomains:verify")).toContainEqual({ domainId, ask: true });
  });
});

describe("a file that was quarantined and deleted", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  /** A file that isn't what it says it is: held when it is checked, and its contents deleted 30 days later. The record it came with keeps its id. */
  const heldFile = async (t: T, companyId: Id<"companies">) => {
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["<html>not a document</html>"], { type: "application/pdf" })));
    await t.run((ctx) => admitFile(ctx, { storageId, policy: "document", source: "email.attachment", companyId, fromLink: true }));
    await finishFileChecks(t);
    return storageId;
  };

  it("doesn't keep the ones held after it from being deleted 30 days later, once 100 were", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const storageId = await heldFile(t, companyId);
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...held } = (await ctx.db.query("fileChecks").first())!;
      void [_id, _creationTime];
      for (let i = 0; i < 100; i += 1) await ctx.db.insert("fileChecks", { ...held, updatedAt: NOW - 40 * DAY, deletedAt: NOW - 40 * DAY });
    });
    vi.setSystemTime(NOW + 31 * DAY);
    await t.mutation(internal.fileChecks.sweep, {});
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).toBeNull();
  });

  it("doesn't stop received email from being picked up again, or removed on time, for every company", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const storageId = await heldFile(t, companyId);
    const email = { receivedAt: NOW, from: "someone@example.com", to: ["alpha@example.com"], attempts: 0 };
    const [old] = await rows(t, "emailInbound", 1, () => ({ ...email, providerEmailId: "old", status: "filed", companyId, text: "Hello", purgeAfter: NOW + 90 * DAY, attachments: [{ providerAttachmentId: "a", filename: "invoice.pdf", contentType: "application/pdf", storageId, state: "stored" }] }));
    vi.setSystemTime(NOW + 91 * DAY);
    await t.mutation(internal.fileChecks.sweep, {});
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).toBeNull();
    // A customer's email whose reading stopped, at any company.
    const [stalled] = await rows(t, "emailInbound", 1, () => ({ ...email, receivedAt: Date.now() - HOUR, providerEmailId: "stalled", status: "processing", attempts: 1, nextAttemptAt: Date.now() - HOUR, purgeAfter: Date.now() + 90 * DAY }));
    await t.mutation(internal.emailInbound.sweep, {});
    expect(await asked(t, "emailInbound:fetchAndFile")).toEqual([{ inboundId: stalled }]);
    expect(await t.run((ctx) => ctx.db.get(old!))).toMatchObject({ purgedAt: expect.any(Number) });
  });

  it("doesn't stop applicants' files from being read again for every company, when nobody finished the import it was in", async () => {
    const t = start();
    const [left, other] = [await company(t, "owner-a", "Alpha Cleaning"), await company(t, "owner-b", "Bravo Cleaning")];
    const by = async (companyId: Id<"companies">) => (await t.run((ctx) => ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first()))!._id;
    const storageId = await heldFile(t, left.companyId);
    const file = async (companyId: Id<"companies">, status: "unreadable" | "reading", at: number, storageId: Id<"_storage">) => {
      const uploadedBy = await by(companyId);
      const [importId] = await rows(t, "applicantImports", 1, () => ({ companyId, createdBy: uploadedBy, origin: "directory", status: status === "reading" ? "reading" : "review", groups: [], clientKey: "import", createdAt: at, updatedAt: at }));
      const [id] = await rows(t, "applicantDocuments", 1, () => ({ companyId, importId: importId!, origin: { kind: "upload" }, storageId, fileName: "resume.pdf", size: 27, sha256: "x", clientKey: "file", status, version: 1, current: true, attempts: 1, readingSince: at, uploadedBy, createdAt: at }));
      return { importId: importId!, documentId: id! };
    };
    // Looked at a day after the file was held, and then left alone for 30 days.
    const { importId } = await file(left.companyId, "unreadable", NOW + DAY, storageId);
    vi.setSystemTime(NOW + 32 * DAY);
    await t.mutation(internal.fileChecks.sweep, {});
    const { documentId } = await file(other.companyId, "reading", Date.now() - HOUR, await t.run((ctx) => ctx.storage.store(new Blob(["resume"]))));
    await t.mutation(internal.applicantBriefs.sweep, {});
    expect(await t.run((ctx) => ctx.db.get(documentId))).toMatchObject({ status: "needs_attention" });
    expect(await t.run((ctx) => ctx.db.get(importId))).toMatchObject({ status: "discarded" });
  });
});

describe("one company with a lot of work", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("doesn't stop booked jobs from being reported to Google for every company, under the backend's limits on one step", async () => {
    const t = startWithLimits();
    const customers: Id<"customers">[] = [];
    const companies: Id<"companies">[] = [];
    for (const [i, name] of ["Alpha Cleaning", "Bravo Cleaning", "Charlie Cleaning", "Delta Cleaning"].entries()) {
      const { companyId } = await company(t, `owner-${i}`, name);
      companies.push(companyId);
      customers.push(
        await t.run(async (ctx) => {
          const by = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!._id;
          await ctx.db.insert("googleSettings", { companyId, conversionConsent: { adUserData: true, adPersonalization: false, basis: "Booking form", recordedBy: by, recordedAt: NOW }, updatedAt: NOW });
          await ctx.db.insert("googleConnections", { companyId, feature: "conversions", googleSub: `sub-${i}`, email: "ads@example.com", status: "connected", grantedScopes: [], connectedBy: by, connectedAt: NOW });
          return ctx.db.insert("customers", { companyId, name: "Dana Reed", kind: "home", status: "active", createdAt: NOW });
        }),
      );
    }
    // Three companies with 500 ad leads each in the last 90 days, none booked; and one with a lead that did book.
    const lead = (i: number, n: number) => ({ companyId: companies[i]!, source: "lead_form" as const, externalId: `lead-${n}`, gclid: `gclid-${n}`, customerId: customers[i]!, receivedAt: NOW - DAY + n });
    for (const i of [0, 1, 2]) await rows(t, "googleLeads", 500, (n) => lead(i, n));
    await rows(t, "googleLeads", 1, () => lead(3, 0));
    await t.run(async (ctx) => {
      const propertyId = await ctx.db.insert("properties", { companyId: companies[3]!, customerId: customers[3]!, kind: "home", address: { line1: "1 Main St", city: "Austin", region: "TX", postalCode: "78701" }, status: "active", createdAt: NOW } as never);
      await ctx.db.insert("jobs", { companyId: companies[3]!, customerId: customers[3]!, propertyId, serviceType: "standard", scope: "Clean", requiredSkills: [], startsAt: NOW + DAY, endsAt: NOW + DAY + HOUR, status: "scheduled", priceCents: 16000, createdAt: NOW } as never);
    });
    await t.mutation(internal.googleAds.sweepConversions, {});
    await runSteps(t, { "googleAds:sweepConversions": internal.googleAds.sweepConversions, "googleAds:companyConversions": internal.googleAds.companyConversions });
    expect(await t.run((ctx) => ctx.db.query("googleConversions").collect())).toMatchObject([{ companyId: companies[3], status: "queued", valueCents: 16000 }]);
  });
});

describe("one company whose record is broken", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    broken.companyId = null;
  });

  /** The steps of their own that a page which failed asked for. Alpha's fails again there, where staff see it. */
  const eachAlone = async (t: T) => {
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions().catch(() => undefined);
  };
  /** Alpha, whose record the test breaks, and Bravo, which comes after it. */
  const two = async (t: T) => [await company(t, "owner-a", "Alpha Cleaning"), await company(t, "owner-b", "Bravo Cleaning")] as const;
  const customerOf = async (t: T, companyId: Id<"companies">) => (await rows(t, "customers", 1, () => ({ companyId, name: "Dana Reed", kind: "home", email: "dana@example.com", status: "active", createdAt: NOW })))[0]!;

  it("doesn't stop team earnings from being worked out for everyone else", async () => {
    const t = start();
    const [alpha, bravo] = await two(t);
    const visit = async (companyId: Id<"companies">, as: typeof alpha.as, startsAt: number) => {
      const cleanerId = await dispatchCleaner(as, companyId, "Rosa", { shareBps: 5000 });
      const jobId = await dispatchJob(as, companyId, await dispatchPlace(as, companyId), {});
      await t.run(async (ctx) => {
        await ctx.db.patch(jobId, { status: "completed", startsAt, endsAt: startsAt + 2 * HOUR });
        for (const row of await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId)).collect()) await ctx.db.delete(row._id);
        await ctx.db.insert("assignments", { companyId, jobId, cleanerId, status: "accepted", scope: "x", payCents: 12000, offeredAt: startsAt - DAY, respondBy: startsAt, respondedAt: startsAt - DAY, role: "lead", checkIn: { at: startsAt }, completion: { submittedAt: startsAt + 2 * HOUR, incomplete: false } });
      });
      return jobId;
    };
    await visit(alpha.companyId, alpha.as, NOW - 2 * DAY);
    const jobId = await visit(bravo.companyId, bravo.as, NOW - DAY);
    await t.run((ctx) => ctx.db.delete(alpha.companyId));
    await t.mutation(internal.teamPay.sweep, {});
    await eachAlone(t);
    expect(await t.run((ctx) => ctx.db.query("earnings").collect())).toMatchObject([{ companyId: bravo.companyId, jobId }]);
  });

  it("doesn't stop payment reminders from being prepared for everyone else", async () => {
    const t = start();
    const [alpha, bravo] = await two(t);
    const invoice = async (companyId: Id<"companies">, dueAt: number) => {
      const customerId = await customerOf(t, companyId);
      const [id] = await rows(t, "invoices", 1, () => ({ companyId, customerId, number: "INV-1", status: "open", lines: [], taxRateBps: 0, totals: { subtotalCents: 10000, discountCents: 0, taxCents: 0, totalCents: 10000, creditedCents: 0, paidCents: 0, refundedCents: 0, processingCents: 0, balanceCents: 10000 }, revision: 1, issuedAt: NOW - 30 * DAY, dueAt, createdAt: NOW, updatedAt: NOW }));
      return { id: id!, customerId };
    };
    const first = await invoice(alpha.companyId, NOW - 3 * DAY);
    const second = await invoice(bravo.companyId, NOW - 2 * DAY);
    await t.run((ctx) => ctx.db.delete(first.customerId));
    await t.mutation(internal.financeMessages.sweep, {});
    await eachAlone(t);
    expect(await t.run((ctx) => ctx.db.query("financeMessages").collect())).toMatchObject([{ companyId: bravo.companyId, invoiceId: second.id, stage: "overdue_1", status: "draft" }]);
  });

  it("doesn't stop reminders of approvals about to run out for everyone else", async () => {
    const t = start();
    const [alpha, bravo] = await two(t);
    await t.run((ctx) => ctx.db.patch(alpha.companyId, { timezone: "Nowhere/City" }));
    const [approvalId] = await rows(t, "approvals", 1, () => ({ companyId: bravo.companyId, agent: "dispatch", action: "dispatch.offer", summary: "Ask Rosa", reason: "She is free", status: "pending", decideBy: NOW + HOUR, createdAt: NOW - DAY }));
    await t.mutation(internal.notifications.hourly, {});
    await eachAlone(t);
    expect(await t.run((ctx) => ctx.db.get(approvalId!))).toMatchObject({ expiryRemindedAt: expect.any(Number) });
  });

  /** Someone invited to apply three weeks ago whose link has closed. */
  const invited = async (t: T, companyId: Id<"companies">, invitedAt: number) => {
    const createdBy = (await t.run((ctx) => ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first()))!._id;
    const [applicantId] = await rows(t, "applicants", 1, () => ({ companyId, name: "Lee Wong", createdAt: NOW }));
    const [needId] = await rows(t, "hiringNeeds", 1, () => ({ companyId, title: "House Cleaner", titleAliases: [], responsibilities: "Clean", serviceTypes: [], location: "Austin", coverageAreas: [], requiredAvailability: "", requiredSkills: [], engagement: "contractor", openings: 1, questions: [], criteria: [], status: "open", createdBy, createdAt: NOW }));
    const [applicationId] = await rows(t, "applications", 1, () => ({ companyId, applicantId: applicantId!, needId: needId!, source: "direct", appliedAt: invitedAt, stage: "invited", contact: { status: "missing", evidence: [] }, facts: [], followUpsSent: 0, invitedAt, createdAt: NOW }));
    return applicationId!;
  };

  it("doesn't stop unfinished applications from being followed up for everyone else", async () => {
    const t = start();
    const [alpha, bravo] = await two(t);
    await invited(t, alpha.companyId, NOW - 21 * DAY);
    const applicationId = await invited(t, bravo.companyId, NOW - 20 * DAY);
    broken.companyId = alpha.companyId;
    await t.mutation(internal.recruiter.followUps, {});
    await eachAlone(t);
    expect(await t.run((ctx) => ctx.db.get(applicationId))).toMatchObject({ nextAction: { by: "owner", what: expect.stringContaining("The application link has closed") } });
  });

  it("looks at every interview coming up, past 300 whose reminder already went", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const [done, waiting] = [await invited(t, companyId, NOW - DAY), await invited(t, companyId, NOW - DAY)];
    const interview = { companyId, status: "confirmed" as const, reschedules: 0, createdAt: NOW };
    await rows(t, "interviews", 300, (i) => ({ ...interview, applicationId: done, startsAt: NOW + HOUR + i, reminderQueuedAt: NOW - HOUR }));
    await rows(t, "interviews", 1, () => ({ ...interview, applicationId: waiting, startsAt: NOW + 3 * HOUR }));
    reminded.length = 0;
    await t.mutation(internal.recruiter.interviewReminders, {});
    await runSteps(t, { "recruiter:interviewReminders": internal.recruiter.interviewReminders });
    expect(reminded).toEqual([waiting]);
  });
});

describe("saved cards due to be charged for a finished visit", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });

  // One whose invoice no longer finds it (its customer was merged into another) is never cleared, and kept its place among the first 100.
  it("are looked at past a hundred that can't be settled", { timeout: 60_000 }, async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const place = await dispatchPlace(as, companyId);
    const last = await t.run(async (ctx) => {
      const by = (await ctx.db.query("members").first())!._id;
      const invoice = () => ctx.db.insert("invoices", { companyId, customerId: place.customerId, status: "open", lines: [], taxRateBps: 0, totals: { subtotalCents: 0, discountCents: 0, taxCents: 0, totalCents: 0, paidCents: 0, processingCents: 0, refundedCents: 0, creditedCents: 0, balanceCents: 0 }, revision: 0, createdBy: by, createdAt: NOW, updatedAt: NOW });
      let id = await invoice();
      for (let i = 0; i < 101; i += 1) {
        id = await invoice();
        await ctx.db.insert("paymentAuthorizations", { companyId, customerId: place.customerId, scope: { kind: "plan", sessionId: "00000000000000000bookingSessions" as Id<"bookingSessions"> }, words: "Charge my card after each visit.", wordsHash: "h", maxCents: 1, status: "active", stripe: { accountId: "acct_x", livemode: false }, grantedAt: NOW, collectAt: NOW - 3 * HOUR + i, collectInvoiceId: id, createdAt: NOW, updatedAt: NOW });
      }
      return id;
    });
    await t.mutation(internal.financeAutopay.sweep, {});
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    const asked = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.name === "financeAutopay:run").map((row) => (row.args[0] as { invoiceId: string }).invoiceId));
    expect(asked).toContain(last);
    expect(new Set(asked).size).toBe(asked.length);
  });
});
