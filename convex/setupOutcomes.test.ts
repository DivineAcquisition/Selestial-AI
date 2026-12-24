/**
 * Multi-agent setup: every outcome the Owner asks for resolves to real work, a named wait, or the
 * plan it needs; asked for is never reported as done; and what the plan opens is decided on the server at every write.
 *
 * Regression tests for the December 2026 baseline (docs/setup/multi-agent-onboarding.md):
 *   R1  extendActivation saved a secondary priority with zero tasks, then returned at once when asked again.
 *   R2  setup's buildStatus listed requested priorities as "included" even with no task for them.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, refusal, staffWith, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { recordEvent } from "./lib/events";
import { resolveOutcomes } from "./lib/activation/outcomes";
import type { Snapshot } from "./lib/activation/plan";
import { outcomeAccess, OUTCOME_IDS } from "./lib/setup/outcomes";
import { agentAccessFor } from "./lib/billing/entitlements";
import { AGENT_IDS } from "./lib/billing/catalog";
import type { Priority } from "./lib/setup/schema";

type As = Awaited<ReturnType<typeof company>>["as"];

async function drain(t: T, rounds = 20, stepMs = 20_000) {
  for (let i = 0; i < rounds; i += 1) {
    vi.advanceTimersByTime(stepMs);
    await t.finishInProgressScheduledFunctions();
  }
}

const STAFF = { subject: "staff-1", email: "ops@selestial.test", name: "Ops" };
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });

async function onPlan(plan: "essentials" | "operate" | "recruiter") {
  const t = start();
  const owner = await company(t, "owner-a", "Novara Cleaning");
  billing.seed(owner.companyId, { plan, grant: 1000 });
  await sync(t, owner.companyId);
  return { t, ...owner };
}

/** Setup as an Owner fills it, with the outcomes chosen on the first screen. */
async function choose(as: As, companyId: Id<"companies">, priority: Priority, secondary: Priority[] = [], facts: Record<string, string | string[]> = {}) {
  let { revision } = await as.mutation(api.setup.save, {
    companyId,
    expectedRevision: 0,
    step: "essentials",
    priority,
    secondary,
  });
  ({ revision } = await as.mutation(api.setup.save, {
    companyId,
    expectedRevision: revision,
    step: "context",
    methods: ["manual"],
    company: { timezone: "America/New_York" },
    facts: {
      "company.location": "Baltimore, MD",
      "services.categories": ["residential", "commercial"],
      ...facts,
    },
  }));
  return revision;
}

const tasksOf = async (t: T, companyId: Id<"companies">) => (await t.run((ctx) => ctx.db.query("activationTasks").collect())).filter((row) => row.companyId === companyId);
const latestActivation = async (t: T, companyId: Id<"companies">) =>
  (await t.run((ctx) => ctx.db.query("activations").collect())).filter((row) => row.companyId === companyId).sort((a, b) => b.startedAt - a.startedAt)[0];

describe("multi-agent setup outcomes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("R1: work asked for while its agent was paused is added once the agent is resumed, without asking again", async () => {
    const { t, as, companyId } = await onPlan("operate");
    await t.run((ctx) => ctx.db.patch(companyId, { pausedAgents: ["retention"] }));
    await choose(as, companyId, "sales", ["retention"]);
    await as.mutation(api.setup.build, { companyId });
    await drain(t, 3);
    // Retention was asked for, but it's paused: recorded as outstanding, no task, and not reported as included.
    let activation = await latestActivation(t, companyId);
    expect(activation.secondary).toContain("retention");
    expect((await tasksOf(t, companyId)).filter((row) => row.agent === "retention")).toEqual([]);
    let status = (await as.query(api.setup.buildStatus, { companyId }))!;
    if (!status.started) throw new Error("expected a build");
    expect(status.included).not.toContain("retention");
    expect(status.outcomes.find((row) => row.priority === "retention")).toMatchObject({ state: "paused", action: { label: "Resume Retention" } });

    // The Owner resumes Retention. The same selection, never asked for again, now gets its task.
    await t.run(async (ctx) => {
      await ctx.db.patch(companyId, { pausedAgents: [] });
      await recordEvent(ctx, {
        companyId,
        type: "company.agents_paused_changed",
        actor: { kind: "system" },
        subject: { table: "companies", id: companyId },
        data: {},
      });
    });
    await drain(t, 3);
    const retention = (await tasksOf(t, companyId)).filter((row) => row.agent === "retention");
    expect(retention).toHaveLength(1);
    activation = await latestActivation(t, companyId);
    expect(activation.outstanding ?? []).not.toContain("retention");
    status = (await as.query(api.setup.buildStatus, { companyId }))!;
    if (!status.started) throw new Error("expected a build");
    expect(status.included).toContain("retention");
    // Building again changes nothing: the task is there once.
    await as.mutation(api.setup.build, { companyId });
    expect((await tasksOf(t, companyId)).filter((row) => row.agent === "retention")).toHaveLength(1);
  });

  it("R2: lists as included only what has a task, and resolves every requested outcome", async () => {
    const { t, as, companyId } = await onPlan("operate");
    await choose(as, companyId, "recruiter", ["sales", "marketing", "quality"], { "workforce.arrangement": ["contractors"] });
    await as.mutation(api.setup.build, { companyId });
    await drain(t);
    const status = (await as.query(api.setup.buildStatus, { companyId }))!;
    if (!status.started) throw new Error("expected a build");
    const by = Object.fromEntries(status.outcomes.map((row) => [row.priority, row]));
    expect(Object.keys(by).sort()).toEqual(["marketing", "quality", "recruiter", "sales"]);
    expect(by.recruiter.primary).toBe(true);
    expect(["ready", "working", "waiting"]).toContain(by.recruiter.state);
    // Marketing and Quality each get a first draft in their own workspace (Phase 4): included because a task made it.
    expect(by.marketing).toMatchObject({ state: "ready", templates: ["marketing.campaign_draft"], hasTask: true });
    expect(by.quality).toMatchObject({ state: "ready", templates: ["quality.standard_draft"], hasTask: true });
    expect(status.included).toEqual(expect.arrayContaining(["marketing", "quality", "sales"]));
    const campaigns = (await t.run((ctx) => ctx.db.query("marketingCampaigns").collect())).filter((row) => row.companyId === companyId);
    expect(campaigns.map((row) => row.state)).toEqual(["draft"]);
    const standards = (await t.run((ctx) => ctx.db.query("qualityStandards").collect())).filter((row) => row.companyId === companyId);
    expect(standards.map((row) => [row.level, row.status])).toEqual([["company", "draft"]]);
    // Nothing reached a customer, applicant or cleaner.
    const outbound = (await t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.companyId === companyId && row.purpose !== "member_notice");
    expect(outbound).toEqual([]);
  });

  it("decides what each outcome is from the verified plan, at every write, and never builds what the plan leaves out", async () => {
    const { t, as, companyId } = await onPlan("essentials");
    const state = await as.query(api.setup.state, { companyId });
    const access = Object.fromEntries(state.scope.access.map((row) => [row.id, row]));
    expect(access.sales.state).toBe("included");
    expect(access.dispatch.state).toBe("included");
    // Launch leaves Retention and Quality out; Operate, on sale, includes them (Quality since December 19, 2026).
    expect(access.retention).toMatchObject({
      state: "upgrade",
      plan: { id: "operate" },
    });
    expect(access.quality).toMatchObject({
      state: "upgrade",
      plan: { id: "operate" },
    });
    // An upgrade-only outcome can be chosen (it waits for the plan) but never built first.
    await choose(as, companyId, "retention");
    expect(await refusal(as.mutation(api.setup.build, { companyId }))).toMatch(/Retention isn't on your plan yet: it needs Operate/);
    expect(await t.run((ctx) => ctx.db.query("activations").collect())).toEqual([]);
    // Choosing Sales first with Retention beside it builds Sales and shows Retention as needing Operate.
    const setup = (await t.run((ctx) => ctx.db.query("companySetups").collect())).find((row) => row.companyId === companyId)!;
    await as.mutation(api.setup.save, {
      companyId,
      expectedRevision: setup.revision,
      step: "build",
      priority: "sales",
      secondary: ["retention"],
    });
    await as.mutation(api.setup.build, { companyId });
    await drain(t, 5);
    const status = (await as.query(api.setup.buildStatus, { companyId }))!;
    if (!status.started) throw new Error("expected a build");
    expect(status.outcomes.find((row) => row.priority === "retention")).toMatchObject({
      state: "needs_plan",
      action: { label: "Upgrade to Operate", href: "/app/settings/billing" },
    });
    const retention = (await tasksOf(t, companyId)).filter((row) => row.agent === "retention");
    expect(retention.every((row) => row.state === "unavailable" && row.attempts === 0)).toBe(true);
  });

  it("refuses an outcome no plan on sale includes, checked on the server whatever the page sent", async () => {
    const { t, as, companyId } = await onPlan("essentials");
    // Operate is taken off sale: the only plan left that includes Quality is Expand, which opens from its waitlist.
    await staffWith(t, STAFF, ["billing.adjust"]);
    await t.mutation(internal.subscriptions.setReleaseAsOperator, {
      plan: "operate",
      state: "retired",
      reason: "Test: Operate closed to new companies.",
      staffEmail: STAFF.email,
    });
    const state = await as.query(api.setup.state, { companyId });
    const quality = state.scope.access.find((row) => row.id === "quality")!;
    // A waitlisted plan never carries a price.
    expect(quality).toMatchObject({
      state: "waitlist",
      plan: { id: "expand", monthlyCents: null },
    });
    expect(state.scope.outcomes).not.toContain("quality");
    // A page that still sends it is refused, before anything is written.
    expect(
      await refusal(
        as.mutation(api.setup.save, {
          companyId,
          expectedRevision: 0,
          step: "outcome",
          priority: "sales",
          secondary: ["quality"],
        }),
      ),
    ).toMatch(/waitlist.*Choose another outcome/);
    const setup = (await t.run((ctx) => ctx.db.query("companySetups").collect())).find((row) => row.companyId === companyId)!;
    expect(setup.revision).toBe(0);
    expect(setup.secondary).toEqual([]);
  });

  it("names the plan a company still choosing would need, and never a plan that isn't sold", async () => {
    vi.stubEnv("AGENT_PLAN_REQUIRED", "on");
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Novara Cleaning");
    const state = await as.query(api.setup.state, { companyId });
    for (const row of state.scope.access) {
      expect(row.state, row.id).toBe("proposed");
      expect(row.plan?.id, row.id).toBe(row.id === "sales" || row.id === "recruiter" || row.id === "dispatch" ? row.plan?.id : "operate");
      expect(row.words, row.id).toMatch(/handles this on/);
    }
  });

  it("names what supporting work waits for when setup left it out because it could only start blocked", async () => {
    const { t, as, companyId } = await onPlan("operate");
    // Employees and contractors both, and no choice for this role: Recruiter can only wait, so its role waits for that one choice.
    await choose(as, companyId, "sales", ["recruiter"], { "workforce.arrangement": ["employees", "contractors"] });
    await as.mutation(api.setup.build, { companyId });
    await drain(t, 5);
    const waiting = (await tasksOf(t, companyId)).filter((row) => row.agent === "recruiter");
    expect(waiting).toEqual([expect.objectContaining({ template: "recruiter.role_draft", state: "waiting_info", attempts: 0 })]);
    const status = (await as.query(api.setup.buildStatus, { companyId }))!;
    if (!status.started) throw new Error("expected a build");
    const recruiter = status.outcomes.find((row) => row.priority === "recruiter")!;
    expect(recruiter.state).toBe("waiting");
    expect(recruiter.words).toMatch(/employee|contractor/i);
    expect(recruiter.action).not.toBeNull();
    // The choice arrives: the same task goes on by itself, without building again.
    const { revision } = (await as.query(api.setup.state, { companyId })).setup!;
    await as.mutation(api.setup.save, { companyId, expectedRevision: revision, step: "context", facts: { "workforce.arrangement": ["employees"] } });
    await drain(t, 5);
    expect((await tasksOf(t, companyId)).find((row) => row.template === "recruiter.role_draft")!.state).toBe("ready_for_review");
  });

  it("Dispatch with no visits and no cleaners gives a real next step instead of waiting for a visit", async () => {
    const { t, as, companyId } = await onPlan("operate");
    await choose(as, companyId, "sales", ["dispatch"]);
    await as.mutation(api.setup.build, { companyId });
    await drain(t, 8);
    const task = (await tasksOf(t, companyId)).find((row) => row.agent === "dispatch")!;
    expect(task).toMatchObject({ template: "dispatch.readiness", state: "ready_for_review" });
    expect(task.outputs.map((row) => row.ref.label)).toContain("Add cleaners who are ready for work");
    const status = (await as.query(api.setup.buildStatus, { companyId }))!;
    if (!status.started) throw new Error("expected a build");
    expect(status.outcomes.find((row) => row.priority === "dispatch")!.state).toBe("ready");
  });

  it("keeps every outcome card selectable at once: a selection is never cut short", async () => {
    const { t, as, companyId } = await onPlan("operate");
    const all: Priority[] = ["recruiter", "dispatch", "retention", "marketing", "prospector", "care", "quality"];
    await as.mutation(api.setup.save, {
      companyId,
      expectedRevision: 0,
      step: "outcome",
      priority: "sales",
      secondary: all,
    });
    const setup = (await t.run((ctx) => ctx.db.query("companySetups").collect())).find((row) => row.companyId === companyId)!;
    expect(setup.secondary).toEqual(all);
  });
});

describe("the first role, from what the Owner stated", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  async function roleFor(answers: Record<string, string | string[]>, workforce: string[]) {
    const { t, as, companyId } = await onPlan("operate");
    let revision = await choose(as, companyId, "recruiter", ["sales"], { "workforce.arrangement": workforce });
    ({ revision } = await as.mutation(api.setup.save, { companyId, expectedRevision: revision, step: "context", answers }));
    await as.mutation(api.setup.build, { companyId });
    await drain(t);
    const needs = (await t.run((ctx) => ctx.db.query("hiringNeeds").collect())).filter((row) => row.companyId === companyId);
    expect(needs).toHaveLength(1);
    const chosen = (needs[0].provenance ?? []).some((row) => row.field === "engagement");
    return { t, as, companyId, need: needs[0], chosen, revision };
  }

  it("Baltimore: three weekday cleaners, contractor at 45% paid weekly, though the business uses employees and contractors", async () => {
    const { t, companyId, need, chosen } = await roleFor({ "hiring.now": "now", "hiring.role": "residential_cleaner", "hiring.openings": "3", "hiring.engagement": "contractor", "hiring.days": ["weekdays"], "hiring.payBasis": "share", "hiring.payAmount": "45", "hiring.payFrequency": "weekly" }, ["employees", "contractors"]);
    expect(need).toMatchObject({ status: "draft", title: "Residential cleaner", openings: 3, engagement: "contractor" });
    expect(chosen).toBe(true);
    expect(need.requiredAvailability).toMatch(/weekdays/);
    expect(need.provenance?.find((row) => row.field === "pay")?.note).toMatch(/^45% of the job price, paid weekly\. Not an approved rate/);
    // Pay is never set as an approved rate from setup, and nothing is published or sent.
    expect(need.compensation).toBeUndefined();
    const outbound = (await t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.companyId === companyId && row.purpose !== "member_notice");
    expect(outbound).toEqual([]);
  });

  it("an hourly employee role is an employee because the Owner chose it", async () => {
    const { need, chosen } = await roleFor({ "hiring.now": "now", "hiring.openings": "1", "hiring.engagement": "employee", "hiring.payBasis": "hourly", "hiring.payAmount": "22.50", "hiring.payFrequency": "biweekly" }, ["contractors"]);
    expect(need).toMatchObject({ engagement: "employee", openings: 1 });
    expect(chosen).toBe(true);
    expect(need.provenance?.find((row) => row.field === "pay")?.note).toMatch(/^\$22\.50 an hour, paid biweekly/);
  });

  it("a mixed workforce, a subcontractor company or no decision is asked about, never drafted as either", async () => {
    for (const engagement of ["undecided", "subcontractor_company"]) {
      const { t, as, companyId } = await onPlan("operate");
      let revision = await choose(as, companyId, "recruiter", ["sales"], { "workforce.arrangement": ["employees", "contractors"] });
      ({ revision } = await as.mutation(api.setup.save, { companyId, expectedRevision: revision, step: "context", answers: { "hiring.now": "now", "hiring.openings": "2", "hiring.engagement": engagement } }));
      await as.mutation(api.setup.build, { companyId });
      await drain(t);
      expect((await t.run((ctx) => ctx.db.query("hiringNeeds").collect())).filter((row) => row.companyId === companyId), engagement).toEqual([]);
      const task = (await tasksOf(t, companyId)).find((row) => row.template === "recruiter.role_draft")!;
      expect(task, engagement).toMatchObject({ state: "waiting_info", blocker: { action: { label: "Describe your roles" } } });
      expect(task.blocker?.words, engagement).toMatch(/employee.*independent contractor|independent contractor/i);
    }
  });

  it("without an answer for the role, a mixed workforce is asked about too (the base rule)", async () => {
    const { t, as, companyId } = await onPlan("operate");
    await choose(as, companyId, "recruiter", [], { "workforce.arrangement": ["employees", "contractors"] });
    await as.mutation(api.setup.build, { companyId });
    await drain(t);
    expect((await t.run((ctx) => ctx.db.query("hiringNeeds").collect())).filter((row) => row.companyId === companyId)).toEqual([]);
  });

  it("checks counts and amounts on the server, against the unit chosen with them", async () => {
    const { as, companyId } = await onPlan("operate");
    const revision = await choose(as, companyId, "recruiter");
    expect(await refusal(as.mutation(api.setup.save, { companyId, expectedRevision: revision, step: "context", answers: { "hiring.openings": "three" } }))).toMatch(/whole number/);
    expect(await refusal(as.mutation(api.setup.save, { companyId, expectedRevision: revision, step: "context", answers: { "hiring.openings": "51" } }))).toMatch(/from 0 to 50/);
    expect(await refusal(as.mutation(api.setup.save, { companyId, expectedRevision: revision, step: "context", answers: { "hiring.payBasis": "share", "hiring.payAmount": "450" } }))).toMatch(/percent from 1 to 100/);
    expect(await refusal(as.mutation(api.setup.save, { companyId, expectedRevision: revision, step: "context", answers: { "hiring.payAmount": "20" } }))).toMatch(/Choose how the role is paid first/);
    const saved = await as.mutation(api.setup.save, { companyId, expectedRevision: revision, step: "context", answers: { "hiring.payBasis": "hourly", "hiring.payAmount": "$20" } });
    // The amount is checked against the unit saved with it: 2,000 an hour is refused.
    expect(await refusal(as.mutation(api.setup.save, { companyId, expectedRevision: saved.revision, step: "context", answers: { "hiring.payAmount": "2000" } }))).toMatch(/hourly rate/);
  });
});

describe("outcome resolution, without a database", () => {
  const snapshot: Snapshot = {
    now: NOW,
    companyName: "Novara Cleaning",
    plan: Object.fromEntries(AGENT_IDS.map((agent) => [agent, { ok: true, words: "" }])) as Snapshot["plan"],
    paused: [],
    facts: {
      areas: "Baltimore",
      categories: ["residential", "commercial"],
      phone: null,
      email: null,
      location: "Baltimore, MD",
      workforce: ["employees", "contractors"],
    },
    sales: {
      activeServices: 0,
      draftServiceId: null,
      bookingPageId: null,
      agreementId: null,
      openInquiries: 0,
      inquiryIds: [],
      approvedAnswers: 0,
      proposedAnswers: 0,
      firstBatchDecided: false,
      replyLevel: "propose",
    },
    recruiter: {
      openNeeds: 0,
      openNeedId: null,
      draftNeedId: null,
      inbox: "none",
      applications: 0,
      inviteLevel: "execute",
    },
    dispatch: {
      upcomingJobs: 0,
      uncoveredJobs: 0,
      uncoveredJobIds: [],
      readyCleaners: 0,
      cleanersWithoutAvailability: 0,
      canText: false,
      offerLevel: "propose",
    },
    retention: {
      completedJobs: 0,
      activePlans: 0,
      customers: 0,
      openCases: 0,
      guaranteeWritten: false,
      reviewLink: false,
      feedbackAfterFirst: true,
      feedbackLevel: "propose",
    },
    canEmail: false,
  };
  const operate = outcomeAccess(
    AGENT_IDS.map((agent) => agentAccessFor({ plan: "operate" }, agent)),
    [],
  );

  it("gives Operate all eight outcomes, Quality included", () => {
    expect(operate.map((row) => row.id)).toEqual([...OUTCOME_IDS]);
    expect(operate.every((row) => row.state === "included")).toBe(true);
  });

  it("says work waiting for the follow-on round is next in line, and a batch at its limit is full", () => {
    const resolve = (batchFull: "next_round" | "full") =>
      resolveOutcomes({ focus: "sales", secondary: ["retention"], access: operate, snapshot, tasks: [{ template: "sales.service_draft", state: "queued" }], batchFull }).find((row) => row.priority === "retention")!;
    expect(resolve("next_round")).toMatchObject({ state: "not_added", hasTask: false });
    expect(resolve("next_round").words).toMatch(/^Next in line: it's added as soon as the work already underway finishes/);
    expect(resolve("full")).toMatchObject({ state: "not_added", hasTask: false });
    expect(resolve("full").words).toMatch(/already holds all the work one batch can/);
    expect(resolve("full").words).not.toMatch(/soon/i);
  });

  it("treats a paused agent as paused, and a waitlisted or unreleased one as needing a plan", () => {
    const paused = outcomeAccess(
      AGENT_IDS.map((agent) => agentAccessFor({ plan: "operate" }, agent)),
      ["retention"],
    );
    expect(paused.find((row) => row.id === "retention")?.state).toBe("paused");
    const waitlisted = outcomeAccess(
      AGENT_IDS.map((agent) =>
        agentAccessFor({ plan: "essentials" }, agent, true, {
          releases: {
            essentials: "public",
            operate: "waitlist",
            expand: "waitlist",
            enterprise: "waitlist",
          },
        }),
      ),
      [],
    );
    expect(waitlisted.find((row) => row.id === "quality")).toMatchObject({
      state: "waitlist",
      plan: { monthlyCents: null },
    });
    const rows = resolveOutcomes({
      focus: "sales",
      secondary: ["quality"],
      access: waitlisted,
      snapshot,
      tasks: [],
    });
    expect(rows.find((row) => row.priority === "quality")?.state).toBe("needs_plan");
  });

  it("never calls an outcome ready because another agent's supporting work finished", () => {
    const rows = resolveOutcomes({
      focus: "sales",
      secondary: ["dispatch"],
      access: operate,
      snapshot,
      tasks: [
        { template: "dispatch.coverage_review", state: "ready_for_review" },
        { template: "sales.booking_page", state: "working" },
      ],
    });
    const sales = rows.find((row) => row.priority === "sales")!;
    const dispatch = rows.find((row) => row.priority === "dispatch")!;
    // Dispatch's finished review is Dispatch's: Sales is only as far along as its own work.
    expect(sales).toMatchObject({ state: "working", templates: ["sales.booking_page"] });
    expect(dispatch).toMatchObject({
      state: "ready",
      templates: ["dispatch.coverage_review"],
    });
  });

  it("reads the older pricing and booking choices as Sales", () => {
    const rows = resolveOutcomes({
      focus: "pricing",
      secondary: ["booking"],
      access: operate,
      snapshot,
      tasks: [
        { template: "sales.service_draft", state: "ready_for_review" },
        { template: "sales.booking_page", state: "working" },
      ],
    });
    expect(rows.map((row) => [row.priority, row.outcome, row.state])).toEqual([
      ["pricing", "sales", "ready"],
      ["booking", "sales", "working"],
    ]);
  });
});

describe("the private preview and the plan step", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const baltimore = { "hiring.now": "now", "hiring.role": "residential_cleaner", "hiring.openings": "3", "hiring.engagement": "contractor", "hiring.days": ["weekdays"], "hiring.payBasis": "share", "hiring.payAmount": "45", "hiring.payFrequency": "weekly" };

  /** A new company with no plan where one is required: what a new Owner sees in production. */
  async function prospect() {
    vi.stubEnv("AGENT_PLAN_REQUIRED", "on");
    vi.stubEnv("PLAN_CARD_CHECK", "off");
    const t = start();
    const owner = await company(t, "owner-a", "Novara Cleaning");
    billing.seed(owner.companyId, { plan: null, cardOnFile: false });
    await sync(t, owner.companyId);
    let revision = await choose(owner.as, owner.companyId, "recruiter", ["sales"], { "workforce.arrangement": ["employees", "contractors"] });
    ({ revision } = await owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: revision, step: "build", answers: baltimore }));
    return { t, ...owner, revision };
  }

  it("Baltimore: a private preview of the role, application and contractor agreement, and a commercial quote request, before any plan", async () => {
    const { t, as, companyId } = await prospect();
    const preview = (await as.query(api.setup.preview, { companyId }))!;
    expect(preview.primary).toMatchObject({ outcome: "recruiter", label: "Preview", title: "Residential cleaner · 3 openings" });
    const text = JSON.stringify(preview);
    expect(text).toContain("Independent contractor agreement: Residential cleaner");
    expect(text).toContain("Pay: 45% of the job price, paid weekly");
    expect(text).toContain("Weekdays");
    expect(text).not.toMatch(/Example/);
    // Only company decisions: no start date (a per-hire detail), and employee or contractor is already chosen.
    expect(preview.primary?.decisions).toEqual(["Which state's law governs the agreement"]);
    // The commercial quote request gets its own short preview beside the hiring one.
    expect(preview.others.find((row) => row.outcome === "sales")).toMatchObject({ state: "prepared", line: "Sales will prepare a quote form and answers to common questions." });
    const sales = preview.selections.find((row) => row.outcome === "sales")!;
    expect(sales.sections.find((row) => row.heading === "The form asks for")!.lines).toEqual(expect.arrayContaining(["Business name and type of space", "A walkthrough time, or a quote by email"]));
    expect(sales.sections.find((row) => row.heading === "Price")!.lines).toEqual(["Customers ask for a quote. No price is shown until you publish one."]);
    expect(sales.decisions.join(" ")).toMatch(/You approve every price/);
    // The plan the preview needs, named from the plan on sale; nothing can be built yet.
    expect(preview.activate).toMatchObject({ id: "operate", name: "Operate" });
    expect(preview.ready).toBe(false);
    // Nothing was created: no role, no agreement, no service, no message.
    for (const table of ["hiringNeeds", "agreements", "services", "activations"] as const) expect((await t.run((ctx) => ctx.db.query(table).collect())).filter((row) => row.companyId === companyId), table).toEqual([]);
    // Only Selestial's own notices to members (the welcome), never a message to an applicant or customer.
    expect((await t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.companyId === companyId && row.purpose !== "member_notice")).toEqual([]);
  });

  it("keeps the preview on the setup through checkout and turns it into drafts once, after the plan is verified", async () => {
    const { t, as, companyId } = await prospect();
    await as.mutation(api.setup.openPreview, { companyId });
    expect(await refusal(as.mutation(api.setup.build, { companyId }))).toMatch(/needs Operate/);
    const intentId = await as.mutation(api.setup.startPlan, { companyId });
    const intent = (await t.run((ctx) => ctx.db.get(intentId)))!;
    // The same plan purchase as Plan & Usage, returning to setup.
    expect(intent).toMatchObject({ kind: "plan_change", planId: "operate", returnTo: "setup" });
    let setup = (await t.run((ctx) => ctx.db.query("companySetups").collect())).find((row) => row.companyId === companyId)!;
    expect(setup.preview).toMatchObject({ plan: "operate", intentId });
    // Billing verifies the plan (a return from checkout alone proves nothing).
    billing.seed(companyId, { plan: "operate", grant: 1000 });
    await sync(t, companyId);
    const ready = (await as.query(api.setup.preview, { companyId }))!;
    expect(ready).toMatchObject({ ready: true, activate: null });
    // An entitled Owner is never sent to buy again.
    expect(await refusal(as.mutation(api.setup.startPlan, { companyId }))).toMatch(/already includes this/);
    await as.mutation(api.setup.build, { companyId });
    await drain(t);
    setup = (await t.run((ctx) => ctx.db.query("companySetups").collect())).find((row) => row.companyId === companyId)!;
    const converted = setup.preview!.convertedAt!;
    expect(converted).toBeGreaterThan(0);
    // Two tabs, a refresh or a late return: building again neither converts again nor doubles the drafts.
    await as.mutation(api.setup.build, { companyId });
    await drain(t, 3);
    setup = (await t.run((ctx) => ctx.db.query("companySetups").collect())).find((row) => row.companyId === companyId)!;
    expect(setup.preview!.convertedAt).toBe(converted);
    const needs = (await t.run((ctx) => ctx.db.query("hiringNeeds").collect())).filter((row) => row.companyId === companyId);
    expect(needs).toHaveLength(1);
    expect(needs[0]).toMatchObject({ status: "draft", title: "Residential cleaner", openings: 3, engagement: "contractor" });
    // Nothing reached an applicant or a customer.
    const outbound = (await t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.companyId === companyId && row.purpose !== "member_notice");
    expect(outbound).toEqual([]);
  });

  it("shows the preview only to the Owner", async () => {
    const { t, as, companyId } = await prospect();
    const { addMember } = await import("../tests/harness");
    const manager = await addMember(t, as, companyId, "manager-1", "manager");
    expect(await manager.query(api.setup.preview, { companyId })).toBeNull();
  });
});

describe("the preview without a database", () => {
  const operate = outcomeAccess(AGENT_IDS.map((agent) => agentAccessFor({ plan: "operate" }, agent)), []);

  it("leaves employee or contractor as a decision, never a default, and never shows a price", async () => {
    const { previewFor } = await import("./lib/setup/preview");
    const undecided = previewFor({ company: "Novara Cleaning", priority: "recruiter", secondary: ["marketing"], answers: { "hiring.openings": "2", "hiring.engagement": "undecided" }, facts: { "workforce.arrangement": ["employees", "contractors"] }, access: operate });
    const text = JSON.stringify(undecided);
    expect(text).toContain("Employee or contractor: your decision");
    expect(text).not.toMatch(/Independent contractor agreement|Employee offer letter/);
    expect(undecided.primary?.decisions).toEqual(expect.arrayContaining(["Employee or independent contractor, for this role", "How this role is paid, and how much"]));
    expect(undecided.others.find((row) => row.outcome === "marketing")).toMatchObject({ state: "prepared" });
    const sales = previewFor({ company: "Novara Cleaning", priority: "sales", secondary: [], answers: {}, facts: { "services.categories": ["commercial"] }, access: operate });
    expect(sales.primary?.title).toBe("Commercial quote request");
    expect(JSON.stringify(sales)).not.toMatch(/\$\d/);
  });

  it("returns to setup, for the company the purchase was for", async () => {
    const { purchaseReturnUrl } = await import("./lib/billing/returns");
    expect(purchaseReturnUrl("https://app.selestial.io", "setup", "intent_1", "company_1")).toBe("https://app.selestial.io/app/setup?billing=returned&purchase=intent_1&checkout=returned&company=company_1");
  });
});
