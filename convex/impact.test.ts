/**
 * @vitest-environment edge-runtime
 *
 * The Impact report and staff Account Economics: what counts and how often, the estimate, periods at month end,
 * spending without double counting, model-cost metering, and who may read what.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import { addMember, company, JOB_END, JOB_START, person, refusal, staffWith, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { usageMeter, usageOf } from "./lib/ai/meter";
import { allocate, margins, monthRange, summarizeAi, summarizeMessaging } from "./lib/economics/costs";
import { fromAcceptance, fromBooking, fromEvent, fromExecution, fromMessage, fromReport } from "./lib/impact/collect";
import { checkOverrides, estimate, resolve } from "./lib/impact/estimate";
import { addMonths, billingCycles, customRange, last30 } from "./lib/impact/periods";
import { REGISTRY_VERSION, taskForMessage } from "./lib/impact/registry";
import { reconcile } from "./lib/impact/spending";
import { allowed } from "../tests/paid";

const DAY = 86_400_000;
const msg = (fields: Partial<Doc<"messages">>) => ({ _id: "m1", purpose: "offer", status: "delivered", deliveredAt: 1000, ...fields }) as unknown as Doc<"messages">;
const exec = (fields: Partial<Doc<"aiExecutions">>) => ({ _id: "e1", key: "k1", task: "quality_review", state: "completed", completedUnits: 1, env: "sandbox", updatedAt: 5000, history: [{ kind: "completed", at: 4000 }], ...fields }) as unknown as Doc<"aiExecutions">;

describe("what counts as completed work", () => {
  it("counts an agent's delivered message once, and never a person's, a notice to the team or an undelivered one", () => {
    expect(taskForMessage({ purpose: "offer", assignmentId: "a" })?.id).toBe("dispatch.cleaner_message");
    expect(taskForMessage({ purpose: "offer", assignmentId: "a", draftedBy: "person" })).toBeUndefined();
    expect(taskForMessage({ purpose: "offer", assignmentId: "a", authorId: "member" })).toBeUndefined();
    expect(taskForMessage({ purpose: "member_notice", agent: "dispatch" })).toBeUndefined();
    expect(taskForMessage({ purpose: "verification_code" })).toBeUndefined();
    const delivered = fromMessage(msg({ assignmentId: "a" as never }))!;
    expect(delivered.item).toMatchObject({ businessKey: "message:m1", completedAt: 1000, quantity: 1 });
    // Not delivered (or corrected to failed later): nothing to count, and the earlier count is withdrawn.
    expect(fromMessage(msg({ assignmentId: "a" as never, status: "failed" as never }))!.item).toBeNull();
    expect(fromMessage(msg({ assignmentId: "a" as never, status: "queued" as never, deliveredAt: undefined }))!.item).toBeNull();
  });

  it("counts AI work only when it finished, at its completion time, in the billing environment shown", () => {
    const done = fromExecution(exec({}), "sandbox");
    if (done?.item) expect(done.item).toMatchObject({ completedAt: 4000, businessKey: "exec:k1" });
    expect(fromExecution(exec({ state: "failed" as never }), "sandbox")?.item ?? null).toBeNull();
    expect(fromExecution(exec({ state: "cancelled" as never }), "sandbox")?.item ?? null).toBeNull();
    expect(fromExecution(exec({ state: "reserved" as never }), "sandbox")?.item ?? null).toBeNull();
    expect(fromExecution(exec({ completedUnits: 0 }), "sandbox")?.item ?? null).toBeNull();
    // Live and sandbox are never read together.
    expect(fromExecution(exec({ env: "production" as never }), "sandbox")).toBeNull();
  });

  it("counts a visit staffed by the cleaner's own answer, not the office's, and a self-confirmed booking and interview", () => {
    const row = (fields: Partial<Doc<"assignments">>) => ({ _id: "as1", jobId: "j1", status: "accepted", respondedAt: 10, answeredVia: "link", ...fields }) as unknown as Doc<"assignments">;
    expect(fromAcceptance(row({}))).toMatchObject({ businessKey: "job:j1", taskType: "dispatch.visit_staffed" });
    expect(fromAcceptance(row({ answeredVia: "office" as never }))).toBeNull();
    expect(fromAcceptance(row({ imported: true as never }))).toBeNull();
    expect(fromAcceptance(row({ status: "declined" as never }))).toBeNull();
    // Two cleaners accepting the same visit: one visit staffed (the same business key).
    expect(fromAcceptance(row({ _id: "as2" as never }))!.businessKey).toBe(fromAcceptance(row({}))!.businessKey);
    expect(fromReport(row({ completion: { submittedAt: 20 } as never }))).toMatchObject({ completedAt: 20 });
    expect(fromReport(row({ completion: { submittedAt: 20 } as never, imported: true as never }))).toBeNull();
    const booking = (by: string) => ({ _id: "b1", customerId: "c1", confirmedAt: 30, confirmedBy: by }) as unknown as Doc<"bookings">;
    expect(fromBooking(booking("system"))).toMatchObject({ businessKey: "booking:b1" });
    expect(fromBooking(booking("member1"))).toBeNull();
    const event = (kind: string) => ({ _id: "ev1", type: "interview.confirmed", subjectId: "i1", at: 40, actor: { kind }, data: { applicationId: "app1" } }) as unknown as Doc<"events">;
    expect(fromEvent(event("applicant"))).toMatchObject({ businessKey: "interview:i1", path: "/app/agents/recruiter/applicants?open=app1" });
    expect(fromEvent(event("member"))).toBeNull();
  });
});

describe("the estimate", () => {
  it("is quantity × minutes ÷ 60 at the hourly rate, with steps inside a workflow at no minutes of their own", () => {
    const resolved = resolve(REGISTRY_VERSION, {});
    const result = estimate({ "dispatch.visit_staffed": 38, "dispatch.cleaner_message": 120 }, resolved);
    expect(result.quantity).toBe(158);
    expect(result.hours).toBe(7.6);
    // At the starting rate, the US median wage for administrative work ($23.23 an hour).
    expect(result.laborCents).toBe(Math.round((38 * 12 * 2323) / 60));
    expect(result.tasks.find((row) => row.task.id === "dispatch.cleaner_message")).toMatchObject({ minutes: 0, laborCents: 0 });
  });

  it("takes the Owner's minutes and rates within bounds, and refuses anything outside them instead of changing it", () => {
    expect(checkOverrides(REGISTRY_VERSION, { minutes: { "dispatch.visit_staffed": 241 } })).toMatchObject({ ok: false, problem: "Minutes must be a whole number from 0 to 240." });
    expect(checkOverrides(REGISTRY_VERSION, { minutes: { "dispatch.visit_staffed": 2.5 } })).toMatchObject({ ok: false });
    expect(checkOverrides(REGISTRY_VERSION, { rates: { office: 20001 } })).toMatchObject({ ok: false, problem: "An hourly rate must be from $0 to $200." });
    expect(checkOverrides(REGISTRY_VERSION, { minutes: { nope: 3 } })).toMatchObject({ ok: false, problem: "That isn't one of the tasks in the report." });
    expect(checkOverrides(REGISTRY_VERSION, { minutes: { "dispatch.cleaner_message": 3 } })).toMatchObject({ ok: false });
    const resolved = resolve(REGISTRY_VERSION, { minutes: { "dispatch.visit_staffed": 30 }, rates: { office: 4000 } });
    expect(estimate({ "dispatch.visit_staffed": 2 }, resolved)).toMatchObject({ hours: 1, laborCents: 4000 });
  });
});

describe("periods", () => {
  it("keeps a billing cycle anchored to its day through short months, and marks the current one partial", () => {
    const end = Date.UTC(2027, 0, 31);
    expect(addMonths(end, 1)).toBe(Date.UTC(2027, 1, 28));
    const now = Date.UTC(2027, 2, 10);
    const cycles = billingCycles(end, now);
    expect(cycles.current.from).toBeLessThanOrEqual(now);
    expect(cycles.current.to).toBe(now);
    expect(cycles.current.partial).toBe(true);
    expect(cycles.previous.to).toBe(cycles.current.from);
    expect(cycles.previous.partial).toBe(false);
    // Thirteen months on, the anchor hasn't drifted.
    const later = billingCycles(end, Date.UTC(2028, 1, 15));
    expect(new Date(later.current.from).getUTCDate()).toBe(31);
  });

  it("reads custom dates in the company's time zone and refuses impossible ranges", () => {
    const now = Date.UTC(2027, 2, 10, 12);
    const range = customRange("2027-03-01", "2027-03-31", "America/Chicago", now);
    expect("problem" in range).toBe(false);
    if (!("problem" in range)) {
      expect(range.from).toBe(Date.UTC(2027, 2, 1, 6));
      expect(range.to).toBe(now);
      expect(range.partial).toBe(true);
    }
    expect(customRange("2027-03-05", "2027-03-01", "America/Chicago", now)).toHaveProperty("problem");
    expect(customRange("2025-01-01", "2027-03-01", "America/Chicago", now)).toHaveProperty("problem");
    expect(customRange("2027-04-01", "2027-04-02", "America/Chicago", now)).toHaveProperty("problem");
    expect(last30(now, "America/Chicago").to).toBe(now);
  });
});

describe("spending", () => {
  const from = Date.UTC(2027, 2, 1);
  const to = Date.UTC(2027, 3, 1);
  const invoice = (id: string, cents: number, at: number, planIds: string[], status = "paid") => ({ id, status, cents, currency: "usd", createdAt: at, planIds });

  it("counts a messaging top-up once as a payment and its use once as cost, never both in one figure", () => {
    const result = reconcile({
      connected: true,
      account: { invoices: [invoice("in_plan", 19900, from + DAY, ["operate"]), invoice("in_msg", 5000, from + 2 * DAY, ["messaging_top_up"])], credits: { purchased: { granted: 0 } } },
      topUps: [{ invoiceId: "in_msg", cents: 5000, amount: 500_000, status: "paid", clawedBack: 0, updatedAt: from + 2 * DAY }],
      charges: [{ kind: "sms", state: "captured", amount: 120_000, createdAt: from + 3 * DAY, capturedAt: from + 3 * DAY }],
      chargesTruncated: false,
      retention: [],
      from,
      to,
    });
    if (!result.available) throw new Error("expected spending");
    expect(result.payments).toMatchObject({ planCents: 19900, messagingTopUpCents: 5000, totalCents: 24900 });
    expect(result.attributed.messagingUsedCents).toBe(1200);
    expect(result.attributed.totalCents).toBe(result.attributed.planCents + 1200);
    expect(result.comparisonBasis).toBe("attributed");
  });

  it("subtracts refunds, and falls back to cash, labelled, when purchased credits make attribution unknowable", () => {
    const result = reconcile({
      connected: true,
      account: { invoices: [invoice("in_plan", 19900, from + DAY, ["operate"]), invoice("in_cr", 2500, from + 5 * DAY, ["credit_top_up"]), invoice("in_open", 9900, from + 6 * DAY, ["operate"], "open")], credits: { purchased: { granted: 1000 } } },
      topUps: [{ invoiceId: "in_m2", cents: 2000, amount: 200_000, status: "refunded", clawedBack: 0, updatedAt: from + 7 * DAY }],
      charges: [],
      chargesTruncated: false,
      retention: [{ invoiceId: "in_plan", discountCents: 500, refundedCents: 1000, at: from + 8 * DAY }],
      from,
      to,
    });
    if (!result.available) throw new Error("expected spending");
    expect(result.payments.invoiceCount).toBe(2);
    expect(result.payments.refundsCents).toBe(3000);
    expect(result.payments.totalCents).toBe(19900 + 2500 - 3000);
    expect(result.discountsCents).toBe(500);
    expect(result.attributed).toMatchObject({ reliable: false, totalCents: null });
    expect(result.comparisonBasis).toBe("cash");
  });

  it("says spending is unavailable, never zero, without billing", () => {
    expect(reconcile({ connected: false, account: null, topUps: [], charges: [], chargesTruncated: false, retention: [], from, to })).toMatchObject({ available: false });
  });
});

describe("economics math", () => {
  it("keeps actual, estimated and missing AI cost apart, skips the other environment, and counts failed calls", () => {
    const summary = summarizeAi(
      [
        { feature: "agent_work", provider: "anthropic", model: "m", agent: "sales", task: "sales.inquiry_read", env: "sandbox", estimatedMicros: 5000, outcome: "ok" },
        { feature: "chat", provider: "anthropic", model: "m", estimatedMicros: 2000, reconciledMicros: 2500, outcome: "ok" },
        { feature: "image_generate", provider: "openai", model: "x", estimatedMicros: null, outcome: "ok" },
        { feature: "agent_work", provider: "anthropic", model: "m", agent: "sales", env: "sandbox", estimatedMicros: null, outcome: "error" },
        { feature: "agent_work", provider: "anthropic", model: "m", agent: "sales", env: "production", estimatedMicros: 99999, outcome: "ok" },
      ],
      "sandbox",
    );
    expect(summary.total).toEqual({ calls: 4, actualMicros: 2500, estimatedMicros: 5000, missingCalls: 1, failedCalls: 1 });
    expect(summary.byAgent.sales.calls).toBe(2);
    expect(summary.byAgent.studio.missingCalls).toBe(1);
    expect(summary.agentMetered).toBe(2);
  });

  it("allocates shared costs by the written method, for the part of the month in force, and margins say when they're incomplete", () => {
    const { from, to } = monthRange("2027-03");
    const companies = [
      { companyId: "a", active: true, aiCents: 300, messagingCents: 0 },
      { companyId: "b", active: true, aiCents: 100, messagingCents: 50 },
      { companyId: "c", active: false, aiCents: 0, messagingCents: 0 },
    ];
    const { byCompany, unallocated } = allocate(
      [
        { id: "r1", category: "Hosting", monthlyCents: 1000, method: "equal_per_active_company", effectiveFrom: 0 },
        { id: "r2", category: "Models", monthlyCents: 800, method: "by_ai_cost_share", effectiveFrom: from + (to - from) / 2 },
        { id: "r3", category: "Old", monthlyCents: 999, method: "equal_per_active_company", effectiveFrom: 0, effectiveTo: from },
      ],
      companies,
      from,
      to,
    );
    expect(byCompany.get("a")).toEqual([
      { category: "Hosting", method: "equal_per_active_company", cents: 500 },
      { category: "Models", method: "by_ai_cost_share", cents: 300 },
    ]);
    expect(byCompany.get("c")).toBeUndefined();
    expect(unallocated).toEqual([]);
    const messaging = summarizeMessaging([{ env: "sandbox", kind: "sms", channel: "sms", state: "captured", createdAt: from + 1, providerCost: 400 }, { env: "sandbox", kind: "sms", channel: "sms", state: "captured", createdAt: from + 2 }], "sandbox", from, to);
    expect(messaging).toMatchObject({ captured: 2, providerUnits: 400, missing: 1 });
    const m = margins({ revenueCents: 1000, ai: { calls: 1, actualMicros: 0, estimatedMicros: 20_000, missingCalls: 0, failedCalls: 0 }, messaging, allocated: 100, revenueGaps: [] });
    expect(m).toMatchObject({ directCostCents: 6, directMarginCents: 994, marginAfterAllocationsCents: 894 });
    expect(m.incomplete).toEqual(["1 message has no provider cost yet"]);
    expect(margins({ revenueCents: null, ai: { calls: 0, actualMicros: 0, estimatedMicros: 0, missingCalls: 0, failedCalls: 0 }, messaging, allocated: 0, revenueGaps: ["No billing record"] })).toMatchObject({ directMarginCents: null, marginAfterAllocationsCents: null });
  });
});

describe("model-cost metering", () => {
  it("keeps only the usage numbers, model and request id, and hands the reader the response untouched", async () => {
    expect(usageOf({ model: "claude-x", usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 2 }, content: [{ text: "secret words" }] })).toEqual({ model: "claude-x", inputTokens: 10, outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 0 });
    const body = JSON.stringify({ model: "claude-x", usage: { input_tokens: 7, output_tokens: 3 }, content: [{ type: "text", text: "the customer's message" }] });
    const meter = usageMeter(allowed(), async () => new Response(body, { status: 200, headers: { "content-type": "application/json", "request-id": "req_1" } }));
    const response = await meter.fetch("https://api.anthropic.com/v1/messages", { method: "POST", body: "the prompt" });
    expect(await response.text()).toBe(body);
    expect(meter.calls).toEqual([{ provider: "anthropic", model: "claude-x", inputTokens: 7, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0, ok: true, status: 200, requestId: "req_1" }]);
    expect(JSON.stringify(meter.calls)).not.toMatch(/prompt|customer/);
    const failing = usageMeter(allowed(), async () => new Response("{}", { status: 529, headers: { "content-type": "application/json" } }));
    await failing.fetch("https://api.anthropic.com/v1/messages", {});
    expect(failing.calls[0]).toMatchObject({ ok: false, status: 529, inputTokens: 0 });
  });
});

describe("the Impact report and Account Economics on the server", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("is the Owner's alone, refuses other companies, and carries no internal cost fields", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const report = await as.query(api.impact.view, { companyId, period: "last_30" });
    expect(report.overview).toMatchObject({ quantity: 0, hours: null, laborCents: null });
    expect(JSON.stringify(report)).not.toMatch(/providerCost|estimatedMicros|reconciledMicros|margin|allocat|economics/i);
    const manager = await addMember(t, as, companyId, "manager-a", "manager");
    expect(await refusal(manager.query(api.impact.view, { companyId, period: "last_30" }))).toBe("Not allowed.");
    expect(await refusal(manager.query(api.impact.activity, { companyId, from: 0, to: Date.now(), paginationOpts: { numItems: 10, cursor: null } }))).toBe("Not allowed.");
    expect(await refusal(manager.mutation(api.impact.saveAssumptions, { companyId, minutes: {}, rates: {} }))).toBe("Not allowed.");
    const other = await company(t, "owner-b", "Beta Cleaning");
    expect(await refusal(other.as.query(api.impact.view, { companyId, period: "last_30" }))).toMatch(/Not (found|allowed)/);
    expect(await refusal(other.as.query(api.impact.activity, { companyId, from: 0, to: Date.now(), paginationOpts: { numItems: 10, cursor: null } }))).toMatch(/Not (found|allowed)/);
    expect(await refusal(as.query(api.impact.view, { companyId, period: "custom", from: "2027-03-05", to: "2027-03-01" }))).toMatch(/on or after/);
    expect(await refusal(as.query(api.impact.view, { companyId, period: "last_30", whatIf: { minutes: { "dispatch.visit_staffed": 999 } } }))).toBe("Minutes must be a whole number from 0 to 240.");

    // What the Owner pays: starts at the cited median, then theirs, kept as a version that leaves the minutes alone.
    expect(report.assumptions.pay.find((row) => row.role === "office")).toMatchObject({ cents: 2323, entered: false });
    await as.mutation(api.impact.saveAssumptions, { companyId, minutes: { "dispatch.visit_staffed": 20 }, rates: {} });
    expect(await refusal(as.mutation(api.impact.savePay, { companyId, rates: { office: 25000 } }))).toBe("An hourly rate must be from $0 to $200.");
    expect(await refusal(manager.mutation(api.impact.savePay, { companyId, rates: { office: 3000 } }))).toBe("Not allowed.");
    expect(await as.mutation(api.impact.savePay, { companyId, rates: { office: 3150 } })).toEqual({ version: 2 });
    const paid = await as.query(api.impact.view, { companyId, period: "last_30" });
    expect(paid.assumptions.pay.find((row) => row.role === "office")).toMatchObject({ cents: 3150, entered: true });
    const versions = await t.run((ctx) => ctx.db.query("impactAssumptions").withIndex("by_company_version", (q) => q.eq("companyId", companyId)).collect());
    expect(versions.map((row) => [row.version, row.minutes["dispatch.visit_staffed"], row.rates.office])).toEqual([
      [1, 20, undefined],
      [2, 20, 3150],
    ]);

    // Staff economics: not for companies, not for staff who aren't admins.
    expect(await refusal(as.query(api.economics.overview, { month: "2027-03" }))).toMatch(/Not (found|allowed)/);
    await t.run((ctx) => ctx.db.insert("staff", { userId: "support-1", email: "support-1@example.com", name: "Support One", role: "support", status: "active", addedAt: Date.now(), addedBy: "console" }));
    expect(await refusal(t.withIdentity(person("support-1")).query(api.economics.overview, { month: "2027-03" }))).toMatch(/Not (found|allowed)/);
    expect(await refusal(t.withIdentity(person("support-1")).mutation(api.economics.addAllocation, { category: "Hosting", monthlyCents: 100, method: "equal_per_active_company", effectiveMonth: "2027-03" }))).toMatch(/Not (found|allowed)/);
  });

  it("counts a staffed visit and its report once, however often the collector runs, and staff economics rolls the month up", async () => {
    const s = await setup();
    const a = await accepted(s);
    vi.setSystemTime(JOB_START);
    await s.t.mutation(api.links.checkInJob, { token: a.jobToken });
    vi.setSystemTime(JOB_END - 10 * 60_000);
    await s.t.mutation(api.links.submitJob, { token: a.jobToken, incomplete: false });
    await flush(s.t);
    vi.setSystemTime(JOB_END + 60 * 60_000);
    const sweep = async () => {
      for (let i = 0; i < 20; i += 1) {
        await s.t.mutation(internal.impact.sweepCompany, { companyId: s.companyId });
        const coverage = await s.t.run((ctx) => ctx.db.query("impactCoverage").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).unique());
        if (coverage && !coverage.running) break;
      }
    };
    await sweep();
    const counts = async () => {
      const report = await s.as.query(api.impact.view, { companyId: s.companyId, period: "last_30" });
      const tasks = report.agents.flatMap((agent) => agent.tasks);
      return { report, staffed: tasks.find((row) => row.id === "dispatch.visit_staffed")?.quantity ?? 0, reports: tasks.find((row) => row.id === "dispatch.visit_report")?.quantity ?? 0 };
    };
    const first = await counts();
    expect(first.staffed).toBe(1);
    expect(first.reports).toBe(1);
    expect(first.report.coverage.backfilling).toBe(false);
    // Read everything again from the start: nothing is counted twice.
    await s.t.run(async (ctx) => {
      const row = await ctx.db.query("impactCoverage").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).unique();
      if (row) await ctx.db.delete(row._id);
    });
    await sweep();
    const again = await counts();
    expect(again.staffed).toBe(1);
    expect(again.reports).toBe(1);
    expect(again.report.overview.quantity).toBe(first.report.overview.quantity);
    const page = await s.as.query(api.impact.activity, { companyId: s.companyId, from: again.report.period.from, to: again.report.period.to, paginationOpts: { numItems: 100, cursor: null } });
    expect(page.page.length).toBe(again.report.overview.quantity);
    expect(JSON.stringify(page)).not.toMatch(/providerCost|Micros|margin/i);

    // An agent's model call is recorded for staff, with an unknown rate kept unknown rather than zero.
    await s.t.mutation(internal.agentUsage.record, { companyId: s.companyId, agent: "dispatch", task: "dispatch.reply_read", calls: [{ provider: "anthropic", model: "not-a-known-model", inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, ok: true, status: 200 }] });
    const usage = await s.t.run((ctx) => ctx.db.query("aiUsage").withIndex("by_company_at", (q) => q.eq("companyId", s.companyId)).collect());
    expect(usage.find((row) => row.agent === "dispatch")).toMatchObject({ estimatedMicros: null, env: "sandbox", task: "dispatch.reply_read" });

    const month = new Date(JOB_END).toISOString().slice(0, 7);
    await s.t.mutation(internal.economics.rollupCompany, { companyId: s.companyId, month });
    await staffWith(s.t, { subject: "admin-1", email: "admin-1@example.com", name: "Admin One" }, []);
    const admin = s.t.withIdentity(person("admin-1"));
    const overview = await admin.query(api.economics.overview, { month });
    if (!overview.available) throw new Error("expected economics");
    const row = overview.rows.find((r) => r.companyId === s.companyId)!;
    expect(row.ai.missingCalls).toBe(1);
    expect(row.incomplete.join(" ")).toMatch(/no known cost/);
    const detail = await admin.query(api.economics.company, { companyId: s.companyId, month });
    expect(detail.available && detail.current?.byAgent.some((b) => b.key === "dispatch")).toBe(true);
    // Recomputing replaces the month; it never adds a second row.
    await s.t.mutation(internal.economics.rollupCompany, { companyId: s.companyId, month });
    const rows = await s.t.run((ctx) => ctx.db.query("economicsMonthly").withIndex("by_company_env_month", (q) => q.eq("companyId", s.companyId)).collect());
    expect(rows.length).toBe(1);
  });
});
