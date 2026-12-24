/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, dispatchCleaner, dispatchJob, dispatchPlace, HOUR, JOB_START, NOW, person, refusal, start } from "../../tests/harness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { Supply } from "../lib/booking/capacity";
import { NOT_FOUND } from "../lib/errors";
import { capacityReliability, forecastAreas, forecastCapacity, forecastSkills, judgeCapacity, staffingDays } from "./capacity";
import { ContractError, MAX_HANDOFF_DEPTH, openHandoff, type Contract } from "./handoffs";

const MINUTE = 60_000;
const TZ = "America/Chicago";

/** A Tuesday in the harness's calendar (JOB_START is Tue, Mar 2, 2027, 10:00 AM in Chicago). */
const TUESDAY_8AM = JOB_START - 2 * HOUR;

function supply(partial: Partial<Supply> = {}): Supply {
  return {
    cleaners: [{ id: "c1" as Id<"cleaners">, skills: [], areas: ["78701"], windows: [{ weekday: 2, startMinute: 8 * 60, endMinute: 17 * 60 }], off: [], busy: [] }],
    demand: [],
    bufferMinutes: 30,
    timezone: TZ,
    ...partial,
  };
}

describe("capacity forecast (pure)", () => {
  it("counts the team's stated time, accepted work and open places per local day", () => {
    const busy = [{ startsAt: JOB_START, endsAt: JOB_START + 2 * HOUR }];
    const s = supply({ demand: [{ span: { startsAt: JOB_START + 3 * HOUR, endsAt: JOB_START + 5 * HOUR }, crew: 2 }] });
    s.cleaners[0]!.busy = busy;
    const forecast = forecastCapacity(s, NOW);
    const tuesday = forecast.days.find((d) => d.day === "2027-03-02")!;
    expect(tuesday).toMatchObject({ availableMinutes: 540, committedMinutes: 120, openMinutes: 240, openVisits: 1, shortMinutes: 0 });
    expect(tuesday.utilization).toBeCloseTo(360 / 540, 2);
    // Monday: the cleaner doesn't work, nothing is booked.
    expect(forecast.days[0]).toMatchObject({ day: "2027-03-01", availableMinutes: 0, utilization: 0 });
    expect(forecast.days).toHaveLength(14);
  });

  it("takes time off out of the day and finds the shortfall", () => {
    const s = supply({ demand: [{ span: { startsAt: TUESDAY_8AM, endsAt: TUESDAY_8AM + 6 * HOUR }, crew: 1 }] });
    s.cleaners[0]!.off = [{ startsAt: TUESDAY_8AM, endsAt: TUESDAY_8AM + 4 * HOUR }];
    const tuesday = forecastCapacity(s, NOW).days.find((d) => d.day === "2027-03-02")!;
    expect(tuesday.availableMinutes).toBe(300);
    expect(tuesday.shortMinutes).toBe(60);
  });

  it("judges severity by how soon, and needs no staffing for a busy stretch alone", () => {
    const short = forecastCapacity(supply({ demand: [{ span: { startsAt: TUESDAY_8AM, endsAt: TUESDAY_8AM + 12 * HOUR }, crew: 1 }] }), NOW);
    const finding = judgeCapacity(short)!;
    expect(finding).toMatchObject({ severity: "critical", needsStaffing: true, firstShortDay: "2027-03-02", cleanersNeeded: 1 });
    expect(capacityReliability(short, finding).level).toBe("high");

    expect(judgeCapacity(forecastCapacity(supply(), NOW))).toBeNull();
  });

  it("trusts a cut-short read less, and a shortfall made only of unfinished bookings less", () => {
    const holdOnly = forecastCapacity(supply({ demand: [{ span: { startsAt: TUESDAY_8AM, endsAt: TUESDAY_8AM + 12 * HOUR }, crew: 1, holdId: "h1" as Id<"bookingHolds"> }] }), NOW);
    const finding = judgeCapacity(holdOnly)!;
    expect(capacityReliability(holdOnly, finding)).toMatchObject({ level: "medium" });

    const cut = forecastCapacity(supply({ demand: [{ span: { startsAt: TUESDAY_8AM, endsAt: TUESDAY_8AM + 12 * HOUR }, crew: 1 }], through: JOB_START }), NOW);
    expect(capacityReliability(cut, judgeCapacity(cut)!).level).toBe("low");
  });

  it("splits unaccepted visits by service area: an area can be short while the team's total fits", () => {
    const s = supply();
    s.cleaners.push({ id: "c2" as Id<"cleaners">, skills: [], areas: ["78701"], windows: [{ weekday: 2, startMinute: 8 * 60, endMinute: 17 * 60 }], off: [], busy: [] });
    const visit = { startsAt: TUESDAY_8AM, endsAt: TUESDAY_8AM + 3 * HOUR };
    s.demand = [{ span: visit, crew: 1 }];
    const forecast = forecastCapacity(s, NOW);
    expect(forecast.days.find((d) => d.day === "2027-03-02")!.shortMinutes).toBe(0);
    expect(judgeCapacity(forecast)).toBeNull();

    const areas = forecastAreas(s, [{ postalCode: "78702", span: visit, crew: 1 }], NOW);
    expect(areas).toEqual([{ area: "78702", day: "2027-03-02", freeMinutes: 0, openMinutes: 180, shortMinutes: 180, cleaners: 0 }]);
    const finding = judgeCapacity(forecast, { areas })!;
    expect(finding).toMatchObject({ severity: "critical", needsStaffing: true, firstShortDay: "2027-03-02", cleanersNeeded: 1, shortDays: [] });
    expect(staffingDays(finding)).toEqual(["2027-03-02"]);

    // Served areas count each cleaner's free time, less what they have accepted.
    s.cleaners[0]!.busy = [{ startsAt: TUESDAY_8AM, endsAt: TUESDAY_8AM + 8 * HOUR }];
    expect(forecastAreas(s, [{ postalCode: "78701", span: visit, crew: 1 }], NOW)).toEqual([]);
    s.cleaners[1]!.busy = [{ startsAt: TUESDAY_8AM, endsAt: TUESDAY_8AM + 8 * HOUR }];
    expect(forecastAreas(s, [{ postalCode: "78701", span: visit, crew: 1 }], NOW)).toEqual([{ area: "78701", day: "2027-03-02", freeMinutes: 120, openMinutes: 180, shortMinutes: 60, cleaners: 2 }]);
  });

  it("checks each skill visits need against the free time of the cleaners who have it", () => {
    const s = supply();
    s.cleaners.push({ id: "c2" as Id<"cleaners">, skills: ["Deep Clean"], areas: ["78701"], windows: [{ weekday: 2, startMinute: 8 * 60, endMinute: 12 * 60 }], off: [], busy: [] });
    const visit = { startsAt: TUESDAY_8AM, endsAt: TUESDAY_8AM + 6 * HOUR };
    s.demand = [{ span: visit, crew: 1 }];
    const forecast = forecastCapacity(s, NOW);
    expect(judgeCapacity(forecast)).toBeNull();
    // 6 hours of deep cleaning; only Mae has the skill, and she works 4 hours on Tuesday.
    const skills = forecastSkills(s, [{ postalCode: "78701", skills: ["Deep Clean"], span: visit, crew: 1 }], NOW);
    expect(skills).toEqual([{ skill: "Deep Clean", day: "2027-03-02", freeMinutes: 240, openMinutes: 360, shortMinutes: 120, cleaners: 1 }]);
    const finding = judgeCapacity(forecast, { skills })!;
    expect(finding).toMatchObject({ needsStaffing: true, severity: "critical", skillShort: skills, areaShort: [], cleanersNeeded: 1 });
    expect(capacityReliability(forecast, finding, { multiSkilled: true }).reasons.join(" ")).toContain("checked on its own");
    // A visit with no skills adds nothing per skill.
    expect(forecastSkills(s, [{ postalCode: "78701", span: visit, crew: 1 }], NOW)).toEqual([]);
  });

  it("trusts an area finding less when the area read was cut short or cleaners are shared", () => {
    const forecast = forecastCapacity(supply(), NOW);
    const areas = forecastAreas(supply(), [{ postalCode: "78702", span: { startsAt: TUESDAY_8AM, endsAt: TUESDAY_8AM + HOUR }, crew: 1 }], NOW);
    const finding = judgeCapacity(forecast, { areas })!;
    expect(capacityReliability(forecast, finding).level).toBe("high");
    expect(capacityReliability(forecast, finding, { areasCut: true }).level).toBe("medium");
    expect(capacityReliability(forecast, finding, { sharedCleaners: true }).reasons.join(" ")).toContain("counted in each");
  });
});

/** A company with one cleaner (Tuesdays 8 to 5, 9 hours) and `visits` two-hour visits on Tuesday. */
async function setup(visits: number) {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const place = await dispatchPlace(as, companyId);
  await dispatchCleaner(as, companyId, "Rosa");
  const jobs: Id<"jobs">[] = [];
  for (let i = 0; i < visits; i += 1) jobs.push(await dispatchJob(as, companyId, place, { startsAt: JOB_START + i * 2 * HOUR, endsAt: JOB_START + (i + 1) * 2 * HOUR }));
  const observe = () => t.mutation(internal.intelligence.api.observe, { companyId });
  const situations = () => as.query(api.intelligence.api.situations, { companyId });
  const level = (lvl: "off" | "propose" | "execute_and_report" | "execute") => as.mutation(api.permissions.set, { companyId, action: "dispatch.request_urgent_hire", level: lvl });
  const handoffs = () => t.run((ctx) => ctx.db.query("agentHandoffs").withIndex("by_company_to_status", (q) => q.eq("companyId", companyId)).collect());
  const recruiterRequests = () => as.query(api.recruiter.staffingRequests, { companyId });
  return { t, as, companyId, place, jobs, observe, situations, level, handoffs, recruiterRequests };
}

describe("demand exceeds capacity (end to end, real Convex functions)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    // The runtime starts work only while a model can answer (agents/runtime/takeover.ts modelReady).
    process.env.AGENT_LLM_PROVIDER = "mock";
  });
  afterEach(() => {
    delete process.env.AGENT_LLM_PROVIDER;
    vi.useRealTimers();
  });

  it("finds nothing when the booked work fits", async () => {
    const s = await setup(2);
    expect(await s.observe()).toMatchObject({ outcome: "none" });
    expect((await s.situations()).open).toHaveLength(0);
  });

  it("at Act: opens one situation, hands a typed staffing contract to Recruiter, records the decision, and does it once", async () => {
    const s = await setup(6); // 12 hours of work against 9 hours of stated time
    // Dispatch's own per-visit check already asked Recruiter about Tuesday when a visit found nobody free.
    const before = await s.recruiterRequests();
    expect(before).toHaveLength(1);
    const first = await s.observe();
    expect(first).toMatchObject({ outcome: "opened", state: "acted" });

    const { open } = await s.situations();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ severity: "critical", needsOwner: false, responseState: "acted", reliability: { level: "high" } });
    expect(open[0]!.title).toBe("Not enough cleaner time on Tue, Mar 2");
    // What would cover it, worked out on a copy: one more cleaner on Tuesday.
    expect(open[0]!.options[0]).toMatchObject({ kind: "add_one", clears: true });
    expect(open[0]!.explanation!.alternatives.some((a) => a.option === "Simulated: One more cleaner on the short days" && !a.chosen)).toBe(true);
    expect(open[0]!.handoff).toMatchObject({ to: "recruiter", status: "open", runId: null });
    expect(open[0]!.explanation!.checks.map((c) => [c.name, c.status])).toEqual([
      ["Forecast read", "passed"],
      ["Shortfall found", "passed"],
      ["Authority", "passed"],
      ["Handoff opened", "passed"],
      ["Recruiter run", "passed"],
    ]);
    expect(open[0]!.explanation!.evidence.every((e) => e.kind !== "assumption")).toBe(true);

    // Recruiter sees one item for the one need: the contract attaches to Dispatch's existing gap task.
    const requests = await s.recruiterRequests();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ kind: "staffing_gap", taskId: before[0]!.taskId });

    const [handoff] = await s.handoffs();
    expect(handoff!.taskId).toBe(before[0]!.taskId);
    expect(handoff).toMatchObject({ from: "dispatch", to: "recruiter", kind: "staffing_need", depth: 0, capabilities: ["recruiter.urgent_outreach", "recruiter.send_invitation", "recruiter.follow_up"], context: { cleanersNeeded: 1, firstShortDay: "2027-03-02" } });

    // The Owner hears once.
    const notices = await s.t.run((ctx) => ctx.db.query("memberNotices").collect());
    expect(notices.filter((n) => n.headline.startsWith("Not enough cleaner time"))).toHaveLength(1);

    // A second pass refreshes; nothing is opened twice.
    expect(await s.observe()).toMatchObject({ outcome: "refreshed" });
    expect(await s.handoffs()).toHaveLength(1);
    expect(await s.recruiterRequests()).toHaveLength(1);
    const decisions = await s.t.run((ctx) => ctx.db.query("decisionRecords").collect());
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.compute).toEqual({ level: 3, tier: "deterministic", costMicros: 0 });
  });

  it("resolves the situation and closes the contract when the work fits again", async () => {
    const s = await setup(6);
    await s.observe();
    for (const jobId of s.jobs.slice(0, 2)) await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId, reason: "Customer moved" });
    expect(await s.observe()).toMatchObject({ outcome: "resolved" });
    const { open, recent } = await s.situations();
    expect(open).toHaveLength(0);
    expect(recent[0]).toMatchObject({ status: "resolved", handoff: { status: "done" } });
    // The handoff closed with its evidence, and the staffing outcome is verified by the forecast, as an association.
    const [handoff] = await s.handoffs();
    expect(handoff).toMatchObject({ holder: "owner", closingEvidence: { kind: "forecast_clear" }, deadlineAt: expect.any(Number), evidenceAsOf: expect.any(Number) });
    expect(handoff!.related).toEqual([{ table: "situations", id: handoff!.situationId }]);
    const outcomes = await s.t.run((ctx) => ctx.db.query("outcomeRecords").collect());
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({ workflow: "staffing_request", agent: "dispatch", state: "verified", outcome: { kind: "forecast_clear", attribution: "associated" } });
    expect(outcomes[0]!.history.map((h) => h.state)).toEqual(["owner_needed", "verified"]);
  });

  it("with Recruiter switched off, the Owner holds the staffing work and the outcome says what to do", async () => {
    const s = await setup(6);
    await s.observe();
    const [handoff] = await s.handoffs();
    expect(handoff).toMatchObject({ status: "open", holder: "owner" });
    const [row] = await s.t.run((ctx) => ctx.db.query("outcomeRecords").collect());
    expect(row).toMatchObject({ state: "owner_needed", open: true, handoffId: handoff!._id });
    expect(row!.summary).toContain("Recruiter isn't switched on");
  });

  it("at Ask me first: hands nothing to Recruiter until the Owner decides, and only the Owner may", async () => {
    const s = await setup(6);
    await s.level("propose");
    expect(await s.observe()).toMatchObject({ state: "awaiting_owner" });
    expect(await s.handoffs()).toHaveLength(0);
    const requestsBefore = (await s.recruiterRequests()).length;
    const [situation] = (await s.situations()).open;
    expect(situation).toMatchObject({ needsOwner: true });
    // One place to decide: no second, inert decision task is opened.
    const decisionTasks = await s.as.query(api.tasks.list, { companyId: s.companyId, status: "needs_decision", agent: "dispatch" });
    expect(decisionTasks.some((task) => task.title === situation!.title)).toBe(false);

    const manager = await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    expect(await refusal(manager.mutation(api.intelligence.api.decide, { companyId: s.companyId, situationId: situation!.situationId, decision: "send" }))).toBeTruthy();
    expect(await s.handoffs()).toHaveLength(0);

    expect(await s.as.mutation(api.intelligence.api.decide, { companyId: s.companyId, situationId: situation!.situationId, decision: "send" })).toEqual({ state: "acted" });
    expect(await s.handoffs()).toHaveLength(1);
    expect((await s.recruiterRequests()).length).toBe(requestsBefore);
    // Deciding again changes nothing.
    await s.as.mutation(api.intelligence.api.decide, { companyId: s.companyId, situationId: situation!.situationId, decision: "send" });
    expect(await s.handoffs()).toHaveLength(1);
  });

  it("a dismissed shortfall stays quiet unless it gets worse", async () => {
    const s = await setup(6);
    await s.level("propose");
    await s.observe();
    const [situation] = (await s.situations()).open;
    await s.as.mutation(api.intelligence.api.decide, { companyId: s.companyId, situationId: situation!.situationId, decision: "dismiss" });
    expect(await s.observe()).toMatchObject({ outcome: "quiet" });
    expect((await s.situations()).open).toHaveLength(0);
  });

  it("at Off or paused: tells the Owner and hands nothing off", async () => {
    const s = await setup(6);
    await s.level("off");
    expect(await s.observe()).toMatchObject({ state: "observed" });
    expect(await s.handoffs()).toHaveLength(0);
    const [situation] = (await s.situations()).open;
    expect(situation!.explanation!.checks.find((c) => c.name === "Authority")).toMatchObject({ status: "blocked" });
  });

  it("opens a situation for one short service area when the team's total fits, and hands Recruiter the area", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await dispatchCleaner(as, companyId, "Rosa");
    await dispatchCleaner(as, companyId, "Mae");
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Lee Park", kind: "home" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "4 Oak Ave", city: "Austin", region: "TX", postalCode: "78702" } });
    for (let i = 0; i < 2; i += 1) await dispatchJob(as, companyId, { customerId, propertyId }, { startsAt: JOB_START + i * 2 * HOUR, endsAt: JOB_START + (i + 1) * 2 * HOUR });
    await as.mutation(api.permissions.set, { companyId, action: "dispatch.request_urgent_hire", level: "execute" });

    expect(await t.mutation(internal.intelligence.api.observe, { companyId })).toMatchObject({ outcome: "opened", state: "acted" });
    const { open } = await as.query(api.intelligence.api.situations, { companyId });
    expect(open).toHaveLength(1);
    expect(open[0]!.title).toBe("Not enough cleaners for 78702 on Tue, Mar 2");
    expect(open[0]!.days.every((d) => d.shortMinutes === 0)).toBe(true);
    expect(open[0]!.areas).toEqual([{ area: "78702", day: "2027-03-02", freeMinutes: 0, openMinutes: 240, shortMinutes: 240, cleaners: 0 }]);
    expect(open[0]!.explanation!.evidence.some((e) => e.fact.startsWith("78702 on Tue, Mar 2"))).toBe(true);

    const handoffs = await t.run((ctx) => ctx.db.query("agentHandoffs").collect());
    expect(handoffs).toHaveLength(1);
    expect(handoffs[0]!.context).toMatchObject({ shortAreas: "78702", firstShortDay: "2027-03-02", shortDays: "2027-03-02" });
  });

  it("opens a situation when visits need a skill nobody free has, and hands Recruiter the skill", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const place = await dispatchPlace(as, companyId);
    await dispatchCleaner(as, companyId, "Rosa");
    await dispatchCleaner(as, companyId, "Mae");
    for (let i = 0; i < 2; i += 1) {
      await as.mutation(api.jobs.create, { companyId, ...place, serviceType: "deep", scope: "Deep clean", requiredSkills: ["Deep Clean"], startsAt: JOB_START + i * 2 * HOUR, endsAt: JOB_START + (i + 1) * 2 * HOUR, priceCents: 20_000 });
    }
    await as.mutation(api.permissions.set, { companyId, action: "dispatch.request_urgent_hire", level: "execute" });

    expect(await t.mutation(internal.intelligence.api.observe, { companyId })).toMatchObject({ outcome: "opened", state: "acted" });
    const { open } = await as.query(api.intelligence.api.situations, { companyId });
    expect(open[0]!.title).toBe('Not enough cleaners with "deep clean" on Tue, Mar 2');
    expect(open[0]!.areas).toEqual([]);
    expect(open[0]!.skills).toEqual([{ skill: "deep clean", day: "2027-03-02", freeMinutes: 0, openMinutes: 240, shortMinutes: 240, cleaners: 0 }]);
    const [handoff] = await t.run((ctx) => ctx.db.query("agentHandoffs").collect());
    expect(handoff!.context).toMatchObject({ shortSkills: "deep clean", shortAreas: null });
  });

  it("shows staff counts across companies, and nothing to a company's own people", async () => {
    const s = await setup(6);
    await s.observe();
    expect(await refusal(s.as.query(api.intelligence.api.staffOverview, {}))).toBeTruthy();
    await s.t.run((ctx) => ctx.db.insert("staff", { userId: "staff-support", email: "support@selestial.test", name: "Sam Staffer", role: "support", status: "active", addedAt: NOW, addedBy: "console" }));
    const staff = s.t.withIdentity(person("staff-support", { email: "support@selestial.test", name: "Sam Staffer" }));
    const overview = await staff.query(api.intelligence.api.staffOverview, {});
    expect(overview.situations).toMatchObject({ open: 1, companies: 1, byState: { acted: 1 }, bySeverity: { critical: 1 }, needsOwner: 0, areaOnly: 0, skillOnly: 0 });
    expect(overview.handoffs.live).toEqual([{ from: "dispatch", to: "recruiter", kind: "staffing_need", count: 1 }]);
    expect(overview.decisions).toMatchObject({ thisWeek: 1, byAgent: { dispatch: 1 }, byTier: { deterministic: 1 }, byCheck: { passed: 1 }, costMicros: null });
    expect(JSON.stringify(overview)).not.toContain("Alpha Cleaning");
    expect(JSON.stringify(overview)).not.toContain("Tue, Mar 2");
  });

  it("keeps each company's situations to itself", async () => {
    const s = await setup(6);
    await s.observe();
    const [situation] = (await s.situations()).open;
    const other = await company(s.t, "owner-b", "Bravo Cleaning");
    expect((await other.as.query(api.intelligence.api.situations, { companyId: other.companyId })).open).toHaveLength(0);
    expect(await refusal(other.as.mutation(api.intelligence.api.decide, { companyId: other.companyId, situationId: situation!.situationId, decision: "dismiss" }))).toBe(NOT_FOUND);
    expect((await s.situations()).open).toHaveLength(1);
  });

  it("where the Owner turned Recruiter's runtime on, starts one run with the contract's smaller budget", async () => {
    const s = await setup(6);
    await s.t.run((ctx) => ctx.db.insert("agentRuntimeSettings", { companyId: s.companyId, agent: "recruiter", enabled: true, updatedAt: Date.now() }));
    await s.observe();
    const runs = await s.t.run((ctx) => ctx.db.query("agentRuns").collect());
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ agent: "recruiter", trigger: { kind: "event", name: "handoff.staffing_need" }, limits: { maxSteps: 8, maxCostMicros: 250_000 } });
    expect(runs[0]!.goal).toContain("recruiter.urgent_outreach");
    // The runtime's gate holds the run to the contract's actions.
    expect(runs[0]!.allowedActions).toEqual(["recruiter.urgent_outreach", "recruiter.send_invitation", "recruiter.follow_up"]);
    const [handoff] = await s.handoffs();
    expect(handoff).toMatchObject({ status: "accepted", runId: runs[0]!._id, holder: "agent" });
    const [row] = await s.t.run((ctx) => ctx.db.query("outcomeRecords").collect());
    expect(row).toMatchObject({ workflow: "staffing_request", state: "awaiting_evidence", action: { kind: "handoff_accepted" } });
    expect(row!.summary).toBe("Recruiter accepted Dispatch's staffing request. We're waiting for the short days' visits to be accepted.");
    await s.observe();
    expect(await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).toHaveLength(1);
  });
});

describe("task contracts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  const contract = (companyId: Id<"companies">, extra: Partial<Contract> = {}): Contract => ({
    companyId,
    from: "dispatch",
    to: "recruiter",
    kind: "test",
    objective: "Test",
    context: {},
    capabilities: ["recruiter.follow_up"],
    expectedOutput: "x",
    verification: "y",
    dedupKey: `k:${Math.random()}`,
    task: { key: `recruiter.test:${Math.random()}`, title: "T", nextAction: "N", completionCondition: "C", dueAt: NOW + HOUR },
    actor: { kind: "agent", agent: "dispatch" },
    ...extra,
  });

  it("refuses a capability outside the receiver's lane, or one not in the catalog", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await expect(t.run((ctx) => openHandoff(ctx, contract(companyId, { capabilities: ["sales.follow_up"] })))).rejects.toThrow(/belongs to/);
    await expect(t.run((ctx) => openHandoff(ctx, contract(companyId, { capabilities: ["db.anything"] })))).rejects.toThrow(/not an action/);
    await expect(t.run((ctx) => openHandoff(ctx, contract(companyId, { to: "dispatch" })))).rejects.toThrow(ContractError);
  });

  it(`stops a chain of handoffs past ${MAX_HANDOFF_DEPTH} deep`, async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    let parentId: Id<"agentHandoffs"> | undefined;
    for (let depth = 0; depth <= MAX_HANDOFF_DEPTH; depth += 1) {
      const opened = await t.run((ctx) => openHandoff(ctx, contract(companyId, parentId ? { parentId } : {})));
      expect(opened.handoff.depth).toBe(depth);
      parentId = opened.handoff._id;
    }
    await expect(t.run((ctx) => openHandoff(ctx, contract(companyId, { parentId })))).rejects.toThrow(/at most/);
  });

  it("refuses to hand the same kind of work back to an agent already in the chain", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const first = await t.run((ctx) => openHandoff(ctx, contract(companyId, { kind: "loop" })));
    await expect(t.run((ctx) => openHandoff(ctx, contract(companyId, { kind: "loop", from: "recruiter", to: "dispatch", capabilities: ["dispatch.request_urgent_hire"], parentId: first.handoff._id })))).rejects.toThrow(/can't come back/);
    // Other work for the same agent is fine.
    const other = await t.run((ctx) => openHandoff(ctx, contract(companyId, { kind: "other", from: "recruiter", to: "dispatch", capabilities: ["dispatch.request_urgent_hire"], parentId: first.handoff._id })));
    expect(other.handoff.depth).toBe(1);
  });

  it("returns the open contract for the same dedup key instead of opening a second", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const c = contract(companyId, { dedupKey: "same" });
    const a = await t.run((ctx) => openHandoff(ctx, c));
    const b = await t.run((ctx) => openHandoff(ctx, { ...c, task: { ...c.task, key: "recruiter.other" } }));
    expect(b).toMatchObject({ outcome: "existing" });
    expect(b.handoff._id).toBe(a.handoff._id);
  });

  it("never puts a minute into the forecast as a fact it did not read", () => {
    // Guard on the shape: forecast numbers are whole minutes from records, never a model's estimate.
    const days = forecastCapacity(supply(), NOW).days;
    for (const d of days) for (const key of ["availableMinutes", "committedMinutes", "openMinutes", "shortMinutes"] as const) expect(Number.isInteger(d[key])).toBe(true);
    expect(MINUTE).toBe(60_000);
  });
});
