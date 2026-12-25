/**
 * @vitest-environment edge-runtime
 *
 * "Handle a client's complaint" through the real functions (docs/workflows/12-complaint-handling.md): the owner's rule
 * "Update the client 2 hours after acknowledging them, check in once more 6 hours later, then it comes to me." Care's
 * own complaint path, sweep and outbox do the work; the Test run's simulator (lib/workflows/complaintSim.ts) must tell
 * the same story. Fictional people only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { careSetup, HOUR } from "../tests/careHarness";
import { dispatchTestEnv } from "../tests/dispatchHarness";
import { person, staffWith, workflowsOffByDefault } from "../tests/harness";
import { api } from "./_generated/api";
import type { ComplaintSettings } from "./lib/clientCare/complaintRule";
import { complaintScenarios, simulateComplaint } from "./lib/workflows/complaintSim";

const SHORT: ComplaintSettings = { waits: [2, 6], seriousHours: 1 };
const CHECK_IN = /A quick update: .* is still working on your request/;

async function setup() {
  const s = await careSetup();
  // The Owner lets Care send promised updates by itself (Permissions); it asks first by default.
  await s.allow("care.send_update");
  const staff = person("staff-ada");
  await staffWith(s.t, staff, []);
  const staffAs = s.t.withIdentity(staff);
  const enable = (enabled = true) => staffAs.mutation(api.workflows.setEnabled, { companyId: s.companyId, enabled });
  const view = () => s.as.query(api.workflowsCare.complaintHandling, { companyId: s.companyId });
  const draft = async (settings: ComplaintSettings) => {
    const current = await view();
    const { version } = await s.as.mutation(api.workflowsCare.saveDraft, { companyId: s.companyId, settings, expectedVersion: current.draft?.version ?? null });
    const run = await s.as.mutation(api.workflowsCare.testRun, { companyId: s.companyId, draftVersion: version });
    expect(run.passed, JSON.stringify(run.runs.filter((row) => !row.passed).map((row) => row.broken))).toBe(true);
    return version;
  };
  const publish = async (settings: ComplaintSettings) => (await s.as.mutation(api.workflowsCare.publish, { companyId: s.companyId, draftVersion: await draft(settings) })).revision;
  const company = () => s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!);
  const later = async (hours: number) => {
    vi.setSystemTime(Date.now() + hours * HOUR + 60_000);
    await s.sweep();
  };
  return { ...s, enable, view, draft, publish, company, later };
}

describe("Handle a client's complaint", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("reads Care's Playbook as live, and publishes only once Workflows are switched on", async () => {
    workflowsOffByDefault();
    const s = await setup();
    const view = await s.view();
    expect(view.live).toMatchObject({ revision: 0, settings: { waits: [24, 24, 24, 24], seriousHours: 4 } });
    expect(view.enabled).toBe(false);
    const version = await s.draft(SHORT);
    await expect(s.as.mutation(api.workflowsCare.publish, { companyId: s.companyId, draftVersion: version })).rejects.toThrow(/aren't switched on/);
    await expect(s.as.mutation(api.workflowsCare.saveDraft, { companyId: s.companyId, settings: { waits: [0], seriousHours: 4 }, expectedVersion: version })).rejects.toThrow(/The first update/);
    await s.enable();
    expect(await s.publish(SHORT)).toBe(1);
    expect((await s.company()).complaintRule).toEqual({ revision: 1, waits: [2, 6], seriousHours: 1 });
  });

  it("follows the published schedule: acknowledgment, one check-in, then the request comes to a person, as the Test run says", async () => {
    const s = await setup();
    await s.enable();
    await s.publish(SHORT);
    await s.completed({ scope: "A full clean." });
    await s.text("The kitchen counters weren't wiped at all");
    let [request] = await s.requests();
    expect(request).toMatchObject({ category: "complaint", status: "waiting_team", complaintRule: { revision: 1, waits: [2, 6], seriousHours: 1 }, complaintCheckIns: 0 });
    expect(request.promised!.by - request.promised!.madeAt).toBe(2 * HOUR);
    expect(request.retentionCaseId).toBeTruthy();
    const sentAtStart = s.replies().length;
    expect(s.replies().at(-1)).toMatch(/I've passed it to our team to review, and I'll update you by/);

    await s.later(2);
    [request] = await s.requests();
    expect(s.replies().slice(sentAtStart)).toEqual([expect.stringMatching(CHECK_IN)]);
    expect(request).toMatchObject({ status: "waiting_team", complaintCheckIns: 1 });

    await s.later(6);
    [request] = await s.requests();
    expect(request.status).toBe("waiting_owner");
    expect(request.waiting?.reason).toMatch(/revision 1/);
    expect(s.replies().slice(sentAtStart)).toHaveLength(1);

    // The Test run tells the same story for the same schedule: the acknowledgment and one check-in, then a person.
    const [long] = complaintScenarios({ companyName: "Alpha Cleaning", sender: "Alpha Cleaning", tone: "warm", timezone: "America/Chicago", facts: { intakeAutomatic: true, updatesAutomatic: true } });
    const run = simulateComplaint(SHORT, long);
    expect(run.outcome.kind).toBe("with_person");
    expect(run.texts).toBe(2);
  }, 20_000);

  it("pins the revision: a complaint already acknowledged keeps it, a new one follows what is live; paused or switched off, Care's Playbook", async () => {
    const s = await setup();
    await s.enable();
    await s.publish(SHORT);
    await s.completed({ scope: "A full clean." });
    await s.text("The kitchen counters weren't wiped at all");
    const [first] = await s.requests();
    expect(first.complaintRule?.revision).toBe(1);
    expect(await s.publish({ waits: [12], seriousHours: 2 })).toBe(2);
    expect((await s.requests())[0].complaintRule).toEqual({ revision: 1, waits: [2, 6], seriousHours: 1 });
    expect((await s.view()).inFlight.count).toBe(1);

    // Paused: new complaints follow Care's Playbook.
    await s.as.mutation(api.workflowsCare.pause, { companyId: s.companyId, expectedRevision: 2 });
    const overview = await s.as.query(api.workflowsActivity.overview, { companyId: s.companyId });
    const card = overview.workflows.find((row) => row.name === "complaint_handling")!;
    expect(card).toMatchObject({ paused: true, liveRevision: 2 });
    expect(card.running.map((row) => row.kind)).toEqual(["complaint"]);
    expect(overview.playbookOnly.map((row) => row.agent)).not.toContain("customer-care");

    // Switched off: even the pinned complaint goes back to Care's Playbook at its next check.
    await s.enable(false);
    await s.later(2);
    const [after] = await s.requests();
    expect(after.complaintCheckIns).toBe(0);
    expect(after.promised!.by - Date.now()).toBeGreaterThan(20 * HOUR);
    expect(s.replies().at(-1)).toMatch(CHECK_IN);
  }, 20_000);

  it("deletes the rule; the revisions stay", async () => {
    const s = await setup();
    await s.enable();
    await s.publish(SHORT);
    await s.as.mutation(api.workflowsCare.remove, { companyId: s.companyId, expectedRevision: 1 });
    expect((await s.company()).complaintRule).toBeUndefined();
    expect((await s.view()).live.revision).toBe(0);
    expect((await s.view()).revisions.length).toBe(1);
  });
});
