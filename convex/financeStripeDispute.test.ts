/**
 * Stripe Connect dispute events arriving out of order (platform review P4-003). Stripe does not promise the order
 * of webhook deliveries; a late, non-final dispute event must never undo a final outcome the company already sees.
 * Calls the real handler with verified-shape events; nothing reaches Stripe.
 */
import { describe, expect, it } from "vitest";

import { company, seedVisit, start } from "../tests/harness";
import { api, internal } from "./_generated/api";

const event = (id: string, type: string, disputeStatus: string) => ({ id, type, account: "acct_dispute_1", livemode: false, objectId: `dp_${id}`, objectType: "dispute", paymentIntentId: "pi_disputed", disputeStatus, amount: 18500 });

describe("a disputed card payment", () => {
  it("keeps a won or lost outcome when an earlier event arrives late, and still records every forward step", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha");
    const visit = await seedVisit(a.as, a.companyId);
    await t.run((ctx) => ctx.db.patch(visit.jobId, { status: "completed" }));
    const { invoiceId } = await a.as.mutation(api.finance.createInvoice, { companyId: a.companyId, jobId: visit.jobId });
    const paymentId = await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").first())!;
      await ctx.db.insert("stripeAccounts", { companyId: a.companyId, accountId: "acct_dispute_1", livemode: false, status: "active", chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: 0, createAttempt: 1, connectedBy: member._id, createdAt: Date.now(), updatedAt: Date.now() } as never);
      return ctx.db.insert("payments", { companyId: a.companyId, invoiceId, customerId: visit.customerId, amountCents: 18500, method: "card", source: "stripe", refundedCents: 0, status: "succeeded", clientKey: "dispute-1", stripe: { accountId: "acct_dispute_1", livemode: false, createTries: 1, paymentIntentId: "pi_disputed" }, createdAt: Date.now(), updatedAt: Date.now() });
    });
    const status = async () => (await t.run((ctx) => ctx.db.get(paymentId)))!.dispute?.status;
    await t.mutation(internal.financeStripe.webhookReceived, { event: event("evt_1", "charge.dispute.created", "needs_response") });
    expect(await status()).toBe("needs_response");
    await t.mutation(internal.financeStripe.webhookReceived, { event: event("evt_3", "charge.dispute.closed", "won") });
    expect(await status()).toBe("won");
    // Delivered late: the "under review" update Stripe sent before it closed.
    await t.mutation(internal.financeStripe.webhookReceived, { event: event("evt_2", "charge.dispute.updated", "under_review") });
    expect(await status()).toBe("won");
  });
});
