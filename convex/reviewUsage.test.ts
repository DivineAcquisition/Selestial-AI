/** @vitest-environment edge-runtime */
/**
 * Platform review (P4-044 to P4-049): message billing. Expired holds are asked for again, holds on messages that
 * never went are given back, a refunded top-up takes its funds back, the Quality limit saves, each held reason has
 * its own notice, and the balance shown stays Autumn's. Each test failed before its repair. Setup follows convex/messagingBilling.test.ts and
 * convex/messagingFunds.test.ts (the stand-in for Autumn is tests/fakeAutumn.ts; the texting mock is
 * convex/lib/messaging/provider.ts, where numbers ending 0002 fail retryably on their first two tries).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, PHONES, setup } from "../tests/dispatchHarness";
import { HOUR, NOW, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { Actor } from "./lib/events";
import { mockEmailOutbox } from "./lib/email/provider";
import { queueMessage } from "./lib/messaging/outbox";
import { mockOutbox } from "./lib/messaging/provider";
import { HOLD_MS } from "./lib/messagingBilling/ledger";

const DISPATCH: Actor = { kind: "agent", agent: "dispatch" };
/** 10:00 in Chicago, outside quiet hours. */
const MORNING = NOW + 4 * HOUR;
const MONTH = new Date(MORNING).toISOString().slice(0, 7);
/** Real-looking US numbers (the harness's 555-01xx numbers have no rate). */
const US: Record<"Lena" | "Rosa", string> = { Lena: "+15125551010", Rosa: "+15125552020" };
/** The mock fails a text to this number twice (retryable), then takes it. */
const FLAKY = "+15125550002";

type S = Awaited<ReturnType<typeof setup>>;

async function billed(funds: number, names: (keyof typeof PHONES)[] = ["Lena", "Rosa"]) {
  const s = await setup(names);
  await s.t.run(async (ctx) => {
    for (const name of names) if (name === "Lena" || name === "Rosa") await ctx.db.patch(s.cleaners[name], { phone: US[name] });
  });
  await s.t.action(internal.billing.syncCompany, { companyId: s.companyId });
  billing.seed(s.companyId, { messaging: { purchased: funds, promo: 0, promoExpiresAt: null, used: 0 } });
  await s.t.action(internal.billing.syncCompany, { companyId: s.companyId });
  return s;
}

function text(s: S, key: string, body = "Alpha Cleaning: reminder for tomorrow at 9.", cleaner: keyof typeof PHONES = "Lena", actor: Actor = DISPATCH) {
  return s.t.run(async (ctx) => {
    const row = (await ctx.db.get(s.cleaners[cleaner]))!;
    return queueMessage(ctx, { companyId: s.companyId, purpose: "reminder", cleaner: row, body, dedupeKey: key, actor });
  });
}

const message = (s: S, id: Id<"messages">) => s.t.run(async (ctx) => (await ctx.db.get(id))!);
const charges = (s: S) => s.t.run(async (ctx) => (await ctx.db.query("messagingCharges").collect()) as Doc<"messagingCharges">[]);
const account = (s: S) => s.t.run(async (ctx) => (await ctx.db.query("billingAccounts").first())!);
const customer = (s: S) => billing.customerFor(`company_${s.companyId}`);
const autumnLeft = (s: S) => billing.messagingLeft(customer(s));
const setPhone = (s: S, cleaner: keyof typeof PHONES, phone: string) => s.t.run(async (ctx) => ctx.db.patch(s.cleaners[cleaner], { phone }));
const settleAll = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

describe("Usage metering and message billing", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    vi.setSystemTime(MORNING);
    process.env.MESSAGING_BILLING = "on";
  });
  afterEach(() => {
    undo();
    delete process.env.MESSAGING_BILLING;
    delete process.env.EMAIL_PROVIDER;
  });

  it("gives back the hold of a retried text that is refused when it is tried again (never left as a charge)", async () => {
    const s = await billed(250_000);
    await setPhone(s, "Lena", FLAKY);
    const sent = await text(s, "retry-then-stop");
    await flush(s.t);
    // The first try failed for a reason worth retrying: the text waits 30 s with its hold kept for the next try.
    expect(await message(s, sent._id)).toMatchObject({ status: "queued", attempts: 1 });
    expect((await charges(s)).find((c) => c.messageId === sent._id)).toMatchObject({ state: "reserved", reserved: 250 });
    // Before the retry, Lena texts STOP. The retry is refused by the sending policy: nothing more goes.
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: FLAKY, body: "STOP", receivedAt: Date.now() });
    vi.advanceTimersByTime(31_000);
    await flush(s.t);
    expect(await message(s, sent._id)).toMatchObject({ status: "not_sent", refusal: "suppressed" });
    // Long after, with every sweep run, the text that was never delivered must not still hold or cost anything.
    vi.advanceTimersByTime(HOLD_MS + HOUR);
    await s.t.mutation(internal.messaging.sweepStuck, {});
    await s.t.mutation(internal.messagingBilling.sweep, {});
    await flush(s.t);
    // The Owner's monthly statement lists nothing for it, and the charge row is released.
    const statement = (await s.as.query(api.messagingUsage.statement, { companyId: s.companyId, month: MONTH }))!;
    expect(statement.totals.charged).toBe(0);
    const charge = (await charges(s)).find((c) => c.messageId === sent._id)!;
    expect(charge.state).toBe("released");
  });

  it("does not send two texts on a balance that covers one when a retried text waits past its hold", async () => {
    const s = await billed(250);
    await setPhone(s, "Lena", FLAKY);
    const first = await text(s, "first");
    await flush(s.t);
    // Try 1 failed (retryable). Its 250 stays held in Autumn: nothing is left to spend.
    expect(autumnLeft(s)).toBe(0);
    // The Owner pauses texting before the retry; the retry waits for the pause, still counting on its hold.
    await s.as.mutation(api.companies.pauseMessaging, { companyId: s.companyId });
    vi.advanceTimersByTime(31_000);
    await flush(s.t);
    expect(await message(s, first._id)).toMatchObject({ status: "held", holdReason: "messaging_paused" });
    const second = await text(s, "second", "Second reminder.", "Rosa");
    await flush(s.t);
    expect(await message(s, second._id)).toMatchObject({ status: "held" });
    // Overnight: Autumn's hold for the first text expires and its 250 becomes spendable again.
    vi.advanceTimersByTime(HOLD_MS + HOUR);
    await s.t.finishInProgressScheduledFunctions();
    await s.t.action(internal.billing.syncCompany, { companyId: s.companyId });
    await s.as.mutation(api.companies.resumeMessaging, { companyId: s.companyId });
    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(61_000);
      await flush(s.t);
    }
    const went = mockOutbox.filter((row) => row.result === "accepted").length;
    // The balance covered one text: only one may go, and whatever went is paid for in Autumn.
    expect(went).toBe(1);
    expect(customer(s).messaging.used).toBe(250 * went);
  });

  it("charges in Autumn a retried text that is sent after its hold expired", async () => {
    const s = await billed(250_000);
    await setPhone(s, "Lena", FLAKY);
    const sent = await text(s, "late");
    await flush(s.t);
    await s.as.mutation(api.companies.pauseMessaging, { companyId: s.companyId });
    vi.advanceTimersByTime(31_000);
    await flush(s.t);
    vi.advanceTimersByTime(HOLD_MS + HOUR);
    await s.t.finishInProgressScheduledFunctions();
    await s.as.mutation(api.companies.resumeMessaging, { companyId: s.companyId });
    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(61_000);
      await flush(s.t);
    }
    expect(await message(s, sent._id)).toMatchObject({ status: "delivered" });
    const charge = (await charges(s)).find((c) => c.messageId === sent._id)!;
    expect(charge.settlement).toBe("confirmed");
    expect(autumnLeft(s)).toBe(250_000 - 250);
  });

  it("lets the Owner save the Quality limit the Messaging tab offers", async () => {
    const s = await billed(250_000);
    const view = await s.as.query(api.messagingUsage.overview, { companyId: s.companyId });
    if (!view.connected) throw new Error("expected billing connected");
    // The Spending controls form shows one field per row here, Quality included, and saves them all together.
    expect(view.controls.agentLimits.map((row) => row.agent)).toContain("quality");
    const saved = await s.as
      .mutation(api.messagingFunds.setControls, { companyId: s.companyId, monthlyLimitCents: 5_000, batchLimitCents: null, lowBalanceCents: 500, agentLimitsCents: { dispatch: 1_000, quality: 1_000 } })
      .then(
        () => "saved",
        (error: { data?: { message?: string } }) => error.data?.message ?? String(error),
      );
    expect(saved).toBe("saved");
  });

  it("takes back the funds of a top-up the Owner bought when Stripe refunds its invoice", async () => {
    const s = await billed(0);
    const intentId = await s.as.mutation(api.messagingFunds.startTopUp, { companyId: s.companyId, cents: 2_500 });
    await settleAll(s.t);
    await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId });
    await settleAll(s.t);
    expect(autumnLeft(s)).toBe(250_000);
    // Selestial knows which invoice paid for it: billing's own record of the purchase names it.
    const invoiceId = (await s.t.run(async (ctx) => ctx.db.get(intentId)))!.invoiceId;
    expect(invoiceId).toBeTruthy();
    // Stripe's charge.refunded for that invoice (convex/http.ts /webhooks/stripe-billing).
    await s.t.mutation(internal.messagingFunds.paymentEventReceived, { invoiceId: invoiceId!, eventId: "evt_refund_manual", kind: "refund", cents: 2_500 });
    await settleAll(s.t);
    expect(autumnLeft(s)).toBe(0);
  });

  it.each(["at once", "bought before Stripe's id was kept"])("takes them back by the id Stripe gives that invoice, which isn't the one Autumn gives it (%s)", async (when) => {
    const s = await billed(0);
    const intentId = await s.as.mutation(api.messagingFunds.startTopUp, { companyId: s.companyId, cents: 2_500 });
    await settleAll(s.t);
    await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId });
    await settleAll(s.t);
    const invoice = billing.customerFor(`company_${s.companyId}`).invoices.at(-1)!;
    expect(invoice.stripe_id).not.toBe(invoice.id);
    if (when !== "at once") {
      await s.t.run(async (ctx) => {
        const row = (await ctx.db.query("messagingTopUps").first())!;
        await ctx.db.patch(row._id, { stripeInvoiceId: undefined });
      });
      await s.t.action(internal.billing.syncCompany, { companyId: s.companyId });
    }
    for (const eventId of ["evt_refund_stripe", "evt_refund_stripe"]) await s.t.mutation(internal.messagingFunds.paymentEventReceived, { invoiceId: invoice.stripe_id!, eventId, kind: "refund", cents: 2_500 });
    await settleAll(s.t);
    expect(autumnLeft(s)).toBe(0);
    expect(await s.t.run((ctx) => ctx.db.query("messagingTopUps").collect())).toMatchObject([{ status: "refunded", clawedBack: 250_000 }]);
  });

  it("tells the Owner messages wait for funds, even after a limit hold was reported the same day", async () => {
    process.env.EMAIL_PROVIDER = "mock";
    mockEmailOutbox.length = 0;
    const s = await billed(350);
    const ownerId = await s.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.role === "owner")!._id);
    // No low-balance alert; Dispatch may not spend on texts this month.
    await s.as.mutation(api.messagingFunds.setControls, { companyId: s.companyId, monthlyLimitCents: null, batchLimitCents: null, lowBalanceCents: 0, agentLimitsCents: { dispatch: 0 } });
    await text(s, "dispatch-over-limit");
    await flush(s.t);
    // A person's own text goes (250 of the 350).
    await text(s, "person-1", "From the office: see you at 9.", "Rosa", { kind: "member", memberId: ownerId });
    await flush(s.t);
    // The next one can't be paid for: it waits for funds.
    const waiting = await text(s, "person-2", "From the office: one more thing.", "Rosa", { kind: "member", memberId: ownerId });
    await flush(s.t);
    expect(await message(s, waiting._id)).toMatchObject({ status: "held", holdReason: "messaging_balance" });
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    const told = (await account(s)).notices.map((n) => n.text).join(" | ");
    expect(told).toMatch(/balance is too low/);
  });

  it("keeps the balance shown equal to Autumn's after a hold that was asked for and never answered is released", async () => {
    const s = await billed(250_000);
    const sent = await text(s, "crash");
    // The sender takes the message and records its charge, then stops before Autumn's answer is recorded
    // (the crash convex/lib/messagingBilling/ledger.ts says the sweep recovers).
    await s.t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
    });
    await s.t.mutation(internal.messaging.claim, { messageId: sent._id });
    expect((await charges(s))[0]).toMatchObject({ state: "reserving", reserved: 250 });
    vi.advanceTimersByTime(11 * 60_000);
    await s.t.mutation(internal.messagingBilling.sweep, {});
    await flush(s.t);
    expect((await charges(s))[0]).toMatchObject({ state: "released" });
    expect((await account(s)).messaging?.remaining).toBe(autumnLeft(s));
  });
});
