/**
 * Nothing in Company Chat is a dead end, and nothing of how it works inside is shown (lib/chat/start.ts, lib/chat/plain.ts).
 * The model is the scripted mock, so what is checked is everything around it.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, dispatchPlace, JOB_END, JOB_START, NOW, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockChat } from "./lib/chat/model";
import { LIMITS, MAX_CARRIED } from "./lib/chat/start";

let keys = 0;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function setup() {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  const { as, companyId } = owner;
  const send = async (text: string, conversationId?: string) => (await as.mutation(api.chat.send, { companyId, text, clientKey: `carry-${(keys += 1)}`, conversationId })).conversationId as string;
  const view = (conversationId: string) => as.query(api.chat.thread, { companyId, conversationId });
  const stepsOf = async (conversationId: string) => Object.values((await view(conversationId)).steps) as { stepId: Id<"chatActionSteps">; tool: string; title: string; status: string; summary: string | null }[];
  const words = async (conversationId: string) => (await view(conversationId)).messages.map((message) => (message.role === "user" ? `me: ${message.text}` : message.parts.map((part) => (part.kind === "text" || part.kind === "notice" ? part.text : part.kind === "step" ? "[step]" : "")).join("")));
  const visit = async () => {
    const place = await dispatchPlace(as, companyId);
    const rosa = await dispatchCleaner(as, companyId, "Rosa");
    await as.mutation(api.permissions.set, { companyId, action: "dispatch.request_acceptance", level: "off" });
    const jobId = await as.mutation(api.jobs.create, { companyId, ...place, serviceType: "standard", scope: "standard", startsAt: JOB_START, endsAt: JOB_END, priceCents: 16000 });
    return { jobId, rosa, allow: () => as.mutation(api.permissions.set, { companyId, action: "dispatch.request_acceptance", level: "propose" }) };
  };
  /** What each answer was charged, oldest first. */
  const charged = () => t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).filter((row) => row.state === "completed").map((row) => row.charged));
  return { t, as, companyId, send, view, stepsOf, words, visit, charged };
}

const TASK = { name: "create_task", input: { agent: "retention", title: "Call the Parks", nextAction: "Call", due: "2027-03-04", completionCondition: "Called" } };
const read = { name: "company_profile", input: {} };

describe("Company Chat carries on", () => {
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

  it("goes on with the rest once they approve, knowing what was done, as an answer with its own credit", async () => {
    const s = await setup();
    const { jobId, rosa, allow } = await s.visit();
    await allow();
    mockChat.script = [{ toolCalls: [{ name: "request_dispatch_offer", input: { jobId, cleanerId: rosa } }] }, { toolCalls: [TASK] }, { text: "Offered to Rosa, and the call to the Parks is on your list." }];
    const id = await s.send("Offer the visit to Rosa, then remind me to call the Parks.");
    await settle(s.t);
    await s.as.mutation(api.chat.decideStep, { companyId: s.companyId, stepId: (await s.stepsOf(id))[0].stepId, approve: true });
    await settle(s.t);
    expect((await s.stepsOf(id)).map((step) => [step.tool, step.status])).toEqual([["request_dispatch_offer", "proposed"], ["create_task", "done"]]);
    expect((await s.words(id)).at(-1)).toContain("Offered to Rosa");
    // It was told what they decided and what came back, not asked to guess, and the earlier steps are in the words they saw.
    const told = JSON.stringify(mockChat.seen[1].messages);
    expect(told).toContain("go on with what they asked for");
    expect(told).toContain("waiting in Approvals");
    expect(told).not.toMatch(/\[Action/);
    expect(await s.charged()).toEqual([1, 1]);
  });

  it("does nothing more without the credits for it, says so, keeps what was approved, and goes on from there when tried again", async () => {
    const s = await setup();
    const { jobId, rosa, allow } = await s.visit();
    await allow();
    mockChat.script = [{ toolCalls: [{ name: "request_dispatch_offer", input: { jobId, cleanerId: rosa } }] }, { toolCalls: [TASK] }, { text: "All done." }];
    const id = await s.send("Offer the visit to Rosa, then remind me to call the Parks.");
    await settle(s.t);
    const budget = (chat: number | null) => s.as.mutation(api.billing.setSpendingControls, { companyId: s.companyId, maxPerExecution: null, approvalThreshold: null, autonomousMonthly: null, agentBudgets: chat === null ? {} : { chat }, lowBalance: null, alertPercents: [], autoTopUp: { enabled: false } });
    // The Owner's budget for Chat is used up by the first answer.
    await budget(1);
    await s.as.mutation(api.chat.decideStep, { companyId: s.companyId, stepId: (await s.stepsOf(id))[0].stepId, approve: true });
    await settle(s.t);
    expect((await s.stepsOf(id)).map((step) => step.status)).toEqual(["proposed"]);
    expect((await s.words(id)).at(-1)).toMatch(/What was done so far is kept/);
    expect(mockChat.seen).toHaveLength(1);
    expect(await s.charged()).toEqual([1]);
    await budget(null);
    await s.send("continue", id);
    await settle(s.t);
    expect((await s.stepsOf(id)).map((step) => step.status)).toEqual(["proposed", "done"]);
    expect(await s.charged()).toEqual([1, 1]);
  });

  it("charges nothing for a follow-on that failed, and trying again goes on from the same place", async () => {
    const s = await setup();
    const { jobId, rosa, allow } = await s.visit();
    await allow();
    mockChat.script = [{ toolCalls: [{ name: "request_dispatch_offer", input: { jobId, cleanerId: rosa } }] }, { error: "The provider is down." }, { text: "Offered to Rosa." }];
    const id = await s.send("Offer the visit to Rosa.");
    await settle(s.t);
    await s.as.mutation(api.chat.decideStep, { companyId: s.companyId, stepId: (await s.stepsOf(id))[0].stepId, approve: true });
    await settle(s.t);
    expect((await s.view(id)).run).toMatchObject({ status: "failed", canRetry: true });
    expect(await s.charged()).toEqual([1]);
    await s.as.mutation(api.chat.retry, { companyId: s.companyId, conversationId: id });
    await settle(s.t);
    expect(JSON.stringify(mockChat.seen.at(-1)!.messages)).toContain("go on with what they asked for");
    expect(await s.charged()).toEqual([1, 1]);
  });

  it("stays as it is when they decline", async () => {
    const s = await setup();
    const { jobId, rosa, allow } = await s.visit();
    await allow();
    mockChat.script = [{ toolCalls: [{ name: "request_dispatch_offer", input: { jobId, cleanerId: rosa } }] }];
    const id = await s.send("Offer the visit to Rosa.");
    await settle(s.t);
    await s.as.mutation(api.chat.decideStep, { companyId: s.companyId, stepId: (await s.stepsOf(id))[0].stepId, approve: false });
    await settle(s.t);
    expect(mockChat.seen).toHaveLength(1);
    expect((await s.view(id)).conversation.state).toBe("completed");
  });

  it("puts up a new preview when what they approved had changed", async () => {
    const s = await setup();
    const { jobId, rosa, allow } = await s.visit();
    await allow();
    const offer = { toolCalls: [{ name: "request_dispatch_offer", input: { jobId, cleanerId: rosa } }] };
    mockChat.script = [offer, offer];
    const id = await s.send("Offer the visit to Rosa.");
    await settle(s.t);
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId, startsAt: JOB_START + 3_600_000, endsAt: JOB_END + 3_600_000 });
    const decided = await s.as.mutation(api.chat.decideStep, { companyId: s.companyId, stepId: (await s.stepsOf(id))[0].stepId, approve: true });
    expect(decided).toMatchObject({ status: "expired", summary: expect.stringContaining("new preview is on its way") });
    await settle(s.t);
    expect((await s.stepsOf(id)).map((step) => step.status)).toEqual(["expired", "awaiting_approval"]);
    expect((await s.view(id)).conversation.state).toBe("awaiting_approval");
  });

  it("does a step that was refused once what stopped it is cleared, in the same answer", async () => {
    const s = await setup();
    const { jobId, rosa, allow } = await s.visit();
    const offer = { toolCalls: [{ name: "request_dispatch_offer", input: { jobId, cleanerId: rosa } }] };
    mockChat.script = [offer, offer];
    mockChat.onRespond = async () => {
      if (mockChat.seen.length === 2) await allow();
    };
    const id = await s.send("Offer the visit to Rosa.");
    await settle(s.t);
    expect((await s.stepsOf(id)).map((step) => step.status)).toEqual(["refused", "awaiting_approval"]);
  });

  it("goes on by itself past the most one run may do, a fixed number of times, then asks", async () => {
    const s = await setup();
    mockChat.script = Array.from({ length: LIMITS.maxSteps * (MAX_CARRIED + 2) }, () => ({ toolCalls: [read] }));
    const id = await s.send("Go through everything.");
    await settle(s.t);
    expect(mockChat.seen).toHaveLength(LIMITS.maxSteps * (MAX_CARRIED + 1));
    expect((await s.words(id)).at(-1)).toContain("Send “continue” and I'll go on from here.");
    expect(await s.charged()).toEqual(Array.from({ length: MAX_CARRIED + 1 }, () => 1));
  });

  it("finishes an answer that was cut off at its length limit, and never carries out half an action", async () => {
    const s = await setup();
    mockChat.script = [{ text: "The first half, ", stop: "max_tokens" }, { text: "and the second.", toolCalls: [TASK], stop: "max_tokens" }, { toolCalls: [TASK] }, { text: " Done." }];
    const id = await s.send("Write it all out and add the task.");
    await settle(s.t);
    expect((await s.words(id)).at(-1)).toBe("The first half, and the second.[step] Done.");
    expect(await s.stepsOf(id)).toHaveLength(1);
    expect((await s.view(id)).run?.status).toBe("completed");
  });

  it("keeps what they write while it is working, and answers it next", async () => {
    const s = await setup();
    let id = "";
    mockChat.script = [{ text: "Four services." }, { text: "And two extras." }];
    mockChat.onRespond = async () => {
      if (mockChat.seen.length === 1) await s.send("And extras?", id);
    };
    id = await s.send("How many services do we have?");
    await settle(s.t);
    expect(await s.words(id)).toEqual(["me: How many services do we have?", "Four services.", "me: And extras?", "And two extras."]);
    expect((await s.view(id)).conversation.state).toBe("completed");
  });

  it("shows no tool or field name, id, JSON or code, in the reply or its steps", async () => {
    const s = await setup();
    const inner = "k57abcdefghijklmnopqrstuvwx1234";
    mockChat.script = [{ toolCalls: [{ name: "list_services", input: {} }] }, { text: `[Step here: Read the service catalog: done.]\nI ran \`list_services\` (id: ${inner}).\n\n\`\`\`json\n{"serviceId":"${inner}","pricingModel":"flat_rate"}\n\`\`\`\nThat's all.` }];
    const id = await s.send("What do we sell?");
    await settle(s.t);
    const view = await s.view(id);
    expect(Object.values(view.steps)).toMatchObject([{ title: "Read the service catalog" }]);
    expect((await s.words(id)).at(-1)).toBe("[step]I ran list services.\n\n- Pricing model: flat rate\nThat's all.");
    expect(mockChat.seen[0].system).toContain("What the person never sees");
  });
});
