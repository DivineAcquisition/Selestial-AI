/**
 * Phase 4 of the multi-agent onboarding (docs/setup/multi-agent-onboarding.md): Marketing, Prospector, Care and Quality
 * each make a first draft in their own workspace, from templates and the Owner's setup answers. No AI credits, no paid
 * research, nothing launched, bought, researched or sent. A second build finds what is there and makes nothing twice,
 * and work asked for past the first batch's eight tasks is added in one bounded follow-on round.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { roomIn, roomState } from "./lib/activation/followOn";
import { MAX_BATCH_TASKS, MAX_TASKS, planFor, type Snapshot } from "./lib/activation/plan";
import { withEvidenceChoice } from "./lib/activation/work";
import { TEMPLATES as STANDARD_TEMPLATES } from "./lib/quality/standards";
import type { Priority } from "./lib/setup/schema";

type As = Awaited<ReturnType<typeof company>>["as"];

async function drain(t: T, rounds = 25, stepMs = 20_000) {
  for (let i = 0; i < rounds; i += 1) {
    vi.advanceTimersByTime(stepMs);
    await t.finishInProgressScheduledFunctions();
  }
}

async function onOperate() {
  const t = start();
  const owner = await company(t, "owner-a", "Novara Cleaning");
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  return { t, ...owner };
}

async function setUp(as: As, companyId: Id<"companies">, priority: Priority, secondary: Priority[], answers: Record<string, string | string[]> = {}, categories = ["residential", "commercial"]) {
  let { revision } = await as.mutation(api.setup.save, { companyId, expectedRevision: 0, step: "essentials", priority, secondary });
  ({ revision } = await as.mutation(api.setup.save, {
    companyId,
    expectedRevision: revision,
    step: "context",
    methods: ["manual"],
    company: { timezone: "America/New_York" },
    facts: { "company.location": "Baltimore, MD", "services.categories": categories, "workforce.arrangement": ["employees", "contractors"] },
  }));
  if (Object.keys(answers).length) ({ revision } = await as.mutation(api.setup.save, { companyId, expectedRevision: revision, step: "context", answers }));
  return revision;
}

const rows = async <N extends "marketingCampaigns" | "prospectorSettings" | "qualityStandards" | "activationTasks" | "tasks" | "messages" | "prospectorRuns">(t: T, table: N, companyId: Id<"companies">) =>
  (await t.run((ctx) => ctx.db.query(table).collect())).filter((row) => (row as { companyId?: Id<"companies"> }).companyId === companyId);

const BALTIMORE = {
  "hiring.now": "now",
  "hiring.role": "residential_cleaner",
  "hiring.openings": "3",
  "hiring.engagement": "contractor",
  "hiring.days": ["weekdays"],
  "hiring.payBasis": "share",
  "hiring.payAmount": "45",
  "hiring.payFrequency": "weekly",
  "marketing.offer": "Recurring office cleaning",
  "marketing.channels": ["social", "google_business"],
  "prospector.segments": ["offices", "medical"],
  "care.escalate": ["complaints", "refunds"],
  "quality.evidence": "checklist",
};

describe("first drafts for Marketing, Prospector, Care and Quality", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("Baltimore, every outcome: each gets real work, the drafts are drafts, and nothing reaches anyone", async () => {
    const { t, as, companyId } = await onOperate();
    await setUp(as, companyId, "recruiter", ["sales", "dispatch", "retention", "marketing", "prospector", "care", "quality"], BALTIMORE);
    await as.mutation(api.setup.build, { companyId });
    await drain(t);

    const status = (await as.query(api.setup.buildStatus, { companyId }))!;
    if (!status.started) throw new Error("expected a build");
    const by = Object.fromEntries(status.outcomes.map((row) => [row.priority, row]));
    // Asked for past the first batch is added once that batch settles: nothing is left "not added".
    expect(status.outcomes.filter((row) => row.state === "not_added").map((row) => [row.priority, row.words, row.templates])).toEqual([]);
    for (const priority of ["marketing", "prospector", "care", "quality"] as const) expect(by[priority]).toMatchObject({ hasTask: true, state: "ready" });
    expect(status.included).toEqual(expect.arrayContaining(["marketing", "prospector", "care", "quality"]));

    // Marketing: one draft brief, unpaid sharing, never launched.
    const campaigns = await rows(t, "marketingCampaigns", companyId);
    expect(campaigns).toHaveLength(1);
    expect(campaigns[0]).toMatchObject({ name: "Promote Recurring office cleaning", goal: "promote_service", channel: "organic", state: "draft", platform: { status: "not_launched" } });
    expect(campaigns[0].launch).toBeUndefined();
    expect(campaigns[0].execution).toBeUndefined();

    // Prospector: a draft strategy from the Owner's choices, never confirmed, nothing researched.
    const prospector = await rows(t, "prospectorSettings", companyId);
    expect(prospector).toHaveLength(1);
    expect(prospector[0]).toMatchObject({ status: "draft", targets: ["office", "medical", "dental"] });
    expect(prospector[0].confirmedAt).toBeUndefined();
    expect(prospector[0].firstRunId).toBeUndefined();
    expect(await rows(t, "prospectorRuns", companyId)).toEqual([]);

    // Care: the decisions only the Owner can make, as items in Care's own queue.
    const care = (await rows(t, "tasks", companyId)).filter((row) => row.agent === "customer-care" && row.status === "open");
    expect(care.map((row) => row.key).sort()).toEqual(["activation.care:change_policy", "activation.care:escalation_contact"]);

    // Quality: one company draft, no photos because the Owner chose the checklist alone, unpublished.
    const standards = await rows(t, "qualityStandards", companyId);
    expect(standards).toHaveLength(1);
    expect(standards[0]).toMatchObject({ level: "company", status: "draft", template: "residential_recurring", createdBy: { kind: "agent", agent: "quality" } });
    expect(standards[0].requirements.some((r) => r.kind === "required_evidence" && r.evidence?.photoKind)).toBe(false);
    const qualityTask = (await rows(t, "activationTasks", companyId)).find((row) => row.template === "quality.standard_draft")!;
    expect(qualityTask.outputs[0].flags).toEqual(expect.arrayContaining([expect.stringMatching(/You also clean commercial sites/), "No photos are required, as you chose."]));

    // Bounded, one task per template, no AI credits, and nothing to a customer, cleaner or applicant.
    const tasks = await rows(t, "activationTasks", companyId);
    expect(tasks.length).toBeLessThanOrEqual(MAX_BATCH_TASKS);
    expect(new Set(tasks.map((row) => row.template)).size).toBe(tasks.length);
    for (const template of ["marketing.campaign_draft", "prospector.strategy_draft", "care.playbook_check", "quality.standard_draft"]) expect(tasks.find((row) => row.template === template)?.estimate.credits).toBe(0);
    expect((await rows(t, "messages", companyId)).filter((row) => row.purpose !== "member_notice")).toEqual([]);
  });

  it("building again makes nothing twice", async () => {
    const { t, as, companyId } = await onOperate();
    await setUp(as, companyId, "marketing", ["prospector", "care", "quality"], { "prospector.segments": ["gyms"] });
    await as.mutation(api.setup.build, { companyId });
    await drain(t);
    const before = { campaigns: await rows(t, "marketingCampaigns", companyId), prospector: await rows(t, "prospectorSettings", companyId), standards: await rows(t, "qualityStandards", companyId), care: (await rows(t, "tasks", companyId)).filter((row) => row.agent === "customer-care") };
    expect(before.campaigns).toHaveLength(1);
    expect(before.prospector[0].targets).toEqual(["fitness"]);
    const status = (await as.query(api.setup.buildStatus, { companyId }))!;
    if (!status.started) throw new Error("expected a build");
    // Setup leads with the outcome's own first draft.
    expect(status.lead?.key).toBe("activation:marketing.campaign_draft");
    expect(status.headline).toBe("Your campaign brief is ready");
    await as.mutation(api.setup.build, { companyId });
    await drain(t);
    await t.mutation(internal.activation.reevaluate, { companyId });
    await drain(t);
    expect(await rows(t, "marketingCampaigns", companyId)).toEqual(before.campaigns);
    expect(await rows(t, "prospectorSettings", companyId)).toEqual(before.prospector);
    expect(await rows(t, "qualityStandards", companyId)).toEqual(before.standards);
    expect((await rows(t, "tasks", companyId)).filter((row) => row.agent === "customer-care")).toHaveLength(before.care.length);
    const tasks = await rows(t, "activationTasks", companyId);
    expect(new Set(tasks.map((row) => row.template)).size).toBe(tasks.length);
  });

  it("finds a campaign and a published standard the company already has, and leaves them exactly as they are", async () => {
    const { t, as, companyId } = await onOperate();
    const campaignId = await as.mutation(api.marketing.createCampaign, { companyId, name: "Spring deep clean" });
    const { standardId } = await as.mutation(api.quality.createDraft, { companyId, level: "company", template: "commercial", name: "Our standard" });
    await as.mutation(api.quality.publish, { companyId, standardId });
    const campaign = await t.run((ctx) => ctx.db.get(campaignId));
    const standard = await t.run((ctx) => ctx.db.get(standardId));

    await setUp(as, companyId, "quality", ["marketing"], { "quality.evidence": "checklist_photos" });
    await as.mutation(api.setup.build, { companyId });
    await drain(t);

    expect(await rows(t, "marketingCampaigns", companyId)).toEqual([campaign]);
    expect(await rows(t, "qualityStandards", companyId)).toEqual([standard]);
    const tasks = await rows(t, "activationTasks", companyId);
    expect(tasks.find((row) => row.template === "marketing.campaign_draft")).toMatchObject({ state: "ready_for_review", outputs: [{ kind: "campaign_draft", created: false, ref: { id: campaignId } }] });
    expect(tasks.find((row) => row.template === "quality.standard_draft")).toMatchObject({ state: "completed", outputs: [{ kind: "quality_standard", created: false, state: "published", ref: { id: standardId } }] });
  });

  it("closes Care's open items once the Owner has decided them in the Playbook", async () => {
    const { t, as, companyId } = await onOperate();
    const memberId = (await t.run((ctx) => ctx.db.query("members").collect())).find((row) => row.companyId === companyId)!._id;
    await setUp(as, companyId, "care", []);
    await as.mutation(api.setup.build, { companyId });
    await drain(t);
    const open = () => rows(t, "tasks", companyId).then((list) => list.filter((row) => row.agent === "customer-care" && row.status === "open"));
    expect(await open()).toHaveLength(2);

    await t.run(async (ctx) => {
      const row = (await ctx.db.get(companyId))!;
      await ctx.db.patch(companyId, { clientCare: { ...(row.clientCare ?? {}), policy: { changeNoticeHours: 48 }, escalationMemberIds: [memberId], revision: 1 } } as never);
    });
    // The check runs again when the Owner retries it from Home.
    const task = (await rows(t, "activationTasks", companyId)).find((row) => row.template === "care.playbook_check")!;
    await t.run(async (ctx) => ctx.db.patch(task._id, { state: "queued", nextRunAt: Date.now() }));
    await t.run(async (ctx) => {
      const activation = (await ctx.db.get(task.activationId))!;
      await ctx.db.patch(activation._id, { status: "running" });
    });
    await t.mutation(internal.activation.tick, { activationId: task.activationId });
    await drain(t);
    expect(await open()).toEqual([]);
    expect((await t.run((ctx) => ctx.db.get(task._id)))!).toMatchObject({ state: "completed", statusLine: "Care's Playbook has what it needs." });
  });

  it("a Prospector draft with no choices suggests from published commercial services, and says what it still needs", async () => {
    const { t, as, companyId } = await onOperate();
    await setUp(as, companyId, "prospector", []);
    await as.mutation(api.setup.build, { companyId });
    await drain(t);
    const [settings] = await rows(t, "prospectorSettings", companyId);
    expect(settings).toMatchObject({ status: "draft", serviceIds: [] });
    const task = (await rows(t, "activationTasks", companyId)).find((row) => row.template === "prospector.strategy_draft")!;
    expect(task.outputs[0]).toMatchObject({ kind: "strategy_draft", state: "draft", created: true, ref: { href: "/app/agents/prospector/strategy" } });
    expect(task.outputs[0].flags).toEqual(expect.arrayContaining([expect.stringMatching(/sends nothing until you confirm/), expect.stringMatching(/No published commercial service yet/)]));
  });
});

describe("the follow-on round, without a database", () => {
  const task = (state: "queued" | "working" | "ready_for_review" | "waiting_info") => ({ state });

  it("gives the first round MAX_TASKS, then one bounded follow-on round once nothing is running", () => {
    expect(roomIn([])).toBe(MAX_TASKS);
    expect(roomIn(Array.from({ length: 5 }, () => task("queued")))).toBe(3);
    const full = Array.from({ length: MAX_TASKS }, () => task("ready_for_review"));
    expect(roomIn([...full.slice(1), task("working")])).toBe(0);
    expect(roomState([...full.slice(1), task("working")])).toBe("next_round");
    // Waiting on the Owner isn't running: the follow-on round doesn't wait for it.
    expect(roomIn([...full.slice(1), task("waiting_info")])).toBe(MAX_TASKS);
    expect(roomIn(Array.from({ length: 12 }, () => task("ready_for_review")))).toBe(MAX_BATCH_TASKS - 12);
    expect(roomIn(Array.from({ length: MAX_BATCH_TASKS }, () => task("ready_for_review")))).toBe(0);
    expect(roomState(Array.from({ length: MAX_BATCH_TASKS }, () => task("ready_for_review")))).toBe("full");
  });

  it("plans each new outcome's first draft as preparation, with no credits", () => {
    const s = { plan: Object.fromEntries(["sales", "recruiter", "dispatch", "retention", "quality", "customer-care", "marketing", "prospector"].map((agent) => [agent, { ok: true, words: "" }])), paused: [] } as unknown as Snapshot;
    const base = {
      ...s,
      now: NOW,
      companyName: "Novara",
      facts: { areas: null, categories: [], phone: null, email: null, location: null, workforce: [] },
      sales: { activeServices: 0, draftServiceId: null, bookingPageId: null, agreementId: null, openInquiries: 0, inquiryIds: [], approvedAnswers: 0, proposedAnswers: 0, firstBatchDecided: false, replyLevel: "propose" },
      recruiter: { openNeeds: 0, openNeedId: null, draftNeedId: null, inbox: "none", applications: 0, inviteLevel: "propose" },
      dispatch: { upcomingJobs: 0, uncoveredJobs: 0, uncoveredJobIds: [], readyCleaners: 0, cleanersWithoutAvailability: 0, canText: false, offerLevel: "propose" },
      retention: { completedJobs: 0, activePlans: 0, customers: 0, openCases: 0, guaranteeWritten: false, reviewLink: false, feedbackAfterFirst: false, feedbackLevel: "propose" },
      canEmail: false,
    } as Snapshot;
    const expected = { marketing: "marketing.campaign_draft", prospector: "prospector.strategy_draft", care: "care.playbook_check", quality: "quality.standard_draft" } as const;
    for (const [focus, template] of Object.entries(expected)) {
      const [row] = planFor(focus as Priority, [], base);
      expect(row).toMatchObject({ template, state: "queued", kind: "preparation", estimate: { credits: 0, externalCents: 0 } });
    }
  });

  it("asks for photos only when the Owner chose them", () => {
    const template = STANDARD_TEMPLATES.deep_move_out.requirements;
    const photos = (list: typeof template) => list.filter((r) => r.kind === "required_evidence" && r.evidence?.photoKind);
    expect(photos(withEvidenceChoice(template, "checklist_photos")).every((r) => r.level === photos(template).find((x) => x.id === r.id)!.level)).toBe(true);
    expect(photos(withEvidenceChoice(template, "checklist"))).toEqual([]);
    expect(photos(withEvidenceChoice(template, null)).every((r) => r.level === "advisory")).toBe(true);
    expect(photos(withEvidenceChoice(template, "checklist_photos_optional")).length).toBe(photos(template).length);
  });
});
