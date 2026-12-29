/**
 * @vitest-environment edge-runtime
 *
 * What a person approved is what happens. Work an agent asks about, and work a company's own workflow asks about, is
 * read again when somebody decides: a visit that moved, a quote that was changed or a client who wrote again since means
 * the person decides on what is true now. Everything here goes through the real functions with stand-in senders.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { careSetup, WEDNESDAY_10 } from "../tests/careHarness";
import { dispatchTestEnv, flush, setup as dispatchSetup } from "../tests/dispatchHarness";
import { addMember, company, dispatchJob, HOUR, JOB_END, JOB_START, start } from "../tests/harness";
import { indeedApplication, recruiterTestEnv, setup as recruiterSetup, zipApplication } from "../tests/recruiterHarness";
import { agentSetup, agentTestEnv, homeSpec, PROSPECT, republish } from "../tests/salesHarness";
import { studio } from "../tests/workflowHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { mockAgentLLM, resetMockAgentLLM } from "./agents/runtime/providers/mock";
import { enqueueAgentRun } from "./agents/runtime/runs";
import { load, SALES } from "./lib/sales/agentOpportunity";
import { raiseSignal } from "./lib/retention/signals";
import { priceOpportunity, saveAgentQuote } from "./lib/sales/agentQuotes";
import { templateOf } from "./lib/workflows/custom/templates";
import type { Definition } from "./lib/workflows/custom/types";

const DAY = 24 * HOUR;

describe("an approval of Dispatch's own offer", { timeout: 30_000 }, () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.AGENT_EVENTS_DEFAULT = "on";
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
  });
  afterEach(() => {
    undo();
    delete process.env.AGENT_LLM_PROVIDER;
  });

  async function proposed() {
    const s = await dispatchSetup(["Lena"]);
    await s.allow("dispatch.request_acceptance", "propose");
    const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
    mockAgentLLM.script = [{ toolCalls: [{ name: "offer_visit", input: { jobId, cleanerId: s.cleaners.Lena } }] }, { text: "Asked." }];
    await flush(s.t);
    const [approval] = await s.as.query(api.approvals.list, { companyId: s.companyId });
    expect(approval.proposal?.kind).toBe("agent_runtime");
    const approve = async () => {
      const out = await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" });
      await flush(s.t);
      return out.carriedOut;
    };
    return { ...s, jobId, approval, approve, offers: async () => (await s.job(jobId)).assignments };
  }

  it("offers the visit as it was shown", async () => {
    const s = await proposed();
    expect(await s.approve()).toMatchObject({ ok: true });
    expect(await s.offers()).toHaveLength(1);
  });

  it("doesn't offer a visit that was moved to another day since", async () => {
    const s = await proposed();
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: s.jobId, startsAt: JOB_START + 7 * DAY, endsAt: JOB_END + 7 * DAY });
    const carried = await s.approve();
    expect(carried).toMatchObject({ ok: false });
    expect(await s.offers()).toHaveLength(0);
  });

  it("doesn't offer it at pay that changed since", async () => {
    const s = await proposed();
    const job = await s.t.run(async (ctx) => (await ctx.db.get(s.jobId))!);
    await s.as.mutation(api.jobs.edit, { companyId: s.companyId, jobId: s.jobId, expectedStartsAt: job.startsAt, priceCents: 40_000 });
    const carried = await s.approve();
    expect(carried).toMatchObject({ ok: false });
    expect(await s.offers()).toHaveLength(0);
  });
});

/** A run of one agent on one record, as an event starts it, with what its model does scripted. */
async function agentRun(s: { t: Awaited<ReturnType<typeof careSetup>>["t"]; companyId: Id<"companies"> }, agent: "customer-care" | "sales" | "retention" | "recruiter", entityKey: string, script: typeof mockAgentLLM.script) {
  mockAgentLLM.script = script;
  await s.t.run(async (ctx) => {
    if (!(await ctx.db.query("agentRuntimeSettings").collect()).some((row) => row.agent === agent)) await ctx.db.insert("agentRuntimeSettings", { companyId: s.companyId, agent, enabled: true, updatedAt: Date.now() });
  });
  const queued = await s.t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId: s.companyId, agent, trigger: { kind: "event", name: "test" }, entityKey, dedupKey: `${entityKey}:${Date.now()}`, goal: "Take the next step." }));
  await flush(s.t);
  await flush(s.t);
  return queued!.runId;
}

describe("an approval of what Care or Sales wrote", { timeout: 30_000 }, () => {
  let undo = () => {};
  beforeEach(() => {
    undo = agentTestEnv();
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
  });
  afterEach(() => {
    undo();
    delete process.env.AGENT_LLM_PROVIDER;
  });

  const approve = async (s: { t: Awaited<ReturnType<typeof careSetup>>["t"]; as: Awaited<ReturnType<typeof careSetup>>["as"]; companyId: Id<"companies"> }) => {
    const rows = (await s.as.query(api.approvals.list, { companyId: s.companyId })).filter((row) => row.proposal?.kind === "agent_runtime");
    expect(rows).toHaveLength(1);
    const out = await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: rows[0]._id, decision: "approved" });
    await flush(s.t);
    return { shown: rows[0], carried: out.carriedOut };
  };

  it("moves the visit the client asked to move", async () => {
    const s = await careSetup();
    const jobId = await s.visit(WEDNESDAY_10);
    await s.text("Hi, can someone call me about something odd?");
    const [request] = await s.requests();
    await s.allow("care.reschedule_visit", "propose");
    await agentRun(s, "customer-care", `careRequests:${request._id}`, [{ toolCalls: [{ name: "reschedule_visit", input: { requestId: request._id, jobId, startsAt: WEDNESDAY_10 + DAY, endsAt: WEDNESDAY_10 + DAY + 2 * HOUR } }] }, { text: "Asked." }]);
    const { shown, carried } = await approve(s);
    expect(shown.summary).toBe("Move the visit on Wed, Mar 3, 10:00 AM to Thu, Mar 4, 10:00 AM");
    expect(carried, carried?.detail).toMatchObject({ ok: true });
    expect((await s.job(jobId)).startsAt).toBe(WEDNESDAY_10 + DAY);
  });

  it("moves a visit by itself only inside the change notice, and leaves the rest to a person", async () => {
    const s = await careSetup();
    const jobId = await s.visit(WEDNESDAY_10);
    await s.text("Hi, can someone call me about something odd?");
    const [request] = await s.requests();
    await s.allow("care.reschedule_visit", "execute");
    const to = (startsAt: number) => ({ toolCalls: [{ name: "reschedule_visit", input: { requestId: request._id, jobId, startsAt, endsAt: startsAt + 2 * HOUR } }] });
    const last = () => s.t.run(async (ctx) => {
      const step = (await ctx.db.query("agentRunSteps").collect()).filter((row) => row.tool === "reschedule_visit").at(-1)!;
      return { decision: step.decision, why: step.why ?? null };
    });
    // Nine in the evening is outside the hours the team works, and the visit is less than 72 hours away.
    await agentRun(s, "customer-care", `careRequests:${request._id}`, [to(WEDNESDAY_10 + DAY + 11 * HOUR), { text: "No." }]);
    expect((await last()).decision).toBe("refused");
    await s.policy(72);
    await agentRun(s, "customer-care", `careRequests:${request._id}`, [to(WEDNESDAY_10 + DAY), { text: "No." }]);
    expect(await last()).toMatchObject({ decision: "refused", why: expect.stringContaining("Less than 72 hours") });
    expect((await s.job(jobId)).startsAt).toBe(WEDNESDAY_10);
    await s.policy(24);
    await agentRun(s, "customer-care", `careRequests:${request._id}`, [to(WEDNESDAY_10 + DAY), { text: "Moved." }]);
    expect(await last()).toMatchObject({ decision: "executed" });
    expect((await s.job(jobId)).startsAt).toBe(WEDNESDAY_10 + DAY);
  });

  it("asks a person about a move when no change notice is set, even where Care may act by itself", async () => {
    const s = await careSetup();
    const jobId = await s.visit(WEDNESDAY_10);
    await s.text("Hi, can someone call me about something odd?");
    const [request] = await s.requests();
    await s.allow("care.reschedule_visit", "execute");
    await agentRun(s, "customer-care", `careRequests:${request._id}`, [{ toolCalls: [{ name: "reschedule_visit", input: { requestId: request._id, jobId, startsAt: WEDNESDAY_10 + DAY, endsAt: WEDNESDAY_10 + DAY + 2 * HOUR } }] }, { text: "Asked." }]);
    expect((await s.job(jobId)).startsAt).toBe(WEDNESDAY_10);
    const { shown, carried } = await approve(s);
    expect(shown.reason).toContain("No change notice is set");
    expect(carried, carried?.detail).toMatchObject({ ok: true });
  });

  it("doesn't tell the client a time the visit no longer has", async () => {
    const s = await careSetup();
    const jobId = await s.visit(WEDNESDAY_10);
    await s.text("Hi, can someone call me about something odd?");
    const [request] = await s.requests();
    await s.allow("care.answer_question", "propose");
    await agentRun(s, "customer-care", `careRequests:${request._id}`, [{ toolCalls: [{ name: "answer_client", input: { requestId: request._id, body: "Your visit is on Wednesday at 10:00 AM." } }] }, { text: "Asked." }]);
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId, startsAt: WEDNESDAY_10 + DAY, endsAt: WEDNESDAY_10 + DAY + 2 * HOUR });
    const { carried } = await approve(s);
    expect(s.replies().join()).not.toContain("Wednesday at 10:00");
    expect(carried).toMatchObject({ ok: false });
  });

  it("doesn't send an answer written before the client wrote again", async () => {
    const s = await careSetup();
    await s.visit(WEDNESDAY_10);
    await s.text("Hi, can someone call me about something odd?");
    const [request] = await s.requests();
    await s.allow("care.answer_question", "propose");
    await agentRun(s, "customer-care", `careRequests:${request._id}`, [{ toolCalls: [{ name: "answer_client", input: { requestId: request._id, body: "Your visit is on Wednesday at 10:00 AM." } }] }, { text: "Asked." }]);
    await s.text("Never mind, all sorted. Please don't call.");
    const { carried } = await approve(s);
    expect(carried).toMatchObject({ ok: false });
    expect(s.replies().join()).not.toContain("Wednesday at 10:00");
  });

  /** An inquiry with a saved quote, and Sales asking to send it. */
  async function quoteAsked() {
    const s = await agentSetup();
    await s.reviewed();
    await s.text(PROSPECT.phone, "Hi, how much for a house cleaning? 3 bedrooms and 2 bathrooms, 78701.");
    await flush(s.t);
    const [row] = await s.opportunities();
    await agentRun(s, "sales", `salesOpportunities:${row._id}`, [{ toolCalls: [{ name: "prepare_quote", input: { opportunityId: row._id } }] }, { toolCalls: [{ name: "send_quote", input: { opportunityId: row._id, body: "Hi, it's the assistant for Alpha Cleaning. Here is your quote: {link} Reply STOP to opt out." } }] }, { text: "Asked." }]);
    return { ...s, row: (await s.opportunities())[0] };
  }

  it("sends the quote that was shown", async () => {
    const s = await quoteAsked();
    const { shown, carried } = await approve(s);
    expect(shown.summary).toContain("$185.00");
    expect(carried, carried?.detail).toMatchObject({ ok: true });
    expect(s.textsTo(PROSPECT.phone).filter((body) => body.includes("Here is your quote"))).toHaveLength(1);
  });

  it("doesn't send a quote whose price changed since", async () => {
    const s = await quoteAsked();
    // The Owner raises the service's price, and Sales prices the quote again before anyone decides on the first.
    await republish(s.as, s.companyId, s.serviceKey, homeSpec({ pricing: { ...homeSpec().pricing, baseCents: 22000 } as never }));
    await s.t.run(async (ctx) => {
      const company = (await ctx.db.get(s.companyId))!;
      const opportunity = await load(ctx as never, s.row._id);
      const priced = await priceOpportunity(ctx as never, company, opportunity);
      if (priced.kind !== "priced") throw new Error(priced.kind);
      await saveAgentQuote(ctx as never, company, opportunity, priced, SALES);
    });
    const { shown, carried } = await approve(s);
    expect(shown.summary).toContain("$185.00");
    expect(carried).toMatchObject({ ok: false });
    expect(s.textsTo(PROSPECT.phone).filter((body) => body.includes("Here is your quote"))).toHaveLength(0);
  });
});

describe("clearing out applicants with the Owner's approval", { timeout: 30_000 }, () => {
  let undo = () => {};
  beforeEach(() => {
    undo = recruiterTestEnv();
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
  });
  afterEach(() => {
    undo();
    delete process.env.AGENT_LLM_PROVIDER;
  });

  it("closes and erases only the applicants the Owner approved, never one who applied while it waited", async () => {
    const s = await recruiterSetup();
    await s.receive(indeedApplication());
    const [first] = await s.t.run(async (ctx) => ctx.db.query("applications").collect());
    await agentRun(s, "recruiter", "recruiter:clear", [{ toolCalls: [{ name: "close_applications", input: { stages: ["received", "contact_needed", "invitation_awaiting_approval"], reason: "other", eraseDetails: true } }] }, { text: "Asked." }]);
    const approval = (await s.approvals()).find((row) => row.action === "recruiter.close_applications")!;
    expect(approval.summary).toContain("Close 1 application");
    // Somebody else applies before the Owner looks.
    await s.receive(zipApplication());
    const before = await s.t.run(async (ctx) => Promise.all((await ctx.db.query("applications").collect()).map(async (row) => [row._id, row.stage, (await ctx.db.get(row.applicantId))?.name ?? null] as const)));
    expect(before).toHaveLength(2);
    await s.decide(approval._id);
    for (let i = 0; i < 5; i += 1) await flush(s.t);
    const after = await s.t.run(async (ctx) => Promise.all((await ctx.db.query("applications").collect()).map(async (row) => [row._id === first._id ? "first" : "late", row.stage, (await ctx.db.get(row.applicantId))?.name ?? null] as const)));
    expect(after.find((row) => row[0] === "first")?.[1]).toBe("closed");
    const late = after.find((row) => row[0] === "late")!;
    expect(late[1]).not.toBe("closed");
    expect(late[2]).toBe("Jordan Kim");
  });
});

describe("a message a company's own workflow prepared about a visit", { timeout: 30_000 }, () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  const MINUTE = 60_000;
  const until = async (t: Awaited<ReturnType<typeof careSetup>>["t"], at: number) => {
    while (Date.now() < at) {
      vi.advanceTimersByTime(Math.min(HOUR, at - Date.now()));
      await flush(t);
    }
    await flush(t);
  };

  /** The day-before reminder, waiting for a person's approval. */
  async function reminderAsked() {
    const s = await careSetup();
    const w = studio(s);
    await w.enable();
    await s.allow("care.send_update", "propose");
    const template = templateOf("remind_visit");
    if (template?.status !== "ready") throw new Error("no template");
    await w.live("Remind a customer of a visit", template.definition as Definition);
    const jobId = await s.visit(WEDNESDAY_10);
    await until(s.t, WEDNESDAY_10 - 16 * HOUR);
    const pending = async () => (await s.as.query(api.approvals.list, { companyId: s.companyId })).filter((row) => row.proposal?.kind === "workflow_step");
    const approve = async () => {
      const [row] = await pending();
      const out = await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: row._id, decision: "approved" });
      return out.carriedOut;
    };
    const told = () => s.replies().filter((body) => body.includes("Still good for"));
    const move = () => s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId, startsAt: WEDNESDAY_10 + DAY, endsAt: WEDNESDAY_10 + DAY + 2 * HOUR });
    return { ...s, w, jobId, pending, approve, told, move };
  }

  it("goes with the time that was approved", async () => {
    const s = await reminderAsked();
    expect((await s.pending())[0].authorizes).toContain("Wed, Mar 3, arriving at 10:00 AM");
    expect(await s.approve()).toMatchObject({ ok: true });
    await until(s.t, WEDNESDAY_10 - HOUR);
    expect(s.told()).toEqual([expect.stringContaining("Wed, Mar 3, arriving at 10:00 AM")]);
  });

  it("is prepared and asked again when the visit moved before it was approved", async () => {
    const s = await reminderAsked();
    await s.move();
    const carried = await s.approve();
    expect(carried).toMatchObject({ ok: false });
    await flush(s.t);
    expect(s.told()).toEqual([]);
    const [again] = await s.pending();
    expect(again.authorizes).toContain("Thu, Mar 4, arriving at 10:00 AM");
  });

  it("doesn't go with the old time when the visit moved after it was approved and before it went", async () => {
    const s = await reminderAsked();
    // Approved in the evening: it waits for the workflow's own hours.
    await until(s.t, WEDNESDAY_10 - 12 * HOUR);
    expect(await s.approve()).toMatchObject({ ok: true });
    await flush(s.t);
    expect(s.told()).toEqual([]);
    await s.move();
    await until(s.t, WEDNESDAY_10 + 2 * MINUTE);
    expect(s.told().join()).not.toContain("Wed, Mar 3");
  });
});

describe("a client a company's own workflow has worked with many times", { timeout: 30_000 }, () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("isn't checked in with twice at once, however many times it has been worked before", async () => {
    const s = await careSetup();
    const w = studio(s);
    await w.enable();
    await s.allow("retention.request_feedback");
    const template = templateOf("reengage");
    if (template?.status !== "ready") throw new Error("no template");
    const again = { ...template.definition, settings: { ...template.definition.settings, again: true, stopWhen: [] } } as Definition;
    const workflowId = await w.live("Check in with quiet clients", again);
    vi.setSystemTime(WEDNESDAY_10);
    const signal = async (key: string) => {
      await s.t.run((ctx) => raiseSignal(ctx as never, { companyId: s.companyId, kind: "plan_missing_visit", key, basis: "fact", customerId: s.place.customerId, segment: "residential_recurring", what: "Their weekly plan has no visit booked.", source: { table: "customers", id: s.place.customerId, label: "Dana" }, occurredAt: Date.now(), suggestedAction: "Check in." }));
      await flush(s.t);
    };
    await signal("test:first");
    const [first] = await w.runs();
    expect(first.status).toBe("active");
    // A year of finished check-ins came before the one under way.
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(first.id as Id<"customWorkflowRuns">))!;
      await ctx.db.delete(_id);
      for (let i = 0; i < 60; i += 1) await ctx.db.insert("customWorkflowRuns", { ...row, key: `old:${i}`, status: "completed", nextAt: undefined, pending: undefined, endedAt: Date.now() });
      await ctx.db.insert("customWorkflowRuns", row);
      expect(_creationTime).toBeGreaterThan(0);
    });
    await signal("test:second");
    const open = await s.t.run(async (ctx) => (await ctx.db.query("customWorkflowRuns").collect()).filter((row) => row.workflowId === workflowId && row.status === "active"));
    expect(open).toHaveLength(1);
  });
});

describe("work passed on from somebody's own chat with an agent", { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.AGENT_LLM_PROVIDER;
  });

  async function chat(script: typeof mockAgentLLM.script) {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
    const manager = await addMember(t, owner, companyId, "manager-b", "manager");
    mockAgentLLM.script = script;
    const { threadId } = await owner.mutation(api.agentChat.send, { companyId, agent: "sales", text: "Can the crew do eight Tuesdays for the Reyes office?" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const said = async () => (await owner.query(api.agentChat.thread, { companyId, threadId }))!.messages.map((row) => `${row.role}: ${row.text}`);
    return { t, owner, manager, companyId, threadId, said };
  }

  it("brings the other agent's answer back to the person who asked, and to nobody else", async () => {
    const s = await chat([
      { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", task: "Are eight Tuesdays at 6 PM covered for the Reyes office?" } }] },
      { text: "I asked Dispatch." },
      { text: "Six are covered. June 9 and June 16 have nobody free at 6 PM." },
    ]);
    expect(await s.said()).toEqual(["user: Can the crew do eight Tuesdays for the Reyes office?", "agent: Dispatch: Six are covered. June 9 and June 16 have nobody free at 6 PM."]);
    const words = "June 9";
    const seen = JSON.stringify([await s.manager.query(api.agentRuntime.runs, { companyId: s.companyId }), await s.manager.query(api.activity.feed, { companyId: s.companyId })]);
    expect(seen).not.toContain(words);
    expect(JSON.stringify(await s.owner.query(api.agentRuntime.runs, { companyId: s.companyId }))).toContain(words);
  });

  it("says in the same chat when the other agent couldn't do it", async () => {
    const s = await chat([{ toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", task: "Are eight Tuesdays covered?" } }] }, { text: "I asked Dispatch." }, { error: "The provider is down." }]);
    expect((await s.said()).at(-1)).toMatch(/^agent: Dispatch couldn't finish: /);
  });

  it("answers a follow-up in the chat it came from, not in the Updates every manager reads", async () => {
    const s = await chat([{ toolCalls: [{ name: "follow_up_later", input: { hours: 2, note: "See whether to let Lena go." } }] }, { text: "I'll look again in two hours." }, { toolCalls: [{ name: "remember", input: { scope: "entity", kind: "fact", text: "Asked about Lena." } }] }, { text: "Lena was late twice more. It's your call." }]);
    expect((await s.said()).at(-1)).toBe("agent: Lena was late twice more. It's your call.");
    const feeds = await s.t.run(async (ctx) => (await ctx.db.query("agentThreads").collect()).filter((row) => row.kind === "feed"));
    expect(feeds.map((row) => row.preview ?? "").join()).not.toContain("Lena");
    const seen = JSON.stringify([await s.manager.query(api.agentRuntime.runs, { companyId: s.companyId }), await s.manager.query(api.activity.feed, { companyId: s.companyId })]);
    expect(seen).not.toContain("Lena");
  });
});
