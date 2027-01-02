/**
 * @vitest-environment edge-runtime
 *
 * Money that goes back, and permission that ends (R10, R14, R15; docs/recurring/05-money.md): refunds, a bank dispute lost and
 * overturned, the same notice many times and out of order, an old pay link, a card whose permission was taken away, an account
 * that isn't connected any more, and a company stopped with a charge in the queue.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refusal } from "../tests/harness";
import { agrees, DAY, enrolled, finish, money, moneyEnv, soon, stripe, taken, visits } from "../tests/recurringMoneyHarness";
import { api, internal } from "./_generated/api";
import { payToken } from "./lib/finance/payLinks";
import { signForTests } from "./lib/finance/stripe";

vi.setConfig({ testTimeout: 60_000 });
let restore: () => void;
beforeEach(() => void (restore = moneyEnv()));
afterEach(() => restore());
type Made = Awaited<ReturnType<typeof enrolled>>;
let events = 0;
/** A notice from the payment provider, signed as it signs them. */
async function notice({ t }: Made, type: string, object: Record<string, unknown>, id = `evt_r_${(events += 1)}`) {
  const account = [...stripe.state.accounts.keys()][0]!;
  const payload = JSON.stringify({ id, type, account, created: Math.floor(Date.now() / 1000), livemode: false, data: { object } });
  const answer = await t.fetch("/webhooks/stripe", { method: "POST", headers: { "stripe-signature": await signForTests(process.env.STRIPE_CONNECT_WEBHOOK_SECRET!, payload, Math.floor(Date.now() / 1000)), "content-type": "application/json" }, body: payload });
  await soon(t);
  return answer.status;
}
const firstDone = async (made: Made) => {
  const first = (await visits(made.t, made.c))[0]!;
  vi.setSystemTime(first.startsAt + 3 * 3_600_000);
  await finish(made.t, made.c, first._id);
  const payment = (await money(made.t)).payments.find((row) => row.amountCents === 19_900)!;
  return { payment, invoice: () => made.t.run(async (ctx) => (await ctx.db.get(payment.invoiceId))!) };
};
const total = async ({ t, c }: Made) => (await c.as.query(api.recurringMoney.series, { companyId: c.companyId, range: "30" })).total && (await t.run((ctx) => ctx.db.query("recurringMoneyDays").collect()));

describe("R14: money that goes back", () => {
  it("gives back what was paid and no more, however often the bank says so", async () => {
    const made = await enrolled();
    const { payment, invoice } = await firstDone(made);
    const { t, c } = made;
    const refund = async (amountCents: number, clientKey: string) => {
      const look = await c.as.query(api.finance.refundPreview, { companyId: c.companyId, paymentId: payment._id, amountCents, alsoCredit: false });
      await c.as.mutation(api.finance.requestRefund, { companyId: c.companyId, paymentId: payment._id, amountCents, reason: "Missed a room", clientKey, alsoCredit: false, bindsTo: look.bindsTo });
      await soon(t, 20);
    };
    await refund(5_000, "refund-key-00001");
    expect((await invoice()).totals.refundedCents).toBe(5_000);
    const id = [...stripe.state.refunds.keys()][0]!;
    for (let i = 0; i < 5; i += 1) expect(await notice(made, "refund.updated", { id, object: "refund", payment_intent: (await t.run((ctx) => ctx.db.get(payment._id)))!.stripe!.paymentIntentId }, i < 3 ? "evt_same" : undefined)).toBe(200);
    expect((await invoice()).totals.refundedCents).toBe(5_000);
    await refund(14_900, "refund-key-00002");
    expect((await invoice()).totals.refundedCents).toBe(19_900);
    expect(await refusal(refund(1, "refund-key-00003"))).toBeTruthy();
    expect([...stripe.state.refunds.values()].reduce((sum, row) => sum + row.amount, 0)).toBe(19_900);
    const series = (await c.as.query(api.recurringMoney.series, { companyId: c.companyId, range: "30" })).total;
    expect(series).toMatchObject({ collected: 24_900, refunded: 19_900, net: 5_000 });
    expect((await total(made)).length).toBeGreaterThan(0);
  });

  it("takes off a dispute the bank decided, puts it back when it is overturned, and charges no card meanwhile", async () => {
    const made = await enrolled();
    const { payment, invoice } = await firstDone(made);
    const { t, c } = made;
    const intent = (await t.run((ctx) => ctx.db.get(payment._id)))!.stripe!.paymentIntentId;
    const dispute = (type: string, status: string, id?: string) => notice(made, type, { id: "dp_1", object: "dispute", payment_intent: intent, status, amount: 19_900 }, id);
    await dispute("charge.dispute.created", "needs_response");
    await dispute("charge.dispute.closed", "lost", "evt_lost");
    for (let i = 0; i < 3; i += 1) await dispute("charge.dispute.closed", "lost", "evt_lost");
    expect((await invoice()).totals).toMatchObject({ balanceCents: 19_900 });
    const before = taken().length;
    await t.mutation(internal.financeAutopay.sweep, { before: Date.now() + DAY });
    await soon(t, 20);
    // The bank took it back. The card isn't charged again for the same visit by itself.
    expect(taken().length).toBe(before);
    await dispute("charge.dispute.closed", "won");
    expect((await invoice()).totals).toMatchObject({ balanceCents: 0 });
    await c.as.mutation(api.recurringMoney.runCheck, { companyId: c.companyId });
    await soon(t, 30);
    expect((await c.as.query(api.recurringMoney.checks, { companyId: c.companyId })).open).toEqual([]);
  });

  it("answers an old pay link for a paid bill without taking anything", async () => {
    const made = await enrolled();
    const { invoice } = await firstDone(made);
    const paid = await invoice();
    expect(paid.status).toBe("paid");
    const before = taken().length;
    const token = (await payToken(paid))!;
    await made.t.query(api.pay.view, { token });
    for (const amountCents of [19_900, 50]) await made.t.mutation(api.pay.start, { token, amountCents, clientKey: `stale-link-${amountCents}-0001` }).catch((error: { data?: unknown }) => expect(error.data).toBeTruthy());
    await soon(made.t, 20);
    expect(taken().length).toBe(before);
  });
});

describe("R10 and R15: permission that ends", () => {
  const nextVisit = async (made: Made) => {
    const next = (await visits(made.t, made.c)).find((job) => job.status === "scheduled")!;
    vi.setSystemTime(next.startsAt + 3 * 3_600_000);
    return next;
  };

  it("asks by link once the client takes the card away, and never charges it again", async () => {
    const made = await enrolled();
    await firstDone(made);
    const { t, c, ref } = made;
    await c.as.mutation(api.recurringMoney.stopCard, { companyId: c.companyId, ref });
    const before = taken().length;
    const next = await nextVisit(made);
    await finish(t, c, next._id);
    await t.mutation(internal.financeAutopay.sweep, { before: Date.now() + DAY });
    await soon(t, 20);
    expect(taken().length).toBe(before);
    const open = (await money(t)).invoices.filter((row) => row.jobId === next._id);
    expect(open.map((row) => [row.status, row.totals.balanceCents])).toEqual([["open", 18_500]]);
    await t.mutation(internal.recurringSweep.refresh, { ref });
    expect((await c.as.query(api.recurring.issues, { companyId: c.companyId })).rows.map((row) => row.code)).toContain("card_not_allowed");
  });

  it("sends nothing to an account that isn't connected any more", async () => {
    const made = await enrolled();
    await firstDone(made);
    const { t, c } = made;
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("stripeAccounts").collect()) await ctx.db.delete(row._id);
    });
    const calls = stripe.state.calls.filter((call) => call.path.includes("payment_intents") && call.method === "POST").length;
    const before = taken().length;
    const next = await nextVisit(made);
    await finish(t, c, next._id);
    await soon(t, 20);
    expect(taken().length).toBe(before);
    expect(stripe.state.calls.filter((call) => call.path.includes("payment_intents") && call.method === "POST").length).toBe(calls);
  });

  it.each([
    ["the client takes the card away", async ({ c, ref }: Made) => void (await c.as.mutation(api.recurringMoney.stopCard, { companyId: c.companyId, ref }))],
    ["the company is suspended", async ({ t, c }: Made) => void (await t.run((ctx) => ctx.db.patch(c.companyId, { suspendedAt: Date.now() })))],
    ["the company is closing", async ({ t, c }: Made) => void (await t.run((ctx) => ctx.db.patch(c.companyId, { closingAt: Date.now(), suspendedAt: Date.now() })))],
    ["charging is switched off", async ({ c }: Made) => void (await c.as.mutation(api.recurringControls.set, { companyId: c.companyId, control: "collect", on: false, reason: "Looking into it" }))],
  ] as const)("doesn't send a charge that was already in the queue once %s", async (_what, stop) => {
    const made = await enrolled();
    await firstDone(made);
    const { t, c } = made;
    const before = taken().length;
    const next = await nextVisit(made);
    await t.run((ctx) => ctx.db.patch(next._id, { status: "in_progress", completionReportedAt: Date.now() }));
    await c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: next._id, decision: "close" });
    vi.advanceTimersByTime(1);
    await stop(made);
    await soon(t, 30);
    vi.advanceTimersByTime(7 * 3_600_000);
    await t.mutation(internal.financeStripe.reconcile, {});
    await soon(t, 20);
    expect(taken().length).toBe(before);
  });

  it("still agrees to the cent after all of it", async () => {
    const made = await enrolled();
    await firstDone(made);
    await agrees(made.t, made.c, 24_900);
  });
});
