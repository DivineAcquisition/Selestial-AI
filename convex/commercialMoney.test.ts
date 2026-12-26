/**
 * @vitest-environment edge-runtime
 *
 * The rest of a commercial contract's life: its monthly fee, each site's month beside its bid, inspections and the client's
 * report, and the end of its term. Through the same proposal, acceptance and start a client goes through.
 *
 * CONTRACT_SCREENS_OUT records this backend's own answers for the visual check (tests/visual/app.mjs "commercial-money").
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, begin, BID, draftFor, property, revision, SCOPE, setup, shifts, type S } from "../tests/commercialHarness";
import { addMember, company, NOW, readyMessaging, refusal, start, withLinkSecret } from "../tests/harness";
import { flush } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockEmails } from "./lib/messaging/email";
import { generateVisits } from "./lib/sales/plans";

const HOUR = 3_600_000;
const FIXED = { invoiceFrequency: "fixed_monthly", fixedMonthly: { timing: "start", partMonth: "days" } };
const at = (iso: string) => vi.setSystemTime(Date.parse(iso));

/** A site priced from a $2,000 bid, on a proposal with these terms. */
async function priced(s: S, sites: string[], terms: Record<string, unknown> = FIXED, monthly = 200_000) {
  const rows = [];
  for (const [i, key] of sites.entries()) rows.push({ key, propertyId: await property(s, `${i + 1} Main St`), matrix: SCOPE });
  const draftId = await draftFor(s, rows, s.as, terms);
  for (const { key } of rows) {
    const saved = await s.as.mutation(api.commercialBids.save, { companyId: s.companyId, draftId, siteKey: key, name: "Three evenings", input: BID });
    await s.as.mutation(api.commercialBids.apply, { companyId: s.companyId, bidId: saved.bidId, revision: await revision(s, draftId), basis: monthly === 200_000 ? "direct" : "custom", ...(monthly === 200_000 ? {} : { customCents: monthly, reason: "Agreed" }) });
  }
  return { draftId, rows };
}
const contractOf = async (s: S, setupId: Id<"serviceSetups">) => (await s.as.query(api.commercialContracts.forSetup, { companyId: s.companyId, setupId }))!._id;
const invoices = (s: S) => s.t.run(async (ctx) => (await ctx.db.query("invoices").collect()).map((row) => ({ id: row._id, status: row.status, cents: row.totals.totalCents, period: row.contractFee?.period ?? null, lines: row.lines.map((line) => [line.description, line.amountCents]) })));
const run = async (s: S, contractId: Id<"serviceContracts">) => s.t.mutation(internal.commercialBilling.one, { contractId });
const month = async (s: S, contractId: Id<"serviceContracts">, shown: string) => {
  const answer = await s.as.query(api.commercialBilling.month, { companyId: s.companyId, contractId, month: shown });
  if (!answer.allowed) throw new Error("expected the month");
  return answer;
};
/** A finished visit, with the crew's own time and checklist. */
async function finish(s: S, jobId: Id<"jobs">, options: { hours?: number; issue?: string } = {}) {
  await s.t.run(async (ctx) => {
    const job = (await ctx.db.get(jobId))!;
    const cleaners = (await ctx.db.query("cleaners").collect()).slice(0, 2);
    for (const cleaner of cleaners) {
      const assignmentId = await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: cleaner._id, status: "accepted", scope: job.scope, payCents: 4_000, offeredAt: Date.now(), respondBy: Date.now(), jobStartsAt: job.startsAt });
      if (options.hours !== undefined) await ctx.db.insert("timeEntries", { companyId: s.companyId, jobId, assignmentId, cleanerId: cleaner._id, kind: "work", startedAt: job.startsAt, endedAt: job.startsAt + options.hours * HOUR, startVia: "link", endVia: "link", revision: 1, createdAt: Date.now(), updatedAt: Date.now() });
    }
    for (const item of (await ctx.db.query("checklistItems").collect()).filter((row) => row.jobId === jobId)) await ctx.db.patch(item._id, { state: "done" });
    await ctx.db.patch(jobId, { status: "completed", completionReportedAt: job.endsAt });
  });
}

describe("a commercial contract's money and term", () => {
  // The first call loads the whole backend, which is not what any one test measures.
  beforeAll(async () => void (await company(start(), "warm-up", "Warm Up")), 30_000);
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.EMAIL_PROVIDER = "mock";
    mockEmails.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.EMAIL_PROVIDER;
  });

  it("bills one fixed fee a month, says so to the client and in the agreement, and never bills a visit in it", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const { draftId } = await priced(s, ["hq"]);
      const { setupId, page, agreementId } = await accept(s, draftId);
      expect(page.content.terms.fixedFee).toEqual({ cents: 200_000, timing: "start", partMonth: "days", split: [{ siteKey: "hq", cents: 200_000 }] });
      expect(page.content.terms.invoiceFrequency).toContain("$2,000.00 a month, a fixed fee invoiced at the start of each month.");
      const agreement = await s.t.run(async (ctx) => (await ctx.db.query("agreementVersions").collect()).filter((row) => row.agreementId === agreementId).map((row) => row.markdown).join("\n"));
      expect(agreement).toContain("The price is $2,000.00 a month, a fixed fee invoiced at the start of each month. A month with service for only part of it is billed by the day. Invoices are due");
      expect(agreement).not.toMatch(/The price is [^.]*per visit/);

      const planId = await begin(s, setupId, "hq"); // March 29
      const contractId = await contractOf(s, setupId);
      expect((await s.t.run((ctx) => ctx.db.get(planId)))!.billing).toBe("fixed_monthly");
      await run(s, contractId);
      expect(await invoices(s)).toEqual([]);

      at("2027-03-29T18:00:00Z");
      await run(s, contractId);
      await run(s, contractId);
      expect(await invoices(s)).toEqual([expect.objectContaining({ status: "draft", period: "2027-03", cents: 19_355, lines: [["Monthly cleaning · HQ · March 2027 (3 of 31 days)", 19_355]] })]);
      const days = await shifts(s, planId);
      await finish(s, days["2027-03-29"]!.jobId, { hours: 2 });
      expect((await s.as.query(api.finance.invoiceSources, { companyId: s.companyId })).jobs).toEqual([]);
      expect(await refusal(s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId: days["2027-03-29"]!.jobId }))).toMatch(/part of a fixed monthly fee/);

      at("2027-04-01T12:00:00Z");
      await s.t.mutation(internal.plans.generateOne, { planId });
      await run(s, contractId);
      expect((await invoices(s)).map((row) => [row.period, row.cents])).toEqual([["2027-03", 19_355], ["2027-04", 200_000]]);

      // A voided month is a person's to bill again, once.
      const april = (await invoices(s))[1]!.id;
      await s.t.run((ctx) => ctx.db.patch(april, { status: "void", voided: { at: Date.now(), reason: "Wrong client name" } }));
      await run(s, contractId);
      expect(await invoices(s)).toHaveLength(2);
      const again = await s.as.mutation(api.commercialBilling.draftAgain, { companyId: s.companyId, contractId, month: "2027-04" });
      expect(again.existing).toBe(false);
      expect(await s.as.mutation(api.commercialBilling.draftAgain, { companyId: s.companyId, contractId, month: "2027-04" })).toEqual({ invoiceId: again.invoiceId, existing: true });
      expect((await invoices(s)).filter((row) => row.status !== "void")).toHaveLength(2);
    });
  });

  it("waits for the choices a fixed fee needs, and is refused on a plan without it", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const { draftId } = await priced(s, ["hq"], { invoiceFrequency: "fixed_monthly" });
      const saved = await s.as.mutation(api.proposals.saveVersion, { companyId: s.companyId, draftId, revision: await revision(s, draftId) });
      expect(saved.unresolved).toEqual(["Choose whether the monthly fee is invoiced at the start or the end of the month", "Choose how a part month is billed"]);
      const launch = await setup("essentials");
      expect(await refusal(draftFor(launch, [{ key: "hq", propertyId: await property(launch, "1 Main St") }], launch.as, FIXED))).toMatch(/Launch|plan/);
    });
  });

  it("keeps one price for two sites undivided until the Owner divides it, and bills a site that starts late", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const { draftId } = await priced(s, ["hq", "annex"], { ...FIXED, fixedMonthly: { timing: "start", partMonth: "days", cents: 360_000 } });
      const { setupId } = await accept(s, draftId);
      await begin(s, setupId, "hq", "2027-04-01");
      const contractId = await contractOf(s, setupId);
      at("2027-04-01T12:00:00Z");
      await run(s, contractId);
      await run(s, contractId);
      // The annex isn't in service, and nobody has said what part of the price is the HQ's: nothing is billed on a guess.
      expect(await invoices(s)).toEqual([]);
      expect((await month(s, contractId, "2027-04")).held).toMatch(/Divide the fee/);
      expect(await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.key?.startsWith("contract-fee-held:")).length)).toBe(1);
      const [hq] = (await month(s, contractId, "2027-04")).sites;
      expect(hq!.money).toMatchObject({ pending: true, scheduledCents: null, earnedCents: null, invoicedCents: 0 });
      expect(hq!.result).toBeNull();
      expect(hq!.waiting[0]).toMatch(/hasn't been divided/);

      const divide = (hqCents: number) => s.as.mutation(api.commercialBilling.divideFee, { companyId: s.companyId, contractId, version: 1, split: [{ siteKey: "hq", cents: hqCents }, { siteKey: "annex", cents: 160_000 }] });
      expect(await refusal(divide(100_000))).toMatch(/come to \$2,600.00, and the fee is \$3,600.00/);
      await divide(200_000);
      expect(await refusal(divide(200_000))).toMatch(/already divided/);
      expect((await month(s, contractId, "2027-04")).sites[0]!.money).toMatchObject({ pending: false, scheduledCents: 200_000, earnedCents: 0 });

      await run(s, contractId);
      expect((await invoices(s)).map((row) => row.lines)).toEqual([[["Monthly cleaning · HQ · April 2027", 200_000]]]);

      at("2027-05-01T12:00:00Z");
      await run(s, contractId);
      expect((await invoices(s)).find((row) => row.period === "2027-05")!.lines).toEqual([["Monthly cleaning · HQ · May 2027", 200_000]]);
      // The annex starts on the 17th: an untouched draft gains its part of the month.
      await begin(s, setupId, "annex", "2027-05-17");
      await run(s, contractId);
      expect((await invoices(s)).find((row) => row.period === "2027-05")!.lines).toEqual([["Monthly cleaning · HQ · May 2027", 200_000], ["Monthly cleaning · ANNEX · May 2027 (15 of 31 days)", 77_419]]);
    });
  });

  it("bills an undivided price once every site is in service", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const { draftId } = await priced(s, ["hq", "annex"], { ...FIXED, fixedMonthly: { timing: "end", partMonth: "days", cents: 360_000 } });
      const { setupId } = await accept(s, draftId);
      await begin(s, setupId, "hq", "2027-04-16");
      await begin(s, setupId, "annex", "2027-04-16");
      const contractId = await contractOf(s, setupId);
      at("2027-04-30T12:00:00Z");
      await run(s, contractId);
      expect(await invoices(s)).toEqual([]);
      at("2027-05-01T12:00:00Z");
      await run(s, contractId);
      expect((await invoices(s)).map((row) => row.lines)).toEqual([[["Monthly cleaning · April 2027 (15 of 30 days)", 180_000]]]);
    });
  });

  it("leaves an issued month alone when service changes in it, and asks a person once", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const { draftId } = await priced(s, ["hq", "annex"]);
      const { setupId } = await accept(s, draftId);
      await begin(s, setupId, "hq", "2027-04-01");
      const contractId = await contractOf(s, setupId);
      at("2027-04-01T12:00:00Z");
      await run(s, contractId);
      const id = (await invoices(s))[0]!.id;
      await s.t.run((ctx) => ctx.db.patch(id, { status: "open", issuedAt: Date.now() }));
      await begin(s, setupId, "annex", "2027-04-16");
      await run(s, contractId);
      await run(s, contractId);
      expect((await invoices(s))[0]!.cents).toBe(200_000);
      const tasks = await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.key?.startsWith("contract-fee-changed:")));
      expect(tasks).toHaveLength(1);
    });
  });

  it("compares a month with its bid only when the hours and costs are known, and keeps four amounts apart", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const { draftId, rows } = await priced(s, ["hq"], { invoiceFrequency: "monthly" });
      const { setupId } = await accept(s, draftId);
      const planId = await begin(s, setupId, "hq", "2027-03-29");
      const contractId = await contractOf(s, setupId);
      at("2027-03-31T12:00:00Z");
      const days = await shifts(s, planId);
      await finish(s, days["2027-03-29"]!.jobId, { hours: 2.5 });
      await finish(s, days["2027-03-31"]!.jobId);
      at("2027-04-02T12:00:00Z");
      const site = async () => (await month(s, contractId, "2027-03")).sites[0]!;
      let march = await site();
      expect(march.bid).toMatchObject({ name: "Three evenings", monthlyCents: 200_000, marginPercent: 30 });
      expect(march.visits).toMatchObject({ scheduled: 2, done: 2 });
      expect(march.hours).toEqual({ actual: null, recorded: 5, missing: 2, bid: 8 });
      expect(march.supplies.cents).toBeNull();
      expect(march.result).toBeNull();
      expect(march.waiting).toEqual(["2 records of cleaners' time are missing or still open.", "No supplies or other costs are recorded for this site this month."]);
      expect(march.money).toEqual({ pending: false, scheduledCents: 30_770, earnedCents: 30_770, draftedCents: 0, invoicedCents: 0, collectedCents: 0 });

      await s.t.run(async (ctx) => {
        for (const row of (await ctx.db.query("assignments").collect()).filter((a) => a.jobId === days["2027-03-31"]!.jobId && a.payCents === 4_000)) await ctx.db.insert("timeEntries", { companyId: s.companyId, jobId: row.jobId, assignmentId: row._id, cleanerId: row.cleanerId, kind: "work", startedAt: Date.now() - 3 * HOUR, endedAt: Date.now() - HOUR, startVia: "office", endVia: "office", revision: 1, createdAt: Date.now(), updatedAt: Date.now() });
        await ctx.db.insert("expenses", { companyId: s.companyId, status: "recorded", source: "manual", spentOn: "2027-03-30", amountCents: 4_000, categoryId: "supplies", link: { kind: "property", propertyId: rows[0]!.propertyId }, revision: 1, createdAt: Date.now(), updatedAt: Date.now() });
      });
      march = await site();
      // 9 hours at the bid's $24, and $40 of supplies, against $307.70 earned.
      expect(march.hours).toMatchObject({ actual: 9, bid: 8, missing: 0 });
      expect(march.result).toMatchObject({ costCents: 25_600, profitCents: 5_170, excessHours: 1 });

      await s.t.mutation(internal.plans.generateOne, { planId });
      expect((await site()).money).toMatchObject({ earnedCents: 30_770, draftedCents: 30_770, invoicedCents: 0 });
      const invoice = (await invoices(s))[0]!;
      await s.t.run(async (ctx) => {
        const row = (await ctx.db.get(invoice.id))!;
        await ctx.db.patch(invoice.id, { status: "open", totals: { ...row.totals, paidCents: 10_000, balanceCents: row.totals.totalCents - 10_000 } });
      });
      expect((await site()).money).toMatchObject({ draftedCents: 0, invoicedCents: 30_770, collectedCents: 10_000 });

      const manager = await addMember(s.t, s.as, s.companyId, "manager-c", "manager");
      await refusal(manager.query(api.commercialBilling.month, { companyId: s.companyId, contractId, month: "2027-03" }));
      const list = await manager.query(api.commercialBilling.contracts, { companyId: s.companyId });
      expect(list.allowed && list.rows[0]).toMatchObject({ fee: null, renewal: { endsOn: "2028-03-28" } });
    });
  });

  it("changes a fee only for a later month the client agreed to", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const { draftId } = await priced(s, ["hq"]);
      const { setupId } = await accept(s, draftId);
      await begin(s, setupId, "hq", "2027-04-01");
      const contractId = await contractOf(s, setupId);
      at("2027-04-05T12:00:00Z");
      await run(s, contractId);
      const change = (fields: Record<string, unknown> = {}, as = s.as) => as.mutation(api.commercialBilling.changeFee, { companyId: s.companyId, contractId, version: 1, cents: 220_000, from: "2027-05", clientAgreed: "Email from Jo Park, April 4", ...fields } as never);
      expect(await refusal(change({ from: "2027-04" }))).toMatch(/later month/);
      expect(await refusal(change({ clientAgreed: "" }))).toMatch(/client agreed/i);
      await refusal(change({}, await addMember(s.t, s.as, s.companyId, "manager-c", "manager")));
      await change();
      expect(await refusal(change())).toMatch(/changed after you opened/);
      at("2027-05-01T12:00:00Z");
      await run(s, contractId);
      expect((await invoices(s)).map((row) => [row.period, row.cents])).toEqual([["2027-04", 200_000], ["2027-05", 220_000]]);
    });
  });

  it("reminds the company at 90, 60 and 30 days as one task, and changes nothing when a person decides", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const { draftId } = await priced(s, ["hq"]);
      const { setupId, agreementId } = await accept(s, draftId);
      const planId = await begin(s, setupId, "hq", "2027-04-01");
      const contractId = await contractOf(s, setupId);
      const tasks = () => s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.key?.startsWith("contract-renewal:") || row.key?.startsWith("agreement-renewal:")));
      // 12 months from April 1, 2027, until the agreement records its own date.
      expect((await s.as.query(api.commercialBilling.renewal, { companyId: s.companyId, contractId }))!.view).toMatchObject({ endsOn: "2028-03-31", from: "proposal", reminderDays: [90, 60, 30] });
      await s.t.run(async (ctx) => {
        const agreement = (await ctx.db.get(agreementId))!;
        await ctx.db.patch(agreementId, { lifecycle: { ...agreement.lifecycle, effectiveOn: "2027-04-01", renewalOn: "2028-04-01" } });
      });
      at("2028-01-02T12:00:00Z"); // 90 days
      expect(await run(s, contractId)).toMatchObject({ reminded: true });
      expect(await run(s, contractId)).toMatchObject({ reminded: false });
      const [first] = await tasks();
      expect(first).toMatchObject({ status: "open", nextAction: expect.stringContaining("in 90 days") });

      const owner = (await s.as.query(api.commercialBilling.renewal, { companyId: s.companyId, contractId }))!.members[0]!;
      await s.as.mutation(api.commercialBilling.planRenewal, { companyId: s.companyId, contractId, endsOn: "2028-04-01", reminderDays: [45, 30], ownerId: owner.id, note: "Jo wants a price for the annex." });
      at("2028-02-16T12:00:00Z"); // 45 days
      expect(await run(s, contractId)).toMatchObject({ reminded: true });
      // The agreement's own 30-day reminder isn't a second one.
      at("2028-03-05T12:00:00Z");
      await s.t.mutation(internal.agreementRenewals.sweep, {});
      expect(await run(s, contractId)).toMatchObject({ reminded: true });
      const now = await tasks();
      expect(now).toHaveLength(1);
      expect(now[0]!.nextAction).toMatch(new RegExp(`${owner.name}: decide .* in 27 days.*annex`));

      const before = await s.t.run(async (ctx) => JSON.stringify([await ctx.db.get(planId), await ctx.db.get(agreementId), await ctx.db.query("contractFees").collect()]));
      await s.as.mutation(api.commercialBilling.decideRenewal, { companyId: s.companyId, contractId, endsOn: "2028-04-01", decision: "renew", note: "Same terms" });
      expect((await tasks())[0]).toMatchObject({ status: "done", outcome: "Renew it. Same terms" });
      expect(await s.t.run(async (ctx) => JSON.stringify([await ctx.db.get(planId), await ctx.db.get(agreementId), await ctx.db.query("contractFees").collect()]))).toBe(before);
      expect(mockEmails).toEqual([]);
    });
  });

  it("inspects only what was due, sends each issue to one case, and reports it to the client without the inside of the company", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const { t, as, companyId } = s;
      const { draftId, rows } = await priced(s, ["hq"]);
      const { setupId } = await accept(s, draftId);
      const planId = await begin(s, setupId, "hq", "2027-04-02");
      const contractId = await contractOf(s, setupId);
      await t.run((ctx) => ctx.db.patch(rows[0]!.propertyId, { label: "Northwind HQ" }));
      const days = await shifts(s, planId);
      const jobId = days["2027-04-02"]!.jobId;
      expect(await refusal(as.mutation(api.commercialInspections.save, { companyId, jobId, revision: 0, items: [], finish: false }))).toMatch(/once it has started/);
      at("2027-04-03T15:00:00Z");
      await finish(s, jobId, { hours: 2 });
      // Quality's standard for this building asks for an inspection of every visit.
      await t.run(async (ctx) => {
        const from = { level: "property" as const, version: 1, name: "Northwind HQ" };
        const requirement = { id: "site-inspection", kind: "inspection" as const, label: "Inspect the visit", level: "required" as const, responsible: "office" as const, phase: "after" as const };
        const job = (await ctx.db.get(jobId))!;
        await ctx.db.insert("qualityReviews", { companyId, jobId, customerId: job.customerId, propertyId: job.propertyId, round: 1, key: `review:${jobId}:1`, status: "needs_decision", standard: { asOf: 0, resolvedAt: 0, sources: [from], requirements: [{ requirement, from }], waived: [] }, results: [{ requirementId: "site-inspection", label: "Inspect the visit", level: "required", responsible: "office", outcome: "unverifiable", detail: "An inspection is due.", sources: [] }], completeness: { required: 1, met: 0, missing: 0, contradictory: 0, unverifiable: 1, advisoryGaps: 0 }, flags: [], summary: "", checked: [], found: [], next: [], evidenceStamp: "", createdAt: Date.now(), updatedAt: Date.now() });
        await ctx.db.insert("careRequests", { companyId, customerId: job.customerId, authority: { as: "client", name: "Jo Park", roles: ["primary"], propertyIds: [] }, propertyId: job.propertyId, conversation: { channel: "email", address: "ops@northwind.example" }, category: "complaint", summary: "Restrooms", requestedOutcome: "Fix", ask: {}, status: "in_progress", owner: { kind: "care" }, urgency: "normal", facts: [], lastCustomerAt: 0, updatesSent: 0, reopened: [], version: 1, reader: "rules", origin: "email", createdAt: 0, updatedAt: 0 });
      });
      const list = async () => {
        const answer = await as.query(api.commercialInspections.forProperty, { companyId, propertyId: rows[0]!.propertyId, asOf: Date.now() });
        if (!answer.allowed) throw new Error("expected the visits");
        return answer.visits;
      };
      expect((await list())[0]).toMatchObject({ jobId, due: true, inspection: null });
      const form = (await as.query(api.commercialInspections.forJob, { companyId, jobId }))!;
      // Friday, April 2: the day's own work, with the month's floors and the quarter's carpet. Not Wednesday's glass.
      expect(form.items.map((item) => item.label)).toEqual(["Empty trash", "Clean restrooms", "Dust surfaces", "Detail floors", "Extract carpet"]);
      const answers = (outcomes: string[]) => form.items.map((item, i) => ({ itemId: item.itemId, ...(outcomes[i] ? { outcome: outcomes[i] } : {}), ...(outcomes[i] === "issue" ? { note: "Mirror streaked, Ana to redo" } : {}) }));
      const save = (outcomes: string[], more: Record<string, unknown> = {}) => as.mutation(api.commercialInspections.save, { companyId, jobId, revision: 0, items: answers(outcomes), finish: true, ...more } as never) as Promise<{ revision: number; caseId: Id<"qualityCases"> | null }>;
      expect(await refusal(save(["pass", "issue"]))).toMatch(/3 tasks have no answer yet/);
      expect(await refusal(save(["pass", "issue", "pass", "unavailable", "not_applicable"]))).toMatch(/who puts the issues right/);
      const member = form.members[0]!;
      const done = await save(["pass", "issue", "pass", "unavailable", "not_applicable"], { corrective: { ownerId: member.id, dueAt: Date.now() + 48 * HOUR } });
      expect(await refusal(save(["pass"], { revision: 1 }))).toMatch(/finished/);
      const read = await t.run(async (ctx) => ({ row: (await ctx.db.get(done.caseId!))!, cases: await ctx.db.query("qualityCases").collect(), care: (await ctx.db.query("careRequests").collect())[0]!, review: (await ctx.db.query("qualityReviews").collect()).find((r) => r.key === `review:${jobId}:1`)! }));
      expect(read.cases).toHaveLength(1);
      expect(read.row).toMatchObject({ jobId, ownerId: member.id, dueAt: Date.now() + 48 * HOUR });
      expect(read.care.qualityCaseId).toBe(done.caseId);
      expect(read.review.results[0]).toMatchObject({ outcome: "met", detail: expect.stringContaining("2 passed, 1 with an issue") });
      expect((await list())[0]).toMatchObject({ due: false, inspection: { status: "complete", corrective: { owner: member.name, open: true } } });

      // The client's report.
      const report = async () => {
        const answer = await as.query(api.commercialReports.preview, { companyId, contractId, month: "2027-04" });
        if (!answer.allowed) throw new Error("expected the report");
        return answer;
      };
      await as.mutation(api.commercialReports.saveNote, { companyId, contractId, month: "2027-04", revision: 0, note: "Thank you for a good first week." });
      const shown = await report();
      expect(shown.email.body).toContain("Thank you for a good first week.");
      expect(shown.email.body).toContain("Service report for April 2027, up to Apr 3");
      expect(shown.email.body).toContain("- Visits: 1 of 1 planned were completed.");
      expect(shown.email.body).toContain("Apr 2, Clean restrooms: being put right.");
      expect(shown.email.body).toContain("- Detail floors: done.");
      expect(shown.email.body).not.toMatch(/Ana|Bo\b|streaked|\$|margin|Lobby doors|case/i);
      expect(mockEmails).toEqual([]);
      const to = shown.people[0]!;
      const send = (bindsTo: string) => as.mutation(api.commercialReports.send, { companyId, contractId, month: "2027-04", contactId: to.contactId, to: to.to, bindsTo });
      // Something changed after it was read: nothing goes.
      await t.run((ctx) => ctx.db.patch(done.caseId!, { stage: "closed", closedAt: Date.now(), outcome: { code: "handled_by_person", by: { kind: "system" }, at: Date.now() } }));
      expect(await refusal(send(to.bindsTo))).toMatch(/Something changed since you reviewed/);
      // Without an address to send from it says so and sends nothing.
      expect((await report()).people[0]!.problem).toMatch(/address messages are sent from/);
      await readyMessaging(t, companyId, "Cobalt Cleaning");
      await t.run(async (ctx) => {
        const profile = (await ctx.db.query("complianceProfiles").collect()).find((row) => row.companyId === companyId)!;
        await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, emailFromAddress: "hello@cobalt.example" } });
      });
      expect((await report()).people[0]!.problem).toMatch(/no recorded permission/);
      await as.mutation(api.consent.record, { companyId, recipient: { kind: "customer", id: s.customerId }, channel: "email", category: "operational", status: "granted", source: "web_form" });
      const fresh = await report();
      expect(fresh.people[0]!.problem).toBeNull();
      expect(fresh.email.body).toContain("Clean restrooms: put right.");
      await send(fresh.people[0]!.bindsTo);
      expect((await send(fresh.people[0]!.bindsTo)).repeated).toBe(true);
      await flush(t);
      expect(mockEmails.filter((row) => row.to === "ops@northwind.example" && /service report/.test(row.subject))).toHaveLength(1);
      const office = await addMember(t, as, companyId, "olly", "office");
      await refusal(office.query(api.commercialReports.preview, { companyId, contractId, month: "2027-04" }));

      if (process.env.CONTRACT_SCREENS_OUT) {
        await t.run(async (ctx) => generateVisits(ctx, (await ctx.db.get(planId))!, { kind: "system" }));
        await run(s, contractId);
        const answers = {
          setupId,
          contractId,
          propertyId: rows[0]!.propertyId,
          jobId,
          "proposals:setup": await as.query(api.proposals.setup, { companyId, setupId }),
          "commercialContracts:forSetup": await as.query(api.commercialContracts.forSetup, { companyId, setupId }),
          "commercialBilling:contracts": await as.query(api.commercialBilling.contracts, { companyId }),
          "commercialBilling:month": await month(s, contractId, "2027-04"),
          "commercialBilling:renewal": await as.query(api.commercialBilling.renewal, { companyId, contractId }),
          "commercialReports:preview": await report(),
          // Beside it, the same visit as it was before the inspection, so both states are drawn.
          "commercialInspections:forProperty": { allowed: true, canManage: true, timezone: "America/Chicago", visits: [{ jobId: "visual-visit", startsAt: Date.parse("2027-04-05T23:00:00Z"), status: "completed", due: true, inspection: null }, ...(await list())] },
          "commercialInspections:forJob": { ...form, status: null },
        };
        writeFileSync(process.env.CONTRACT_SCREENS_OUT, `${JSON.stringify(answers, null, 1)}\n`);
      }
    });
  });
});
