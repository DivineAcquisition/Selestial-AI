/**
 * A company whose month of AI work is used. Everything that doesn't need AI goes on, what needs it says so plainly, no
 * credit is held or sold for it, and nothing is marked done that wasn't.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { company, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { modelReady, whoWorks } from "./agents/runtime/takeover";
import { sweepMayStart } from "./agents/triggers/sweepGate";
import { hasRoom, packsHeld, roomFor } from "./lib/aiBudget/ledger";
import { monthOf, resumesOn } from "./lib/aiBudget/policy";
import { openExecution } from "./lib/billing/executions";
import { careModel } from "./lib/clientCare/model";
import { usageMeter } from "./lib/ai/meter";
import { paidAi } from "./lib/aiBudget/paid";
import { salesModel } from "./lib/sales/model";

let t: T;
let companyId: Id<"companies">;
let as: ReturnType<T["withIdentity"]>;

const use = (micros: number) =>
  t.run(async (ctx) => {
    const now = Date.now();
    const row = await ctx.db.query("aiBudgetPeriods").withIndex("by_owner_month", (q) => q.eq("owner", `company:${companyId}`).eq("month", monthOf(now))).unique();
    if (row) return void (await ctx.db.patch(row._id, { settledMicros: micros, broughtMicros: micros }));
    await ctx.db.insert("aiBudgetPeriods", { owner: `company:${companyId}`, companyId, month: monthOf(now), state: "open", settledMicros: micros, openMicros: 0, unresolvedMicros: 0, adjustmentMicros: 0, broughtMicros: micros, mirroredMicros: 0, refundedMicros: 0, byAgent: {}, byProvider: {}, byDay: {}, calls: 0, stage: 0, openedAt: now, updatedAt: now });
  });

beforeEach(async () => {
  t = start();
  ({ as, companyId } = await company(t, "user_zero", "Zero Room Cleaning"));
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" } as never));
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.SALES_MODEL;
  delete process.env.CARE_MODEL;
});

describe("with the month's AI work used", () => {
  beforeEach(() => use(45_000_000));

  test("no credit is held for work that can't start, and the words say when it can", async () => {
    const opened = await t.run(async (ctx) => openExecution(ctx, { company: (await ctx.db.get(companyId))!, key: "x", agent: "chat", task: "chat_response_standard", units: 1, autonomous: false }));
    expect(opened).toMatchObject({ ok: false, block: "ai_limit" });
    expect(!opened.ok && opened.message).toContain(resumesOn(Date.now()));
    expect(await t.run((ctx) => ctx.db.query("aiExecutions").collect())).toHaveLength(0);
    // Work that uses credits but no AI provider still goes.
    const lookup = await t.run(async (ctx) => openExecution(ctx, { company: (await ctx.db.get(companyId))!, key: "y", agent: "prospector", task: "layout_ad", units: 1, autonomous: false }));
    expect(lookup).not.toMatchObject({ block: "ai_limit" });
  });

  test("automatic work goes back to the workflows that follow rules, and no daily look starts", async () => {
    process.env.AGENT_LLM_PROVIDER = "mock";
    process.env.AGENT_EVENTS_DEFAULT = "on";
    const who = () => t.run(async (ctx) => whoWorks(ctx, (await ctx.db.get(companyId))!, "dispatch"));
    expect(await t.run((ctx) => modelReady(ctx))).toBe(true);
    expect(await who()).toBe("workflow");
    expect(await t.run((ctx) => sweepMayStart(ctx, companyId, "sales", Date.now(), {}))).toBe(false);
    delete process.env.AGENT_LLM_PROVIDER;
  });

  test("a customer's message is still read, by the company's rules, and nothing is sent to a provider", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    process.env.SALES_MODEL = "claude";
    process.env.CARE_MODEL = "claude";
    vi.stubGlobal("fetch", async () => {
      throw new Error("nothing should be sent");
    });
    const meter = usageMeter(paidAi({ runMutation: (ref: Parameters<T["mutation"]>[0], args: Record<string, unknown>) => t.mutation(ref, args) } as never, { payer: { companyId }, agent: "sales", what: "x", waitMs: 0 }));
    const sales = await salesModel(undefined, meter).read({ text: "How much for a 3 bedroom?", requirements: [], quoteOut: false } as never);
    expect(sales.reader).toBe("rules");
    const care = await careModel(undefined, meter).read({ text: "I need to reschedule my cleaning on Friday", now: Date.now(), timezone: "America/Chicago" });
    expect(care.reader).toBe("rules");
    expect(meter.calls).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("aiSpendAttempts").collect())).toEqual([]);
  });

  test("credits aren't sold, by hand or by themselves, and nobody is told that credits would help", async () => {
    const held = await t.run((ctx) => packsHeld(ctx, companyId, Date.now()));
    expect(held).toMatch(/aren't for sale until .*Nothing was charged, and credits you already have are kept\./);
    const room = await t.run((ctx) => roomFor(ctx, companyId, Date.now()));
    expect(room).toMatchObject({ state: "used" });
    expect(JSON.stringify([held, room])).not.toMatch(/\$|micros|budget|provider/i);
    expect(billing).toBeTruthy();
  });

  test("records, visits and settings go on as before", async () => {
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Jordan Lee", kind: "home", phone: "5125550101" } as never);
    expect(customerId).toBeTruthy();
    expect(await as.query(api.overview.today, { companyId, asOf: Date.now() })).toBeTruthy();
    expect(await as.query(api.companies.mine, {})).toHaveLength(1);
  });

  test("the company sees no amounts, and only staff admins can read them", async () => {
    await expect(as.query(api.aiBudget.overview, {})).rejects.toThrow();
    await expect(as.query(api.aiBudget.company, { companyId })).rejects.toThrow();
    await expect(as.mutation(api.aiBudget.setLimit, { scope: `company:${companyId}`, limitMicros: 1, note: "let me in" })).rejects.toThrow();
    await expect(as.mutation(api.aiBudget.stop, { scope: "all", reason: "let me in" })).rejects.toThrow();
  });
});

describe("before it is used", () => {
  test("past 85% no more credits are sold, and work a person asks for still starts", async () => {
    await use(39_000_000);
    expect(await t.run((ctx) => hasRoom(ctx, companyId, Date.now()))).toEqual({ ok: true });
    expect(await t.run((ctx) => roomFor(ctx, companyId, Date.now()))).toMatchObject({ state: "low" });
    expect(await t.run((ctx) => packsHeld(ctx, companyId, Date.now()))).toContain("used most of its AI work");
  });
  test("with plenty left nothing is said and packs are sold as before", async () => {
    await use(10_000_000);
    expect(await t.run((ctx) => roomFor(ctx, companyId, Date.now()))).toMatchObject({ state: "open", words: null });
    expect(await t.run((ctx) => packsHeld(ctx, companyId, Date.now()))).toBeNull();
  });
  test("an emergency stop pauses AI and nothing else, for everyone or one company", async () => {
    await t.run((ctx) => ctx.db.insert("aiBudgetStops", { scope: "all", reason: "test", startedBy: "system", at: Date.now() }));
    expect(await t.run((ctx) => hasRoom(ctx, companyId, Date.now()))).toEqual({ ok: false, reason: "stopped" });
    expect(await as.query(api.companies.mine, {})).toHaveLength(1);
  });
});

test("the runtime's turn stops at the ceiling without marking the model as down for everyone", async () => {
  await use(45_000_000);
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  process.env.AGENT_EVENTS_DEFAULT = "on";
  vi.stubGlobal("fetch", async () => {
    throw new Error("nothing should be sent");
  });
  const runId = await t.run((ctx) =>
    ctx.db.insert("agentRuns", { companyId, agent: "sales", trigger: { kind: "event", name: "lead.received" }, entityKey: "x:1", dedupKey: "x:1", goal: "Reply", status: "queued", transcript: JSON.stringify([{ role: "user", text: "Reply" }]), steps: 0, turns: 0, inputTokens: 0, outputTokens: 0, costMicros: 0, limits: { maxSteps: 4, maxCostMicros: 100_000, timeoutMs: 60_000 }, chargeOpenedAt: Date.now(), createdAt: Date.now(), dueAt: Date.now(), heartbeatAt: Date.now() } as never),
  );
  await t.action(internal.agents.runtime.loop.run, { runId });
  const run = await t.run((ctx) => ctx.db.get(runId));
  expect(run).toMatchObject({ status: "stopped" });
  expect(run!.error).toMatch(/AI work|credits/i);
  expect(await t.run((ctx) => modelReady(ctx))).toBe(true);
});
