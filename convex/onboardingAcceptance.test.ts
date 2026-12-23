/**
 * Full-platform onboarding against the records it leaves: every chosen outcome has real work or a named, fixable reason;
 * counts match what exists; edits, deletions, pauses and plan changes are told truthfully; and companies that never went
 * through setup are described, never regenerated. Synthetic companies and stand-in providers only.
 *
 * ONBOARDING_EVIDENCE=<file> also writes the all-eight table used in docs/setup/full-platform-onboarding.md.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, dispatchJob, dispatchPlace, NOW, refusal, start, staffWith, type T } from "../tests/harness";
import { activationsOf, answer, newOwner, outbound, overview, setupRow, soon, sync, tasksOf, type Owner } from "../tests/onboardingHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { OUTCOME_IDS } from "./lib/setup/outcomes";
import { safeSetupPath } from "./lib/setup/routes";
import type { Priority } from "./lib/setup/schema";

const ALL = [...OUTCOME_IDS] as Priority[];
const by = async (owner: Owner) => Object.fromEntries((await overview(owner)).outcomes.map((row) => [row.id, row]));
const build = async (t: T, owner: Owner, seconds = 90) => {
  const result = await owner.as.mutation(api.setup.build, { companyId: owner.companyId });
  await soon(t, seconds);
  return result;
};
const rowsOf = async (t: T, table: "marketingCampaigns" | "prospectorSettings" | "qualityStandards" | "hiringNeeds" | "agreements" | "bookingExperiences" | "services" | "tasks" | "assignments", companyId: Id<"companies">) => (await t.run((ctx) => ctx.db.query(table).collect())).filter((row) => (row as { companyId?: string }).companyId === companyId);

const ANSWERS = { "services.cadence": "biweekly", "pricing.path": "later", "hiring.now": "now", "hiring.role": "residential_cleaner", "hiring.openings": "2", "hiring.engagement": "employee", "hiring.payFrequency": "weekly", "marketing.offer": "Recurring home cleaning", "marketing.channels": ["social"], "prospector.segments": ["offices"], "care.escalate": ["refunds"], "quality.evidence": "checklist" };

const DAY = 86_400_000;
/** A visit in three days that nobody covers, through the app's own forms. */
async function upcomingVisit(owner: Owner) {
  const place = await dispatchPlace(owner.as, owner.companyId);
  const at = Date.now() + 3 * DAY;
  return { ...place, jobId: await dispatchJob(owner.as, owner.companyId, place, { startsAt: at, endsAt: at + 7_200_000 }) };
}
/** A customer who had one visit three weeks ago and has no recurring plan: real history, in the tables Retention reads. */
async function pastVisit(t: T, owner: Owner) {
  const visit = await upcomingVisit(owner);
  const at = Date.now() - 20 * DAY;
  await t.run((ctx) => ctx.db.patch(visit.jobId, { status: "completed", startsAt: at, endsAt: at + 7_200_000 }));
  return visit;
}

describe("full-platform onboarding", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("all eight, in several orders: each survives storage and scheduling, and each has a record, draft or decision that opens", async () => {
    const orders: Priority[][] = [ALL, [...ALL].reverse(), ["quality", "sales", "care", "recruiter", "prospector", "dispatch", "marketing", "retention"]];
    for (const [round, order] of orders.entries()) {
      const t = start();
      const owner = await newOwner(t, { plan: "operate" });
      await answer(owner, order[0], order.slice(1), { answers: ANSWERS });
      await build(t, owner, 150);
      const [activation] = await activationsOf(t, owner.companyId);
      expect([activation.focus, ...activation.secondary].sort()).toEqual([...ALL].sort());

      const status = await overview(owner);
      const tasks = await tasksOf(t, owner.companyId);
      const table = [];
      for (const row of status.outcomes) {
        expect(row.chosen, row.id).toBe(true);
        expect(row.primary, row.id).toBe(row.id === order[0]);
        expect(row.stage, `${row.id}: ${row.words}`).toBe("ready_for_review");
        const real = row.evidence.filter((item) => item.role !== "finding");
        expect(real.length, row.id).toBeGreaterThan(0);
        expect(row.next, row.id).not.toBeNull();
        for (const item of real) {
          // Exactly this address, its section included: setup opens it as it is, or the button would do nothing.
          expect(safeSetupPath(item.href), item.href).toBe(item.href);
          if (item.fix) expect(safeSetupPath(item.fix.href), item.fix.href).toBe(item.fix.href);
          expect(item.key).not.toMatch(/undefined/);
        }
        const task = tasks.find((item) => item.agent === row.agent)!;
        table.push({ outcome: row.id, plan: status.access.planName, access: row.access.state, task: `${task.template} (${task.state})`, output: real.map((item) => `${item.label} [${item.state}, ${item.made}]`).join("; "), id: real[0].key, route: row.next!.href, visible: row.words, blocker: row.issues.map((issue) => issue.words).join("; ") || "none", action: row.next!.label, final: row.stage });
      }
      // The counts are the records, each once.
      const keys = new Set(status.outcomes.flatMap((row) => row.evidence.filter((item) => item.role === "asset" && item.state === "draft").map((item) => item.key)));
      expect(status.counts.drafts).toBe(keys.size);
      expect(status.counts.agents).toMatchObject({ chosen: 8, ready: 8, deferred: 0 });
      expect(status.owner.canFinish).toBe(true);
      // Bounded: at most two rounds of eight, one of each template, and nobody outside the company was contacted.
      expect(tasks.length).toBeLessThanOrEqual(16);
      expect(new Set(tasks.map((item) => item.template)).size).toBe(tasks.length);
      expect(await outbound(t, owner.companyId)).toEqual([]);
      expect(await rowsOf(t, "assignments", owner.companyId)).toEqual([]);
      if (round === 0 && process.env.ONBOARDING_EVIDENCE) (await import("node:fs")).writeFileSync(process.env.ONBOARDING_EVIDENCE, JSON.stringify(table, null, 2));
    }
  });

  it("each agent alone and beside another: a real first result with the plan, and nothing at all without it", async () => {
    for (const id of ALL) {
      for (const [priority, secondary] of [[id, []], [id === "sales" ? "quality" : "sales", [id]]] as [Priority, Priority[]][]) {
        const t = start();
        const owner = await newOwner(t, { plan: "operate" });
        await answer(owner, priority, secondary, { answers: ANSWERS });
        await build(t, owner);
        const row = (await by(owner))[id];
        expect(row.stage, `${id} beside ${priority}: ${row.words}`).toBe("ready_for_review");
        expect(row.evidence.some((item) => item.role !== "finding")).toBe(true);
      }
    }
    // Launch doesn't open these five: nothing is prepared for them, whatever was asked for, and the plan they need is named.
    const t = start();
    const launch = await newOwner(t, { plan: "essentials" });
    await answer(launch, "sales", ["retention", "marketing", "prospector", "care", "quality"]);
    await build(t, launch);
    const rows = await by(launch);
    expect(rows.sales.stage).toBe("ready_for_review");
    for (const id of ["retention", "marketing", "prospector", "care", "quality"]) expect(rows[id], id).toMatchObject({ stage: "needs_plan", evidence: [], words: expect.stringMatching(/needs Operate/) });
    for (const table of ["marketingCampaigns", "prospectorSettings", "qualityStandards"] as const) expect(await rowsOf(t, table, launch.companyId), table).toEqual([]);
    expect((await overview(launch)).owner).toMatchObject({ canFinish: false });
  });

  it("biweekly to monthly: only the drafts that read it change, the hiring role stays exactly as it was, and an edited draft is never overwritten", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "operate" });
    await pastVisit(t, owner);
    await answer(owner, "sales", ["retention", "recruiter", "quality"], { answers: ANSWERS });
    await build(t, owner, 120);
    const plan = async () => (await t.run((ctx) => ctx.db.get(owner.companyId)))!.retention!.followUpPlan!;
    const role = (await rowsOf(t, "hiringNeeds", owner.companyId))[0];
    const standard = (await rowsOf(t, "qualityStandards", owner.companyId))[0];
    expect(await plan()).toMatchObject({ cadence: "biweekly", eligible: 1, message: expect.stringContaining("every two weeks") });

    // The answer changes. Nothing is rewritten yet: the draft is marked as made from an older answer.
    await owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: (await setupRow(t, owner.companyId)).revision, step: "context", answers: { "services.cadence": "monthly" } });
    let rows = await by(owner);
    expect([rows.retention.outdated, rows.recruiter.outdated, rows.quality.outdated]).toEqual([true, false, false]);
    // The untouched quote form follows the new schedule by itself; it names no price.
    const form = async () => ((await rowsOf(t, "bookingExperiences", owner.companyId))[0] as unknown as { draft: { content: { requestTitle: string; requestBody: string } } }).draft.content;
    expect((await form()).requestTitle).toBe("Ask for a clean every two weeks.");
    await soon(t, 10);
    expect((await form()).requestTitle).toBe("Ask for a clean every month.");
    expect((await form()).requestBody).not.toMatch(/\$|%|two weeks/);
    // A step from the first run that reports back late finds its task finished, and changes nothing.
    const late = (await tasksOf(t, owner.companyId)).find((row) => row.template === "retention.follow_up_plan")!;
    await t.mutation(internal.activation.step, { taskId: late._id, attempt: late.attempts, phase: "start" });
    expect((await plan()).cadence).toBe("biweekly");

    await build(t, owner, 60);
    expect(await plan()).toMatchObject({ cadence: "monthly", revision: 2, message: expect.stringContaining("once a month") });
    expect((await plan()).message).not.toContain("two weeks");
    // The old run again, after the update: it can't bring the old words back.
    await t.mutation(internal.activation.step, { taskId: late._id, attempt: late.attempts, phase: "start" });
    await t.mutation(internal.activation.reevaluate, { companyId: owner.companyId });
    await soon(t, 20);
    expect((await plan()).cadence).toBe("monthly");
    expect((await rowsOf(t, "hiringNeeds", owner.companyId))[0]).toEqual(role);
    expect((await rowsOf(t, "qualityStandards", owner.companyId))[0]).toEqual(standard);

    // The Owner edits the plan. Another change of mind keeps their words and says what differs.
    await owner.as.mutation(api.retentionAgent.saveFollowUpPlan, { companyId: owner.companyId, revision: 2, cadence: "monthly", lapseDays: 45, followUpDays: 10, channels: ["email"], message: "Hi {first name}, it's Harbor. Shall we put you on the calendar each month?" });
    await owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: (await setupRow(t, owner.companyId)).revision, step: "context", answers: { "services.cadence": "weekly" } });
    await build(t, owner, 60);
    expect(await plan()).toMatchObject({ cadence: "monthly", lapseDays: 45, message: expect.stringContaining("each month") });
    rows = await by(owner);
    expect(rows.retention.evidence[0].notes.join(" ")).toMatch(/Your answers changed since you edited it: you now want customers back every week/);
    expect(await activationsOf(t, owner.companyId)).toHaveLength(1);
  });

  it("untouched drafts follow changed answers; edited ones are kept, in every agent's own workspace", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "operate" });
    await answer(owner, "marketing", ["prospector", "quality", "recruiter"], { answers: ANSWERS });
    await build(t, owner, 120);
    const save = async (answers: Record<string, string | string[]>) => owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: (await setupRow(t, owner.companyId)).revision, step: "context", answers });
    await save({ "marketing.offer": "Move-out cleaning", "prospector.segments": ["gyms"], "quality.evidence": "checklist_photos", "hiring.openings": "4" });
    await build(t, owner, 90);
    const campaigns = await rowsOf(t, "marketingCampaigns", owner.companyId);
    // The untouched brief is set aside, not deleted, and one new brief takes its place.
    expect(campaigns.map((row) => [(row as { name: string }).name, (row as { state: string }).state]).sort()).toEqual([["Promote Move-out cleaning", "draft"], ["Promote Recurring home cleaning", "archived"]]);
    expect((await rowsOf(t, "prospectorSettings", owner.companyId))[0]).toMatchObject({ targets: ["fitness"], status: "draft" });
    expect((await rowsOf(t, "hiringNeeds", owner.companyId))).toEqual([expect.objectContaining({ openings: 4, status: "draft" })]);
    expect((await rowsOf(t, "qualityStandards", owner.companyId))).toHaveLength(1);

    // Edited by hand, then the answers change again: kept.
    await t.run(async (ctx) => {
      const standard = (await ctx.db.query("qualityStandards").collect()).find((row) => row.companyId === owner.companyId)!;
      await ctx.db.patch(standard._id, { name: "Harbor's own standard" });
      const need = (await ctx.db.query("hiringNeeds").collect()).find((row) => row.companyId === owner.companyId)!;
      await ctx.db.patch(need._id, { title: "Senior home cleaner", rev: 1 });
    });
    await save({ "quality.evidence": "checklist", "hiring.openings": "9" });
    await build(t, owner, 90);
    expect((await rowsOf(t, "qualityStandards", owner.companyId))).toEqual([expect.objectContaining({ name: "Harbor's own standard" })]);
    expect((await rowsOf(t, "hiringNeeds", owner.companyId))).toEqual([expect.objectContaining({ title: "Senior home cleaner", openings: 4 })]);
    expect((await by(owner)).quality.evidence[0].notes.join(" ")).toMatch(/kept as you left it/);
  });

  it("a deleted draft is never called ready: it reads as deleted, can be made again once, and a draft still there can't", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "operate" });
    await answer(owner, "quality", ["marketing"], { answers: ANSWERS });
    await build(t, owner);
    const before = await overview(owner);
    const standard = (await rowsOf(t, "qualityStandards", owner.companyId))[0];
    const taskId = (await tasksOf(t, owner.companyId)).find((row) => row.agent === "quality")!._id;
    expect(await refusal(owner.as.mutation(api.setupStatus.remake, { companyId: owner.companyId, taskId }))).toMatch(/still there/);
    await t.run((ctx) => ctx.db.delete(standard._id as Id<"qualityStandards">));
    const after = await overview(owner);
    const quality = after.outcomes.find((row) => row.id === "quality")!;
    expect(quality).toMatchObject({ stage: "removed", evidence: [], retry: { kind: "activation", taskId } });
    expect(after.counts.drafts).toBe(before.counts.drafts - 1);
    expect(after.owner.canFinish).toBe(false);
    await owner.as.mutation(api.setupStatus.remake, { companyId: owner.companyId, taskId });
    await soon(t, 30);
    expect((await by(owner)).quality.stage).toBe("ready_for_review");
    expect(await rowsOf(t, "qualityStandards", owner.companyId)).toHaveLength(1);
  });

  it("publishing moves a draft from ready to live without anyone telling setup", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "operate" });
    await answer(owner, "quality", [], { answers: ANSWERS });
    await build(t, owner);
    const standard = (await rowsOf(t, "qualityStandards", owner.companyId))[0];
    await owner.as.mutation(api.quality.publish, { companyId: owner.companyId, standardId: standard._id as Id<"qualityStandards"> });
    const status = await overview(owner);
    expect(status.outcomes.find((row) => row.id === "quality")).toMatchObject({ stage: "done", words: "Company standard is live." });
    expect(status.counts).toMatchObject({ drafts: 0, published: 1 });
    expect(status.headline).toBe("You're caught up");
  });

  it("a downgrade, a pause and an emergency stop are told at once, keep what was made, and stop new work", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "operate" });
    await answer(owner, "sales", ["retention"], { answers: ANSWERS });
    await build(t, owner);
    billing.seed(owner.companyId, { plan: "essentials", grant: 400 });
    await sync(t, owner.companyId);
    let retention = (await by(owner)).retention;
    expect(retention).toMatchObject({ stage: "needs_plan", words: expect.stringMatching(/Retention needs Operate\. What it already made is kept/) });
    expect(retention.evidence).toHaveLength(1);
    billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
    await sync(t, owner.companyId);
    await t.run((ctx) => ctx.db.patch(owner.companyId, { pausedAgents: ["retention"] }));
    retention = (await by(owner)).retention;
    expect(retention).toMatchObject({ stage: "paused", next: { label: "Resume Retention" }, readiness: { state: "paused" } });
    await t.run((ctx) => ctx.db.patch(owner.companyId, { pausedAgents: [] }));

    // "Stop all agents" holds preparation as well, and lifting it lets the work go on by itself.
    const second = await newOwner(t, { subject: "owner-b", name: "Second Company", plan: "operate" });
    await answer(second, "quality", [], { answers: ANSWERS });
    await second.as.mutation(api.agentRuntime.setKillSwitch, { companyId: second.companyId, killed: true });
    await build(t, second, 30);
    expect(await rowsOf(t, "qualityStandards", second.companyId)).toEqual([]);
    expect((await by(second)).quality).toMatchObject({ stage: "paused", next: { href: "/app/settings/agents" } });
    await second.as.mutation(api.agentRuntime.setKillSwitch, { companyId: second.companyId, killed: false });
    await soon(t, 30);
    expect((await by(second)).quality.stage).toBe("ready_for_review");
  });

  it("one part fails: what is done stays ready with its own retry beside it, and trying again makes nothing twice", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "operate" });
    await answer(owner, "recruiter", ["quality"], { answers: ANSWERS });
    await build(t, owner);
    const documents = (await tasksOf(t, owner.companyId)).find((row) => row.template === "recruiter.role_documents")!;
    await t.run((ctx) => ctx.db.patch(documents._id, { state: "failed", outputs: [], statusLine: "Couldn't finish after 3 tries.", blocker: undefined }));
    let recruiter = (await by(owner)).recruiter;
    expect(recruiter).toMatchObject({ stage: "ready_for_review", retry: { kind: "activation", taskId: documents._id }, issues: [{ state: "failed", title: "Draft the role's agreement or offer letter" }] });
    expect((await overview(owner)).summary).toMatch(/1 couldn't be prepared/);
    await owner.as.mutation(api.setup.retryBuildItem, { companyId: owner.companyId, taskId: documents._id });
    await soon(t, 30);
    recruiter = (await by(owner)).recruiter;
    expect(recruiter.issues).toEqual([]);
    expect(recruiter.evidence.map((row) => row.kind).sort()).toEqual(["hiring_role", "role_document"]);
    expect((await rowsOf(t, "hiringNeeds", owner.companyId))).toHaveLength(1);
  });

  it("the role's document waits for the Owner's choice, and is the one they chose: never a contractor agreement by default", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "essentials" });
    await answer(owner, "recruiter", [], { answers: { "hiring.openings": "1", "hiring.engagement": "undecided" }, facts: { "workforce.arrangement": ["employees", "contractors"] } });
    await build(t, owner);
    expect((await by(owner)).recruiter).toMatchObject({ stage: "awaiting_input", next: { href: "/app/agents/recruiter/hiring-setup#roles" }, evidence: [] });
    expect(await rowsOf(t, "agreements", owner.companyId)).toEqual([]);
    await owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: (await setupRow(t, owner.companyId)).revision, step: "context", answers: { "hiring.engagement": "contractor" } });
    await build(t, owner);
    expect((await rowsOf(t, "agreements", owner.companyId)).map((row) => (row as { docType: string }).docType)).toEqual(["contractor_agreement"]);
    expect((await by(owner)).recruiter.stage).toBe("ready_for_review");
  });

  it("setup reviews uncovered visits and offers them to nobody, even when Dispatch may act on its own", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "operate" });
    await upcomingVisit(owner);
    await owner.as.mutation(api.permissions.set, { companyId: owner.companyId, action: "dispatch.request_acceptance", level: "execute" });
    await answer(owner, "dispatch", []);
    await build(t, owner);
    const dispatch = (await by(owner)).dispatch;
    expect(dispatch.stage).toBe("ready_for_review");
    expect(dispatch.evidence.find((row) => row.kind === "coverage_plan")).toMatchObject({ count: 1, state: "info" });
    expect(await rowsOf(t, "assignments", owner.companyId)).toEqual([]);
    expect(await outbound(t, owner.companyId)).toEqual([]);
  });

  it("set aside stops the work and keeps what was made; taking it up again continues from there", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "operate" });
    await answer(owner, "sales", ["marketing", "quality"], { answers: ANSWERS });
    await build(t, owner);
    const save = async (deferred: Priority[]) => owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: (await setupRow(t, owner.companyId)).revision, step: "result", deferred });
    await save(["marketing"]);
    await build(t, owner, 20);
    let status = await overview(owner);
    expect(status.outcomes.find((row) => row.id === "marketing")).toMatchObject({ stage: "deferred", chosen: true });
    expect(status.counts.agents.deferred).toBe(1);
    expect(await rowsOf(t, "marketingCampaigns", owner.companyId)).toHaveLength(1);
    // Moving the lead to another outcome keeps the rest, the set-aside one included.
    await owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: (await setupRow(t, owner.companyId)).revision, step: "outcome", priority: "quality", secondary: ["sales", "marketing"] });
    expect(await setupRow(t, owner.companyId)).toMatchObject({ priority: "quality", secondary: ["sales", "marketing"], deferred: ["marketing"] });
    await save([]);
    await build(t, owner);
    status = await overview(owner);
    expect(status.outcomes.find((row) => row.id === "marketing")).toMatchObject({ stage: "ready_for_review" });
    expect(await rowsOf(t, "marketingCampaigns", owner.companyId)).toHaveLength(1);
  });

  it("finishing is the Owner's, and only when it is true", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "essentials" });
    await answer(owner, "sales", ["quality"]);
    expect(await refusal(owner.as.mutation(api.setupStatus.finish, { companyId: owner.companyId }))).toMatch(/Build your workspace first/);
    await build(t, owner);
    expect(await refusal(owner.as.mutation(api.setupStatus.finish, { companyId: owner.companyId }))).toMatch(/Check completed cleans isn't finished yet\. Set it aside/);
    await owner.as.mutation(api.setup.enter, { companyId: owner.companyId });
    expect((await overview(owner)).owner).toMatchObject({ state: "entered", completedAt: null, unfinished: ["quality"] });
    const manager = await addMember(t, owner.as, owner.companyId, "manager-a", "manager");
    expect(await refusal(manager.mutation(api.setupStatus.finish, { companyId: owner.companyId, setAside: ["quality"] }))).toMatch(/Not allowed/);
    await owner.as.mutation(api.setupStatus.finish, { companyId: owner.companyId, setAside: ["quality"] });
    expect((await overview(owner)).owner.state).toBe("complete");
    expect((await setupRow(t, owner.companyId)).deferred).toEqual(["quality"]);
    const events = (await t.run((ctx) => ctx.db.query("events").collect())).filter((row) => row.type === "setup.completed");
    expect(events).toHaveLength(1);
    // Counts and times only: nothing the Owner typed.
    expect(JSON.stringify(events[0].data)).not.toMatch(/Baltimore|Harbor/);
  });

  it("one recap for one run of work, however many rounds and retries it took", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "operate" });
    await answer(owner, "sales", ALL.filter((id) => id !== "sales"), { answers: ANSWERS });
    await build(t, owner, 200);
    const recaps = async () => (await t.run((ctx) => ctx.db.query("memberNotices").collect())).filter((row) => row.companyId === owner.companyId && row.kind === "batch_finished");
    expect(await recaps()).toHaveLength(1);
    expect((await recaps())[0].summary).toMatch(/\d+ drafts ready · \d+ decisions needed/);
    const task = (await tasksOf(t, owner.companyId)).find((row) => row.template === "care.playbook_check")!;
    await t.run((ctx) => ctx.db.patch(task._id, { state: "failed" }));
    await owner.as.mutation(api.activation.retry, { companyId: owner.companyId, taskId: task._id });
    await soon(t, 60);
    expect(await recaps()).toHaveLength(1);
  });

  describe("companies that never went through setup", () => {
    async function existing(t: T, plan: "operate" | null) {
      const owner = await newOwner(t, { plan });
      await t.run(async (ctx) => {
        const row = await ctx.db.query("companySetups").withIndex("by_company", (q) => q.eq("companyId", owner.companyId)).first();
        if (row) await ctx.db.delete(row._id);
      });
      return owner;
    }

    it("with no plan: says nothing is verified, offers the review, and never says it is working", async () => {
      vi.stubEnv("AGENT_PLAN_REQUIRED", "on");
      const t = start();
      const owner = await existing(t, null);
      const status = await overview(owner);
      expect(status.owner.state).toBe("none");
      expect(status.access).toMatchObject({ state: "ended", action: "plans" });
      expect(status.headline).toBe("Review Harbor Home Cleaning's setup");
      expect(status.onRecord).toEqual([]);
      expect(status.outcomes.every((row) => row.stage === "needs_plan" && row.evidence.length === 0)).toBe(true);
      expect(JSON.stringify(status)).not.toMatch(/already working|running or ready/i);
      expect((await t.run((ctx) => ctx.db.query("activations").collect()))).toEqual([]);
    });

    it("with a paid plan and real work: describes it from the records, changes none of them, and reviewing keeps them all", async () => {
      const t = start();
      const owner = await existing(t, "operate");
      await pastVisit(t, owner);
      const { standardId } = await owner.as.mutation(api.quality.createDraft, { companyId: owner.companyId, level: "company", template: "commercial", name: "Our standard" });
      await owner.as.mutation(api.quality.publish, { companyId: owner.companyId, standardId });
      const campaignId = await owner.as.mutation(api.marketing.createCampaign, { companyId: owner.companyId, name: "Spring" });
      const snapshot = async () => JSON.stringify([await rowsOf(t, "qualityStandards", owner.companyId), await rowsOf(t, "marketingCampaigns", owner.companyId), await rowsOf(t, "services", owner.companyId), (await t.run((ctx) => ctx.db.get(owner.companyId)))!.pausedAgents]);
      const before = await snapshot();
      const status = await overview(owner);
      expect(status.access).toMatchObject({ state: "verified", planName: "Operate" });
      expect(status.onRecord.map((row) => row.id)).toEqual(expect.arrayContaining(["retention", "marketing", "quality"]));
      const report = await t.query(internal.setupStatus.migrationPreview, {});
      expect(report.rows).toEqual([expect.objectContaining({ companyId: owner.companyId, plan: "operate", wouldChange: [] })]);
      expect(await snapshot()).toBe(before);

      // Reviewing later: setup starts, finds what is there and leaves it exactly as it is.
      await owner.as.mutation(api.setup.begin, { companyId: owner.companyId });
      expect((await owner.as.query(api.setup.state, { companyId: owner.companyId })).required).toBe(false);
      await answer(owner, "quality", ["marketing"]);
      await build(t, owner);
      expect(await snapshot()).toBe(before);
      const rows = await by(owner);
      expect(rows.quality).toMatchObject({ stage: "done", evidence: [{ made: "existing", state: "published" }] });
      expect(rows.marketing.evidence).toEqual([expect.objectContaining({ made: "existing", key: `marketingCampaigns:${campaignId}` })]);
      expect((await overview(owner)).counts).toMatchObject({ newDrafts: 0, reused: 1 });
    });

    it("says when billing was last read, and asks to check again once that is too old", async () => {
      const t = start();
      const owner = await existing(t, "operate");
      expect((await overview(owner)).access).toMatchObject({ stale: false, action: null });
      vi.setSystemTime(NOW + 80 * 60 * 60 * 1000);
      expect((await overview(owner)).access).toMatchObject({ state: "verified", stale: true, action: "refresh", words: expect.stringMatching(/when billing was last checked/) });
    });
  });

  it("keeps companies apart, and shows a limited member only what they may open", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "operate" });
    await answer(owner, "recruiter", ["quality"], { answers: ANSWERS });
    await build(t, owner);
    const stranger = await company(t, "owner-z", "Unrelated Company");
    expect(await refusal(stranger.as.query(api.setupStatus.overview, { companyId: owner.companyId }))).toMatch(/Not found/);
    const office = await addMember(t, owner.as, owner.companyId, "office-a", "office");
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("members").collect()).find((item) => item.companyId === owner.companyId && item.role === "office")!;
      await ctx.db.patch(row._id, { areas: ["operations"] });
    });
    const seen = await office.query(api.setupStatus.overview, { companyId: owner.companyId });
    expect(seen.outcomes.find((row) => row.id === "recruiter")!.evidence).toEqual([]);
    expect(seen.outcomes.find((row) => row.id === "quality")!.evidence).toHaveLength(1);
    expect(seen).toMatchObject({ viewer: { owner: false }, next: null });
    const taskId = (await tasksOf(t, owner.companyId))[0]._id;
    expect(await refusal(office.mutation(api.setupStatus.remake, { companyId: owner.companyId, taskId }))).toMatch(/Not allowed/);
  });

  it("staff see states and times, never answers, and only staff may ask", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "operate" });
    await answer(owner, "sales", ["recruiter"], { answers: { "hiring.openings": "1", "hiring.engagement": "undecided" }, facts: { "workforce.arrangement": ["employees", "contractors"], "company.areas": "Secret Valley" } });
    await build(t, owner);
    await staffWith(t, { subject: "staff-1", email: "ops@selestial.test", name: "Ops" }, []);
    const { person } = await import("../tests/harness");
    const staff = t.withIdentity(person("staff-1", { email: "ops@selestial.test" }));
    const report = (await staff.query(api.setupStatus.diagnose, { companyId: owner.companyId }))!;
    expect(report).toMatchObject({ plan: { state: "verified", name: "Operate", stale: false }, unresolved: [{ outcome: "recruiter", stage: "awaiting_input" }], missingOutputs: [], stalled: [], duplicateRisks: [] });
    expect(JSON.stringify(report)).not.toMatch(/Secret Valley|Harbor|undecided/);
    const measures = (await staff.query(api.setupStatus.report, { days: 30 })).measures;
    expect(measures.outcomesWithWork).toMatchObject({ part: 1, of: 2, percent: 50 });
    expect(measures.firstUsable).toMatchObject({ medianMinutes: null, of: 0 });
    expect(await refusal(owner.as.query(api.setupStatus.diagnose, { companyId: owner.companyId }))).toBeTruthy();
  });

  it("an answer that arrives wakes only the work that waited for it", async () => {
    const t = start();
    const owner = await newOwner(t, { plan: "operate" });
    await answer(owner, "sales", ["recruiter"], { answers: { "hiring.openings": "1" }, facts: { "workforce.arrangement": ["employees", "contractors"] } });
    await build(t, owner);
    const before = (await tasksOf(t, owner.companyId)).filter((row) => row.agent === "sales").map((row) => [row.template, row.attempts, row.finishedAt]);
    expect((await by(owner)).recruiter.stage).toBe("awaiting_input");
    expect((await by(owner)).sales.stage).toBe("ready_for_review");
    await owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: (await setupRow(t, owner.companyId)).revision, step: "context", facts: { "workforce.arrangement": ["employees"] } });
    await soon(t, 40);
    expect((await by(owner)).recruiter.stage).toBe("ready_for_review");
    expect((await tasksOf(t, owner.companyId)).filter((row) => row.agent === "sales").map((row) => [row.template, row.attempts, row.finishedAt])).toEqual(before);
  });
});
