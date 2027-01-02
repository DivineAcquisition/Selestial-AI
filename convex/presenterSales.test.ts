/** @vitest-environment edge-runtime */
/**
 * The presenter demo's Sales scenario (convex/lib/presenter/scenarios/sales.ts): a text from a new prospect becomes
 * a quote the Owner approves, the customer accepts on the quote page, and the visit is booked and staffed, every
 * step through the product's own doors and every message only in the demo outbox.
 */
import { describe, expect, it, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { start, type T } from "../tests/harness";
import { playScenario, presenter, resetAs, demoBackendForEachTest } from "../tests/presenterHarness";

demoBackendForEachTest();

/** A reset builds a whole company: these run longer than a unit test. */
const LONG = 120_000;

/** The presenter's own step: approve what Sales has waiting, in Approvals, as the Owner would. */
async function approveSales(t: T, companyId: Id<"companies">) {
  const as = t.withIdentity(presenter);
  const pending = (await as.query(api.approvals.list, { companyId })).filter((row) => row.status === "pending" && row.action === "sales.reply_and_quote");
  expect(pending.length).toBeGreaterThan(0);
  for (const row of pending) await as.mutation(api.approvals.decide, { companyId, approvalId: row._id, decision: "approved" });
}

async function salesRecords(t: T, companyId: Id<"companies">) {
  return t.run(async (ctx) => {
    const of = <R extends { companyId?: Id<"companies"> }>(rows: R[]) => rows.filter((row) => row.companyId === companyId);
    return {
      opportunities: of(await ctx.db.query("salesOpportunities").collect()),
      bookings: of(await ctx.db.query("bookings").collect()),
      jobs: of(await ctx.db.query("jobs").collect()),
      assignments: of(await ctx.db.query("assignments").collect()),
      customers: of(await ctx.db.query("customers").collect()),
      quotes: of(await ctx.db.query("salesQuotes").collect()),
    };
  });
}

describe("the Sales scenario", () => {
  it("seeds the Owner's own deals in every stage", async () => {
    const t = start();
    const made = await resetAs(t);
    expect(made.counts.salesDeals).toBe(5);
    const rows = (await salesRecords(t, made.companyId)).opportunities;
    expect(rows.map((row) => row.stage).sort()).toEqual(["lost", "new", "qualifying", "quoting", "won"]);
  }, LONG);

  it("takes a texted inquiry to a booked, staffed visit, with the Owner approving the quote", async () => {
    const t = start();
    const made = await resetAs(t);
    const before = await salesRecords(t, made.companyId);
    const acted: string[] = [];
    const said = await playScenario(t, "sales", async (step) => {
      acted.push(step);
      if (step === "approve") await approveSales(t, made.companyId);
    });
    // Advance waited for the presenter at the approval, and never approved anything itself.
    expect(acted, said.join("\n")).toEqual(["approve"]);
    expect(said[0]).toContain("texted Juniper (simulated)");
    expect(said).toContainEqual(expect.stringMatching(/^Your turn: Open Approvals/));
    expect(said).toContainEqual(expect.stringMatching(/accepted \$330\.00 and chose/));
    expect(said.at(-1)).toMatch(/booked and staffed\. The scenario is complete\.$/);

    const after = await salesRecords(t, made.companyId);
    const agentDeals = after.opportunities.filter((row) => row.intake !== undefined);
    expect(agentDeals).toHaveLength(1);
    const deal = agentDeals[0];
    expect(deal.stage).toBe("won");
    const booking = after.bookings.find((row) => row._id === deal.bookingId)!;
    expect(booking).toMatchObject({ status: "confirmed", handoff: { state: "done" } });
    const job = after.jobs.find((row) => row._id === booking.jobId)!;
    expect(job).toMatchObject({ serviceType: expect.stringMatching(/deep/i), status: "scheduled" });
    expect(after.jobs).toHaveLength(before.jobs.length + 1);
    expect(after.assignments.find((row) => row.jobId === job._id && row.status === "accepted")).toBeDefined();
    // She is on record by the number she texted from; the name she signed with is on the accepted quote.
    const customer = after.customers.find((row) => row._id === deal.customerId)!;
    expect(customer.phone).toBe("+15125550160");
    expect(after.quotes.find((row) => row._id === deal.quoteId)).toMatchObject({ status: "accepted", acceptance: { name: "Nora Castillo" }, visit: { totalCents: 33000 } });

    // The conversation, as the outbox shows it: the inquiry in, the quote with its link, the booking confirmation.
    const outbox = await t.withIdentity(presenter).query(api.presenter.outbox, { limit: 200 });
    const hers = outbox.filter((row) => row.address === "+15125550160").reverse();
    expect(hers[0]).toMatchObject({ direction: "inbound", scenario: "sales" });
    expect(hers.some((row) => row.direction === "outbound" && row.body.includes("/c/quote/") && row.body.includes("$330.00"))).toBe(true);
    expect(hers.some((row) => row.direction === "outbound" && /booked/i.test(row.body))).toBe(true);
    expect(outbox.some((row) => row.direction === "outbound" && row.body.includes("/c/offer/"))).toBe(true);
    for (const row of outbox) expect(row.body).not.toMatch(/https:\/\/(app\.|link\.)?selestial\.io(?!\/(privacy|terms)\b)/);
    await t.run(async (ctx) => {
      const messages = (await ctx.db.query("messages").collect()).filter((row) => row.companyId === made.companyId);
      expect(messages.filter((row) => row.status === "delivered")).toEqual([]);
    });
  }, LONG);

  it("starts again as a new prospect, with nothing doubled", async () => {
    const t = start();
    const made = await resetAs(t);
    const approve = async (step: string) => {
      if (step === "approve") await approveSales(t, made.companyId);
    };
    await playScenario(t, "sales", approve);
    // The next prospect writes the next day: the same day, both would choose the same time and one crew can't take both.
    vi.advanceTimersByTime(24 * 60 * 60_000);
    await playScenario(t, "sales", approve);
    const after = await salesRecords(t, made.companyId);
    const agentDeals = after.opportunities.filter((row) => row.intake !== undefined);
    expect(agentDeals).toHaveLength(2);
    expect(agentDeals.every((row) => row.stage === "won")).toBe(true);
    expect(new Set(agentDeals.map((row) => row.customerId)).size).toBe(2);
    expect(after.bookings.filter((row) => row.status === "confirmed")).toHaveLength(2);
    const signed = after.quotes.filter((row) => row.status === "accepted").map((row) => row.acceptance?.name).sort();
    expect(signed).toEqual(["Elliot Brandt", "Nora Castillo"]);
    const phones = after.customers.filter((row) => agentDeals.some((deal) => deal.customerId === row._id)).map((row) => row.phone).sort();
    expect(phones).toEqual(["+15125550160", "+15125550161"]);
  }, LONG);
});
