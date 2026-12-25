/**
 * @vitest-environment edge-runtime
 *
 * "Invite former customers back" through the real functions (docs/workflows/13-return-offers.md): the owner's rule
 * "Invite former customers 30 days after their last service, up to 5 a week, with one follow-up after 3 days."
 * Retention's own sweep, cases, Approvals and outbox do the work. Every offer waits for a person, even with the
 * permission set to act by itself. Fictional people only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { careSetup } from "../tests/careHarness";
import { dispatchTestEnv, flush } from "../tests/dispatchHarness";
import { addMember, person, staffWith, workflowsOffByDefault } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ReturnOfferSettings } from "./lib/retention/returnOfferRule";
import { returnOfferScenarios, simulateReturnOffer } from "./lib/workflows/returnOffersSim";
import { armFor } from "./lib/workflows/tests";

const DAY = 24 * 3_600_000;
const RULE: ReturnOfferSettings = { afterDays: 30, perWeek: 5, followUpDays: 3 };
const OFFER = /It's been a while since your last .*If you'd like us back, reply here/;
const FOLLOW_UP = /one more note from .*there's no need to answer/;

async function setup() {
  const s = await careSetup();
  const { companyId, as, t } = s;
  const staff = person("staff-ada");
  await staffWith(t, staff, []);
  const enable = () => t.withIdentity(staff).mutation(api.workflows.setEnabled, { companyId, enabled: true });
  const view = () => as.query(api.workflowsRetention.returnOffers, { companyId });
  const draft = async (settings: ReturnOfferSettings) => {
    const current = await view();
    const { version } = await as.mutation(api.workflowsRetention.saveDraft, { companyId, settings, expectedVersion: current.draft?.version ?? null });
    const run = await as.mutation(api.workflowsRetention.testRun, { companyId, draftVersion: version });
    expect(run.passed, JSON.stringify(run.runs.filter((row) => !row.passed).map((row) => row.broken))).toBe(true);
    return version;
  };
  const publish = async (settings: ReturnOfferSettings) => (await as.mutation(api.workflowsRetention.publish, { companyId, draftVersion: await draft(settings) })).revision;
  // Dana had a visit, then left: a former customer who agreed to marketing texts.
  const former = async () => {
    await s.completed({ scope: "A full clean." });
    const customer = await t.run(async (ctx) => (await ctx.db.get(s.place.customerId))!);
    await as.mutation(api.clients.setRelationship, { companyId, customerId: customer._id, expectedRevision: customer.revision ?? 0, relationship: "former", note: "Moved across town." });
    const wording = await as.mutation(api.compliance.addDisclosure, { companyId, channel: "sms", category: "marketing", text: "Yes, text me offers from Alpha Cleaning. Up to 2 a week. Reply STOP to stop." });
    await as.mutation(api.consent.record, { companyId, recipient: { kind: "customer", id: customer._id }, channel: "sms", category: "marketing", status: "granted", source: "web_form", disclosureId: wording.disclosureId });
    return customer;
  };
  const daysLater = async (days: number) => {
    vi.setSystemTime(Date.now() + days * DAY + 60_000);
    await t.mutation(internal.retentionWork.sweep, {});
    await flush(t);
    await flush(t);
  };
  const offers = () => s.replies().filter((body) => OFFER.test(body) || FOLLOW_UP.test(body));
  const pending = async () => (await as.query(api.approvals.list, { companyId })).filter((row) => row.status === "pending" && row.action === "retention.reactivation_offer");
  const approve = async (approvalId: Id<"approvals">) => {
    await as.mutation(api.approvals.decide, { companyId, approvalId, decision: "approved" });
    await flush(t);
    await flush(t);
  };
  const cases = () => t.run(async (ctx) => (await ctx.db.query("retentionCases").collect()).filter((row) => row.companyId === companyId && row.kind === "reactivation"));
  return { ...s, enable, view, draft, publish, former, daysLater, offers, pending, approve, cases };
}

describe("Invite former customers back", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("starts with nothing live, checks the settings, and publishes only once Workflows are switched on", async () => {
    workflowsOffByDefault();
    const s = await setup();
    const view = await s.view();
    expect(view.live).toMatchObject({ revision: 0, settings: { afterDays: 60, perWeek: 5, followUpDays: null } });
    expect(view.notes[0]).toMatch(/waits for your approval/);
    const empty = await s.as.query(api.workflowsResults.results, { companyId: s.companyId, workflow: "return_offers" });
    expect(empty).toMatchObject({ title: "Invite former customers back", revisions: [], comparison: null, thin: "Nothing has started under a published revision in this window yet.", partial: false });
    await expect(s.as.query(api.workflowsResults.results, { companyId: s.companyId, workflow: "made_up" })).rejects.toThrow(/no workflow by that name/);
    const office = await addMember(s.t, s.as, s.companyId, "office-results", "office");
    await expect(office.query(api.workflowsResults.results, { companyId: s.companyId, workflow: "return_offers" })).rejects.toThrow();
    const version = await s.draft(RULE);
    await expect(s.as.mutation(api.workflowsRetention.publish, { companyId: s.companyId, draftVersion: version })).rejects.toThrow(/aren't switched on/);
    await expect(s.as.mutation(api.workflowsRetention.saveDraft, { companyId: s.companyId, settings: { afterDays: 10, perWeek: 5, followUpDays: null }, expectedVersion: version })).rejects.toThrow(/Time since their last service/);
    await expect(s.as.mutation(api.workflowsRetention.saveDraft, { companyId: s.companyId, settings: { afterDays: 30, perWeek: 5, followUpDays: 1 }, expectedVersion: version })).rejects.toThrow(/The follow-up/);
    await s.enable();
    expect(await s.publish(RULE)).toBe(1);
    expect((await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!)).returnOfferRule).toEqual({ revision: 1, afterDays: 30, perWeek: 5, followUpDays: 3 });
  });

  it("publishes without anyone at Selestial switching it on, and staff can still switch one company off", async () => {
    const s = await setup();
    expect((await s.view()).enabled).toBe(true);
    expect(await s.publish(RULE)).toBe(1);
    await s.t.withIdentity(person("staff-ada")).mutation(api.workflows.setEnabled, { companyId: s.companyId, enabled: false, note: "Asked us to (test)." });
    expect((await s.view()).enabled).toBe(false);
  });

  it("prepares the offer for approval even when Retention may act by itself, sends it once approved, and one follow-up", async () => {
    const s = await setup();
    await s.former();
    // Even with the permission at act-by-itself, an offer this workflow prepares waits for a person.
    await s.allow("retention.reactivation_offer", "execute");
    await s.enable();
    await s.publish(RULE);

    // Too soon: Dana's last service was today.
    await s.daysLater(0);
    expect(await s.cases()).toEqual([]);

    // 31 days on, Retention's daily look prepares the offer. Nothing is sent.
    await s.daysLater(31);
    const [offerCase] = await s.cases();
    expect(offerCase).toMatchObject({ returnOfferRule: { revision: 1, afterDays: 30, perWeek: 5, followUpDays: 3 }, status: "needs_attention" });
    const [approval] = await s.pending();
    expect(approval).toBeTruthy();
    expect(s.offers()).toEqual([]);
    // The same day's sweep again prepares nothing more.
    await s.daysLater(0);
    expect(await s.cases()).toHaveLength(1);
    expect(await s.pending()).toHaveLength(1);

    await s.approve(approval._id);
    expect(s.offers()).toHaveLength(1);
    expect(s.offers()[0]).toMatch(OFFER);
    expect(s.offers()[0]).not.toMatch(/\$|%|discount|free/i);

    // No answer after 3 days: the one follow-up is prepared, again for approval.
    await s.daysLater(3);
    const [followUp] = await s.pending();
    expect(followUp).toBeTruthy();
    expect(s.offers()).toHaveLength(1);
    await s.approve(followUp._id);
    expect(s.offers()).toHaveLength(2);
    expect(s.offers()[1]).toMatch(FOLLOW_UP);

    // Still no answer: the case closes as no response after Retention's wait, and nothing more is sent.
    await s.daysLater(8);
    const [closed] = await s.cases();
    expect(closed).toMatchObject({ status: "closed", outcome: { code: "no_response" } });
    expect(await s.pending()).toEqual([]);
    expect(s.offers()).toHaveLength(2);

    // Results by revision count the case once, with both messages and both decisions; one start is too few for a rate.
    const results = await s.as.query(api.workflowsResults.results, { companyId: s.companyId, workflow: "return_offers" });
    if (!results) throw new Error("the Owner should see results");
    expect(results.revisions).toEqual([expect.objectContaining({ revision: 1, starts: 1, open: 0, finished: 1, stopped: 0, unresolved: 0, outcome: { count: 0, of: 1, rate: null }, messages: 2, approval: expect.objectContaining({ decisions: 2 }) })]);
    expect(results.revisions[0].costCents).toBeGreaterThan(0);
    expect(results.thin).toMatch(/^Too little to judge yet: 1 of the 20/);
    expect(results.comparison).toBeNull();
  }, 30_000);

  it("runs a one-setting test only when the Owner starts it, pins each customer to a side, and ends it on stop, promotion or a new revision", async () => {
    const s = await setup();
    const customer = await s.former();
    await s.enable();
    await s.publish(RULE);
    const state = () => s.as.query(api.workflowsTests.state, { companyId: s.companyId, workflow: "return_offers" });
    const start = (draftVersion: number, expectedRevision = 1) => s.as.mutation(api.workflowsTests.start, { companyId: s.companyId, workflow: "return_offers", draftVersion, expectedRevision });
    expect((await state()).blocked).toMatch(/^To test a change, edit the workflow/);

    // Two settings at once, or one that decides who is invited, can't be tested.
    let version = await s.draft({ afterDays: 45, perWeek: 5, followUpDays: 7 });
    expect((await state()).blocked).toMatch(/^A test changes one setting at a time. This draft changes 2/);
    await expect(start(version)).rejects.toThrow(/one setting at a time/);
    version = await s.draft({ afterDays: 45, perWeek: 5, followUpDays: 3 });
    expect((await state()).blocked).toMatch(/“Who is invited” can’t be tested/);

    // The follow-up after 7 days instead of 3: a Manager sees it, only the Owner starts it, against the revision they saw.
    version = await s.draft({ afterDays: 30, perWeek: 5, followUpDays: 7 });
    expect((await state()).candidate).toMatchObject({ draftVersion: version, liveRevision: 1, field: "followUpDays", label: "Follow-up" });
    const manager = await addMember(s.t, s.as, s.companyId, "manager-tests", "manager");
    expect((await manager.query(api.workflowsTests.state, { companyId: s.companyId, workflow: "return_offers" })).canOwn).toBe(false);
    await expect(manager.mutation(api.workflowsTests.start, { companyId: s.companyId, workflow: "return_offers", draftVersion: version, expectedRevision: 1 })).rejects.toThrow();
    await expect(start(version, 2)).rejects.toThrow(/A new revision was published/);
    const { testId } = await start(version);
    await expect(start(version)).rejects.toThrow(/already running/);
    // Nothing live changed: the rule, the draft and the revision are as they were.
    expect((await s.view()).live).toMatchObject({ revision: 1, settings: RULE });
    expect((await s.view()).draft?.version).toBe(version);

    // The daily look pins Dana to a side, with that side's follow-up, for good.
    await s.daysLater(31);
    const [row] = await s.cases();
    const arm = armFor(testId, customer._id);
    expect(row.returnOfferRule).toEqual({ revision: 1, afterDays: 30, perWeek: 5, followUpDays: arm === "b" ? 7 : 3, test: { id: testId, arm } });
    let running = (await state()).running!;
    expect(running.results[arm]).toMatchObject({ starts: 1, open: 1 });
    expect(running.results[arm === "a" ? "b" : "a"]).toMatchObject({ starts: 0 });
    expect(running.results.thin).toMatch(/^Too little to judge yet/);
    expect(running.results.comparison).toBeNull();

    // A Manager stops it; new customers follow what is live and Dana keeps her side.
    await manager.mutation(api.workflowsTests.stop, { companyId: s.companyId, workflow: "return_offers", testId });
    expect((await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!)).workflowTests).toBeUndefined();
    const ended = (await state()).past[0];
    expect(ended).toMatchObject({ id: testId, status: "ended", endWords: "Stopped by a person." });
    expect((await s.cases())[0].returnOfferRule?.test).toEqual({ id: testId, arm });

    // The Owner promotes the change: it becomes the draft, and nothing goes live until they publish it.
    await expect(manager.mutation(api.workflowsTests.promote, { companyId: s.companyId, workflow: "return_offers", testId, expectedDraftVersion: version })).rejects.toThrow();
    const promoted = await s.as.mutation(api.workflowsTests.promote, { companyId: s.companyId, workflow: "return_offers", testId, expectedDraftVersion: version });
    expect((await s.view()).draft).toMatchObject({ version: promoted.version, settings: { afterDays: 30, perWeek: 5, followUpDays: 7 } });
    expect((await s.view()).live.revision).toBe(1);

    // A second test, then the change is published: the daily guard ends the test against the old revision.
    const run = await s.as.mutation(api.workflowsRetention.testRun, { companyId: s.companyId, draftVersion: promoted.version });
    expect(run.passed).toBe(true);
    const second = await start(promoted.version);
    await s.as.mutation(api.workflowsRetention.publish, { companyId: s.companyId, draftVersion: promoted.version });
    expect(await s.t.mutation(internal.workflowsTests.guard, {})).toEqual({ checked: 1, ended: 1 });
    running = (await state()).past[0];
    expect(running).toMatchObject({ id: second.testId, endWords: "Ended when a new revision was published." });
    expect((await state()).running).toBeNull();
  }, 30_000);

  it("holds the results and the test panel to what the Owner lets each person do, and a stopped workflow keeps each side's records", async () => {
    const s = await setup();
    const customer = await s.former();
    await s.enable();
    await s.publish(RULE);
    const version = await s.draft({ afterDays: 30, perWeek: 5, followUpDays: 7 });
    const which = { companyId: s.companyId, workflow: "return_offers" };
    const { testId } = await s.as.mutation(api.workflowsTests.start, { ...which, draftVersion: version, expectedRevision: 1 });
    const manager = await addMember(s.t, s.as, s.companyId, "manager-powers", "manager");
    const member = await s.t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).collect()).find((row) => row.role === "manager")!);
    const allow = (powers: ("view" | "control")[]) => s.t.run((ctx) => ctx.db.patch(member._id, { workflowPowers: powers }));

    expect((await manager.query(api.workflowsTests.state, which)).canStop).toBe(true);
    await allow(["view"]);
    expect(await manager.query(api.workflowsTests.state, which)).toMatchObject({ canStop: false, canOwn: false });
    expect(await manager.query(api.workflowsResults.results, which)).not.toBeNull();
    await expect(manager.mutation(api.workflowsTests.stop, { ...which, testId })).rejects.toThrow(/can't pause, hold or stop/);
    await allow([]);
    await expect(manager.query(api.workflowsTests.state, which)).rejects.toThrow(/don't have access to Workflows/);
    await expect(manager.query(api.workflowsResults.results, which)).rejects.toThrow(/don't have access to Workflows/);

    // Stop ends the work already started. The customer still counts on the side they were given.
    await s.daysLater(31);
    const arm = armFor(testId, customer._id);
    expect((await s.cases())[0].returnOfferRule?.test).toEqual({ id: testId, arm });
    await s.as.mutation(api.workflowsRetention.stop, { companyId: s.companyId, expectedRevision: 1 });
    const [row] = await s.cases();
    expect(row.returnOfferRule).toMatchObject({ endedAt: expect.any(Number), test: { id: testId, arm } });
    expect((await s.as.query(api.workflowsTests.state, which)).running!.results[arm].starts).toBe(1);
  }, 30_000);

  it("sends no follow-up after the customer writes back; the case goes to a person", async () => {
    const s = await setup();
    await s.former();
    await s.enable();
    await s.publish(RULE);
    await s.daysLater(31);
    const [approval] = await s.pending();
    await s.approve(approval._id);
    expect(s.offers()).toHaveLength(1);
    await s.text("Maybe! What days do you have next week?");
    await s.daysLater(3);
    expect(await s.pending()).toEqual([]);
    const [row] = await s.cases();
    expect(row).toMatchObject({ status: "needs_attention", needs: expect.stringMatching(/They wrote after the return offer/) });
    expect(s.offers()).toHaveLength(1);
  }, 30_000);

  it("pausing the workflow stops new offers", async () => {
    const s = await setup();
    await s.former();
    await s.enable();
    const revision = await s.publish(RULE);
    await s.as.mutation(api.workflowsRetention.pause, { companyId: s.companyId, expectedRevision: revision });
    await s.daysLater(31);
    expect(await s.cases()).toEqual([]);
  }, 20_000);

  it("the Test run's cases all pass on the starting rule and on a tight one", () => {
    for (const settings of [{ afterDays: 60, perWeek: 5, followUpDays: null }, RULE]) {
      const runs = returnOfferScenarios({ companyName: "Alpha Cleaning", timezone: "America/New_York", quietDays: 7, afterDays: settings.afterDays }).map((scenario) => simulateReturnOffer(settings, scenario));
      expect(runs.filter((run) => !run.passed).map((run) => [run.scenario, run.broken])).toEqual([]);
      expect(runs.every((run) => run.trace.every((entry) => !entry.message || !/\$|%|discount|free/i.test(entry.message.body)))).toBe(true);
    }
  });
});
