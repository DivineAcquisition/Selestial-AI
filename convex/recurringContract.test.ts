/**
 * @vitest-environment edge-runtime
 *
 * R04: an office cleaned every weekday by a crew for one fixed $3,500 a month, due in 30 days. Twelve months are twelve fees,
 * whatever a month holds: four weeks or five, closed days, two cleaners or four. A month paused throughout is a question for the
 * Owner, and Recurring counts the fee once (docs/recurring/05-money.md).
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { accept, begin, BID, contractOf, draftFor, FIXED, property, revision, SCOPE, settle, setup, type S } from "../tests/commercialHarness";
import { NOW, refusal, withLinkSecret } from "../tests/harness";
import { visitDays } from "../tests/recurringReference";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockEmails } from "./lib/messaging/email";

vi.setConfig({ testTimeout: 120_000 });
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("EMAIL_PROVIDER", "mock");
  vi.stubEnv("RECURRING_WORKSPACE", "on");
  mockEmails.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
const soon = async (s: S) => {
  for (let i = 0; i < 12; i += 1) {
    vi.advanceTimersByTime(5);
    await s.t.finishInProgressScheduledFunctions();
  }
};
const WEEKDAYS = { kind: "weekly" as const, weekdays: [1, 2, 3, 4, 5] };

async function office() {
  const s = await setup();
  const draftId = await draftFor(s, [{ key: "hq", propertyId: await property(s, "1 Main St"), matrix: SCOPE, cadence: WEEKDAYS as never }], s.as, FIXED);
  const saved = await s.as.mutation(api.commercialBids.save, { companyId: s.companyId, draftId, siteKey: "hq", name: "Five evenings", input: { ...BID, visitsPerWeek: 5 } });
  await s.as.mutation(api.commercialBids.apply, { companyId: s.companyId, bidId: saved.bidId, revision: await revision(s, draftId), basis: "custom", customCents: 350_000, reason: "Agreed" });
  const { setupId, page } = await accept(s, draftId);
  const planId = await begin(s, setupId, "hq", "2027-04-01");
  await settle(s.t);
  return { s, setupId, page, planId, contractId: await contractOf(s, setupId), ref: `sales:${planId}` };
}
const invoices = (s: S) => s.t.run(async (ctx) => (await ctx.db.query("invoices").collect()).filter((row) => row.status !== "void"));
const monthly = async (s: S, contractId: Id<"serviceContracts">, year: number, month0: number) => {
  for (const day of [1, 1, 15]) {
    vi.setSystemTime(Date.UTC(year, month0, day, 18));
    await s.t.mutation(internal.plans.sweep, {});
    await s.t.mutation(internal.commercialBilling.one, { contractId });
    await soon(s);
  }
};

it("is $42,000 over twelve months, one fee in each, for every weekday worked", async () => {
  await withLinkSecret(async () => {
    const { s, page, planId, contractId, ref } = await office();
    expect(page.content.terms.fixedFee).toMatchObject({ cents: 350_000 });
    for (let month = 0; month < 12; month += 1) await monthly(s, contractId, 2027, 3 + month);
    const fees = (await invoices(s)).filter((row) => row.contractFee && row.contractFee.period <= "2028-03");
    expect(fees.map((row) => row.contractFee!.period)).toEqual(["2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11", "2027-12", "2028-01", "2028-02", "2028-03"]);
    expect(new Set(fees.map((row) => row.totals.totalCents))).toEqual(new Set([350_000]));
    expect(fees.reduce((sum, row) => sum + row.totals.totalCents, 0)).toBe(4_200_000);
    // Every weekday has its visit, and no visit and no cleaner has a bill.
    const days = await s.t.run(async (ctx) => (await ctx.db.query("planVisits").withIndex("by_plan_date", (q) => q.eq("planId", planId)).collect()).filter((row) => row.state === "scheduled").map((row) => row.date));
    const through = "2028-03-31";
    expect(days.filter((day) => day <= through)).toEqual(visitDays({ weekdays: [1, 2, 3, 4, 5], everyWeeks: 1 }, "2027-04-01", through));
    expect((await invoices(s)).filter((row) => row.jobId || row.coveredJobIds?.length)).toEqual([]);
    const first = (await s.t.run((ctx) => ctx.db.query("jobs").collect()))[0]!;
    await s.t.run((ctx) => ctx.db.patch(first._id, { status: "completed" }));
    expect(await refusal(s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId: first._id }))).toMatch(/fixed monthly fee/);
    // Due 30 days after it is sent, as the contract says.
    const sent = fees.at(-1)!;
    await s.as.mutation(api.finance.issueInvoice, { companyId: s.companyId, invoiceId: sent._id, revision: sent.revision, dueDate: null });
    const open = (await s.t.run((ctx) => ctx.db.get(sent._id)))!;
    expect(Math.floor((open.dueAt! - open.issuedAt!) / 86_400_000)).toBe(30);
    // Recurring says the same fee once.
    await s.t.mutation(internal.recurringSweep.refresh, { ref });
    const plan = await s.as.query(api.recurring.plan, { companyId: s.companyId, ref });
    expect(plan).toMatchObject({ basis: "contract_fee", unit: "month", cents: 350_000 });
    expect((await s.as.query(api.recurring.overview, { companyId: s.companyId, asOf: Date.now() })).money!.monthlyCents).toBe(350_000);
  });
});

it("asks the Owner about a month paused throughout, once, and bills the next as agreed", async () => {
  await withLinkSecret(async () => {
    const { s, planId, contractId } = await office();
    await monthly(s, contractId, 2027, 3);
    await s.as.mutation(api.plans.pause, { companyId: s.companyId, planId, from: "2027-05-01", until: "2027-05-31", reason: "Office closed in May" });
    await soon(s);
    await monthly(s, contractId, 2027, 4);
    await monthly(s, contractId, 2027, 5);
    expect((await invoices(s)).map((row) => [row.contractFee!.period, row.totals.totalCents])).toEqual([["2027-04", 350_000], ["2027-06", 350_000]]);
    const asked = (await s.t.run((ctx) => ctx.db.query("tasks").collect())).filter((task) => task.key?.startsWith("contract-fee-paused:"));
    expect(asked).toHaveLength(1);
  });
});
