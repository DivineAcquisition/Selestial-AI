/**
 * @vitest-environment edge-runtime
 *
 * Selestial Workflows (convex/workflows.ts): the staff switch, drafts, the Test run and publishing. Publishing is
 * the Owner's, only while staff have switched workflows on, only for the draft version reviewed, only on top of
 * what is live now, and only after a passing Test run of exactly those settings. It writes Dispatch's own settings.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, person, readyMessaging, refusal, staffWith, start, type T, workflowsOffByDefault } from "../tests/harness";
import { api } from "./_generated/api";
import type { CalloutSettings } from "./lib/workflows/callout";

const RULE: CalloutSettings = { offerMinutes: 10, withinHours: 24, maxAttempts: 3, careUpdate: false };

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-w", "Oak Street Cleaning");
  await readyMessaging(t, companyId, "Oak Street Cleaning");
  const staff = person("staff-ada");
  await staffWith(t, staff, []);
  const staffAs = t.withIdentity(staff);
  const view = () => as.query(api.workflows.callout, { companyId });
  const enable = (enabled = true) => staffAs.mutation(api.workflows.setEnabled, { companyId, enabled });
  const save = async (settings: CalloutSettings, who: ReturnType<T["withIdentity"]> = as) => {
    const current = await who.query(api.workflows.callout, { companyId });
    return (await who.mutation(api.workflows.saveDraft, { companyId, settings, expectedVersion: current.draft?.version ?? null })).version;
  };
  const test = (version: number | null, who: ReturnType<T["withIdentity"]> = as) => who.mutation(api.workflows.testRun, { companyId, draftVersion: version });
  const publish = (version: number, who: ReturnType<T["withIdentity"]> = as) => who.mutation(api.workflows.publish, { companyId, draftVersion: version });
  const companyRow = () => t.run(async (ctx) => (await ctx.db.get(companyId))!);
  return { t, as, companyId, staffAs, view, enable, save, test, publish, companyRow };
}

describe("Workflows: drafts, the Test run and publishing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("starts off: the owner can draft and test, but publishing waits for Selestial staff to switch workflows on", async () => {
    workflowsOffByDefault();
    const s = await setup();
    let view = await s.view();
    expect(view).toMatchObject({ key: "dispatch.callout_cover", enabled: false, canPublish: true, canEdit: true, draft: null, lastRun: null, revisions: [] });
    // What is live is read from Dispatch's own settings: the standard cover, with no rule.
    expect(view.live).toMatchObject({ settings: { offerMinutes: 20, withinHours: null, maxAttempts: null, careUpdate: false }, revision: 0 });

    const version = await s.save(RULE);
    const run = await s.test(version);
    expect(run.passed).toBe(true);
    expect(run.runs.map((row) => row.scenario)).toContain("oak_street");
    view = await s.view();
    expect(view.draft).toMatchObject({ version: 1, stale: false, origin: "edit", changes: [{ label: "Which drop-outs get these steps" }, { label: "Time each cleaner has to answer" }, { label: "Cleaners asked before you're alerted" }] });
    expect(view.lastRun).toMatchObject({ passed: true, matchesDraft: true, draftVersion: 1 });

    expect(await refusal(s.publish(version))).toBe("Workflows aren't switched on for your company yet. Selestial will switch them on when your rollout starts; until then you can draft and test.");
    // Nothing reached Dispatch.
    const row = await s.companyRow();
    expect(row.coverRule).toBeUndefined();
    expect(row.dispatchPolicy?.backupOfferWindowMinutes).toBeUndefined();
  });

  it("lets only a Selestial staff admin switch workflows on or off, and records it", async () => {
    const s = await setup();
    expect(await refusal(s.as.mutation(api.workflows.setEnabled, { companyId: s.companyId, enabled: true }))).toContain("Not found");
    const helper = person("staff-sam");
    await s.t.run((ctx) => ctx.db.insert("staff", { userId: helper.subject, email: helper.email, name: helper.name, role: "support", status: "active", addedAt: Date.now(), addedBy: "console" }));
    expect(await refusal(s.t.withIdentity(helper).mutation(api.workflows.setEnabled, { companyId: s.companyId, enabled: true }))).toMatch(/not allowed|Not found|permission/i);
    await s.enable();
    expect((await s.companyRow()).workflows).toMatchObject({ enabled: true });
    const events = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => row.type.startsWith("workflow.")));
    expect(events.map((row) => row.type)).toEqual(["workflow.enabled"]);
  });

  it("publishes a tested draft into Dispatch's settings, with its history, and keeps the revision", async () => {
    const s = await setup();
    await s.enable();
    const version = await s.save(RULE);
    // A Test run is required, and it has to be of these exact settings.
    expect(await refusal(s.publish(version))).toBe("Run the test on this draft before you publish it.");
    const run = await s.test(version);
    const changed = await s.save({ ...RULE, maxAttempts: 2 });
    expect(await refusal(s.publish(version))).toBe("The draft changed since you reviewed it. Review the latest version, then publish.");
    expect(await refusal(s.publish(changed))).toBe("Run the test on this draft before you publish it.");
    await s.test(changed);
    expect(await s.publish(changed)).toEqual({ revision: 1 });
    expect(run.passed).toBe(true);

    const row = await s.companyRow();
    expect(row.dispatchPolicy?.backupOfferWindowMinutes).toBe(10);
    expect(row.coverRule).toEqual({ withinHours: 24, maxAttempts: 2, revision: 1 });
    const view = await s.view();
    expect(view.draft).toBeNull();
    expect(view.live).toMatchObject({ settings: { ...RULE, maxAttempts: 2 }, revision: 1 });
    expect(view.revisions).toHaveLength(1);
    expect(view.revisions[0]).toMatchObject({ revision: 1, by: "owner-w", restoredFrom: null });
    expect(view.revisions[0].changes.map((change) => `${change.label}: ${change.before} → ${change.after}`)).toEqual([
      "Which drop-outs get these steps: Any drop-out → Within 24 hours of the visit",
      "Time each cleaner has to answer: 20 minutes → 10 minutes",
      "Cleaners asked before you're alerted: Everyone eligible → 2 cleaners",
    ]);
    // Dispatch's own history and event for its setting, and the workflow's event.
    const types = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).map((event) => event.type));
    expect(types).toContain("company.dispatch_policy_changed");
    expect(types).toContain("workflow.published");
    const versions = await s.t.run(async (ctx) => ctx.db.query("playbookVersions").collect());
    expect(versions.some((entry) => entry.agent === "dispatch")).toBe(true);
    // A draft identical to what is live has nothing to publish.
    const same = await s.save({ ...RULE, maxAttempts: 2 });
    await s.test(same);
    expect(await refusal(s.publish(same))).toBe("This draft is the same as what is live, so there is nothing to publish.");
  });

  it("refuses a draft started before a change made elsewhere until the person keeps it on top of what is live now", async () => {
    const s = await setup();
    await s.enable();
    const version = await s.save(RULE);
    await s.test(version);
    // Meanwhile the owner changes the cover window in Dispatch's Coverage settings.
    await s.as.mutation(api.dispatchOps.setPolicy, { companyId: s.companyId, policy: { backupOfferWindowMinutes: 30 } });
    let view = await s.view();
    expect(view.draft?.stale).toBe(true);
    expect(await refusal(s.publish(version))).toBe("What is live changed since this draft started. Review the difference and keep your draft on top of it, or reload, before you publish.");
    const kept = (await s.as.mutation(api.workflows.keepDraftOnLive, { companyId: s.companyId, expectedVersion: version })).version;
    view = await s.view();
    expect(view.draft).toMatchObject({ stale: false, version: kept });
    // Keeping it needs a fresh Test run: the earlier one was before the draft was brought up to date.
    expect(await refusal(s.publish(kept))).toBe("Run the test on this draft before you publish it.");
    await s.test(kept);
    expect(await s.publish(kept)).toEqual({ revision: 1 });
    expect((await s.companyRow()).dispatchPolicy?.backupOfferWindowMinutes).toBe(10);
  });

  it("refuses a save made on an older copy of the draft, so one person never overwrites another", async () => {
    const s = await setup();
    const manager = await addMember(s.t, s.as, s.companyId, "manager-1", "manager");
    await s.save(RULE);
    await manager.mutation(api.workflows.saveDraft, { companyId: s.companyId, settings: { ...RULE, offerMinutes: 15 }, expectedVersion: 1 });
    expect(await refusal(s.as.mutation(api.workflows.saveDraft, { companyId: s.companyId, settings: { ...RULE, offerMinutes: 5 }, expectedVersion: 1 }))).toBe(
      "manager-1 saved this draft since you opened it. Reload it to see their change before you save.",
    );
    expect(await refusal(s.as.mutation(api.workflows.discardDraft, { companyId: s.companyId, expectedVersion: 1 }))).toBe("Someone saved this draft since you opened it. Reload it before you discard it.");
    await s.as.mutation(api.workflows.discardDraft, { companyId: s.companyId, expectedVersion: 2 });
    expect((await s.view()).draft).toBeNull();
  });

  it("lets a Manager draft and test, but only the Owner publishes; Office can't draft", async () => {
    const s = await setup();
    await s.enable();
    const manager = await addMember(s.t, s.as, s.companyId, "manager-1", "manager");
    const office = await addMember(s.t, s.as, s.companyId, "office-1", "office");
    const version = await s.save(RULE, manager);
    await s.test(version, manager);
    expect((await manager.query(api.workflows.callout, { companyId: s.companyId })).canPublish).toBe(false);
    expect(await refusal(s.publish(version, manager))).toMatch(/not allowed|permission|Owner/i);
    expect(await refusal(office.mutation(api.workflows.saveDraft, { companyId: s.companyId, settings: RULE, expectedVersion: version }))).toMatch(/not allowed|permission|Owner|Manager/i);
    expect(await s.publish(version)).toEqual({ revision: 1 });
  });

  it("restores an earlier revision as a draft that must be tested and published like any other", async () => {
    const s = await setup();
    await s.enable();
    const first = await s.save(RULE);
    await s.test(first);
    await s.publish(first);
    const second = await s.save({ ...RULE, offerMinutes: 5, careUpdate: true });
    await s.test(second);
    await s.publish(second);
    const restored = (await s.as.mutation(api.workflows.restoreRevision, { companyId: s.companyId, revision: 1, expectedVersion: null })).version;
    const view = await s.view();
    expect(view.draft).toMatchObject({ origin: "restore", restoredFrom: 1, settings: RULE });
    expect(view.draft?.changes.map((change) => change.field)).toEqual(["offerMinutes", "careUpdate"]);
    expect(await refusal(s.publish(restored))).toBe("Run the test on this draft before you publish it.");
    await s.test(restored);
    expect(await s.publish(restored)).toEqual({ revision: 3 });
    expect((await s.view()).revisions.map((row) => [row.revision, row.restoredFrom])).toEqual([
      [3, 1],
      [2, null],
      [1, null],
    ]);
    expect((await s.companyRow()).coverRule).toEqual({ withinHours: 24, maxAttempts: 3, revision: 3 });
  });

  it("says what the owner should know before publishing, without blocking it", async () => {
    const s = await setup();
    await s.as.mutation(api.permissions.set, { companyId: s.companyId, action: "dispatch.run_backup_coverage", level: "off" });
    await s.save(RULE);
    const view = await s.view();
    expect(view.levels.cover).toBe("off");
    expect(view.notes[0]).toContain("Find cover for a visit is Off");
  });

  it("keeps Test runs apart from real work: nothing is sent, scheduled or charged", async () => {
    const s = await setup();
    const version = await s.save({ ...RULE, careUpdate: true });
    await s.test(version);
    const counts = await s.t.run(async (ctx) => ({
      messages: (await ctx.db.query("messages").collect()).filter((row) => row.purpose !== "member_notice").length,
      tasks: (await ctx.db.query("tasks").collect()).length,
      assignments: (await ctx.db.query("assignments").collect()).length,
      scheduled: (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => !row.name.includes("messaging")).length,
    }));
    expect(counts).toEqual({ messages: 0, tasks: 0, assignments: 0, scheduled: 0 });
    // A run keeps the case outcomes and the settings, never a link or a token.
    const kept = JSON.stringify(await s.t.run(async (ctx) => ctx.db.query("workflowTestRuns").collect()));
    expect(kept).not.toMatch(/https?:\/\/|\/c\/offer\//);
  });
});

