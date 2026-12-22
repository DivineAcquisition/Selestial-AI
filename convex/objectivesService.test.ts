/**
 * @vitest-environment edge-runtime
 *
 * Objectives phase 4: service standards. Customer Care's first-response standard is judged request by request on
 * the company's booking hours and clock (after hours and across a daylight-saving change), stopped only by a reply
 * that reached the client; an acknowledgment or a failed send never stops it. Quality's review standard checks each
 * done visit once at its mark, and a review missing a required photo stays an exception. Nothing here calls a model
 * or sends anything.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NOW, type T } from "../tests/harness";
import { setup } from "../tests/objectivesHarness";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { businessMinutes, dueAfter, excludedWhy, judgeRequest } from "./lib/objectives/care";
import { judgeVisit } from "./lib/objectives/quality";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TZ = "America/Chicago";
/** Monday to Friday, 9 to 5. */
const WEEKDAYS_9_TO_5 = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 9 * 60, endMinute: 17 * 60 }));
/** NOW is Monday 1 March 2027, 12:00 UTC: 6 a.m. in Chicago (CST, UTC−6), before opening. */
const chicago = (date: string, hour: number, minute = 0, offset = 6) => Date.parse(`${date}T00:00:00Z`) + (hour + offset) * HOUR + minute * MINUTE;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

describe("Care's response clock", () => {
  it("starts a message sent after hours at the next opening", () => {
    // 6:00 before opening, answered 9:20: twenty business minutes.
    expect(businessMinutes(chicago("2027-03-01", 6), chicago("2027-03-01", 9, 20), WEEKDAYS_9_TO_5, TZ)).toBe(20);
    expect(dueAfter(chicago("2027-03-01", 6), 30, WEEKDAYS_9_TO_5, TZ)).toBe(chicago("2027-03-01", 9, 30));
    // Friday 4:50 p.m., answered Monday 9:15 a.m.: ten minutes Friday and fifteen Monday. The weekend never counts.
    expect(businessMinutes(chicago("2027-03-05", 16, 50), chicago("2027-03-08", 9, 15), WEEKDAYS_9_TO_5, TZ)).toBe(25);
  });

  it("keeps the company's own hours across a daylight-saving change", () => {
    // Clocks go forward on Sunday 14 March 2027. Friday 4:45 p.m. CST, answered Monday 9:10 a.m. CDT (UTC−5).
    const friday = chicago("2027-03-12", 16, 45);
    const monday = chicago("2027-03-15", 9, 10, 5);
    expect(businessMinutes(friday, monday, WEEKDAYS_9_TO_5, TZ)).toBe(25);
    expect(dueAfter(friday, 30, WEEKDAYS_9_TO_5, TZ)).toBe(chicago("2027-03-15", 9, 15, 5));
  });

  it("judges each request: in time, late, overdue with no reply, or still waiting", () => {
    const base = { requestId: "r" as Id<"careRequests">, createdAt: chicago("2027-03-01", 10), reopened: 0 };
    const at = (minutes: number) => chicago("2027-03-01", 10) + minutes * MINUTE;
    expect(judgeRequest({ ...base, repliedAt: at(30) }, 30, WEEKDAYS_9_TO_5, TZ, at(60)).state).toBe("within");
    expect(judgeRequest({ ...base, repliedAt: at(31) }, 30, WEEKDAYS_9_TO_5, TZ, at(60))).toMatchObject({ state: "missed", minutes: 31 });
    expect(judgeRequest({ ...base, repliedAt: null }, 30, WEEKDAYS_9_TO_5, TZ, at(45))).toMatchObject({ state: "missed", minutes: 45 });
    expect(judgeRequest({ ...base, repliedAt: null }, 30, WEEKDAYS_9_TO_5, TZ, at(10))).toMatchObject({ state: "waiting", minutes: null, dueAt: at(30) });
  });

  it("leaves complaints, urgent requests, staff entries and messages that needed no reply out of the standard", () => {
    const routine = { urgency: "normal", category: "general", origin: "sms", status: "resolved" } as const;
    expect(excludedWhy(routine, true)).toBeNull();
    expect(excludedWhy({ ...routine, category: "complaint" }, true)).toMatch(/complaint/);
    expect(excludedWhy({ ...routine, urgency: "urgent" }, true)).toMatch(/Urgent/);
    expect(excludedWhy({ ...routine, origin: "staff" }, true)).toMatch(/your team/);
    expect(excludedWhy({ ...routine, status: "closed_no_action" }, false)).toBe("Needed no reply.");
  });
});

describe("Quality's review check", () => {
  type Review = Pick<Doc<"qualityReviews">, "status" | "completeness" | "historical">;
  const complete = { required: 4, met: 4, missing: 0, contradictory: 0, unverifiable: 0, advisoryGaps: 0 };
  it("counts a visit only when its review ran with the evidence the standard asks for", () => {
    expect(judgeVisit({ status: "approved", completeness: complete } as Review, 24).state).toBe("reviewed");
    expect(judgeVisit({ status: "needs_decision", completeness: complete } as Review, 24).state).toBe("reviewed");
    expect(judgeVisit({ status: "needs_decision", completeness: { ...complete, met: 2, missing: 2 } } as Review, 24)).toMatchObject({ state: "exception", words: expect.stringMatching(/2 required items missing/) });
    expect(judgeVisit({ status: "waiting_on_evidence", completeness: complete } as Review, 24).state).toBe("exception");
    expect(judgeVisit({ status: "queued", completeness: complete } as Review, 24).state).toBe("exception");
    expect(judgeVisit(null, 24)).toMatchObject({ state: "exception", words: "Not reviewed within 24 hours of being done." });
    expect(judgeVisit({ status: "approved", completeness: complete, historical: true } as Review, 24).state).toBe("left_out");
  });
});

describe("Service standards: end to end", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  type S = Awaited<ReturnType<typeof setup>>;

  async function customer(s: S) {
    return s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
  }

  /** A client request as Care's intake records one. */
  async function request(s: S, customerId: Id<"customers">, createdAt: number, extra: Partial<Doc<"careRequests">> = {}) {
    return s.t.run((ctx) =>
      ctx.db.insert("careRequests", {
        companyId: s.companyId,
        customerId,
        authority: { as: "client", name: "Dana Whitfield", roles: ["primary"], propertyIds: [] },
        conversation: { channel: "sms", address: "+15125550100" },
        category: "general",
        summary: "Asked a question.",
        requestedOutcome: "An answer.",
        ask: {},
        status: "in_progress",
        owner: { kind: "care" },
        urgency: "normal",
        facts: [],
        lastCustomerAt: createdAt,
        updatesSent: 0,
        reopened: [],
        version: 1,
        reader: "rules",
        origin: "sms",
        createdAt,
        updatedAt: createdAt,
        ...extra,
      } as never),
    );
  }

  /** A Care step that sent a message, as Care's outbox records one; `status` is the message's own. */
  async function reply(s: S, requestId: Id<"careRequests">, at: number, opts: { status?: Doc<"messages">["status"]; permission?: string } = {}) {
    await s.t.run(async (ctx) => {
      const messageId = await ctx.db.insert("messages", { companyId: s.companyId, purpose: "client_care_reply", channel: "sms", to: "+15125550100", body: "Here's your answer.", dedupeKey: `reply-${requestId}-${at}`, status: opts.status ?? "sent", attempts: 1, queuedAt: at, ...(opts.status === "failed" ? {} : { sentAt: at }) } as never);
      await ctx.db.insert("careSteps", { companyId: s.companyId, requestId, key: `step-${requestId}-${at}`, kind: "reply", permission: opts.permission ?? "care.answer_question", status: "done", summary: "Answer", stamp: "s", payload: {}, messageId, attempts: 1, parts: [], createdBy: { kind: "agent", agent: "customer-care" }, createdAt: at, updatedAt: at } as never);
    });
  }

  it("Care: judges each routine request once, on business minutes, and only a reply that reached the client counts", async () => {
    const s = await setup({ plan: "operate" });
    const draft = { kind: "care.first_response" as const, target: 90, minutes: 30 };
    // Without booking hours there's no fair clock: the plan asks for them first.
    const unset = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: draft });
    expect(unset).toMatchObject({ ok: true, card: { canStart: false, needs: [{ kind: "setup", href: "/app/settings/business" }] } });
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { businessSettings: { hours: WEEKDAYS_9_TO_5 } }));
    const preview = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: draft });
    expect(preview).toMatchObject({ ok: true, card: { canStart: true, lead: "customer-care", title: "Answer 90% of routine requests within 30 business minutes" } });
    if (!preview.ok) throw new Error("no plan");
    expect(preview.card.steps[0].allowedActions).not.toContain("care.acknowledge");

    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: draft, requestKey: "care-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await settle(s.t);
    const customerId = await customer(s);

    // Five routine requests written at 6 a.m., before opening; their clocks start at 9.
    const early = NOW + MINUTE;
    const inTime = await request(s, customerId, early);
    await reply(s, inTime, chicago("2027-03-01", 9, 20));
    // A reply that failed to send doesn't stop the clock; the one that went at 10:00 is late.
    const late = await request(s, customerId, early);
    await reply(s, late, chicago("2027-03-01", 9, 10), { status: "failed" });
    await reply(s, late, chicago("2027-03-01", 10));
    // An automatic acknowledgment isn't an answer: still no reply, now overdue.
    const ackOnly = await request(s, customerId, early, { status: "new" });
    await reply(s, ackOnly, chicago("2027-03-01", 9, 5), { permission: "care.acknowledge" });
    // Answered in time, then reopened by the client: shown, and the first response still stands.
    const reopened = await request(s, customerId, early, { reopened: [{ at: chicago("2027-03-01", 10, 5), reason: "Asked again", from: "resolved" }] });
    await reply(s, reopened, chicago("2027-03-01", 9, 15));
    const another = await request(s, customerId, early);
    await reply(s, another, chicago("2027-03-01", 9, 25));
    // A complaint goes to a person: left out, with why.
    await request(s, customerId, early, { category: "complaint" });
    // One written at 10:20 is still inside its time at 10:30: watched, not judged.
    const fresh = await request(s, customerId, chicago("2027-03-01", 10, 20), { status: "new" });

    vi.setSystemTime(chicago("2027-03-01", 10, 30));
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    let view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    const byRequest = (id: Id<"careRequests">) => view.evidence.find((row) => row.source.id === id);
    expect(byRequest(inTime)).toMatchObject({ role: "counted", met: true });
    expect(byRequest(late)).toMatchObject({ role: "counted", met: false, words: expect.stringMatching(/first reply late \(1 business hour\)/) });
    expect(byRequest(ackOnly)).toMatchObject({ role: "counted", met: false, words: expect.stringMatching(/no reply within 30 business minutes/) });
    expect(byRequest(reopened)).toMatchObject({ met: true, words: expect.stringMatching(/Reopened once since/) });
    expect(view.evidence.find((row) => row.role === "excluded")?.words).toMatch(/A complaint: a person answers it/);
    expect(byRequest(fresh)).toBeUndefined();
    // 3 of 5 in time: 60%, under the 90% line. The overdue one with no reply is the open exception.
    expect(view).toMatchObject({ actual: 60, health: "behind", standing: { counted: 3, eligible: 5, excluded: 1, exceptions: 1 } });
    expect(view.activity.some((row) => row.type === "health" && /60% of routine requests/.test(row.words))).toBe(true);
    // The next check is when the fresh request is halfway through its time (10:35), not the six-hourly sweep.
    const objective = (await s.t.run((ctx) => ctx.db.get(objectiveId)))!;
    expect(objective.nextCheckAt).toBe(chicago("2027-03-01", 10, 35));
    // Results stand: a reply arriving now for the overdue one changes nothing already recorded.
    await reply(s, ackOnly, chicago("2027-03-01", 10, 31));

    // Halfway with nobody on it, Customer Care is woken once, with only the agreed actions.
    vi.setSystemTime(chicago("2027-03-01", 10, 40));
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(byRequest(ackOnly)).toMatchObject({ met: false });
    expect(view.actual).toBe(60);
    const runs = (await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).filter((run) => run.objective?.objectiveId === objectiveId);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ agent: "customer-care" });
    expect(runs[0].allowedActions).toEqual(expect.arrayContaining(["care.answer_question"]));
    expect(runs[0].allowedActions).not.toContain("care.acknowledge");
  });

  it("Care: a call a person logs counts as a reply only when they spoke with the client, at the time of the call", async () => {
    const s = await setup({ plan: "operate" });
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { businessSettings: { hours: WEEKDAYS_9_TO_5 } }));
    const draft = { kind: "care.first_response" as const, target: 90, minutes: 30 };
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: draft, requestKey: "care-call" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await settle(s.t);
    const customerId = await customer(s);
    const early = NOW + MINUTE;
    const reached = await request(s, customerId, early);
    const voicemail = await request(s, customerId, early);

    // At 9:15 a person left a voicemail: kept, but it isn't a reply.
    vi.setSystemTime(chicago("2027-03-01", 9, 15));
    await s.as.mutation(api.clientCare.logCall, { companyId: s.companyId, requestId: voicemail, outcome: "voicemail", minutesAgo: 0 });
    // At 9:50 a person logs the call they made at 9:20, where they spoke with the client: it counts at 9:20.
    vi.setSystemTime(chicago("2027-03-01", 9, 50));
    const first = await s.as.mutation(api.clientCare.logCall, { companyId: s.companyId, requestId: reached, outcome: "reached", minutesAgo: 30, note: "Answered her question about Thursday." });
    // A second click on the same call finds the first.
    expect(await s.as.mutation(api.clientCare.logCall, { companyId: s.companyId, requestId: reached, outcome: "reached", minutesAgo: 30 })).toBe(first);
    // A call before the client wrote, or more than a week back, is refused.
    await expect(s.as.mutation(api.clientCare.logCall, { companyId: s.companyId, requestId: reached, outcome: "reached", minutesAgo: 5 * 60 })).rejects.toThrow(/before the client wrote/);
    await expect(s.as.mutation(api.clientCare.logCall, { companyId: s.companyId, requestId: reached, outcome: "reached", minutesAgo: 8 * 24 * 60 })).rejects.toThrow(/within the last week/);

    // On the request: a done step logged by a person, and the call in its history at the time of the call.
    const care = await s.as.query(api.clientCare.detail, { companyId: s.companyId, requestId: reached });
    expect(care.steps).toEqual([expect.objectContaining({ kind: "call", status: "done", permission: "Logged by a person", summary: expect.stringMatching(/called: spoke with the client\./) })]);
    expect(care.entries.find((e) => e.kind === "did")).toMatchObject({ at: chicago("2027-03-01", 9, 20), text: expect.stringMatching(/Answered her question about Thursday\./) });
    const steps = await s.t.run((ctx) => ctx.db.query("careSteps").collect());
    expect(steps.filter((step) => step.kind === "call")).toHaveLength(2);

    vi.setSystemTime(chicago("2027-03-01", 10, 30));
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    const view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    const byRequest = (id: Id<"careRequests">) => view.evidence.find((row) => row.source.id === id);
    expect(byRequest(reached)).toMatchObject({ role: "counted", met: true, words: expect.stringMatching(/first reply in time by a phone call .+ logged \(20 business minutes\)/) });
    expect(byRequest(voicemail)).toMatchObject({ role: "counted", met: false, words: expect.stringMatching(/no reply within 30 business minutes/) });
    expect(view).toMatchObject({ actual: 50, standing: { counted: 1, eligible: 2 } });
  });

  it("Quality: checks each done visit at its mark, and a review missing a photo stays an exception", async () => {
    // Quality is on Operate and Expand.
    const s = await setup({ plan: "expand" });
    const customerId = await customer(s);
    const propertyId = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    const draft = { kind: "quality.review_coverage" as const, target: 95, hours: 24 };
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: draft, requestKey: "quality-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await settle(s.t);

    const visit = (startsAt: number, done: number | null) =>
      s.t.run((ctx) => ctx.db.insert("jobs", { companyId: s.companyId, customerId, propertyId, serviceType: "standard", scope: "Standard clean", requiredSkills: [], startsAt, endsAt: startsAt + 3 * HOUR, status: done === null ? "scheduled" : "in_progress", ...(done === null ? {} : { completionReportedAt: done }), createdAt: NOW - DAY } as never) as Promise<Id<"jobs">>);
    const review = (jobId: Id<"jobs">, status: Doc<"qualityReviews">["status"], missing: number, extra: Partial<Doc<"qualityReviews">> = {}) =>
      s.t.run((ctx) =>
        ctx.db.insert("qualityReviews", {
          companyId: s.companyId,
          jobId,
          customerId,
          propertyId,
          round: 1,
          key: `review-${jobId}`,
          status,
          standard: { asOf: NOW, resolvedAt: NOW, sources: [], requirements: [], waived: [] },
          results: [],
          completeness: { required: 4, met: 4 - missing, missing, contradictory: 0, unverifiable: 0, advisoryGaps: 0 },
          flags: [],
          summary: "Reviewed.",
          checked: [],
          found: [],
          next: [],
          evidenceStamp: "e",
          createdAt: NOW + 2 * HOUR,
          updatedAt: NOW + 2 * HOUR,
          ...extra,
        } as never),
      );
    const reviewed = await visit(NOW + HOUR, NOW + 2 * HOUR);
    await review(reviewed, "approved", 0);
    const missingPhoto = await visit(NOW + HOUR, NOW + 2 * HOUR);
    await review(missingPhoto, "needs_decision", 1);
    const unreviewed = await visit(NOW + HOUR, NOW + 2 * HOUR);
    const imported = await visit(NOW + HOUR, NOW + 2 * HOUR);
    await review(imported, "approved", 0, { historical: true });
    // Done later: its mark (done + 24 hours) hasn't come yet.
    const later = await visit(NOW + 4 * HOUR, NOW + 5 * HOUR);

    // Past the first four marks (done + 24h), before the later visit's.
    vi.setSystemTime(NOW + 27 * HOUR);
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    let view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    const byJob = (id: Id<"jobs">) => view.evidence.find((row) => row.source.id === id);
    expect(byJob(reviewed)).toMatchObject({ role: "counted", met: true });
    expect(byJob(missingPhoto)).toMatchObject({ role: "counted", met: false, words: expect.stringMatching(/1 required item missing/) });
    expect(byJob(unreviewed)).toMatchObject({ met: false, words: expect.stringMatching(/Not reviewed within 24 hours/) });
    expect(byJob(imported)).toMatchObject({ role: "excluded" });
    expect(byJob(later)).toBeUndefined();
    expect(view.standing).toMatchObject({ counted: 1, eligible: 3, excluded: 1, exceptions: 2 });
    // Too few visits to judge the level yet: said plainly.
    expect(view.health).toBe("insufficient_data");
    expect((await s.t.run((ctx) => ctx.db.get(objectiveId)))!.nextCheckAt).toBe(NOW + 29 * HOUR);
    // Quality is woken for the open exceptions, once.
    const runs = (await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).filter((run) => run.objective?.objectiveId === objectiveId);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ agent: "quality" });

    // The photo arrives later: the review completes. The visit's result at its mark stands; it's no longer open.
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query("qualityReviews").withIndex("by_company_job", (q) => q.eq("companyId", s.companyId).eq("jobId", missingPhoto)).first())!;
      await ctx.db.patch(row._id, { completeness: { ...row.completeness, met: 4, missing: 0 } });
    });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(byJob(missingPhoto)).toMatchObject({ met: false });
    expect(view.standing).toMatchObject({ counted: 1, eligible: 3, exceptions: 1 });
  });

  it("changes a standard's response time through a preview first", async () => {
    const s = await setup({ plan: "operate" });
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { businessSettings: { hours: WEEKDAYS_9_TO_5 } }));
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: { kind: "care.first_response", target: 90, minutes: 30 }, requestKey: "care-2" });
    const dry = await s.as.mutation(api.objectives.revise, { companyId: s.companyId, objectiveId, revision: 1, change: { minutes: 60 }, reason: "Weekends are busy" });
    expect(dry).toMatchObject({ confirmed: false, changes: ["Response time 30 business minutes → 1 business hour"] });
    await s.as.mutation(api.objectives.revise, { companyId: s.companyId, objectiveId, revision: 1, change: { minutes: 60 }, reason: "Weekends are busy", confirm: true });
    const view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.title).toBe("Answer 90% of routine requests within 1 business hour");
  });
});
