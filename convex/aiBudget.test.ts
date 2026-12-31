/**
 * The monthly AI ceiling in the backend (docs/economics/11-ai-ceiling.md): the ledger, the handle adapters use, and what
 * happens when a provider, a network or a worker fails part way. After every step the ledger is added up again from its
 * sends and must agree with itself. Real contention between workers is tests/ceiling/contention.mjs, on a real backend.
 */
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { TEST_PRICES } from "../tests/setupBilling";
import { company, start, type T } from "../tests/harness";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { claudeClient } from "./lib/ai/claude";
import { reviewPhotos } from "./lib/ai/anthropic";
import { embed, generateImage } from "./lib/ai/openai";
import { startVideo } from "./lib/ai/google";
import { REGISTRY, resolve } from "./lib/ai/registry";
import { recordUsage } from "./lib/ai/usage";
import { BudgetDenied, budgetDenial, paidAi, type PaidWork } from "./lib/aiBudget/paid";
import { exposureOf, monthOf, type DenyReason } from "./lib/aiBudget/policy";
import { setUnitTariffForTests } from "./lib/aiBudget/tariffs";
import { grokConfig } from "./lib/research/grok";
import { searchAndWrite, searchModel } from "./lib/services/webResearch";
import { settleTask } from "./lib/aiBudget/ledger";
import { clipCost } from "./lib/aiBudget/settle";
import { usageMeter } from "./lib/ai/meter";

const MINUTE = 60_000;
type Company = Awaited<ReturnType<typeof company>>;

/** Every amount in the ledger again from its sends: what is settled, open and unresolved must be exactly what the rows say. */
async function audit(t: T) {
  await t.run(async (ctx) => {
    const attempts = await ctx.db.query("aiSpendAttempts").collect();
    for (const period of await ctx.db.query("aiBudgetPeriods").collect()) {
      const mine = attempts.filter((row) => row.owner === period.owner && row.months.includes(period.month));
      const sum = (pick: (row: (typeof mine)[number]) => number) => mine.reduce((total, row) => total + pick(row), 0);
      expect(period.openMicros).toBe(sum((row) => (row.state === "reserved" || row.state === "dispatched" ? row.heldMicros : 0)));
      expect(period.unresolvedMicros).toBe(sum((row) => (row.state === "unresolved" ? row.heldMicros : 0)));
      expect(period.settledMicros - period.broughtMicros).toBe(sum((row) => row.settledMicros ?? 0));
      expect(Object.values(period.byProvider).reduce((a, b) => a + b, 0)).toBe(period.settledMicros);
      expect(Object.values(period.byAgent).reduce((a, b) => a + b, 0)).toBe(period.settledMicros);
      expect(Object.values(period.byDay).reduce((a, b) => a + b, 0)).toBe(period.settledMicros);
      for (const micros of [period.openMicros, period.unresolvedMicros, period.settledMicros, period.adjustmentMicros]) expect(Number.isSafeInteger(micros) && micros >= 0).toBe(true);
    }
  });
}
const period = (t: T, companyId: Id<"companies">, month = monthOf(Date.now())) => t.run((ctx) => ctx.db.query("aiBudgetPeriods").withIndex("by_owner_month", (q) => q.eq("owner", `company:${companyId}`).eq("month", month)).unique());
const attempts = (t: T) => t.run((ctx) => ctx.db.query("aiSpendAttempts").collect());
const incidents = (t: T) => t.run((ctx) => ctx.db.query("aiBudgetIncidents").collect());

let serial = 0;
async function reserve(t: T, companyId: Id<"companies">, boundMicros: number, over: Partial<{ key: string; task: string; once: boolean; claim: boolean; work: "customer" | "discretionary"; agent: string; model: string; leaseMs: number }> = {}) {
  serial += 1;
  const args = { payer: { companyId }, key: `k${serial}`, task: `t${serial}`, claim: true, agent: "chat", what: "test.work", work: "customer" as const, provider: "anthropic", model: "claude-sonnet-5-5", fingerprint: "", tariff: "test", boundMicros, leaseMs: MINUTE, ...over };
  let answer = await t.mutation(internal.aiBudget.reserve, args);
  while (!answer.ok && answer.detail === "counting") {
    await t.mutation(internal.aiBudget.countStep, { payer: { companyId } });
    answer = await t.mutation(internal.aiBudget.reserve, args);
  }
  return answer;
}
async function must(t: T, companyId: Id<"companies">, micros: number, over: Parameters<typeof reserve>[3] = {}): Promise<Id<"aiSpendAttempts">> {
  const answer = await reserve(t, companyId, micros, over);
  if (!answer.ok) throw new Error(answer.reason);
  return answer.attemptId;
}
const why = async (promise: ReturnType<typeof reserve>): Promise<DenyReason | "ok"> => promise.then((answer) => (answer.ok ? "ok" : answer.reason));
const settle = (t: T, attemptId: Id<"aiSpendAttempts">, micros: number) => t.mutation(internal.aiBudget.settle, { attemptId, micros, evidence: "test" });
const spent = async (t: T, companyId: Id<"companies">, micros: number) => settle(t, await must(t, companyId, micros), micros);

/** An action's context, as far as paying needs one. */
const actionCtx = (t: T) => ({ runMutation: (ref: Parameters<T["mutation"]>[0], args: Record<string, unknown>) => t.mutation(ref, args) }) as unknown as ActionCtx;
const handle = (t: T, companyId: Id<"companies">, over: Partial<PaidWork> = {}) => paidAi(actionCtx(t), { payer: { companyId }, agent: "chat", what: "test.work", waitMs: 0, ...over });

const usage = (input: number, output: number) => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
const message = (input = 1_000, output = 100, model = "claude-sonnet-5-5") => ({ id: "msg_1", type: "message", role: "assistant", model, content: [{ type: "text", text: "Hi" }], stop_reason: "end_turn", stop_sequence: null, usage: usage(input, output) });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "request-id": "req_1" } });
const ask = { model: "claude-sonnet-5-5", max_tokens: 1_000, messages: [{ role: "user" as const, content: "Hello" }] };

/** A client whose network is `answer`, counting what really went out. */
function client(t: T, companyId: Id<"companies">, answer: (url: string, init?: RequestInit) => Response | Promise<Response>, options: { maxRetries?: number; work?: Partial<PaidWork>; env?: Record<string, string> } = {}) {
  const sent: string[] = [];
  const spend = handle(t, companyId, options.work);
  const network = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    sent.push(String(input));
    return answer(String(input), init);
  }) as typeof fetch;
  return { sent, spend, client: claudeClient({ apiKey: "sk-ant-test", maxRetries: options.maxRetries ?? 0, spend, fetch: network }, { ANTHROPIC_API_KEY: "sk-ant-test", ...options.env }) };
}

let t: T;
let one: Company;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 10, 12) });
  t = start();
  one = await company(t, "user_one", "Test Cleaning");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("setting room aside", () => {
  test("admits exactly to the limit, then nothing, whichever agent asks", async () => {
    await spent(t, one.companyId, 44_000_000);
    const open = await must(t, one.companyId, 999_999, { agent: "sales" });
    expect(await why(reserve(t, one.companyId, 2, { agent: "recruiter" }))).toBe("busy");
    await must(t, one.companyId, 1, { agent: "dispatch" });
    expect(await why(reserve(t, one.companyId, 1, { agent: "chat" }))).toBe("busy");
    await audit(t);
    await settle(t, open, 999_999);
    expect(await why(reserve(t, one.companyId, 2))).toBe("too_large");
    await audit(t);
  });

  test("a lower limit for a plan or a company holds, and none raises the ceiling", async () => {
    await t.run(async (ctx) => {
      const staffId = await ctx.db.insert("staff", { email: "a@selestial.io", name: "A", role: "admin", status: "active", addedAt: 0, addedBy: "test" } as never);
      await ctx.db.insert("aiBudgetLimits", { scope: `company:${one.companyId}`, limitMicros: 8_000_000, note: "test", setBy: staffId, at: 0 });
      await ctx.db.insert("aiBudgetLimits", { scope: "plan:operate", limitMicros: 900_000_000, note: "test", setBy: staffId, at: 0 });
      await ctx.db.patch(one.companyId, { plan: "operate" } as never);
    });
    expect(await why(reserve(t, one.companyId, 8_000_001))).toBe("too_large");
    await spent(t, one.companyId, 8_000_000);
    expect(await why(reserve(t, one.companyId, 1))).toBe("exhausted");
  });

  test("the same key is one send, and work that may have gone out once is never sent again", async () => {
    await must(t, one.companyId, 10, { key: "same" });
    expect(await why(reserve(t, one.companyId, 10, { key: "same" }))).toBe("duplicate");
    const first = await must(t, one.companyId, 10, { task: "media:1", once: true });
    expect(await why(reserve(t, one.companyId, 10, { task: "media:1", once: true }))).toBe("duplicate");
    await t.mutation(internal.aiBudget.leave, { attemptId: first, why: "crash" });
    expect(await why(reserve(t, one.companyId, 10, { task: "media:1", once: true }))).toBe("duplicate");
    // One the provider turned away was never made, so it may be asked for again.
    const turned = await must(t, one.companyId, 10, { task: "media:2", once: true });
    await t.mutation(internal.aiBudget.release, { attemptId: turned, evidence: "http_429" });
    expect(await why(reserve(t, one.companyId, 10, { task: "media:2", once: true }))).toBe("ok");
    await audit(t);
  });

  test("one claim, once, and not after a stop", async () => {
    const id = await must(t, one.companyId, 10, { claim: false });
    expect(await t.mutation(internal.aiBudget.claim, { attemptId: id })).toBe(true);
    expect(await t.mutation(internal.aiBudget.claim, { attemptId: id })).toBe(false);
    const second = await must(t, one.companyId, 10, { claim: false });
    await t.run((ctx) => ctx.db.insert("aiBudgetStops", { scope: "all", reason: "test", startedBy: "system", at: Date.now() }));
    expect(await t.mutation(internal.aiBudget.claim, { attemptId: second })).toBe(false);
  });

  test("Selestial's own work waits while there is still room for what people ask", async () => {
    await spent(t, one.companyId, 20_000_000);
    expect(await why(reserve(t, one.companyId, 100_000, { work: "discretionary" }))).toBe("paced");
    expect(await why(reserve(t, one.companyId, 100_000))).toBe("ok");
  });

  test("an unknown company pays for nothing", async () => {
    await t.run((ctx) => ctx.db.delete(one.companyId));
    expect(await why(reserve(t, one.companyId, 1))).toBe("unavailable");
  });
});

describe("what a call cost", () => {
  test("is counted once, however often or late the answer comes", async () => {
    const id = await must(t, one.companyId, 1_000);
    expect(await settle(t, id, 400)).toBe("settled");
    expect(await settle(t, id, 400)).toBe("already");
    await t.mutation(internal.aiBudget.leave, { attemptId: id, why: "late" });
    await t.mutation(internal.aiBudget.release, { attemptId: id, evidence: "late" });
    expect(await period(t, one.companyId)).toMatchObject({ settledMicros: 400, openMicros: 0, unresolvedMicros: 0 });
    await audit(t);
  });

  test("can be nothing, and then the whole of what was set aside comes back", async () => {
    const id = await must(t, one.companyId, 5_000);
    await settle(t, id, 0);
    expect(await period(t, one.companyId)).toMatchObject({ settledMicros: 0, openMicros: 0 });
    await audit(t);
  });

  test("stays set aside in full while nobody knows it, even past its time, and is then replaced by the truth", async () => {
    const lost = await must(t, one.companyId, 7_000);
    const unsent = await must(t, one.companyId, 3_000, { claim: false });
    vi.setSystemTime(Date.now() + 2 * MINUTE);
    expect(await t.mutation(internal.aiBudget.sweep, {})).toEqual({ left: 1, released: 1 });
    expect(await period(t, one.companyId)).toMatchObject({ openMicros: 0, unresolvedMicros: 7_000 });
    expect((await attempts(t)).find((row) => row._id === unsent)!.state).toBe("released");
    await audit(t);
    // A callback long after: counted once, in place of what was held.
    expect(await settle(t, lost, 6_000)).toBe("settled");
    expect(await settle(t, lost, 6_000)).toBe("already");
    expect(await period(t, one.companyId)).toMatchObject({ settledMicros: 6_000, unresolvedMicros: 0 });
    await audit(t);
  });

  test("above what was allowed is counted in full, stops that model everywhere, and tells staff", async () => {
    await spent(t, one.companyId, 44_900_000);
    const id = await must(t, one.companyId, 50_000);
    await settle(t, id, 6_000_000);
    // $50.90: the real figure, never cut down to look like the ceiling.
    expect(await period(t, one.companyId)).toMatchObject({ settledMicros: 50_900_000 });
    expect(await incidents(t)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "overrun", severity: "urgent", amountMicros: 5_950_000 })]));
    const other = await company(t, "user_other", "Other Cleaning");
    expect(await why(reserve(t, other.companyId, 1))).toBe("stopped");
    expect(await why(reserve(t, other.companyId, 1, { model: "claude-haiku-5-5" }))).toBe("ok");
    expect(await why(reserve(t, one.companyId, 1, { model: "claude-haiku-5-5" }))).toBe("exhausted");
    await audit(t);
  });

  test("agrees with itself through 400 random steps, and never passes the limit", async () => {
    let seed = 11;
    const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    const live: { id: Id<"aiSpendAttempts">; bound: number }[] = [];
    for (let step = 0; step < 400; step += 1) {
      const pick = random();
      if (pick < 0.5 || !live.length) {
        const bound = Math.floor(random() * 3_000_000);
        const answer = await reserve(t, one.companyId, bound, { claim: random() > 0.2 });
        if (answer.ok) live.push({ id: answer.attemptId, bound });
      } else {
        const [row] = live.splice(Math.floor(random() * live.length), 1);
        if (pick < 0.75) await settle(t, row!.id, Math.floor(random() * row!.bound));
        else if (pick < 0.85) await t.mutation(internal.aiBudget.leave, { attemptId: row!.id, why: "random", ...(random() > 0.5 ? { atMostMicros: Math.floor(row!.bound / 2) } : {}) });
        else if (pick < 0.95) await t.mutation(internal.aiBudget.release, { attemptId: row!.id, evidence: "random" });
        else await settle(t, row!.id, row!.bound);
      }
      const now = (await period(t, one.companyId))!;
      expect(exposureOf(now)).toBeLessThanOrEqual(45_000_000);
      if (step % 40 === 0) await audit(t);
    }
    await audit(t);
  });
});

describe("one company, one month", () => {
  test("a plan change, a cancellation, a restart, a trial, credits or a new workspace open no new room", async () => {
    await spent(t, one.companyId, 45_000_000);
    const same = async () => expect(await why(reserve(t, one.companyId, 1))).toBe("exhausted");
    for (const plan of ["essentials", "operate", "expand", "recruiter", undefined, "operate"]) {
      await t.run((ctx) => ctx.db.patch(one.companyId, { plan } as never));
      await same();
    }
    // Made the way a person makes one, so the shared room comes from the product and not from this test.
    const { companyId: second } = await company(t, "user_one", "Second workspace");
    expect(await t.run(async (ctx) => (await ctx.db.get(second))!.budgetRootId)).toBe(one.companyId);
    expect(await why(reserve(t, second, 1))).toBe("exhausted");
    expect(await t.run((ctx) => ctx.db.query("aiBudgetPeriods").collect())).toHaveLength(1);
  });

  test("each company has its own, and neither can see or use the other's", async () => {
    const two = await company(t, "user_two", "Two Cleaning");
    await spent(t, one.companyId, 45_000_000);
    expect(await why(reserve(t, two.companyId, 1_000))).toBe("ok");
    expect(await period(t, two.companyId)).toMatchObject({ settledMicros: 0, openMicros: 1_000 });
  });

  test("a new month opens by the calendar, and a call across midnight counts in both", async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 31, 23, 59, 30));
    await spent(t, one.companyId, 44_000_000);
    const across = await must(t, one.companyId, 900_000);
    expect(await period(t, one.companyId, "2026-12")).toMatchObject({ openMicros: 900_000 });
    expect(await period(t, one.companyId, "2027-01")).toMatchObject({ openMicros: 900_000, settledMicros: 44_000_000 });
    vi.setSystemTime(Date.UTC(2027, 0, 1, 0, 0, 5));
    await settle(t, across, 500_000);
    expect(await period(t, one.companyId, "2026-12")).toMatchObject({ settledMicros: 44_500_000, mirroredMicros: 0, openMicros: 0 });
    // Counted there again, and marked, so the two months are never added up as one cost.
    expect(await period(t, one.companyId, "2027-01")).toMatchObject({ settledMicros: 44_500_000, mirroredMicros: 44_500_000, openMicros: 0 });
    await audit(t);
  });

  test("the optional 30-day limit counts last month's end too", async () => {
    await t.run(async (ctx) => {
      const staffId = await ctx.db.insert("staff", { email: "a@selestial.io", name: "A", role: "admin", status: "active", addedAt: 0, addedBy: "test" } as never);
      await ctx.db.insert("aiBudgetLimits", { scope: `company:${one.companyId}`, limitMicros: 45_000_000, rolling: true, note: "test", setBy: staffId, at: 0 });
    });
    vi.setSystemTime(Date.UTC(2026, 11, 30, 12));
    await spent(t, one.companyId, 40_000_000);
    vi.setSystemTime(Date.UTC(2027, 0, 2, 12));
    expect(await why(reserve(t, one.companyId, 6_000_000))).toBe("too_large");
    expect(await why(reserve(t, one.companyId, 4_000_000))).toBe("ok");
    vi.setSystemTime(Date.UTC(2027, 0, 29, 12));
    expect(await why(reserve(t, one.companyId, 30_000_000))).toBe("ok");
  });
});

describe("what was spent before the ceiling began", () => {
  const before = async (estimatedMicros: number | null, outcome: "ok" | "error" = "ok") => t.run((ctx) => recordUsage(ctx, { companyId: one.companyId, feature: "agent_work", capability: "chat", model: REGISTRY.chat.primary, units: {}, estimatedMicros, outcome }));

  test("is counted first, so the month doesn't begin again at zero", async () => {
    await before(30_000_000);
    await before(null, "error");
    vi.setSystemTime(Date.now() + MINUTE);
    expect(await why(reserve(t, one.companyId, 15_000_001))).toBe("too_large");
    expect(await why(reserve(t, one.companyId, 15_000_000))).toBe("ok");
    expect(await period(t, one.companyId)).toMatchObject({ broughtMicros: 30_000_000, settledMicros: 30_000_000, state: "open" });
  });

  test("is counted a page at a time when there is a lot of it, and nothing starts meanwhile", async () => {
    await t.run(async (ctx) => {
      for (let n = 0; n < 210; n += 1) await recordUsage(ctx, { companyId: one.companyId, feature: "agent_work", capability: "chat", model: REGISTRY.chat.primary, units: {}, estimatedMicros: 100_000, outcome: "ok" });
    });
    vi.setSystemTime(Date.now() + MINUTE);
    const ask = { payer: { companyId: one.companyId }, key: "a", task: "a", claim: true, agent: "chat", what: "x", work: "customer" as const, provider: "anthropic", model: "m", fingerprint: "", tariff: "t", boundMicros: 1, leaseMs: 1 };
    expect(await t.mutation(internal.aiBudget.reserve, ask)).toMatchObject({ ok: false, reason: "reconciling", detail: "counting" });
    expect(await why(reserve(t, one.companyId, 24_000_001))).toBe("too_large");
    expect(await period(t, one.companyId)).toMatchObject({ broughtMicros: 21_000_000, state: "open" });
  });

  test.each([[true, "ok"], [undefined, "reconciling"]] as const)("a picture being made when the ceiling begins: asked for under it %s, so the month is %s", async (underCeiling, answer) => {
    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").first())!;
      await ctx.db.insert("mediaJobs", { companyId: one.companyId, requestedBy: member._id, kind: "image_generate", capability: "image_generate", provider: "openai", model: "m", prompt: "x", promptVersion: 1, params: "{}", sources: [], state: "running", attempts: 1, reserved: { images: 1, videos: 0 }, settled: false, outputs: [], heartbeatAt: Date.now(), createdAt: Date.now(), ...(underCeiling ? { underCeiling } : {}) } as never);
    });
    vi.setSystemTime(Date.now() + MINUTE);
    expect(await why(reserve(t, one.companyId, 1))).toBe(answer);
  });

  test("with a cost nobody knows holds the company for staff, and says so", async () => {
    await before(1_000_000);
    await before(null);
    vi.setSystemTime(Date.now() + MINUTE);
    expect(await why(reserve(t, one.companyId, 1))).toBe("reconciling");
    expect(await period(t, one.companyId)).toMatchObject({ state: "held", broughtMicros: 1_000_000 });
    expect(await incidents(t)).toEqual([expect.objectContaining({ kind: "uncertain_start", severity: "urgent" })]);
  });

  test("is found for every company ahead of time", async () => {
    await company(t, "user_two", "Two Cleaning");
    await before(2_000_000);
    vi.setSystemTime(Date.now() + MINUTE);
    expect(await t.action(internal.aiBudget.prepare, {})).toMatchObject({ open: 2, held: 0 });
    expect(await period(t, one.companyId)).toMatchObject({ state: "open", settledMicros: 2_000_000, openMicros: 0 });
    // Running it again changes nothing.
    await t.action(internal.aiBudget.prepare, {});
    expect(await period(t, one.companyId)).toMatchObject({ settledMicros: 2_000_000 });
    await audit(t);
  });

  test("a cost that reached the old record without passing here is counted and reported", async () => {
    await spent(t, one.companyId, 10_000);
    vi.setSystemTime(Date.now() + MINUTE);
    await before(3_000_000);
    vi.setSystemTime(Date.now() + MINUTE);
    const row = (await period(t, one.companyId))!;
    vi.useFakeTimers({ now: Date.now() });
    await t.mutation(internal.aiBudget.compare, { periodId: row._id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await period(t, one.companyId)).toMatchObject({ adjustmentMicros: 2_990_000 });
    expect(await incidents(t)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "ledger_mismatch" })]));
  });
});

describe("a Claude client", () => {
  test("asks before it sends, and counts what the answer says it used", async () => {
    const { client: claude, sent } = client(t, one.companyId, () => json(message(1_000, 100)));
    await claude.messages.create(ask);
    expect(sent).toHaveLength(1);
    expect(await attempts(t)).toEqual([expect.objectContaining({ state: "settled", settledMicros: 3_000, requestId: "req_1", evidence: "usage_reported" })]);
    await audit(t);
  });

  test("sends nothing when there is no room, asks no other provider, and says why", async () => {
    await spent(t, one.companyId, 45_000_000);
    const { client: claude, sent, spend } = client(t, one.companyId, () => json(message()), { maxRetries: 3, env: { OPENROUTER_API_KEY: "sk-or-test" } });
    const error = await claude.messages.create(ask).catch((e: unknown) => e);
    expect(sent).toHaveLength(0);
    expect(budgetDenial(error)).toMatchObject({ reason: "exhausted" });
    expect(spend.denied).toBeInstanceOf(BudgetDenied);
    expect(await t.run((ctx) => ctx.db.query("aiBudgetDenials").collect())).toEqual([expect.objectContaining({ reason: "exhausted", what: "test.work" })]);
    expect(await incidents(t)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "denied" })]));
  });

  test("asks again for every retry, and keeps a failure that may have been billed set aside", async () => {
    let turn = 0;
    const { client: claude, sent } = client(t, one.companyId, () => ((turn += 1) < 3 ? json({ type: "error", error: { type: "api_error", message: "x" } }, 500) : json(message())), { maxRetries: 2 });
    await claude.messages.create(ask);
    expect(sent).toHaveLength(3);
    const rows = await attempts(t);
    expect(rows.map((row) => row.state)).toEqual(["unresolved", "unresolved", "settled"]);
    expect((await period(t, one.companyId))!.unresolvedMicros).toBe(rows[0]!.reservedMicros * 2);
    await audit(t);
  });

  test("lets go of what a busy provider turned away, and pays the stand-in on its own permission", async () => {
    const { client: claude, sent } = client(t, one.companyId, (url) => (url.includes("openrouter.ai") ? json(message(1_000, 100, "anthropic/claude-sonnet-5.5")) : json({ type: "error", error: { type: "overloaded_error", message: "x" } }, 529)), { env: { OPENROUTER_API_KEY: "sk-or-test" } });
    await claude.messages.create(ask);
    expect(sent).toHaveLength(2);
    const rows = await attempts(t);
    expect(rows.map((row) => [row.provider, row.state])).toEqual([["anthropic", "released"], ["openrouter", "settled"]]);
    // OpenRouter's prices carry its fee.
    expect(rows[1]!.settledMicros).toBe(2_110 + 1_055);
    await audit(t);
  });

  test("asks OpenRouter for no dearer host than the price on record", async () => {
    const bodies: Record<string, unknown>[] = [];
    const { client: claude } = client(t, one.companyId, (_url, init) => (bodies.push(JSON.parse(String(init?.body))), json(message(10, 10, "anthropic/claude-sonnet-5.5"))), { env: { ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "sk-or-test" } });
    await claude.messages.create(ask);
    expect(bodies[0]!.provider).toEqual({ data_collection: "deny", max_price: { prompt: 2, completion: 10 } });
  });

  test("holds everything when the connection drops, whichever side of the bill it dropped on", async () => {
    const { client: claude } = client(t, one.companyId, () => Promise.reject(new TypeError("fetch failed")));
    await expect(claude.messages.create(ask)).rejects.toThrow();
    expect(await attempts(t)).toEqual([expect.objectContaining({ state: "unresolved", evidence: "no_answer" })]);
    await audit(t);
  });

  test("holds everything when an answer doesn't say what it used", async () => {
    const silent: Partial<ReturnType<typeof message>> = message();
    delete silent.usage;
    const { client: claude } = client(t, one.companyId, () => json(silent));
    await claude.messages.create(ask);
    expect(await attempts(t)).toEqual([expect.objectContaining({ state: "unresolved", evidence: "no_usage_reported" })]);
  });

  test("keeps the answer when its cost can't be written down, and the whole amount stays set aside", async () => {
    const failing = { runMutation: (ref: Parameters<T["mutation"]>[0], args: Record<string, unknown>) => ("micros" in args ? Promise.reject(new Error("down")) : t.mutation(ref, args)) } as unknown as ActionCtx;
    const claude = claudeClient({ apiKey: "sk-ant-test", maxRetries: 0, spend: paidAi(failing, { payer: { companyId: one.companyId }, agent: "chat", what: "x" }), fetch: (async () => json(message())) as typeof fetch }, { ANTHROPIC_API_KEY: "sk-ant-test" });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await claude.messages.create(ask)).content).toHaveLength(1);
    expect(await attempts(t)).toEqual([expect.objectContaining({ state: "dispatched" })]);
    vi.setSystemTime(Date.now() + 11 * MINUTE);
    await t.mutation(internal.aiBudget.sweep, {});
    expect((await period(t, one.companyId))!.unresolvedMicros).toBeGreaterThan(0);
    await audit(t);
  });

  test("sends nothing when the ledger can't be asked", async () => {
    const sent: string[] = [];
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const down = { runMutation: () => Promise.reject(new Error("down")) } as unknown as ActionCtx;
    const claude = claudeClient({ apiKey: "sk-ant-test", maxRetries: 0, spend: paidAi(down, { payer: { companyId: one.companyId }, agent: "chat", what: "x", waitMs: 0 }), fetch: (async (url: unknown) => (sent.push(String(url)), json(message()))) as typeof fetch }, { ANTHROPIC_API_KEY: "sk-ant-test" });
    // It keeps asking for 25 seconds before it gives up. The clock is moved on, not waited for.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      let answer: unknown;
      void claude.messages.create(ask).catch((e: unknown) => (answer = e));
      // A little at a time, with the real event loop turning between: the client does some of its work off the clock.
      while (!answer) {
        await vi.advanceTimersByTimeAsync(1_000);
        await new Promise((resolve) => setImmediate(resolve));
      }
      expect(budgetDenial(answer)).toMatchObject({ reason: "unavailable" });
    } finally {
      vi.useRealTimers();
    }
    expect(sent).toHaveLength(0);
  });

  test("asks the provider to count a PDF, for free, before setting room aside for it", async () => {
    const pdf = { ...ask, messages: [{ role: "user" as const, content: [{ type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: "JVBERi0" } }] }] };
    const { client: claude, sent } = client(t, one.companyId, (url) => (url.endsWith("count_tokens") ? json({ input_tokens: 5_000 }) : json(message(5_100, 10))));
    await claude.messages.create(pdf);
    expect(sent.map((url) => new URL(url).pathname)).toEqual(["/v1/messages/count_tokens", "/v1/messages"]);
    expect((await attempts(t))[0]!.reservedMicros).toBe(6_500 * 2 + 10_000);
    // No count: the largest it could be.
    const blind = client(t, one.companyId, (url) => (url.endsWith("count_tokens") ? json({}, 500) : json(message(5_100, 10))));
    await blind.client.messages.create(pdf);
    expect((await attempts(t))[1]!.reservedMicros).toBe(2_000_000 + 10_000);
  });
});

describe("a streamed answer", () => {
  const events = (rows: object[], stopAt?: number) => {
    const text = rows.map((row) => `event: ${(row as { type: string }).type}\ndata: ${JSON.stringify(row)}\n\n`);
    let i = 0;
    return new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          if (i === stopAt) return controller.error(new TypeError("terminated"));
          if (i >= text.length) return controller.close();
          controller.enqueue(new TextEncoder().encode(text[i++]));
        },
      }),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  };
  const whole = [
    { type: "message_start", message: { ...message(2_000, 1), content: [], stop_reason: null } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 50 } },
    { type: "message_stop" },
  ];
  test("is counted before its last word is handed over", async () => {
    const { client: claude } = client(t, one.companyId, () => events(whole));
    const answer = await claude.messages.stream(ask).finalMessage();
    expect(answer.content).toEqual([expect.objectContaining({ text: "Hello" })]);
    expect(await attempts(t)).toEqual([expect.objectContaining({ state: "settled", settledMicros: 4_000 + 500 })]);
    await audit(t);
  });
  test("that breaks part way holds what it could still have cost, no less", async () => {
    const { client: claude } = client(t, one.companyId, () => events(whole, 3));
    await expect(claude.messages.stream({ ...ask, model: "claude-haiku-5-5" }).finalMessage()).rejects.toThrow();
    const [row] = await attempts(t);
    // The answer names Sonnet, so its own prices are used for the input it reported, and the whole answer it was allowed.
    expect(row).toMatchObject({ state: "unresolved" });
    expect(row!.heldMicros).toBeLessThanOrEqual(row!.reservedMicros);
    expect(row!.heldMicros).toBeGreaterThan(0);
    await audit(t);
  });
  test("a person stops is never taken as free", async () => {
    const { client: claude } = client(t, one.companyId, () => events(whole));
    const stream = claude.messages.stream(ask);
    stream.on("text", () => stream.abort());
    await stream.finalMessage().catch(() => undefined);
    await vi.waitFor(async () => expect(["unresolved", "settled"]).toContain((await attempts(t))[0]!.state));
    expect((await attempts(t))[0]!.state === "settled" || (await period(t, one.companyId))!.unresolvedMicros > 0).toBe(true);
    await audit(t);
  });
});

describe("every other adapter", () => {
  test("embeddings are counted, and a retry is its own send", async () => {
    process.env.OPENAI_API_KEY = "sk-test";
    let turn = 0;
    vi.stubGlobal("fetch", async () => ((turn += 1) === 1 ? json({}, 429) : json({ data: [{ index: 0, embedding: Array(1536).fill(0) }], usage: { prompt_tokens: 1_000_000 } })));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await embed(handle(t, one.companyId), REGISTRY.embed.primary, ["x".repeat(20_000)]);
    delete process.env.OPENAI_API_KEY;
    expect((await attempts(t)).map((row) => row.state)).toEqual(["released", "settled"]);
  });

  test("work with no limit is off before anyone asks, and public research goes where there is one", async () => {
    for (const id of Object.keys(TEST_PRICES)) setUnitTariffForTests(id, null);
    // Grok keeps to no limit, so the same question goes to Claude's search, and nowhere when Claude isn't connected directly.
    expect(grokConfig({ GROK_RESEARCH: "on", XAI_API_KEY: "x" })).toMatchObject({ ok: false, code: "not_priced" });
    expect(grokConfig({ GROK_RESEARCH: "on", XAI_API_KEY: "x", ANTHROPIC_API_KEY: "sk-ant-test" })).toMatchObject({ ok: true, via: "claude" });
    expect(grokConfig({ XAI_API_KEY: "x", ANTHROPIC_API_KEY: "sk-ant-test" })).toMatchObject({ ok: false, code: "rolled_out_off" });
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: unknown) => (calls.push(String(url)), json({})));
    process.env.OPENAI_API_KEY = "test-key";
    const unlisted = { ...REGISTRY.image_generate.primary, model: "gpt-image-9" };
    await expect(generateImage(handle(t, one.companyId), unlisted, { prompt: "x", size: "1024x1024" })).rejects.toMatchObject({ kind: "budget" });
    delete process.env.OPENAI_API_KEY;
    expect(calls).toEqual([]);
    expect(await attempts(t)).toEqual([]);
    expect((await incidents(t)).filter((row) => row.kind === "blocked_adapter").length).toBe(1);
  });

  test("a picture sets aside the most its size can cost, then counts what it used", async () => {
    process.env.OPENAI_API_KEY = "test-key";
    expect(resolve("image_generate")).toMatchObject({ ready: true });
    let held = 0;
    vi.stubGlobal("fetch", async () => {
      held = (await period(t, one.companyId))!.openMicros;
      return json({ data: [{ b64_json: "AAAA" }], usage: { input_tokens: 17, input_tokens_details: { text_tokens: 17, image_tokens: 0 }, output_tokens: 1_756 } });
    });
    await generateImage(handle(t, one.companyId), REGISTRY.image_generate.primary, { prompt: "A kitchen", size: "1024x1024" });
    delete process.env.OPENAI_API_KEY;
    expect(held).toBeGreaterThanOrEqual(210_720);
    expect((await period(t, one.companyId))!).toMatchObject({ openMicros: 0, settledMicros: 52_765 });
    await audit(t);
  });

  test("a clip stays set aside until it is finished, then counts what it used, once", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    vi.stubGlobal("fetch", async () => json({ id: "int_1", status: "in_progress" }));
    await startVideo(handle(t, one.companyId, { task: "media:job-1", once: true }), REGISTRY.video_generate.primary, { prompt: "A kitchen", durationSeconds: 4, aspectRatio: "16:9" });
    delete process.env.GEMINI_API_KEY;
    const held = (await period(t, one.companyId))!;
    expect(held.settledMicros).toBe(0);
    expect(exposureOf(held)).toBeGreaterThanOrEqual(4 * 5_792 * 12);
    const cost = clipCost("gemini-omni-1.2-flash", { total_input_tokens: 100, total_output_tokens: 4 * 5_792, total_thought_tokens: 0 });
    for (let i = 0; i < 2; i += 1) await t.run((ctx) => settleTask(ctx, "media:job-1", cost, "usage_reported", Date.now()));
    const after = (await period(t, one.companyId))!;
    expect(after.settledMicros).toBe(cost!.micros);
    expect(exposureOf(after)).toBe(cost!.micros);
    await audit(t);
  });

  test("a web search sets aside every round it could take, and gives back what it didn't use", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    let held = 0;
    const reply = { ...message(), content: [{ type: "text", text: "Found." }], usage: { ...usage(20_000, 1_000), server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 } } };
    const send = (async () => {
      held = (await period(t, one.companyId))!.openMicros;
      return json(reply);
    }) as typeof fetch;
    vi.stubGlobal("fetch", send);
    const found = await searchAndWrite({ question: "x", geography: "y", service: null, model: searchModel(45_000_000) }, usageMeter(handle(t, one.companyId)));
    expect(held).toBeGreaterThan(20_000_000);
    expect(held).toBeLessThan(26_000_000);
    expect(found).toMatchObject({ searches: 2, costMicros: 20_000 * 2 + 1_000 * 10 + 20_000 });
    expect((await period(t, one.companyId))!).toMatchObject({ openMicros: 0, settledMicros: found.costMicros });
    // With less room, the smaller model, whose worst fits.
    expect(searchModel(35_999_999).model).toBe("claude-haiku-5-5");
    await spent(t, one.companyId, 45_000_000 - (await period(t, one.companyId))!.settledMicros);
    await expect(searchAndWrite({ question: "x", geography: "y", service: null, model: searchModel(0) }, usageMeter(handle(t, one.companyId)))).rejects.toThrow();
    delete process.env.ANTHROPIC_API_KEY;
    await audit(t);
  });

  test("a photo review pays like everything else, and says plainly why it didn't start", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    await spent(t, one.companyId, 45_000_000);
    vi.stubGlobal("fetch", async () => {
      throw new Error("nothing should be sent");
    });
    await expect(reviewPhotos(handle(t, one.companyId), REGISTRY.image_understanding.primary, { scope: "x", checklist: [], photos: [] })).rejects.toMatchObject({ kind: "budget", words: expect.stringContaining("January 1") });
    delete process.env.ANTHROPIC_API_KEY;
  });
});

test("the SDK never retries a refusal by the ceiling", async () => {
  await spent(t, one.companyId, 45_000_000);
  const spend = handle(t, one.companyId);
  const claude = claudeClient({ apiKey: "sk-ant-test", maxRetries: 5, spend, fetch: (async () => json(message())) as typeof fetch }, { ANTHROPIC_API_KEY: "sk-ant-test" });
  const error = await claude.messages.create(ask).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(Anthropic.APIError);
  expect(await t.run((ctx) => ctx.db.query("aiBudgetDenials").collect())).toHaveLength(1);
});
