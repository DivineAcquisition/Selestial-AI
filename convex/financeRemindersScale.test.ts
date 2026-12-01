/**
 * @vitest-environment edge-runtime
 *
 * Payment reminders reach every open invoice (platform review P5-006). The hourly sweep read the first 500 open
 * invoices of all companies; invoices it skips (a company with reminders off, a step already prepared) stay in that
 * list, so an invoice past them never had its reminder prepared.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchJob, dispatchPlace, NOW, runSteps, start } from "../tests/harness";
import { api, internal } from "./_generated/api";

const DAY = 86_400_000;

describe("payment reminders across many companies", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
    process.env.LINK_ORIGIN = "https://link.selestial.test";
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["ACTION_LINK_SECRET", "LINK_ORIGIN"]) delete process.env[name];
  });

  it("prepares the reminder for an invoice however many skipped invoices come before it", async () => {
    const t = start();
    // Another company with reminders off and 500 open invoices due earlier.
    const other = await company(t, "owner-b", "Beta Cleaning");
    await other.as.mutation(api.financeMessages.saveReminders, { companyId: other.companyId, remindersOn: false, replyTo: null });
    const otherPlace = await dispatchPlace(other.as, other.companyId);
    await t.run(async (ctx) => {
      for (let i = 0; i < 500; i += 1) {
        await ctx.db.insert("invoices", { companyId: other.companyId, customerId: otherPlace.customerId, number: `B-${i}`, status: "open", lines: [], taxRateBps: 0, totals: { subtotalCents: 10000, discountCents: 0, taxCents: 0, totalCents: 10000, paidCents: 0, refundedCents: 0, creditedCents: 0, balanceCents: 10000, processingCents: 0 }, revision: 0, issuedAt: NOW - 10 * DAY, dueAt: NOW - 5 * DAY + i, createdAt: NOW - 10 * DAY, updatedAt: NOW - 10 * DAY } as never);
      }
    });
    // This company's invoice, issued today with 7-day terms.
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const place = await dispatchPlace(as, companyId);
    await t.run(async (ctx) => ctx.db.patch(place.customerId, { email: "dana@example.com" }));
    const jobId = await dispatchJob(as, companyId, place, { priceCents: 24000 });
    await t.run(async (ctx) => ctx.db.patch(jobId, { status: "completed" }));
    const { invoiceId } = await as.mutation(api.finance.createInvoice, { companyId, jobId });
    const draft = await as.query(api.finance.invoice, { companyId, invoiceId });
    await as.mutation(api.finance.issueInvoice, { companyId, invoiceId, revision: draft.revision, dueDate: null });

    vi.setSystemTime(NOW + 5 * DAY); // inside the 3-day window before it is due
    await t.mutation(internal.financeMessages.sweep, {});
    await runSteps(t, { "financeMessages:sweep": internal.financeMessages.sweep, "financeMessages:sweepDrafts": internal.financeMessages.sweepDrafts });
    const queue = await as.query(api.financeMessages.queue, { companyId });
    expect(queue.waiting.map((row) => row.stage)).toEqual(["before_due"]);
  });
});
