/**
 * @vitest-environment edge-runtime
 *
 * Phase 3 (docs/workflows/07-chat-authoring.md): Selestial Workflows from chat, through the real chat paths. An owner's
 * request becomes a scoped draft edit over the current version, checked, saved and tested like one made on the
 * Workflows screen; a second edit keeps the first; a draft saved by someone else in between is never overwritten;
 * nothing goes live from chat. Plus the brief's questions: which workflows can contact a customer, and why Sales
 * skipped a customer's follow-up. Fictional companies and people only; nobody is contacted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, person, staffWith, start, type T, workflowsOffByDefault } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockAgentLLM, resetMockAgentLLM } from "./agents/runtime/providers/mock";
import { outsideAreaWords } from "./lib/areas";
import { RECRUITER_ONLY_WORDS } from "./lib/builders";
import { mockChat } from "./lib/chat/model";
import { toolsFor } from "./lib/chat/tools";
import { atLocalMinute, startOfDate } from "./lib/time";
import { quoteRuleFor } from "./lib/sales/quoteRule";
import type { QuoteFollowUpSettings } from "./lib/workflows/quoteWords";

let keys = 0;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
type As = ReturnType<T["withIdentity"]>;
type Step = { id: Id<"chatActionSteps">; status: string; summary: string; data: Record<string, unknown> };

/** One Company Chat message whose answer calls one tool, and that tool's step as it was recorded. */
async function callTool(t: T, companyId: Id<"companies">, who: As, tool: string, input: Record<string, unknown>, finish: (t: T) => Promise<unknown> = settle): Promise<Step> {
  mockChat.script = [{ toolCalls: [{ name: tool, input }] }, { text: "Done." }];
  await who.mutation(api.chat.send, { companyId, text: `Please ${tool}.`, clientKey: `wf-${(keys += 1)}` });
  await finish(t);
  const step = (await t.run((ctx) => ctx.db.query("chatActionSteps").collect())).filter((row) => row.companyId === companyId && row.tool === tool).at(-1);
  if (!step) throw new Error(`No ${tool} step; tools offered: ${mockChat.seen.at(-1)?.tools.join(", ")}`);
  return { id: step._id, status: step.status, summary: step.summary ?? "", data: JSON.parse(step.result ?? "{}") as Record<string, unknown> };
}

async function setup(plan: "operate" | "recruiter" = "operate") {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  // Whatever a new company schedules for itself runs first, so the plan set here is the one the chats see.
  await settle(t);
  if (plan === "recruiter") {
    // Billing's sync sets the plan from the customer record, so a Recruiter-only company is one billing knows as such.
    billing.seed(owner.companyId, { plan: "recruiter" });
    await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  }
  await t.run((ctx) => ctx.db.patch(owner.companyId, { plan }));
  const manager = await addMember(t, owner.as, owner.companyId, "manager-a", "manager");
  const call = (who: As, tool: string, input: Record<string, unknown>) => callTool(t, owner.companyId, who, tool, input);
  return { t, ...owner, manager, call };
}

/** "For residential quotes, follow up the next business day, then once more after three days." */
const RESIDENTIAL = { kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }, { wait: 3, unit: "days" }] };

describe("Workflows from chat", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.CHAT_MODEL = "mock";
    mockChat.script = [];
    mockChat.seen = [];
    mockChat.onRespond = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.CHAT_MODEL;
  });

  it("drafts the owner's quote rule as a scoped edit, keeps it through a second edit, and never overwrites someone else's draft", async () => {
    const s = await setup();
    const view = () => s.as.query(api.workflowsSales.quoteFollowUp, { companyId: s.companyId });

    // Read first: nothing is drafted yet, and the stops the owner asked for are always on.
    const read = await s.call(s.as, "read_workflow", { workflow: "quote_follow_up" });
    expect(read.status).toBe("done");
    expect(read.data).toMatchObject({ workflow: "quote_follow_up", title: "Follow up a sent quote", draftVersion: 0 });
    expect(read.data.alwaysStops).toEqual(expect.arrayContaining(["The customer replies, accepts, books or declines"]));

    // "For residential quotes, follow up the next business day, then once more after three days. Stop when they reply or book."
    const first = await s.call(s.as, "draft_quote_follow_up", { revision: 0, ...RESIDENTIAL });
    expect(first.status, first.summary).toBe("done");
    expect(first.summary).toBe("Saved draft version 1 of “Follow up a sent quote”; its Test run passed");
    expect(first.data.thisEdit).toEqual(["Which quotes: Every quote → Homes", "Reminders: 24 hours later, then 72 hours later, then 144 hours later → The next business day, then 3 days later"]);
    expect(String(first.data.next)).toMatch(/until the Owner publishes it/);
    // Before review: the steps it changes (the ones the map marks), who they reach, hand-offs, costs and who approves.
    const review = first.data.review as Record<string, string[] | string>;
    expect((review.changedSteps as string[]).map((line) => line.split(":")[0])).toEqual(["quote", "playbook", "wait", "remind", "you"]);
    expect(review.changedSteps).toContain("remind: Sales, under “Send follow-up messages”");
    expect(review.recipients).toMatch(/^Texts or emails a customer who was sent a quote/);
    expect(review.handoffs).toEqual(["None of the changed steps hands work to another agent."]);
    expect(review.costs).toEqual(["quote: a text message each time, from the company's messaging", "playbook: a text message each time, from the company's messaging", "remind: a text message each time, from the company's messaging"]);
    expect(review.authority).toMatch(/^Publishing: only the Owner, in the Workflows section, after a passing Test run of exactly this draft\. Once live/);
    let screen = await view();
    expect(screen.draft).toMatchObject({ version: 1, origin: "chat", settings: RESIDENTIAL });
    expect(screen.lastRun).toMatchObject({ passed: true, matchesDraft: true });
    expect(screen.live.revision).toBe(0);

    // A second request changes only what it names: the first edit (homes only) stays.
    const second = await s.call(s.as, "draft_quote_follow_up", { revision: 1, steps: [{ wait: 1, unit: "business_days" }, { wait: 5, unit: "days" }] });
    expect(second.status, second.summary).toBe("done");
    expect(second.data.thisEdit).toEqual(["Reminders: The next business day, then 3 days later → The next business day, then 5 days later"]);
    expect(second.data.changesFromLive).toEqual(expect.arrayContaining(["Which quotes: Every quote → Homes"]));
    screen = await view();
    expect(screen.draft).toMatchObject({ version: 2, settings: { kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }, { wait: 5, unit: "days" }] } });

    // A request made on an older read, or with no read at all, changes nothing.
    const late = await s.call(s.as, "draft_quote_follow_up", { revision: 1, kinds: ["residential", "commercial"] });
    expect(late.status).toBe("refused");
    expect(late.summary).toMatch(/saved this draft since it was read \(it is now version 2\)/);
    expect((await s.call(s.as, "draft_quote_follow_up", { kinds: ["commercial"] })).summary).toMatch(/Read the workflow first/);

    // A Manager saves on the screen in between: the owner's chat request on the version before is refused, naming them.
    const theirs = await s.manager.mutation(api.workflowsSales.saveDraft, { companyId: s.companyId, settings: { kinds: ["residential", "short_term_rental"], steps: [{ wait: 2, unit: "days" }] }, expectedVersion: 2 });
    expect(theirs.version).toBe(3);
    const clash = await s.call(s.as, "draft_quote_follow_up", { revision: 2, steps: [{ wait: 1, unit: "days" }] });
    expect(clash.status).toBe("refused");
    expect(clash.summary).toMatch(/^manager-a saved this draft since it was read/);
    expect((await view()).draft).toMatchObject({ version: 3, origin: "edit", settings: { kinds: ["residential", "short_term_rental"] } });

    // The workflow's own checks apply, in its own words; asking for what the draft already says saves nothing.
    const bad = await s.call(s.as, "draft_quote_follow_up", { revision: 3, steps: [{ wait: 20, unit: "business_days" }] });
    expect(bad.status).toBe("refused");
    expect(bad.summary).toBe("Reminder 1: wait a whole number of business days from 1 to 10.");
    expect((await s.call(s.as, "draft_quote_follow_up", { revision: 3, kinds: ["residential", "short_term_rental"], test: false })).summary).toMatch(/already reads/);

    // Drafting never changes what is live. The builder's other controls are tools too, each approved from its preview.
    const names = toolsFor("owner", { plan: "operate" }).map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["read_workflow", "draft_quote_follow_up", "draft_callout_cover", "draft_application_reminders", "explain_sales_follow_up", "publish_quote_follow_up", "pause_quote_follow_up", "resume_quote_follow_up", "delete_quote_follow_up"]));
    expect((await view()).live).toMatchObject({ revision: 0, settings: { kinds: ["residential", "commercial", "short_term_rental"] } });
    // Office reads workflows but doesn't draft them.
    const office = toolsFor("office", { plan: "operate" }).map((tool) => tool.name);
    expect(office).toContain("read_workflow");
    expect(office).not.toContain("draft_quote_follow_up");
  });

  it("drafts application reminders from the owner's words and says what the rest of the request needs", async () => {
    workflowsOffByDefault();
    const s = await setup();
    // "Email the application link right away. Remind applicants once after 24 hours only if they haven't finished. Let me decide who advances."
    const drafted = await s.call(s.as, "draft_application_reminders", { revision: 0, hours: [24] });
    expect(drafted.status, drafted.summary).toBe("done");
    expect(drafted.summary).toBe("Saved draft version 1 of “Remind applicants to finish”; its Test run passed");
    expect(drafted.data.settings).toEqual(["Reminders: 1 day after the link", "Reminder wording: Standard wording"]);
    // "Right away" is a permission, not a workflow setting: the answer says where the Owner sets it.
    expect(drafted.data.goodToKnow).toEqual(expect.arrayContaining(["Application links are prepared for you to send: automatic links are off (What Recruiter sends › Send application links). Reminders start once the link has gone."]));
    const read = await s.call(s.as, "read_workflow", { workflow: "application_reminders" });
    expect(read.data.alwaysStops).toEqual(expect.arrayContaining(["The applicant finishes the form: a person decides who advances"]));
    expect(read.data.readiness).toEqual(expect.arrayContaining([expect.stringMatching(/^Workflows aren't switched on/), "The last Test run of this exact draft passed.", "Only the Owner publishes: in the Workflows section, or by approving the exact change in chat."]));

    // A Manager without Recruiting access neither reads nor drafts it, as on the screen.
    const managerId = await s.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.companyId === s.companyId && row.role === "manager")!._id);
    await s.as.mutation(api.members.setAreas, { companyId: s.companyId, memberId: managerId, areas: ["operations"] });
    const outside = await s.call(s.manager, "draft_application_reminders", { revision: 1, hours: [48] });
    expect(outside.status).toBe("refused");
    expect(outside.summary).toBe(outsideAreaWords("recruiting"));
    const overview = await s.call(s.manager, "read_workflow", {});
    expect((overview.data.workflows as { workflow: string; unavailable?: string }[]).find((row) => row.workflow === "application_reminders")).toMatchObject({ unavailable: outsideAreaWords("recruiting") });
  });

  it("shows All workflows to Owners and Managers, only for the agents the plan includes", async () => {
    workflowsOffByDefault();
    const full = await setup();
    const office = await addMember(full.t, full.as, full.companyId, "office-a", "office");
    expect((await full.manager.query(api.workflowsActivity.overview, { companyId: full.companyId })).workflows.map((row) => row.name)).toEqual(["callout_cover", "quote_follow_up", "application_reminders", "complaint_handling", "return_offers"]);
    await expect(office.query(api.workflowsActivity.overview, { companyId: full.companyId })).rejects.toThrow();
    // Nothing published yet: no work runs under a revision, and each agent follows its Playbook.
    const view = await full.as.query(api.workflowsActivity.overview, { companyId: full.companyId });
    expect(view.workflows.every((row) => row.liveRevision === 0 && row.running.length === 0 && row.inFlight.count === 0)).toBe(true);
    expect(view.enabled).toBe(false);

    const recruiterOnly = await setup("recruiter");
    const only = await recruiterOnly.as.query(api.workflowsActivity.overview, { companyId: recruiterOnly.companyId });
    expect(only.workflows.map((row) => row.name)).toEqual(["application_reminders"]);
    expect(only.playbookOnly).toEqual([]);
  });

  it("answers which workflows can contact a customer", async () => {
    const s = await setup();
    // "Show me which workflows can contact a customer after a complaint. Hold win-back messages while a complaint is open."
    const overview = await s.call(s.as, "read_workflow", {});
    const rows = overview.data.workflows as { workflow: string; messages: string[]; reaches: string }[];
    expect(rows.map((row) => [row.workflow, row.messages])).toEqual([
      ["callout_cover", ["cleaners"]],
      ["quote_follow_up", ["customers"]],
      ["application_reminders", ["applicants"]],
      ["complaint_handling", ["customers"]],
      ["return_offers", ["customers"]],
    ]);
    expect(rows[3].reaches).toMatch(/holds any return offer until the complaint is resolved/);
    expect(rows[1].reaches).toMatch(/a complaint included, stops the next reminder/);
    expect(rows[0].reaches).toMatch(/never messages the customer itself/);
    expect(String(overview.data.notWorkflowsYet)).toMatch(/^Quality, Marketing and Prospector have no built-in workflow.*makes itself can include them/);
    // "Hold win-back messages while a complaint is open": already Retention's rule, held again at sending
    // (retentionAgent.test.ts, "holds a return offer waiting for approval when a concern opens before it goes").
    expect(String(overview.data.winBackAndComplaints)).toMatch(/already waits while a complaint is open.*nothing to change or publish/);

    // A change that hands work to another agent says so before review: the Care update is Care's step.
    const care = await s.call(s.as, "draft_callout_cover", { revision: 0, careUpdate: true });
    expect(care.status, care.summary).toBe("done");
    expect((care.data.review as { handoffs: string[] }).handoffs).toEqual([expect.stringMatching(/^care: handed to Care\. One Care task with the draft for a person to review/)]);
    expect((care.data.review as { costs: string[] }).costs).toEqual(["None of the changed steps costs anything."]);

  });

  it("keeps the Recruiter-only plan to Recruiter's workflow, from Recruiter's own chat", async () => {
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
    try {
      const s = await setup("recruiter");
      mockAgentLLM.script = [{ toolCalls: [{ name: "read_workflow", input: {} }] }, { toolCalls: [{ name: "draft_application_reminders", input: { revision: 0, hours: [24, 72] } }] }, { text: "Drafted." }];
      const { threadId } = await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Remind applicants after a day, then after three." });
      await settle(s.t);
      const run = (await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).find((row) => row.trigger.ref?.id === threadId)!;
      const steps = (await s.t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", run._id)).collect())).filter((step) => step.kind === "tool");
      expect(steps.map((step) => [step.tool, step.decision])).toEqual([
        ["read_workflow", "read"],
        ["draft_application_reminders", "executed"],
      ]);
      const overview = steps[0].output ?? "";
      expect(overview).toContain(`"workflow":"callout_cover","title":"Cover a cleaner callout","agent":"Dispatch","unavailable":${JSON.stringify(RECRUITER_ONLY_WORDS)}`);
      expect(overview).toContain(`"workflow":"quote_follow_up","title":"Follow up a sent quote","agent":"Sales","unavailable":${JSON.stringify(RECRUITER_ONLY_WORDS)}`);
      const draft = (await s.as.query(api.workflowsRecruiter.applicationReminders, { companyId: s.companyId })).draft;
      expect(draft).toMatchObject({ version: 1, origin: "chat", settings: { hours: [24, 72] } });
      // Sales' and Dispatch's drafts aren't Recruiter's tools.
      expect(steps.map((step) => step.tool)).not.toContain("draft_quote_follow_up");
    } finally {
      delete process.env.AGENT_LLM_PROVIDER;
    }
  });

  it("puts a draft edit in a plan the owner reviews before and after, and the approved step saves only the draft", async () => {
    const s = await setup();
    mockChat.script = [{ toolCalls: [{ name: "prepare_configuration_plan", input: { goal: "Tighten callout cover", steps: [{ key: "cover", draft_callout_cover: { maxAttempts: 3, careUpdate: true } }] } }] }, { text: "Review the plan." }];
    const sent = await s.as.mutation(api.chat.send, { companyId: s.companyId, text: "Ask three cleaners, then tell me, and have Care draft the customer's update.", clientKey: `wf-${(keys += 1)}` });
    await settle(s.t);
    const thread = await s.as.query(api.chat.thread, { companyId: s.companyId, conversationId: sent.conversationId });
    const planId = (thread.messages.flatMap((message) => message.parts).find((row) => row.kind === "plan") as { planId: Id<"configurationPlans"> }).planId;
    const plan = (await s.as.query(api.configurationPlans.get, { companyId: s.companyId, planId }))!;
    expect(plan.steps[0].preview).toMatchObject({ summary: "Change the “Cover a cleaner callout” draft" });
    expect(JSON.stringify(plan.steps[0].preview)).toContain("Cleaners asked before you're alerted: Everyone eligible → 3 cleaners");
    expect(await s.as.query(api.workflows.callout, { companyId: s.companyId }).then((row) => row.draft)).toBeNull();

    await s.as.mutation(api.configurationPlans.approve, { companyId: s.companyId, planId, version: 1, stepKeys: ["cover"] });
    await settle(s.t);
    expect((await s.as.query(api.configurationPlans.get, { companyId: s.companyId, planId }))!.state).toBe("completed");
    const callout = await s.as.query(api.workflows.callout, { companyId: s.companyId });
    expect(callout.draft).toMatchObject({ version: 1, origin: "chat", settings: { maxAttempts: 3, careUpdate: true } });
    expect(callout.live.revision).toBe(0);
  });
});

describe("Workflows from an agent's chat, and why a follow-up didn't go", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
    process.env.CHAT_MODEL = "mock";
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
    mockChat.script = [];
  });
  afterEach(() => {
    undo();
    delete process.env.CHAT_MODEL;
    delete process.env.AGENT_LLM_PROVIDER;
  });

  const TZ = "America/Chicago";
  const local = (date: string, hour: number, minute = 0) => atLocalMinute(startOfDate(date, TZ), hour * 60 + minute, TZ);

  async function salesCompany() {
    const s = await agentSetup({ autonomous: true });
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "operate" }));
    return s;
  }

  it("drafts from Sales' own chat under the Owner's level for it, and Off stops it", async () => {
    const s = await salesCompany();
    const chat = async (script: typeof mockAgentLLM.script) => {
      mockAgentLLM.script = script;
      const { threadId } = await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "sales", text: "Follow up on home quotes the next business day." });
      await settle(s.t);
      const run = (await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).filter((row) => row.trigger.ref?.id === threadId).at(-1)!;
      return (await s.t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", run._id)).collect())).filter((step) => step.kind === "tool");
    };
    const steps = await chat([{ toolCalls: [{ name: "read_workflow", input: { workflow: "quote_follow_up" } }] }, { toolCalls: [{ name: "draft_quote_follow_up", input: { revision: 0, kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }] } }] }, { text: "Saved as a draft." }]);
    expect(steps.map((step) => [step.tool, step.decision])).toEqual([
      ["read_workflow", "read"],
      ["draft_quote_follow_up", "executed"],
    ]);
    const draft = (await s.as.query(api.workflowsSales.quoteFollowUp, { companyId: s.companyId })).draft;
    expect(draft).toMatchObject({ version: 1, origin: "chat", settings: { kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }] } });

    // The Owner switches off Sales' setup work from chat: the next request is refused and the draft stays.
    await s.as.mutation(api.permissions.set, { companyId: s.companyId, action: "sales.configure", level: "off" });
    const after = await chat([{ toolCalls: [{ name: "draft_quote_follow_up", input: { revision: 1, kinds: ["commercial"] } }] }, { text: "I couldn't." }]);
    expect(after[0].decision).not.toBe("executed");
    expect((await s.as.query(api.workflowsSales.quoteFollowUp, { companyId: s.companyId })).draft).toMatchObject({ version: 1, settings: { kinds: ["residential"] } });
  });

  it("runs the builder for the owner: publish, pause, hold, stop, resume and delete, each carried out only from its approved preview", async () => {
    workflowsOffByDefault();
    const s = await setup();
    const view = () => s.as.query(api.workflowsSales.quoteFollowUp, { companyId: s.companyId });
    const company = () => s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!);
    const approve = async (step: Step) => {
      expect(step.status, step.summary).toBe("awaiting_approval");
      await s.as.mutation(api.chat.decideStep, { companyId: s.companyId, stepId: step.id, approve: true });
      await settle(s.t);
      return (await s.t.run((ctx) => ctx.db.get(step.id)))!;
    };
    await s.call(s.as, "draft_quote_follow_up", { revision: 0, ...RESIDENTIAL });

    // Before the rollout switch, publishing is refused with the reason; nothing waits for approval.
    const early = await s.call(s.as, "publish_quote_follow_up", { draftVersion: 1 });
    expect(early.status).toBe("refused");
    expect(early.summary).toMatch(/^Workflows aren't switched on/);
    const staff = person("staff-ada");
    await staffWith(s.t, staff, []);
    await s.t.withIdentity(staff).mutation(api.workflows.setEnabled, { companyId: s.companyId, enabled: true });

    // Publish: the preview lists the change and waits; only the approval applies it.
    const publish = await s.call(s.as, "publish_quote_follow_up", { draftVersion: 1 });
    expect((await view()).live.revision).toBe(0);
    expect((await approve(publish)).status).toBe("done");
    expect((await view()).live).toMatchObject({ revision: 1, settings: { kinds: ["residential"] } });
    expect(quoteRuleFor(await company(), "residential")).toMatchObject({ revision: 1 });

    // A Manager may pause (it only hands new work back to the Playbook); a stale revision is refused.
    expect((await s.call(s.manager, "pause_quote_follow_up", { revision: 2 })).summary).toMatch(/^Revision 1 is published now/);
    const pause = await s.call(s.manager, "pause_quote_follow_up", { revision: 1 });
    await s.manager.mutation(api.chat.decideStep, { companyId: s.companyId, stepId: pause.id, approve: true });
    await settle(s.t);
    expect((await view()).paused).toMatchObject({ revision: 1, by: "manager-a" });
    expect(quoteRuleFor(await company(), "residential")).toBeNull();
    expect((await s.call(s.as, "read_workflow", { workflow: "quote_follow_up" })).data.paused).toMatch(/^Paused: the work it had started finishes on its revision\. New work follows the agent's Playbook/);
    // Resuming and deleting are the Owner's.
    expect((await s.call(s.manager, "resume_quote_follow_up", { revision: 1 })).status).toBe("refused");
    expect((await approve(await s.call(s.as, "resume_quote_follow_up", { revision: 1 }))).status).toBe("done");
    expect((await view()).paused).toBeNull();
    expect(quoteRuleFor(await company(), "residential")).toMatchObject({ revision: 1 });

    // Hold and Stop, by a Manager: the preview says what happens to work already started, and nothing changes before it is approved.
    const approveAs = async (step: { id: string }) => {
      await s.manager.mutation(api.chat.decideStep, { companyId: s.companyId, stepId: step.id as typeof pause.id, approve: true });
      await settle(s.t);
    };
    const hold = await s.call(s.manager, "hold_quote_follow_up", { revision: 1 });
    const card = await s.t.run((ctx) => ctx.db.get(hold.id as typeof pause.id));
    expect(JSON.stringify(card)).toMatch(/Work already started waits where it is/);
    expect((await view()).paused).toBeNull();
    await approveAs(hold);
    expect((await view()).paused).toMatchObject({ held: true, stopped: null });
    expect((await s.call(s.as, "delete_quote_follow_up", { revision: 1 })).summary).toMatch(/on hold\. Resume it/);
    await approveAs(await s.call(s.manager, "stop_quote_follow_up", { revision: 1 }));
    expect((await view()).paused).toMatchObject({ held: false, stopped: { ended: 0 } });
    expect((await approve(await s.call(s.as, "resume_quote_follow_up", { revision: 1 }))).status).toBe("done");
    expect((await view()).paused).toBeNull();

    // Delete: back to the Playbook, the history kept; a restored revision publishes again as revision 2.
    expect((await approve(await s.call(s.as, "delete_quote_follow_up", { revision: 1 }))).status).toBe("done");
    let screen = await view();
    expect(screen.live.revision).toBe(0);
    expect(screen.revisions.map((row) => row.revision)).toEqual([1]);
    expect((await company()).quoteRule).toBeUndefined();
    const types = (await s.t.run((ctx) => ctx.db.query("events").collect())).map((row) => row.type).filter((type) => type.startsWith("workflow."));
    expect(types).toEqual(expect.arrayContaining(["workflow.published", "workflow.paused", "workflow.held", "workflow.stopped", "workflow.resumed", "workflow.deleted"]));
    const { version } = await s.as.mutation(api.workflowsSales.restoreRevision, { companyId: s.companyId, revision: 1, expectedVersion: null });
    await s.as.mutation(api.workflowsSales.testRun, { companyId: s.companyId, draftVersion: version });
    await s.as.mutation(api.workflowsSales.publish, { companyId: s.companyId, draftVersion: version });
    screen = await view();
    expect(screen.live.revision).toBe(2);
  });

  it("stops a one-setting test from chat only from its approved preview, and never starts or promotes one", async () => {
    const s = await setup();
    const view = () => s.as.query(api.workflowsSales.quoteFollowUp, { companyId: s.companyId });
    const staff = person("staff-ada");
    await staffWith(s.t, staff, []);
    await s.t.withIdentity(staff).mutation(api.workflows.setEnabled, { companyId: s.companyId, enabled: true });
    // Revision 1 is live; the draft changes one setting, and the Owner starts its test on the Workflows screen.
    const first = await s.as.mutation(api.workflowsSales.saveDraft, { companyId: s.companyId, settings: { ...(await view()).live.settings, ...RESIDENTIAL } as never, expectedVersion: null });
    await s.as.mutation(api.workflowsSales.testRun, { companyId: s.companyId, draftVersion: first.version });
    await s.as.mutation(api.workflowsSales.publish, { companyId: s.companyId, draftVersion: first.version });
    const live = (await view()).live.settings;
    const change = await s.as.mutation(api.workflowsSales.saveDraft, { companyId: s.companyId, settings: { ...live, steps: [{ wait: 2, unit: "business_days" }, { wait: 3, unit: "days" }] } as never, expectedVersion: null });
    await s.as.mutation(api.workflowsSales.testRun, { companyId: s.companyId, draftVersion: change.version });
    const { testId } = await s.as.mutation(api.workflowsTests.start, { companyId: s.companyId, workflow: "quote_follow_up", draftVersion: change.version, expectedRevision: 1 });

    // Reading the workflow names the running test and that stopping is the only test control here.
    const read = await s.call(s.manager, "read_workflow", { workflow: "quote_follow_up" });
    expect(read.data.oneSettingTest).toMatchObject({ testId, revision: 1 });
    expect(mockChat.seen.at(-1)?.tools).toEqual(expect.arrayContaining(["stop_test_quote_follow_up"]));
    expect(mockChat.seen.at(-1)?.tools.some((name) => /^(start|promote)_test/.test(name))).toBe(false);

    // A test id that isn't the running one is refused; the right one waits for approval and changes nothing until then.
    expect((await s.call(s.manager, "stop_test_quote_follow_up", { testId: "not-the-test" })).status).toBe("refused");
    const stop = await s.call(s.manager, "stop_test_quote_follow_up", { testId });
    expect(stop.status).toBe("awaiting_approval");
    expect((await s.t.run((ctx) => ctx.db.get(testId)))!.status).toBe("running");
    await s.manager.mutation(api.chat.decideStep, { companyId: s.companyId, stepId: stop.id, approve: true });
    await settle(s.t);
    expect((await s.t.run((ctx) => ctx.db.get(stop.id)))!.status).toBe("done");
    const ended = (await s.t.run((ctx) => ctx.db.get(testId)))!;
    expect(ended).toMatchObject({ status: "ended", endReason: "stopped" });
    expect(ended.promotedAt).toBeUndefined();
    // New work follows what is live again, and nothing was published or drafted by stopping.
    expect((await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!)).workflowTests).toBeUndefined();
    const after = await view();
    expect(after.live.revision).toBe(1);
    expect(after.draft?.version).toBe(change.version);
    expect((await s.call(s.manager, "stop_test_quote_follow_up", { testId })).summary).toMatch(/^No one-setting test is running/);
  });

  it("explains why Sales didn't send a customer's reminder, from the records, with the rule and a link", async () => {
    const s = await salesCompany();
    const staff = person("staff-ada");
    await staffWith(s.t, staff, []);
    await s.t.withIdentity(staff).mutation(api.workflows.setEnabled, { companyId: s.companyId, enabled: true });
    const settings: QuoteFollowUpSettings = { kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }, { wait: 3, unit: "days" }] };
    const { version } = await s.as.mutation(api.workflowsSales.saveDraft, { companyId: s.companyId, settings, expectedVersion: null });
    await s.as.mutation(api.workflowsSales.testRun, { companyId: s.companyId, draftVersion: version });
    await s.as.mutation(api.workflowsSales.publish, { companyId: s.companyId, draftVersion: version });

    // Friday 4 PM: a quote goes to a fictional customer. Saturday she replies. Monday's reminder is checked and doesn't go.
    vi.setSystemTime(local("2027-03-05", 16));
    await s.text(PROSPECT.phone, "House cleaning please, 3 bed 2 bath, 78701", "evt-quote");
    await flush(s.t);
    const [pending] = (await s.followUps()).filter((row) => row.status === "scheduled");
    await s.t.run(async (ctx) => ctx.db.patch(pending.customerId, { name: "Dana Whitfield" }));
    vi.setSystemTime(local("2027-03-06", 10, 12));
    await s.text(PROSPECT.phone, "Does that include inside the fridge?", "evt-reply");
    await flush(s.t);
    vi.setSystemTime(local("2027-03-08", 9) + 1000);
    await s.t.mutation(internal.salesFollowUps.due, { followUpId: pending._id });
    await flush(s.t);
    const row = (await s.followUps()).find((one) => one._id === pending._id)!;
    expect(["stopped", "skipped", "cancelled"]).toContain(row.status);

    // "Why did Sales skip Dana's follow-up?"
    // Only what is due now runs: Sales' later wake-ups stay where they are.
    const why = await callTool(s.t, s.companyId, s.as, "explain_sales_follow_up", { customer: "Dana" }, flush);
    expect(why.status, why.summary).toBe("done");
    expect(why.data.customer).toBe("Dana Whitfield");
    const decisions = why.data.decisions as { what: string; status: string; reason: string | null; rule: string; link: { href: string } }[];
    const quoteReminder = decisions.find((one) => one.what.startsWith("quote reminder, 1 of 2"))!;
    expect(quoteReminder).toMatchObject({ rule: "“Follow up a sent quote”, published revision 1", reason: row.stopReason ?? null, link: { href: `/app/agents/sales/pipeline?open=${row.opportunityId}` } });
    expect(quoteReminder.status).not.toBe("Sent");

    // Nobody by that name: no evidence, said plainly.
    const nobody = await callTool(s.t, s.companyId, s.as, "explain_sales_follow_up", { customer: "Priya" }, flush);
    expect(nobody.data).toMatchObject({ evidence: "none" });
    expect(String(nobody.data.words)).toMatch(/no decision to explain/);
  });
});
