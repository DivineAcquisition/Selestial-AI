/**
 * @vitest-environment edge-runtime
 *
 * Selestial Workflows, Phase 1 gate (docs/workflows/03-callout-cover.md): the Oak Street callout, end to end through
 * the real functions with fictional data. The owner's rule is published through the workflow (draft, Test run,
 * publish), a cleaner drops out through her own link, and Dispatch's own cover sequence does the rest: offers,
 * exact deadlines, acceptance with its checks, the owner's alert, and Care's draft for a person to review.
 *
 * 12 Oak Street, Thursday March 4, 2027 at 9:00 AM in Chicago. Jo drops out on Wednesday at 4:00 PM. Priya has
 * cleaned the home four times, Mia twice, Sam never.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, linkFor } from "../tests/dispatchHarness";
import { HOUR, refusal } from "../tests/harness";
import { DROP, FIRST, MINUTE, oakStreet, PHONE, publish, SECOND, VISIT, VISIT_END } from "../tests/oakStreetHarness";
import { api, internal } from "./_generated/api";
import { careUpdateKey } from "./lib/dispatch/coverRule";
import { mockOutbox } from "./lib/messaging/provider";
import { calloutScenarios } from "./lib/workflows/scenarios";
import { simulate } from "./lib/workflows/simulate";

describe("Workflows: the Oak Street callout through Dispatch's own functions", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    delete process.env.EMAIL_PROVIDER;
    undo();
  });

  it("asks Priya at 4:00, Mia at 4:05, confirms Mia at 4:08 and has Care draft the customer's update", async () => {
    const s = await oakStreet();
    await s.drop();

    // 4:00 PM. The place is open under revision 2 of the owner's rule, and Priya (four visits to this home) is asked first.
    const [request] = await s.requests();
    expect(request).toMatchObject({ status: "open", openedAt: DROP, rule: { withinHours: 24, maxAttempts: 3, careUpdate: true, revision: 2 } });
    let offers = await s.offers();
    expect(offers.map((row) => [s.nameOf(row.cleanerId), row.status, row.offeredAt, row.respondBy, row.windowMinutes])).toEqual([["Priya", "offered", DROP, DROP + 5 * MINUTE, 5]]);
    expect(mockOutbox.filter((row) => row.to === PHONE.Priya && row.result === "accepted")).toHaveLength(1);
    expect(mockOutbox.find((row) => row.to === PHONE.Priya)!.body).toContain("Oak Street Cleaning: cover needed.");

    // The same drop-out reported again, and Dispatch looking again, change nothing.
    expect(await refusal(s.t.mutation(api.links.cannotAttendJob, { token: s.jo.jobToken!, reason: "Family emergency" }))).toBe("This link is no longer active.");
    await s.t.mutation(internal.dispatch.cover, { jobId: s.jobId });
    await s.t.mutation(internal.dispatch.cover, { jobId: s.jobId });
    expect(await s.requests()).toHaveLength(1);
    expect(await s.offers()).toHaveLength(1);

    // Priya says nothing. At 4:05 her offer ends at its deadline exactly, and Mia (two visits) is asked.
    await s.advance(5 * MINUTE + 1);
    offers = await s.offers();
    expect(offers.map((row) => [s.nameOf(row.cleanerId), row.status])).toEqual([
      ["Priya", "expired"],
      ["Mia", "offered"],
    ]);
    expect(offers[1].offeredAt - DROP).toBeGreaterThanOrEqual(5 * MINUTE);
    expect(offers[1].offeredAt - DROP).toBeLessThan(5 * MINUTE + 1000);
    expect(offers[1].respondBy).toBe(offers[1].offeredAt + 5 * MINUTE);

    // The sweep and the precise deadline both running again ask nobody twice.
    await s.t.mutation(internal.assignments.expireDue, {});
    await s.t.mutation(internal.assignments.expireOne, { assignmentId: offers[0]._id });
    await s.t.mutation(internal.dispatch.cover, { jobId: s.jobId });
    expect(await s.offers()).toHaveLength(2);
    expect((await s.events("assignment.expired")).filter((row) => row.subjectId === offers[0]._id)).toHaveLength(1);

    // Priya's late tap at 4:06 counts for nothing: the offer stays ended and Mia's stands.
    await s.advance(MINUTE);
    const late = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONE.Priya, "offer") }).catch((error: Error) => ({ status: "closed", message: error.message }));
    expect(late.status).not.toBe("accepted");
    expect((await s.offers()).map((row) => row.status)).toEqual(["expired", "offered"]);

    // 4:08. Mia accepts, three minutes after her offer. Every check runs again at that moment, and she is confirmed.
    vi.setSystemTime(DROP + 8 * MINUTE);
    const mia = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONE.Mia, "offer") });
    expect(mia.status).toBe("accepted");
    await flush(s.t);
    const filled = (await s.requests())[0];
    expect(filled).toMatchObject({ status: "filled", resolvedAt: DROP + 8 * MINUTE, filledByAssignmentId: offers[1]._id });
    // Three minutes after her offer.
    expect(Math.round((DROP + 8 * MINUTE - offers[1].offeredAt) / MINUTE)).toBe(3);

    // Care's draft waits for a person, with the exact words. Nothing goes to the customer.
    const care = await s.t.run(async (ctx) => ctx.db.query("tasks").withIndex("by_company_key", (q) => q.eq("companyId", s.companyId).eq("key", careUpdateKey(request._id))).collect());
    expect(care).toHaveLength(1);
    expect(care[0]).toMatchObject({ handoffTo: "customer_care", status: "needs_decision" });
    expect(care[0].openQuestion).toContain(
      '"Hi Dana, a quick update from Oak Street Cleaning: your cleaning on Thu, Mar 4, 9:00 AM is confirmed at the same time. Mia will be your cleaner. Reply here if you have any questions."',
    );
    const toCustomer = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.customerId !== undefined));
    expect(toCustomer).toEqual([]);

    // Dispatch looking again after the acceptance prepares nothing twice.
    await s.t.mutation(internal.dispatch.cover, { jobId: s.jobId });
    expect(await s.events("dispatch.care_update_prepared")).toHaveLength(1);

    // The appointment time never moved.
    const job = await s.t.run(async (ctx) => ctx.db.get(s.jobId));
    expect({ startsAt: job!.startsAt, endsAt: job!.endsAt }).toEqual({ startsAt: VISIT, endsAt: VISIT_END });

    // The trace, from the event log: 4:00, 4:05, 4:08, then Care's draft.
    const clock = (at: number) => Math.round((at - DROP) / MINUTE);
    const timeline = await s.t.run(async (ctx) =>
      (await ctx.db.query("events").withIndex("by_company_at", (q) => q.eq("companyId", s.companyId).gte("at", DROP)).collect())
        .filter((row) => ["coverage.opened", "assignment.offered", "assignment.expired", "assignment.accepted", "coverage.filled", "dispatch.care_update_prepared"].includes(row.type))
        .map((row) => [clock(row.at), row.type]),
    );
    expect(timeline).toEqual([
      [0, "coverage.opened"],
      [0, "assignment.offered"],
      [5, "assignment.expired"],
      [5, "assignment.offered"],
      [8, "assignment.accepted"],
      [8, "coverage.filled"],
      [8, "dispatch.care_update_prepared"],
    ]);
    // No owner alert: cover was found.
    expect(await s.events("dispatch.cover_alerted")).toEqual([]);

    // The Test run the owner saw before publishing tells the same story, minute for minute.
    const scenario = calloutScenarios({ companyName: "Oak Street Cleaning", timezone: "America/Chicago", levels: { cover: "execute", urgentHire: "off", broadcast: "off" }, broadcast: { enabled: false, size: 3 } }).find((row) => row.key === "oak_street")!;
    const sim = simulate(SECOND, scenario);
    const STEP: Record<string, string> = { offer: "assignment.offered", wait: "assignment.expired", covered: "assignment.accepted", care: "dispatch.care_update_prepared" };
    const simulated = sim.trace.filter((row) => row.step in STEP).map((row) => [clock(row.at), STEP[row.step]]);
    expect(simulated).toEqual(timeline.filter(([, type]) => Object.values(STEP).includes(type as string)));
    const simOrder = sim.trace.filter((row) => row.step === "offer").map((row) => row.title.replace("Texted ", "").split(" ")[0]);
    expect(simOrder).toEqual(offers.map((row) => s.nameOf(row.cleanerId)));
  });

  it("alerts the owner after three cleaners, names each one, and never asks a fourth", async () => {
    const s = await oakStreet({ others: ["Priya", "Mia", "Sam", "Noor"] });
    await s.drop();
    await s.advance(5 * MINUTE + 1);
    await s.advance(5 * MINUTE + 1);
    await s.advance(5 * MINUTE + 1);
    const offers = await s.offers();
    // Priya and Mia first (they know the home), then one of the two who never cleaned it. The fourth is never asked.
    expect(offers.map((row) => s.nameOf(row.cleanerId)).slice(0, 2)).toEqual(["Priya", "Mia"]);
    expect(offers.map((row) => row.status)).toEqual(["expired", "expired", "expired"]);
    const third = s.nameOf(offers[2].cleanerId)!;
    expect(["Sam", "Noor"]).toContain(third);
    const [request] = await s.requests();
    expect(request.status).toBe("unresolved");
    expect(request.summary).toContain("Dispatch asked 3 of 3 cleaners and none took the visit");
    expect(request.summary).toContain("The visit keeps its time; nothing was moved.");
    const alerts = await s.events("dispatch.cover_alerted");
    expect(alerts).toHaveLength(1);
    expect(alerts[0].data).toMatchObject({ asked: 3, reason: "asks_used" });
    // The owner's email lists who was asked and when, and the deadline. Sent once.
    const notices = () => s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.purpose === "member_notice" && row.dedupeKey.includes(":cover_unresolved:")));
    const mail = await notices();
    expect(mail.map((row) => [row.to, row.status])).toEqual([["owner-oak@example.com", "delivered"]]);
    expect(mail[0].body).toContain("Asked Priya at 4:00 PM: did not answer in time.");
    expect(mail[0].body).toContain(`Asked ${third} at 4:10 PM: did not answer in time.`);
    expect(mail[0].body).toContain("Assign a cleaner yourself before 9:00 AM.");
    // Looking again, and the sweeps, ask nobody else and alert nobody twice.
    await s.t.mutation(internal.dispatch.cover, { jobId: s.jobId });
    await s.t.mutation(internal.assignments.expireDue, {});
    await s.advance(30 * MINUTE);
    expect(await s.offers()).toHaveLength(3);
    expect(await s.events("dispatch.cover_alerted")).toHaveLength(1);
    expect(await notices()).toHaveLength(1);
  });

  it("alerts the owner at once when nobody else could be asked", async () => {
    const s = await oakStreet({ others: [] });
    await s.drop();
    expect(await s.offers()).toEqual([]);
    const [request] = await s.requests();
    expect(request.status).toBe("unresolved");
    const alerts = await s.events("dispatch.cover_alerted");
    expect(alerts).toHaveLength(1);
    expect(alerts[0].data).toMatchObject({ asked: 0, reason: "nobody_eligible" });
  });

  it("holds the first text for quiet hours and starts each cleaner's five minutes when the text goes", async () => {
    const s = await oakStreet({ quietForWork: true });
    // Jo drops out at 10:00 PM on Wednesday. Work texts wait for 8:00 AM.
    const night = DROP + 6 * HOUR;
    await s.drop(night);
    let offers = await s.offers();
    expect(offers.map((row) => s.nameOf(row.cleanerId))).toEqual(["Priya"]);
    expect(mockOutbox.filter((row) => row.to === PHONE.Priya)).toEqual([]);
    // Through the night nobody is recorded as silent, unreachable or used up.
    const morning = Date.UTC(2027, 2, 4, 14, 0);
    while (Date.now() < morning + 5 * MINUTE + 2) await s.advance(5 * MINUTE);
    offers = await s.offers();
    const priyaText = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((row) => row.assignmentId === offers[0]._id));
    expect(priyaText!.sentAt).toBeGreaterThanOrEqual(morning);
    expect(offers.map((row) => [s.nameOf(row.cleanerId), row.status])).toEqual([
      ["Priya", "expired"],
      ["Mia", "offered"],
    ]);
    // Priya had her full five minutes from 8:00, not a window that grew overnight.
    expect(offers[0].respondBy - priyaText!.sentAt!).toBeLessThanOrEqual(5 * MINUTE + 1000);
    expect(offers.every((row) => row.respondBy <= VISIT)).toBe(true);
  });

  it("brings a person in, without using up the asks, when the company's texts cannot go", async () => {
    const s = await oakStreet();
    // The texting registration is withdrawn before the drop-out (fictional).
    await s.t.run(async (ctx) => {
      const profile = (await ctx.db.query("complianceProfiles").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).first())!;
      await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, registration: { status: "rejected", updatedAt: Date.now(), updatedBy: "staff" } } });
    });
    await s.drop();
    await s.advance(5 * MINUTE + 1);
    const offers = await s.offers();
    // Nobody was texted, so nobody counts as asked; the place is still open and a person has the task.
    expect(mockOutbox.filter((row) => row.to === PHONE.Priya || row.to === PHONE.Mia)).toEqual([]);
    expect(offers.every((row) => row.status !== "expired")).toBe(true);
    expect((await s.requests())[0].status).toBe("open");
    expect(await s.events("dispatch.cover_alerted")).toEqual([]);
    const tasks = await s.as.query(api.tasks.list, { companyId: s.companyId, status: "needs_decision", agent: "dispatch" });
    expect(tasks.length).toBeGreaterThan(0);
  });

  it("stops at once when a person assigns someone by hand during the wait", async () => {
    const s = await oakStreet({ others: ["Priya", "Mia", "Sam", "Alex"] });
    await s.drop();
    await s.advance(2 * MINUTE);
    // 4:02. The owner gives the visit to Alex themselves and records Alex's yes.
    const alexOffer = await s.as.mutation(api.assignments.offer, { companyId: s.companyId, jobId: s.jobId, cleanerId: s.cleaners.Alex, respondBy: VISIT - HOUR, payCents: 8000 });
    await s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId: alexOffer, answer: "accepted" });
    await flush(s.t);
    let offers = await s.offers();
    expect(offers.map((row) => [s.nameOf(row.cleanerId), row.status, row.endCause])).toEqual([
      ["Priya", "cancelled", "job_covered"],
      ["Alex", "accepted", undefined],
    ]);
    expect((await s.requests())[0].status).toBe("filled");
    // Priya's 4:05 deadline passes and nothing more happens: no Mia, no alert, no Care draft for a visit a person took.
    await s.advance(10 * MINUTE);
    offers = await s.offers();
    expect(offers).toHaveLength(2);
    expect(await s.events("dispatch.cover_alerted")).toEqual([]);
    expect(await s.events("dispatch.care_update_prepared")).toEqual([]);
  });

  it("offers an early drop-out like any open visit: regular window, no ask limit, no alert", async () => {
    const s = await oakStreet({ others: ["Priya"] });
    // Jo drops out on Monday at 6:00 AM, three days ahead: outside the 24-hour window.
    const monday = Date.UTC(2027, 2, 1, 12, 0);
    await s.drop(monday);
    const offers = await s.offers();
    expect(offers).toHaveLength(1);
    // Dispatch's regular offer window for an open visit, not the five minutes of the callout steps.
    expect(offers[0].windowMinutes).toBeUndefined();
    expect(Math.round((offers[0].respondBy - monday) / MINUTE)).toBe(120);
    expect(offers[0].offerKind).not.toBe("backup");
  });

  it("keeps a cover under the version it started with when a new one is published mid-way", async () => {
    const s = await oakStreet({ rule: false });
    await s.staffAs.mutation(api.workflows.setEnabled, { companyId: s.companyId, enabled: true });
    await publish(s.as, s.companyId, FIRST);
    await s.drop();
    expect((await s.offers())[0]).toMatchObject({ windowMinutes: 10, respondBy: DROP + 10 * MINUTE });
    // 4:02: the owner publishes "five minutes, and Care drafts the update". This cover carries on under revision 1.
    await s.advance(2 * MINUTE);
    expect(await publish(s.as, s.companyId, SECOND)).toEqual({ revision: 2 });
    await s.advance(8 * MINUTE + 1);
    const offers = await s.offers();
    expect(offers.map((row) => [s.nameOf(row.cleanerId), row.status, row.windowMinutes])).toEqual([
      ["Priya", "expired", 10],
      ["Mia", "offered", 10],
    ]);
    await s.advance(3 * MINUTE);
    expect((await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONE.Mia, "offer") })).status).toBe("accepted");
    await flush(s.t);
    expect((await s.requests())[0]).toMatchObject({ status: "filled", rule: { revision: 1, offerMinutes: 10 } });
    // Revision 1 asked for no customer update, so none is prepared for this cover.
    expect(await s.events("dispatch.care_update_prepared")).toEqual([]);
  });

  it("goes back to how Dispatch always worked the moment staff switch workflows off", async () => {
    const s = await oakStreet();
    await s.drop();
    let offers = await s.offers();
    expect(offers[0]).toMatchObject({ windowMinutes: 5, respondBy: DROP + 5 * MINUTE });
    // 4:02: Selestial staff switch workflows off for the company (the emergency stop).
    await s.advance(2 * MINUTE);
    await s.staffAs.mutation(api.workflows.setEnabled, { companyId: s.companyId, enabled: false, note: "Stopping the pilot (test)." });
    // At 4:05 the exact deadline no longer applies: the offer gets Dispatch's usual fifteen minutes from its text.
    await s.advance(3 * MINUTE + 1);
    offers = await s.offers();
    expect(offers.map((row) => [s.nameOf(row.cleanerId), row.status])).toEqual([["Priya", "offered"]]);
    expect(Math.round((offers[0].respondBy - DROP) / MINUTE)).toBe(15);
    // Publishing is refused while off; drafts and revisions stay.
    const view = await s.as.query(api.workflows.callout, { companyId: s.companyId });
    expect(view.enabled).toBe(false);
    expect(view.revisions.map((row) => row.revision)).toEqual([2, 1]);
  });
  it("rehearses a rollback: restoring revision 1 publishes it as 3, work under 2 keeps 2, and the platform stop halts it all", async () => {
    const s = await oakStreet();
    await s.drop();
    // 4:02: the Owner rolls back to revision 1 (ten minutes, no Care update): restore it as a draft, test it, publish.
    await s.advance(2 * MINUTE);
    const restored = await s.as.mutation(api.workflows.restoreRevision, { companyId: s.companyId, revision: 1, expectedVersion: null });
    const run = await s.as.mutation(api.workflows.testRun, { companyId: s.companyId, draftVersion: restored.version });
    expect(run.runs.every((row) => row.passed)).toBe(true);
    expect(await s.as.mutation(api.workflows.publish, { companyId: s.companyId, draftVersion: restored.version, note: "Rollback rehearsal (test)." })).toEqual({ revision: 3 });
    const view = await s.as.query(api.workflows.callout, { companyId: s.companyId });
    expect(view.live).toMatchObject({ revision: 3, settings: FIRST });
    expect(view.revisions.map((row) => [row.revision, row.restoredFrom])).toEqual([[3, 1], [2, null], [1, null]]);
    // The cover that started under revision 2 finishes on it: Priya's five minutes run out at 4:05 and Mia gets five.
    await s.advance(3 * MINUTE + 1);
    let offers = await s.offers();
    expect(offers.map((row) => [s.nameOf(row.cleanerId), row.status, row.windowMinutes])).toEqual([
      ["Priya", "expired", 5],
      ["Mia", "offered", 5],
    ]);
    expect((await s.requests())[0].rule).toMatchObject({ revision: 2, offerMinutes: 5 });
    // Results count that cover under revision 2, still running; revision 3 has started nothing yet.
    const results = await s.as.query(api.workflowsResults.results, { companyId: s.companyId, workflow: "callout_cover" });
    expect(results?.revisions).toEqual([expect.objectContaining({ revision: 2, starts: 1, open: 1 })]);

    let diagnostics = await s.staffAs.query(api.workflowsStaff.diagnostics, { companyId: s.companyId });
    expect(diagnostics.workflows.find((row) => row.name === "callout_cover")).toMatchObject({ runState: "running", liveRevision: 3, revisions: 3, lastRun: { passed: true, matchesLive: true } });

    // The platform stop: every company's published workflows halt at their next step, its own switch untouched.
    process.env.WORKFLOWS_STOPPED = "on";
    try {
      await s.advance(5 * MINUTE + 1);
      offers = await s.offers();
      expect(offers.map((row) => [s.nameOf(row.cleanerId), row.status])).toEqual([
        ["Priya", "expired"],
        ["Mia", "offered"],
      ]);
      expect(await s.staffAs.query(api.workflows.staffStatus, { companyId: s.companyId })).toMatchObject({ enabled: true, platformStopped: true });
      diagnostics = await s.staffAs.query(api.workflowsStaff.diagnostics, { companyId: s.companyId });
      expect(diagnostics).toMatchObject({ platformStopped: true, companyOn: true });
      expect(new Set(diagnostics.workflows.map((row) => row.runState))).toEqual(new Set(["platform_stopped"]));
      expect((await s.as.query(api.workflows.callout, { companyId: s.companyId })).enabled).toBe(false);
    } finally {
      delete process.env.WORKFLOWS_STOPPED;
    }
    // Lifted: the company is as its own switch says, revision 3 live, and nothing was lost.
    diagnostics = await s.staffAs.query(api.workflowsStaff.diagnostics, { companyId: s.companyId });
    expect(diagnostics.workflows.find((row) => row.name === "callout_cover")).toMatchObject({ runState: "running", liveRevision: 3 });
    expect(diagnostics.workflows.find((row) => row.name === "quote_follow_up")).toMatchObject({ runState: "nothing_published", liveRevision: 0 });
  }, 30_000);
});
