/**
 * @vitest-environment edge-runtime
 *
 * Workstream 4 acceptance: open-ended requests become reviewable, executable objectives.
 *  1. "Add $5,000 in net monthly recurring cleaning work in Columbia over the next 45 days. Follow up with existing quotes
 *     and eligible former customers first. Use up to $500 in advertising only if we still have capacity and need more
 *     leads. Update me each Friday."
 *  2. "Explore opening Annapolis in 60 days. Research commercial demand, check staffing, prepare a launch plan and come
 *     back with the decisions I need to make."
 *  3. "Keep 95% of visits covered 24 hours ahead and show me exceptions every afternoon."
 * Plus: an ambiguous money target, a measure Selestial can't verify, a timeframe too short, an unsupported request,
 * daylight saving, exclusions that a replan can't undo, a plan edit, cancellation and a duplicate.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchCleaner, NOW, type T } from "../tests/harness";
import { setup } from "../tests/objectivesHarness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { interpret, nextReportAt, withoutExcluded, type Intent } from "./lib/objectives/compose";
import { acceptance } from "./lib/objectives/research";

const DAY = 24 * 60 * 60 * 1000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

describe("composing: the rules", () => {
  const growth: Intent = { request: "Add $5,000 in net monthly recurring work in Columbia", outcome: "recurring_revenue", amount: 5000, mode: "add", days: 45 };

  it("asks once when a money target could mean different things, and never tracks what it can't verify", () => {
    expect(interpret({ ...growth })).toMatchObject({ kind: "question", key: "moneyMeaning", choices: [{ value: "monthly_recurring" }, { value: "collected" }] });
    expect(interpret({ ...growth, moneyMeaning: "collected" })).toMatchObject({ kind: "unsupported", words: expect.stringMatching(/revenue collected/), instead: expect.stringMatching(/monthly recurring/) });
    expect(interpret({ ...growth, moneyMeaning: "monthly_recurring", days: undefined })).toMatchObject({ kind: "question", key: "deadline" });
    expect(interpret({ ...growth, moneyMeaning: "monthly_recurring", mode: undefined })).toMatchObject({ kind: "question", key: "mode" });
    expect(interpret({ request: "Make everyone happier", outcome: "other" })).toMatchObject({ kind: "unsupported" });
  });

  it("maps the first example onto the Sales team plan, with its area, order, ad ceiling and Friday update", () => {
    const read = interpret({ ...growth, moneyMeaning: "monthly_recurring", area: "Columbia", focus: ["open_quotes", "former_customers"], adCeiling: 500, report: { cadence: "weekly", weekday: "Friday" } });
    expect(read).toMatchObject({ kind: "plan", request: { kind: "sales.net_recurring", mode: "add", amountCents: 500_000, team: true, area: "Columbia", focus: ["open_quotes", "former_customers"], adCeilingCents: 50_000 }, compose: { report: { cadence: "weekly", weekday: 5, minute: 540 } } });
    expect(interpret({ request: "Keep 95% covered", outcome: "visit_coverage", target: 95, leadHours: 24, report: { cadence: "daily" } })).toMatchObject({ kind: "plan", request: { kind: "dispatch.coverage", target: 95, leadHours: 24 }, compose: { report: { cadence: "daily", minute: 900 } } });
    expect(interpret({ ...growth, moneyMeaning: "monthly_recurring", report: { cadence: "weekly", time: "25:00" } })).toMatchObject({ kind: "question", key: "report" });
  });

  it("keeps an update at the same local time across a daylight-saving change", () => {
    const tz = "America/New_York";
    const report = { cadence: "weekly" as const, weekday: 5, minute: 9 * 60 };
    // Friday Oct 30, 2026 is still daylight time (UTC-4); Friday Nov 6 is standard time (UTC-5).
    const first = nextReportAt(report, tz, Date.UTC(2026, 9, 29, 12));
    expect(new Date(first).toISOString()).toBe("2026-10-30T13:00:00.000Z");
    const second = nextReportAt(report, tz, first);
    expect(new Date(second).toISOString()).toBe("2026-11-06T14:00:00.000Z");
    expect(new Date(nextReportAt({ cadence: "daily", minute: 15 * 60 }, tz, Date.UTC(2026, 10, 1, 4))).toISOString()).toBe("2026-11-01T20:00:00.000Z");
  });

  it("takes excluded work out of every step, and drops a step that only existed for it", () => {
    const steps = [
      { key: "grow", allowedActions: ["sales.follow_up", "sales.discount_in_band"], dependsOn: [] as string[] },
      { key: "launch", allowedActions: ["marketing.read_results", "marketing.publish_post", "marketing.create_paused_campaign"], dependsOn: ["capacity"] },
      { key: "capacity", allowedActions: [] as string[], dependsOn: [] as string[] },
    ];
    const out = withoutExcluded(steps, ["discounts", "advertising", "publishing"]);
    expect(out.dropped).toEqual(["launch"]);
    expect(out.steps.map((s) => [s.key, s.allowedActions])).toEqual([
      ["grow", ["sales.follow_up"]],
      ["capacity", []],
    ]);
  });

  it("accepts an assessment section only with sources for what it calls verified", () => {
    const base = { summary: "Commercial demand in Annapolis looks steady from public listings." };
    expect(acceptance("demand", { ...base, findings: [{ fact: "12 new medical offices opened.", basis: "verified" }], decisions: [] })).toMatchObject({ ok: false, why: expect.stringMatching(/without the page/) });
    expect(acceptance("demand", { ...base, findings: [{ fact: "12 new medical offices opened.", basis: "verified", sourceUrl: "https://example.org/permits" }, { fact: "Typical contract size", basis: "unknown" }], decisions: [] })).toEqual({ ok: true });
    expect(acceptance("decisions", { ...base, findings: [], decisions: [{ question: "Open Annapolis?", options: ["Yes, in March", "Not this year"], why: "Staffing is thin." }] })).toEqual({ ok: true });
    expect(acceptance("decisions", { ...base, findings: [], decisions: [{ question: "Open?", options: ["Yes"], why: "" }] }).ok).toBe(false);
  });
});

describe("composing: end to end", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  type S = Awaited<ReturnType<typeof setup>>;

  async function recurringCustomer(s: S, key: string, name: string, address: { city: string; postalCode: string }) {
    const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name, kind: "home", email: `${name.split(" ")[0].toLowerCase()}@example.com` });
    const propertyId = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId, kind: "home", address: { line1: "12 Elm St", region: "SC", ...address } });
    const draftId = await s.as.mutation(api.sales.startDraft, { companyId: s.companyId, mode: "booking", customerId, propertyId, bookingKind: "recurring" });
    const { revision } = await s.as.mutation(api.sales.saveDraft, {
      companyId: s.companyId,
      draftId,
      revision: 0,
      body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "after_service" }, recurring: { cadence: { kind: "every_2_weeks", weekday: 2 }, billing: "per_visit" } },
    });
    const { bookingId } = await s.as.mutation(api.bookings.request, { companyId: s.companyId, draftId, revision, sendLinks: false });
    await s.as.mutation(api.bookings.confirmNow, { companyId: s.companyId, bookingId });
    await settle(s.t);
  }

  it("example 1: Columbia only, quotes and former customers first, $500 as a ceiling, an update each Friday", async () => {
    const s = await setup({ plan: "operate" });
    const key = await publish(s.as, s.companyId, homeSpec());
    await dispatchCleaner(s.as, s.companyId, "Ana", { shareBps: null, areas: ["29201", "78701"] });
    await dispatchCleaner(s.as, s.companyId, "Bo", { shareBps: null, areas: ["29201", "78701"] });
    await recurringCustomer(s, key, "Dana Whitfield", { city: "Columbia", postalCode: "29201" });
    await recurringCustomer(s, key, "Eli Moreno", { city: "Austin", postalCode: "78701" });
    const intent = { request: "Add $5,000 in net monthly recurring cleaning work in Columbia over the next 45 days...", outcome: "recurring_revenue", moneyMeaning: "monthly_recurring", amount: 5000, mode: "add", days: 45, area: "Columbia", focus: ["open_quotes", "former_customers"], adCeiling: 500, report: { cadence: "weekly", weekday: "Friday" } } satisfies Intent;
    const read = interpret(intent);
    if (read.kind !== "plan") throw new Error(read.kind);
    const preview = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: read.request as never, compose: read.compose });
    if (!preview.ok) throw new Error(preview.why);
    const card = preview.card;
    // Which records qualify: only Columbia's, proposed from the company's own customers there.
    expect(card.scope).toMatchObject({ kind: "sales.net_recurring", area: "Columbia", zips: ["29201"], focus: ["open_quotes", "former_customers"], adCeilingCents: 50_000 });
    expect(card.facts.find((f) => f.label === "Recurring customers now")?.value).toBe(1);
    expect(card.title).toMatch(/in Columbia$/);
    // Who does what, and in which order: former customers and quotes first; Marketing's launch waits.
    expect(card.steps.map((step) => step.key)).toEqual(["grow", "win_back", "protect", "demand", "capacity", "launch"]);
    expect(card.steps.find((step) => step.key === "win_back")!.allowedActions).not.toContain("retention.offer_recurring_plan");
    const words = card.scopeWords.join(" ");
    expect(words).toMatch(/authorizes no spending/);
    expect(words).toMatch(/every Friday at 9:00 AM/);
    expect(card.steps.find((step) => step.key === "launch")!.words).toMatch(/\$500/);

    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: read.request as never, compose: read.compose, requestKey: "compose-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    const started = await s.t.run(async (ctx) => (await ctx.db.get(objectiveId as Id<"objectives">))!);
    expect(started.report).toMatchObject({ cadence: "weekly", weekday: 5, minute: 540 });
    expect(started.baseline?.value).toBeGreaterThan(0);

    // The Friday update, once, from the records; a quiet week makes no model call and no second notice.
    vi.setSystemTime(started.report!.nextAt + 60_000);
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    const notices = (await s.t.run((ctx) => ctx.db.query("memberNotices").collect())).filter((n) => n.kind === "progress_report");
    expect(notices).toHaveLength(1);
    expect(notices[0].summary).toMatch(/% of the target/);
    expect(notices[0].summary).not.toMatch(/\$\d/);
    const after = await s.t.run(async (ctx) => (await ctx.db.get(objectiveId as Id<"objectives">))!);
    expect(after.report!.nextAt - started.report!.nextAt).toBe(7 * DAY);

    // A plan edit keeps what was composed, and the preview names the change.
    const change = await s.as.mutation(api.objectives.revise, { companyId: s.companyId, objectiveId, revision: 1, change: { zips: ["29201", "29205"] }, reason: "Add the 29205 side of town." });
    expect(JSON.stringify(change)).toMatch(/Area → 29201, 29205/);
    await s.as.mutation(api.objectives.revise, { companyId: s.companyId, objectiveId, revision: 1, change: { zips: ["29201", "29205"] }, reason: "Add the 29205 side of town.", confirm: true });
    const revisions = await s.t.run((ctx) => ctx.db.query("objectiveRevisions").collect());
    expect(revisions.find((r) => r.revision === 2)?.compose).toMatchObject({ report: { cadence: "weekly", weekday: 5 } });

    // A second growth objective for the same work is refused; stopping ends the updates.
    const again = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: read.request as never, compose: read.compose });
    expect(again).toMatchObject({ ok: true, card: { canStart: false } });
    await s.as.mutation(api.objectives.cancel, { companyId: s.companyId, objectiveId, note: "Done for now." });
    vi.setSystemTime(after.report!.nextAt + 60_000);
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    expect((await s.t.run((ctx) => ctx.db.query("memberNotices").collect())).filter((n) => n.kind === "progress_report")).toHaveLength(1);
  }, 60_000);

  it("example 2: an Annapolis assessment researches and checks staffing in parallel, then plans, with no authority", async () => {
    const s = await setup({ plan: "expand" });
    await s.t.run(async (ctx) => {
      for (const agent of ["prospector", "recruiter", "marketing"] as const) await ctx.db.insert("agentRuntimeSettings", { companyId: s.companyId, agent, enabled: true, updatedAt: Date.now() });
    });
    const read = interpret({ request: "Explore opening Annapolis in 60 days...", outcome: "assessment", days: 60, assessment: { topic: "Opening Annapolis", location: "Annapolis", questions: ["Is there enough commercial demand?"] } });
    if (read.kind !== "plan") throw new Error(read.kind);
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: read.request as never, requestKey: "assess-1" });
    const detail = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    // The only action any step may take is Prospector's research, which contacts nobody.
    expect(detail.plan!.steps.flatMap((step) => step.allowedActions)).toEqual(["prospector.research_accounts"]);
    expect(detail.plan!.steps.find((step) => step.key === "plan")!.dependsOn).toEqual(["demand", "staffing"]);
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    const runs = async () => (await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).filter((run) => run.objective?.objectiveId === objectiveId);
    expect((await runs()).map((run) => run.agent).sort()).toEqual(["prospector", "recruiter"]);
    const call = (runId: Id<"agentRuns">, id: string, input: unknown) => s.t.mutation(internal.agents.runtime.loop.callTool, { runId, call: { id, name: "submit_assessment_section", input } });
    const runOf = async (agent: string) => (await runs()).find((run) => run.agent === agent)!._id;

    // A verified claim without its page isn't accepted; with it, it is.
    const demand = await runOf("prospector");
    const rejected = JSON.parse((await call(demand, "d1", { section: "demand", summary: "Demand looks steady across offices and clinics.", findings: [{ fact: "Several medical offices opened this year.", basis: "verified" }] })).content);
    expect(rejected.status).toBe("not_done");
    await call(demand, "d2", { section: "demand", summary: "Demand looks steady across offices and clinics.", findings: [{ fact: "Several medical offices opened this year.", basis: "verified", sourceUrl: "https://example.org/annapolis-permits" }, { fact: "Typical contract value", basis: "unknown" }] });
    await call(await runOf("recruiter"), "s1", { section: "staffing", summary: "No cleaners live within 15 miles; hiring would be needed.", findings: [{ fact: "No current cleaner lists an Annapolis ZIP.", basis: "verified", sourceUrl: "https://selestial.example/records/cleaners" }] });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    expect((await runs()).map((run) => run.agent).sort()).toEqual(["marketing", "prospector", "recruiter"]);

    const plan = await runOf("marketing");
    await call(plan, "p1", { section: "launch_plan", summary: "Hire two cleaners first, then open with three commercial accounts.", findings: [{ fact: "Start after two hires.", basis: "inferred" }] });
    await call(plan, "p2", { section: "decisions", summary: "Three decisions before anything happens.", decisions: [{ question: "Open Annapolis this spring?", options: ["Yes, after two hires", "Not this year"], why: "Staffing is the binding constraint." }] });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    const done = await s.t.run(async (ctx) => (await ctx.db.get(objectiveId as Id<"objectives">))!);
    expect(done).toMatchObject({ state: "closed", result: "achieved", actual: 4 });
    // No authority came with it: nothing outside reading and handing in was carried out.
    const steps = await s.t.run((ctx) => ctx.db.query("agentRunSteps").collect());
    expect(steps.filter((step) => step.decision === "executed" || step.decision === "executed_reported").every((step) => step.tool === "submit_assessment_section")).toBe(true);
  }, 60_000);

  it("example 3: visit coverage at 95%, 24 hours ahead, with an update every afternoon, uses Dispatch's own measure", async () => {
    const s = await setup({ plan: "operate" });
    const read = interpret({ request: "Keep 95% of visits covered 24 hours ahead and show me exceptions every afternoon.", outcome: "visit_coverage", target: 95, leadHours: 24, report: { cadence: "daily" } });
    if (read.kind !== "plan") throw new Error(read.kind);
    const preview = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: read.request as never, compose: read.compose });
    if (!preview.ok) throw new Error(preview.why);
    expect(preview.card).toMatchObject({ kind: "dispatch.coverage", target: 95, scope: { kind: "dispatch.coverage", leadHours: 24 } });
    expect(preview.card.scopeWords.join(" ")).toMatch(/every day at 3:00 PM/);
  });

  it("refuses an assessment with no time to do it, and names the smallest correction", async () => {
    const s = await setup({ plan: "operate" });
    const read = interpret({ request: "Explore Annapolis by tomorrow", outcome: "assessment", days: 1, assessment: { topic: "Annapolis", location: "Annapolis" } });
    if (read.kind !== "plan") throw new Error(read.kind);
    const preview = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: read.request as never });
    expect(preview).toMatchObject({ ok: false, why: expect.stringMatching(/at least two days.*move the date/) });
  });
});
