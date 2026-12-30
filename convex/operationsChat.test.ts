/**
 * Phase 5 (docs/chat/configuration-actions.md): messaging rules, business email names and signature, Dispatch's rules and
 * approving company knowledge from Company Chat; and the plan engine's production safeguards: an activity trail, the
 * platform pause switch, closing plans nobody decided on. Test company data only; nobody is contacted.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { PAUSED_WORDS } from "./lib/actions/contract";
import { mockChat } from "./lib/chat/model";
import { toolsFor, toolSpecs } from "./lib/chat/tools";
import { describeEvents } from "./lib/eventWords";
import { IDLE_MS } from "./lib/plans/engine";

let keys = 0;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function setup() {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  await t.run(async (ctx) => ctx.db.patch(owner.companyId, { plan: "operate" }));
  const manager = await addMember(t, owner.as, owner.companyId, "manager-a", "manager");
  return { t, ...owner, manager };
}
type S = Awaited<ReturnType<typeof setup>>;
type As = S["as"];

type ShownStep = { stepId: Id<"chatActionSteps">; tool: string; status: string; summary: string | null; preview: { summary: string; lines: string[] } | null };

async function callTool(s: S, who: As, tool: string, input: Record<string, unknown>) {
  mockChat.script = [{ toolCalls: [{ name: tool, input }] }, { text: "Review it above." }];
  const sent = await who.mutation(api.chat.send, { companyId: s.companyId, text: `Please ${tool}.`, clientKey: `ops-${(keys += 1)}` });
  await settle(s.t);
  const thread = await who.query(api.chat.thread, { companyId: s.companyId, conversationId: sent.conversationId });
  return { conversationId: sent.conversationId, step: (Object.values(thread.steps) as ShownStep[]).filter((row) => row.tool === tool).at(-1)! };
}
/** Decides, and lets the answer go on as it does by itself afterwards. */
async function decide(s: S, who: As, stepId: Id<"chatActionSteps">) {
  const decided = await who.mutation(api.chat.decideStep, { companyId: s.companyId, stepId, approve: true });
  await settle(s.t);
  return decided;
}
const companyRow = (s: S) => s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!);
const eventsOf = (s: S, prefix: string) => s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => row.companyId === s.companyId && row.type.startsWith(prefix)));

async function planFromChat(s: S, steps: unknown[]) {
  mockChat.script = [{ toolCalls: [{ name: "prepare_configuration_plan", input: { goal: "Tune Dispatch", steps } }] }, { text: "Review the plan." }];
  const sent = await s.as.mutation(api.chat.send, { companyId: s.companyId, text: "Tune Dispatch for us.", clientKey: `ops-${(keys += 1)}` });
  await settle(s.t);
  const thread = await s.as.query(api.chat.thread, { companyId: s.companyId, conversationId: sent.conversationId });
  return (thread.messages.flatMap((message) => message.parts).find((row) => row.kind === "plan") as { planId: Id<"configurationPlans"> }).planId;
}
const planView = (s: S, planId: Id<"configurationPlans">) => s.as.query(api.configurationPlans.get, { companyId: s.companyId, planId }).then((plan) => plan!);

describe("operations settings from Company Chat", () => {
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
    delete process.env.SELESTIAL_CHAT_CONFIGURATION;
  });

  it("changes the messaging rules only from the Owner's approved before → after", async () => {
    const s = await setup();
    expect(toolsFor("manager", { plan: "operate" }).map((tool) => tool.name)).not.toContain("set_messaging_rules");
    const before = await s.as.query(api.compliance.profile, { companyId: s.companyId });
    const { step } = await callTool(s, s.as, "set_messaging_rules", { quietHours: { start: "22:00", end: "07:30", appliesToOperational: false }, marketingPerWeek: 1 });
    expect(step.status).toBe("awaiting_approval");
    expect(step.preview!.lines.join("\n")).toMatch(/Quiet hours: .* → 22:00 to 07:30, marketing and recruiting only/);
    expect(step.preview!.lines.join("\n")).toContain(`Marketing messages a week, at most: ${before.messaging.frequency.marketingPerWeek} → 1`);
    expect((await s.as.query(api.compliance.profile, { companyId: s.companyId })).messaging).toEqual(before.messaging);

    await decide(s, s.as, step.stepId);
    const after = await s.as.query(api.compliance.profile, { companyId: s.companyId });
    expect(after.messaging).toMatchObject({ quietHours: { start: "22:00", end: "07:30", appliesToOperational: false }, frequency: { marketingPerWeek: 1 } });
    expect((await eventsOf(s, "compliance.messaging_updated"))[0].data).toMatchObject({ via: "chat" });

    // A bad time is refused with the workspace's own words, before any approval.
    const bad = await callTool(s, s.as, "set_messaging_rules", { quietHours: { start: "25:00", end: "08:00", appliesToOperational: true } });
    expect(bad.step.status).toBe("refused");
    expect(bad.step.summary).toMatch(/times like 21:00/);
    // Asking for what is already set changes nothing.
    const same = await callTool(s, s.as, "set_messaging_rules", { marketingPerWeek: 1 });
    expect(same.step.status).toBe("refused");
  });

  it("changes Dispatch's rules from the exact preview, keeps their history, and never offers crew pay", async () => {
    const s = await setup();
    const spec = toolSpecs("owner", { plan: "operate" }).find((tool) => tool.name === "set_dispatch_rules")!;
    expect(Object.keys((spec.input_schema as { properties: Record<string, unknown> }).properties)).not.toEqual(expect.arrayContaining(["crewPayMode"]));
    expect(JSON.stringify(spec.input_schema)).not.toMatch(/crewPay|leadPremium/);

    // The escalation must stay in order, as in the playbook.
    const wrong = await callTool(s, s.as, "set_dispatch_rules", { contactAfterMinutes: 60, alertAfterMinutes: 30 });
    expect(wrong.step.status).toBe("refused");
    expect(wrong.step.summary).toMatch(/each wait must be at least as long/i);

    const { step } = await callTool(s, s.as, "set_dispatch_rules", { reminderLeadMinutes: 180, offerWindowMinutes: 90 });
    expect(step.status).toBe("awaiting_approval");
    const lines = step.preview!.lines.join("\n");
    expect(lines).toMatch(/How long before the start the reminder goes out: 120 → 180/);
    expect(lines).toMatch(/Minutes a cleaner has to answer an offer: 120 → 90/);
    expect((await companyRow(s)).dispatchPolicy?.reminderLeadMinutes).toBeUndefined();

    await decide(s, s.as, step.stepId);
    const saved = await companyRow(s);
    expect(saved.dispatchPolicy?.reminderLeadMinutes).toBe(180);
    expect(saved.dispatch).toMatchObject({ offerWindowMinutes: 90, travelBufferMinutes: 30, lookAheadDays: 7 });
    expect((await eventsOf(s, "company.dispatch_")).map((row) => row.type).sort()).toEqual(["company.dispatch_policy_changed", "company.dispatch_settings_changed"]);
    const history = await s.t.run((ctx) => ctx.db.query("playbookVersions").collect());
    expect(history.length).toBeGreaterThanOrEqual(1);

    // A Manager is refused.
    const byManager = await callTool(s, s.manager, "set_dispatch_rules", { reminderLeadMinutes: 60 });
    expect(byManager.step.status).toBe("refused");
  });

  it("changes the business email names and signature once email is on, from the before → after", async () => {
    const s = await setup();
    // Without business email turned on, there is nothing to change.
    const kept = await s.t.run(async (ctx) => {
      const rows = (await ctx.db.query("emailSettings").collect()).filter((row) => row.companyId === s.companyId);
      for (const row of rows) await ctx.db.delete(row._id);
      return rows.map((row) => {
        const copy: Record<string, unknown> = { ...row };
        delete copy._id;
        delete copy._creationTime;
        return copy;
      });
    });
    const off = await callTool(s, s.as, "set_email_names_and_signature", { signature: "The Alpha team" });
    expect(off.step.status).toBe("refused");
    expect(off.step.summary).toMatch(/isn't turned on/);

    await s.t.run(async (ctx) => {
      if (kept.length) for (const row of kept) await ctx.db.insert("emailSettings", row as never);
      else await ctx.db.insert("emailSettings", { companyId: s.companyId, enabledAt: NOW, replies: "selestial", senders: { hiring: { kind: "managed" }, team: { kind: "managed" } } } as never);
    });
    const html = await callTool(s, s.as, "set_email_names_and_signature", { signature: "<b>Alpha</b>" });
    expect(html.step.status).toBe("refused");
    expect(html.step.summary).toMatch(/plain text/);

    const { step } = await callTool(s, s.as, "set_email_names_and_signature", { hiringName: "Alpha Careers", signature: "The Alpha Cleaning team" });
    expect(step.status).toBe("awaiting_approval");
    expect(step.preview!.lines.join("\n")).toMatch(/Hiring team name: the default → Alpha Careers/);
    await decide(s, s.as, step.stepId);
    const settings = await s.t.run(async (ctx) => (await ctx.db.query("emailSettings").collect())[0]);
    expect(settings).toMatchObject({ labels: { hiring: "Alpha Careers" }, signature: "The Alpha Cleaning team" });
  });

  it("approves submitted company knowledge from its exact words, refusing templates and readers who may not approve", async () => {
    const s = await setup();
    const office = await addMember(s.t, s.as, s.companyId, "office-a", "office");
    await s.as.mutation(api.knowledgeBase.start, { companyId: s.companyId });
    const ws = await s.as.query(api.knowledgeBase.workspace, { companyId: s.companyId });
    const collectionId = ws.collections.find((c) => c.starter === "services")!.id;
    const { entryId } = await office.mutation(api.knowledgeBase.create, { companyId: s.companyId, collectionId, title: "Fridge cleaning", body: "Inside the fridge is an extra, $25.", submit: true });
    const { entryId: templateId } = await office.mutation(api.knowledgeBase.create, { companyId: s.companyId, collectionId, title: "Pets", body: "Pets are [FILL IN].", submit: true });

    expect(toolsFor("office", { plan: "operate" }).map((tool) => tool.name)).not.toContain("approve_company_knowledge");
    const listed = await callTool(s, s.manager, "list_knowledge_reviews", {});
    expect(listed.step.status).toBe("done");

    const template = await callTool(s, s.manager, "approve_company_knowledge", { entry: templateId });
    expect(template.step.status).toBe("refused");
    expect(template.step.summary).toMatch(/\[FILL IN\]/);

    const { step } = await callTool(s, s.manager, "approve_company_knowledge", { entry: entryId, note: "Checked the price." });
    expect(step.status).toBe("awaiting_approval");
    expect(step.preview!.summary).toBe('Approve "Fridge cleaning" (version 1)');
    expect(step.preview!.lines.join("\n")).toMatch(/Text: Inside the fridge is an extra, \$25\./);
    expect((await s.t.run((ctx) => ctx.db.get(entryId as Id<"knowledgeEntries">)))!.liveVersion).toBeUndefined();
    await decide(s, s.manager, step.stepId);
    const entry = (await s.t.run((ctx) => ctx.db.get(entryId as Id<"knowledgeEntries">)))!;
    expect(entry).toMatchObject({ status: "approved", liveVersion: 1 });
  });
});

describe("configuration plans in production", () => {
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
    delete process.env.SELESTIAL_CHAT_CONFIGURATION;
  });

  it("leaves an activity trail a person can read, as the approver", async () => {
    const s = await setup();
    const planId = await planFromChat(s, [{ key: "dispatch", set_dispatch_rules: { reminderLeadMinutes: 90 } }]);
    await s.as.mutation(api.configurationPlans.approve, { companyId: s.companyId, planId, version: 1, stepKeys: ["dispatch"] });
    await settle(s.t);
    expect((await planView(s, planId)).state).toBe("completed");
    expect((await companyRow(s)).dispatchPolicy?.reminderLeadMinutes).toBe(90);
    const events = await eventsOf(s, "configuration_plan.");
    expect(events.map((row) => row.type)).toEqual(["configuration_plan.prepared", "configuration_plan.approved", "configuration_plan.step_done", "configuration_plan.settled"]);
    const owner = await s.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.companyId === s.companyId && row.role === "owner")!);
    expect(events[2].actor).toEqual({ kind: "member", memberId: owner._id });
    const words = await s.t.run(async (ctx) => describeEvents(ctx, (await ctx.db.get(s.companyId))!, events, Date.now()));
    expect(words.every((row) => row.described)).toBe(true);
    expect(words[1].text).toBe("approved 1 step of a setup plan");
  });

  it("holds every change while Selestial has paused configuration from chat, then carries on", async () => {
    const s = await setup();
    process.env.SELESTIAL_CHAT_CONFIGURATION = "paused";
    const direct = await callTool(s, s.as, "set_dispatch_rules", { reminderLeadMinutes: 60 });
    expect(direct.step.status).toBe("refused");
    expect(direct.step.summary).toBe(PAUSED_WORDS);
    // Reads still answer.
    const listed = await callTool(s, s.as, "list_service_changes", {});
    expect(listed.step.status).toBe("done");
    delete process.env.SELESTIAL_CHAT_CONFIGURATION;

    const planId = await planFromChat(s, [{ key: "dispatch", set_dispatch_rules: { reminderLeadMinutes: 60 } }]);
    await s.as.mutation(api.configurationPlans.approve, { companyId: s.companyId, planId, version: 1, stepKeys: ["dispatch"] });
    process.env.SELESTIAL_CHAT_CONFIGURATION = "paused";
    await settle(s.t);
    let plan = await planView(s, planId);
    expect(plan.steps[0].state).toBe("approved");
    expect(plan.note).toBe(PAUSED_WORDS);
    expect((await companyRow(s)).dispatchPolicy?.reminderLeadMinutes).toBeUndefined();

    delete process.env.SELESTIAL_CHAT_CONFIGURATION;
    vi.advanceTimersByTime(3 * 60_000);
    await s.t.mutation(internal.configurationPlans.sweep, {});
    await settle(s.t);
    plan = await planView(s, planId);
    expect(plan.state).toBe("completed");
    expect((await companyRow(s)).dispatchPolicy?.reminderLeadMinutes).toBe(60);
  });

  it("closes a plan nobody decided on after two weeks, and it can't be approved after", async () => {
    const s = await setup();
    const planId = await planFromChat(s, [{ key: "dispatch", set_dispatch_rules: { reminderLeadMinutes: 75 } }]);
    vi.advanceTimersByTime(IDLE_MS - 60_000);
    await s.t.mutation(internal.configurationPlans.sweep, {});
    expect((await planView(s, planId)).state).toBe("ready_for_review");
    vi.advanceTimersByTime(2 * 60_000);
    await s.t.mutation(internal.configurationPlans.sweep, {});
    const plan = await planView(s, planId);
    expect(plan).toMatchObject({ state: "canceled" });
    expect(plan.note).toMatch(/without a decision/);
    expect(plan.steps[0].state).toBe("canceled");
    await expect(s.as.mutation(api.configurationPlans.approve, { companyId: s.companyId, planId, version: 1, stepKeys: ["dispatch"] })).rejects.toThrow();
    expect((await eventsOf(s, "configuration_plan.expired")).length).toBe(1);
  });
});
