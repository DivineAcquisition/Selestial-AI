/**
 * @vitest-environment edge-runtime
 *
 * Payment Protection when things don't go to plan (docs/finance/payment-protection.md): visits that move, are cancelled or are
 * complained about, answers that are lost, notices that repeat or come late, links and roles that shouldn't reach it, and
 * companies that never asked for it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BOOKING_ENV, saveRules, see } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { company, NOW, type T } from "../tests/harness";
import { bookProtected, finishVisit, HOLD, HOUR, moneyOf, PROTECT_ENV, QUARTER, shop300, soon, toCheckout, type Protected } from "../tests/protectionHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { amountRequested } from "./lib/finance/invoiceState";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";

vi.setConfig({ testTimeout: 60_000 });
let stripe = fakeStripe();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  bank();
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, ...PROTECT_ENV })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});
function bank() {
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  return stripe;
}

const due = (b: Protected) => b.startsAt - 48 * HOUR;
const move = async (b: Protected, startsAt: number) => {
  const length = b.endsAt - b.startsAt;
  const preview = await b.c.as.query(api.jobs.reschedulePreview, { companyId: b.c.companyId, jobId: b.jobId, startsAt, endsAt: startsAt + length });
  await b.c.as.mutation(api.jobs.reschedule, { companyId: b.c.companyId, jobId: b.jobId, startsAt, endsAt: startsAt + length, version: preview.version });
  await b.soon();
};
const held = async () => {
  const b = await bookProtected(stripe);
  await b.to(due(b) + 1000);
  expect(await b.hold()).toMatchObject({ state: "authorized" });
  return b;
};
const tasks = async (b: Protected) => (await b.records()).tasks.filter((task) => (task.key?.startsWith("hold:") || task.key?.startsWith("hold-taken:")) && task.status === "open");
/** A Stripe Connect notice, signed as Stripe signs it. */
async function notice(t: T, event: { id: string; type: string; account: string; object: Record<string, unknown>; livemode?: boolean }) {
  const body = JSON.stringify({ id: event.id, type: event.type, account: event.account, livemode: event.livemode ?? false, data: { object: event.object } });
  return t.fetch("/webhooks/stripe", { method: "POST", body, headers: { "stripe-signature": await signForTests("whsec_booking_tests", body, Math.floor(Date.now() / 1000)) } });
}

describe("T05: a visit that moves", () => {
  it("does nothing for the old time and one thing for the new, and never holds twice", async () => {
    const b = await bookProtected(stripe);
    const later = b.startsAt + 5 * 24 * HOUR;
    await move(b, later);
    expect(await b.hold()).toMatchObject({ state: "scheduled", revision: 2, dueAt: later - 48 * HOUR });
    await b.to(due(b) + HOUR);
    expect(stripe.holdBooks().reserved).toEqual([]);
    await b.to(later - 48 * HOUR + 1000);
    expect(await b.hold()).toMatchObject({ state: "authorized", attempts: 1 });
    expect(stripe.holdBooks().reserved).toEqual([22500]);
  });

  it("keeps a hold that still lasts long enough, and lets go of one that doesn't before planning another", async () => {
    const b = await held();
    await move(b, b.startsAt + 24 * HOUR);
    expect(await b.hold()).toMatchObject({ state: "authorized", revision: 2 });
    expect(stripe.holdBooks()).toMatchObject({ reserved: [22500], released: 0 });
    const far = b.startsAt + 6 * 24 * HOUR;
    await move(b, far);
    expect(await b.hold()).toMatchObject({ state: "scheduled", dueAt: far - 48 * HOUR, attempts: 0 });
    expect(stripe.holdBooks()).toMatchObject({ reserved: [], released: 1 });
    await b.to(far - 48 * HOUR + 1000);
    expect(await b.hold()).toMatchObject({ state: "authorized" });
    expect(stripe.holdBooks()).toMatchObject({ reserved: [22500], released: 1 });
  });
});

describe("T05: what the customer was told about tries, and a visit that runs long", () => {
  it("counts every refusal for the visit, however often it moves, and starts over only when they agree again", async () => {
    const b = await bookProtected(stripe);
    stripe.state.holds.answers = Array.from({ length: 9 }, () => ({ decline: "insufficient_funds", advice: "try_again_later" }));
    await b.to(due(b) + 1000);
    await b.to(b.startsAt - 24 * HOUR + 1000);
    expect(await b.hold()).toMatchObject({ state: "action_required", attempts: 2, refusal: "temporary" });
    // Moved a week on: one try is left of the three, not three more.
    const later = b.startsAt + 7 * 24 * HOUR;
    await move(b, later);
    expect(await b.hold()).toMatchObject({ state: "scheduled", attempts: 2, dueAt: later - 48 * HOUR });
    await b.to(later - 48 * HOUR + 1000);
    expect(await b.hold()).toMatchObject({ state: "failed", attempts: 3 });
    // And moved again, there is none.
    const last = later + 7 * 24 * HOUR;
    await move(b, last);
    await b.to(last - HOUR);
    expect(await b.hold()).toMatchObject({ state: "failed", attempts: 3, visitStartsAt: last });
    expect(stripe.state.calls.filter((call) => call.path === "/v1/payment_intents" && call.key?.startsWith("selestial-hold-authorize-"))).toHaveLength(3);
  });

  it("keeps the hold when the visit's times change after it began, and collects it once after the review", async () => {
    const b = await held();
    vi.setSystemTime(b.endsAt);
    await b.t.run((ctx) => ctx.db.patch(b.jobId, { status: "in_progress", endsAt: b.endsAt + 60 * HOUR }));
    await b.t.mutation(internal.paymentHolds.lookAt, { holdId: (await b.hold())!._id });
    await b.soon();
    // Longer than the hold can wait for a review: said plainly, and still there.
    expect(await b.hold()).toMatchObject({ state: "expiring", block: { reason: "expiry_early" } });
    expect(stripe.holdBooks()).toMatchObject({ reserved: [22500], released: 0 });
    await b.t.run((ctx) => ctx.db.patch(b.jobId, { endsAt: b.endsAt + HOUR, completionReportedAt: Date.now() }));
    await b.c.as.mutation(api.jobs.reviewCompletion, { companyId: b.c.companyId, jobId: b.jobId, decision: "close" });
    await b.soon();
    expect(stripe.holdBooks()).toEqual({ reserved: [], taken: [22500], released: 0 });
    expect((await b.invoice()).totals).toMatchObject({ paidCents: 30000, balanceCents: 0 });
  });

  it("lets go of the holds still to come when an old plan's permission is taken back, however many it had", async () => {
    const b = await held();
    const hold = (await b.hold())!;
    await b.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = hold;
      void _creationTime;
      await ctx.db.delete(_id);
      for (let i = 0; i < 230; i += 1) await ctx.db.insert("paymentHolds", { ...row, state: "captured", nextActionAt: undefined, captureBefore: 1 });
      const live = await ctx.db.insert("paymentHolds", row);
      await ctx.db.patch(b.invoiceId, { protection: { holdId: live, stage: "held" } });
      for (const pi of stripe.state.intents.values()) if (pi.manual) pi.metadata.selestial_hold = live;
    });
    await b.t.mutation(api.bookingSessions.stopCard, { token: b.token });
    await b.soon();
    expect(stripe.holdBooks()).toMatchObject({ reserved: [], taken: [], released: 1 });
  });
});

describe("T07: exceptions", () => {
  it("lets a hold go when the visit is cancelled, and leaves the deposit to a person", async () => {
    const b = await held();
    await b.c.as.mutation(api.jobs.cancel, { companyId: b.c.companyId, jobId: b.jobId, reason: "Snow." });
    await b.soon();
    expect(await b.hold()).toMatchObject({ state: "released" });
    expect(await moneyOf(b, stripe)).toEqual({ paid: 7500, owed: 22500, atStripe: { taken: 7500, reserved: 0 } });
    expect((await b.t.run((ctx) => ctx.db.query("refunds").collect()))).toEqual([]);
  });

  it("collects nothing while there is a concern, says so before the hold ends, and doesn't collect to beat the clock", async () => {
    const b = await held();
    await b.to(b.startsAt);
    await concern(b);
    await finishVisit(b);
    await b.soon();
    expect(await b.hold()).toMatchObject({ state: expect.stringMatching(/authorized|expiring/), block: { reason: "concern" } });
    const ends = (await b.hold())!.captureBefore!;
    await b.to(ends - 20 * HOUR);
    expect(await b.hold()).toMatchObject({ state: "expiring", block: { reason: "concern" } });
    expect(await tasks(b)).toHaveLength(1);
    await b.to(ends + HOUR);
    expect(await b.hold()).toMatchObject({ state: "expired" });
    expect(await moneyOf(b, stripe)).toEqual({ paid: 7500, owed: 22500, atStripe: { taken: 7500, reserved: 0 } });
    expect(await tasks(b)).toHaveLength(1);
  });

  it("collects once the concern is settled in time", async () => {
    const b = await held();
    await b.to(b.startsAt);
    const caseId = await concern(b);
    await finishVisit(b);
    await b.soon();
    await b.t.run((ctx) => ctx.db.patch(caseId, { stage: "closed" }));
    await b.to(Date.now() + 2 * HOUR);
    expect(await b.hold()).toMatchObject({ state: "captured" });
    expect(await moneyOf(b, stripe)).toMatchObject({ paid: 30000, atStripe: { taken: 30000, reserved: 0 } });
  });

  it("brings a visit nobody reviewed to a person, and lets it expire rather than collect", async () => {
    const b = await held();
    await b.to(b.endsAt + 13 * HOUR);
    expect(await b.hold()).toMatchObject({ block: { reason: "review_overdue" } });
    expect(await tasks(b)).toHaveLength(1);
    await b.to((await b.hold())!.captureBefore! + HOUR);
    expect(await b.hold()).toMatchObject({ state: "expired" });
    // Reviewed too late: the balance is asked for by link. The saved card isn't charged instead.
    await finishVisit(b);
    await b.soon();
    expect(await moneyOf(b, stripe)).toMatchObject({ paid: 7500, atStripe: { taken: 7500, reserved: 0 } });
    expect(amountRequested(await b.invoice())).toBe(22500);
  });

  it("doesn't call a hold protection when Stripe doesn't say how long it lasts", async () => {
    stripe.state.holds.windowHours = null;
    const b = await bookProtected(stripe);
    await b.to(due(b) + 1000);
    expect(await b.hold()).toMatchObject({ state: "expiring", block: { reason: "expiry_unknown" } });
    expect(await b.c.as.query(api.visitPayment.forJob, { companyId: b.c.companyId, jobId: b.jobId })).toMatchObject({ protected: false });
    expect(await tasks(b)).toHaveLength(1);
  });

  it("places nothing on another account, and still releases on the one that holds the money", async () => {
    const b = await held();
    await b.t.run(async (ctx) => {
      const row = (await ctx.db.query("stripeAccounts").collect())[0]!;
      await ctx.db.patch(row._id, { status: "disconnected" });
    });
    await b.to(b.startsAt);
    await finishVisit(b);
    await b.soon();
    expect(await b.hold()).toMatchObject({ block: { reason: "account_changed" } });
    expect(stripe.holdBooks().taken).toEqual([]);
    const hold = (await b.hold())!;
    await b.c.as.mutation(api.paymentHolds.release, { companyId: b.c.companyId, holdId: hold._id, reason: "We changed Stripe accounts.", askByLink: true });
    await b.soon();
    expect(await b.hold()).toMatchObject({ state: "released" });
    expect(amountRequested(await b.invoice())).toBe(22500);
  });

  it("stops new holds when switched off, and still finishes the ones in place", async () => {
    const waiting = await bookProtected(stripe);
    vi.stubEnv("PAYMENT_HOLDS", "");
    await waiting.to(due(waiting) + 1000);
    expect(await waiting.hold()).toMatchObject({ state: "scheduled", attempts: 0 });
    expect(await tasks(waiting)).toHaveLength(1);
    vi.stubEnv("PAYMENT_HOLDS", "test");
    await waiting.to(due(waiting) + 2 * HOUR);
    expect(await waiting.hold()).toMatchObject({ state: "authorized" });
    vi.stubEnv("PAYMENT_HOLDS", "");
    await waiting.to(waiting.startsAt);
    await finishVisit(waiting);
    await waiting.soon();
    expect(await waiting.hold()).toMatchObject({ state: "captured" });
  });

  it("leaves the decision about the visit to the Owner, writes down who and why, and moves no money", async () => {
    const b = await bookProtected(stripe);
    stripe.state.holds.answers = [{ decline: "stolen_card" }];
    await b.to(due(b) + 1000);
    const ready = () => b.c.as.query(api.dispatchReadiness.upcoming, { companyId: b.c.companyId, asOf: Date.now() });
    expect((await ready()).groups.map((g) => g.code)).toContain("payment");
    await b.c.as.mutation(api.paymentHolds.goAhead, { companyId: b.c.companyId, holdId: (await b.hold())!._id, reason: "A customer of ten years." });
    expect((await ready()).groups.map((g) => g.code)).not.toContain("payment");
    expect(await b.hold()).toMatchObject({ state: "action_required", goAhead: { reason: "A customer of ten years.", risk: "$225.00 is owed and not held." } });
    expect(await moneyOf(b, stripe)).toMatchObject({ paid: 7500, atStripe: { taken: 7500, reserved: 0 } });
  });
});

/** An open Quality case about this visit. */
const concern = (b: Protected): Promise<Id<"qualityCases">> =>
  b.t.run((ctx) => ctx.db.insert("qualityCases", { companyId: b.c.companyId, key: `case:${b.jobId}`, stage: "investigating", origin: "owner_report", jobId: b.jobId, title: "The kitchen was missed", happened: "Reported.", doing: "Looking.", cleanerIds: [], areas: [], urgency: "normal", restricted: false, dueAt: Date.now() + 4 * HOUR, revision: 1, createdAt: Date.now(), updatedAt: Date.now() }));

describe("T11: lost answers and repeated notices", () => {
  it.each([["place", /^POST \/v1\/payment_intents$/], ["collect", /\/capture$/], ["release", /\/cancel$/]] as const)("finds out what happened when the answer to %s was lost, and does it once", async (what, path) => {
    for (const when of ["before", "after"] as const) {
      bank();
      const b = await bookProtected(stripe);
      if (what === "place") stripe.state.losses.push({ path, when });
      await b.to(due(b) + 1000);
      if (what === "place") {
        expect(await b.hold()).toMatchObject({ state: "reconciliation_required" });
        // Nothing else is started for this money while it isn't known.
        await b.t.mutation(internal.financeAutopay.run, { invoiceId: b.invoiceId });
        expect((await b.invoice()).protection?.stage).toBe("settling");
      } else {
        await b.to(b.startsAt);
        stripe.state.losses.push({ path, when });
        if (what === "collect") await finishVisit(b);
        else await b.c.as.mutation(api.jobs.cancel, { companyId: b.c.companyId, jobId: b.jobId, reason: "Snow." });
        await b.soon();
        expect(await b.hold()).toMatchObject({ state: "reconciliation_required" });
      }
      await b.to(Date.now() + 60_000);
      const books = stripe.holdBooks();
      if (what === "place") expect([await b.hold(), books]).toMatchObject([{ state: "authorized", attempts: 1 }, { reserved: [22500] }]);
      if (what === "collect") expect([await b.hold(), books]).toMatchObject([{ state: "captured" }, { reserved: [], taken: [22500] }]);
      if (what === "release") expect([await b.hold(), books]).toMatchObject([{ state: "released" }, { reserved: [], taken: [] }]);
      const { paid, atStripe } = await moneyOf(b, stripe);
      expect(paid).toBe(atStripe.taken);
    }
  });

  it("takes the same notice a hundred times, out of order, from the right account only", async () => {
    const b = await held();
    const hold = (await b.hold())!;
    await b.to(b.startsAt);
    await finishVisit(b);
    await b.soon();
    const events = ["payment_intent.succeeded", "payment_intent.amount_capturable_updated", "payment_intent.canceled", "charge.captured", "payment_intent.payment_failed"];
    for (let i = 0; i < 100; i += 1) await notice(b.t, { id: `evt_same_${i % 10}`, type: events[i % events.length]!, account: hold.accountId, object: { id: hold.intentId, object: "payment_intent" } });
    await b.soon();
    expect(await b.hold()).toMatchObject({ state: "captured", capturedCents: 22500 });
    expect(await moneyOf(b, stripe)).toEqual({ paid: 30000, owed: 0, atStripe: { taken: 30000, reserved: 0 } });
    // Another account's word about this hold is nobody's.
    const wrong = await notice(b.t, { id: "evt_other_account", type: "payment_intent.canceled", account: "acct_somebody_else", object: { id: hold.intentId, object: "payment_intent" } });
    expect(wrong.status).toBe(200);
    expect(await b.hold()).toMatchObject({ state: "captured" });
    expect((await b.t.fetch("/webhooks/stripe", { method: "POST", body: "{}", headers: { "stripe-signature": "t=1,v1=00" } })).status).toBeGreaterThanOrEqual(400);
  });

  it("stops at an answer that isn't about what was asked", async () => {
    const b = await bookProtected(stripe);
    stripe.state.holds.answers = ["wrong_currency"];
    await b.to(due(b) + 1000);
    expect(await b.hold()).toMatchObject({ state: "reconciliation_required", problem: expect.stringContaining("cad") });
    expect(await b.c.as.query(api.visitPayment.forJob, { companyId: b.c.companyId, jobId: b.jobId })).toMatchObject({ protected: false, label: "Checking with the bank" });
  });

  it("writes down money the company collected in Stripe itself, and asks a person to check it", async () => {
    const b = await held();
    const hold = (await b.hold())!;
    Object.assign(stripe.state.intents.get(hold.intentId!)!, { status: "succeeded", received: 22500, fee: 700 });
    await notice(b.t, { id: "evt_dashboard", type: "payment_intent.succeeded", account: hold.accountId, object: { id: hold.intentId, object: "payment_intent" } });
    await b.soon();
    expect(await b.hold()).toMatchObject({ state: "captured" });
    expect(await moneyOf(b, stripe)).toMatchObject({ paid: 30000, owed: 0 });
    expect((await tasks(b)).map((task) => task.key)).toEqual([`hold-taken:${hold._id}`]);
  });

  it("never asks the customer for what the bank still holds, and asks once it doesn't", async () => {
    const b = await held();
    await b.to(b.startsAt);
    stripe.state.holds.captureRefused = "This charge exceeds your transaction limit.";
    await finishVisit(b);
    for (let i = 0; i < 3; i += 1) await b.soon();
    // Closed and reviewed, with the money still held: closing a visit asks for the rest of a deposit, but not this one.
    expect(await b.hold()).toMatchObject({ block: { reason: "collect_refused" } });
    expect((await b.invoice()).balanceRequestedAt).toBeUndefined();
    const drafts = () => b.t.run((ctx) => ctx.db.query("financeMessages").collect());
    expect(await drafts()).toEqual([]);
    stripe.state.holds.captureRefused = null;
    await b.c.as.mutation(api.paymentHolds.release, { companyId: b.c.companyId, holdId: (await b.hold())!._id, reason: "They pay by link.", askByLink: true });
    for (let i = 0; i < 3; i += 1) await b.soon();
    expect((await b.invoice()).balanceRequestedAt).toEqual(expect.any(Number));
    expect(amountRequested(await b.invoice())).toBe(22500);
    expect((await drafts()).length).toBeLessThanOrEqual(1);
  });

  it("asks a person when Stripe refuses to collect, and doesn't keep trying", async () => {
    const b = await held();
    await b.to(b.startsAt);
    stripe.state.holds.captureRefused = "This account can't capture right now.";
    await finishVisit(b);
    await b.soon();
    await b.to(Date.now() + 5 * HOUR);
    expect(stripe.state.calls.filter((call) => call.path.endsWith("/capture"))).toHaveLength(1);
    expect(await b.hold()).toMatchObject({ state: "authorized", block: { reason: "collect_refused" } });
    stripe.state.holds.captureRefused = null;
    await b.c.as.mutation(api.financeAutopay.chargeNow, { companyId: b.c.companyId, invoiceId: b.invoiceId });
    await b.soon();
    expect(await moneyOf(b, stripe)).toMatchObject({ paid: 30000, atStripe: { taken: 30000, reserved: 0 } });
  });
});

describe("T12: who can reach it", () => {
  it("refuses another company, a member who doesn't see money, and shows a cleaner nothing", async () => {
    const b = await held();
    const hold = (await b.hold())!;
    const other = await company(b.t, "owner-other", "Other Cleaning");
    for (const call of [
      () => other.as.mutation(api.paymentHolds.release, { companyId: other.companyId, holdId: hold._id, reason: "Not mine.", askByLink: false }),
      () => other.as.mutation(api.paymentHolds.checkNow, { companyId: other.companyId, holdId: hold._id }),
      () => other.as.query(api.paymentHolds.forInvoice, { companyId: other.companyId, invoiceId: b.invoiceId }),
      () => other.as.query(api.visitPayment.forJob, { companyId: other.companyId, jobId: b.jobId }),
      () => other.as.mutation(api.paymentHolds.release, { companyId: b.c.companyId, holdId: hold._id, reason: "Not mine.", askByLink: false }),
    ]) await expect(call()).rejects.toThrow(/Not found|Not allowed/);
    expect(await other.as.query(api.visitPayment.forJobs, { companyId: other.companyId, jobIds: [b.jobId] })).toEqual([]);
    // What anyone at the company sees of the visit has no amount and no card in it.
    const seen = JSON.stringify(await b.c.as.query(api.visitPayment.forJob, { companyId: b.c.companyId, jobId: b.jobId }));
    expect(seen).not.toMatch(/225|4242|Cents|Visa|pi_/);
    expect(await b.hold()).toMatchObject({ state: "authorized" });
  });

  it("opens a card link for one invoice, until it ends or a newer one replaces it", async () => {
    const b = await bookProtected(stripe);
    const send = () => b.c.as.mutation(api.paymentHolds.sendLink, { companyId: b.c.companyId, invoiceId: b.invoiceId, send: false });
    const token = (await send()).url.split("/").at(-1)!;
    expect(await b.t.query(api.protect.view, { token })).toMatchObject({ money: { paidCents: 7500 }, hold: { kind: "planned", action: "card" }, offer: null });
    for (const wrong of [`${token}x`, token.replace(/\..*/, ".AAAA"), "nothing"]) expect(await b.t.query(api.protect.view, { token: wrong })).toBeNull();
    const newer = (await send()).url.split("/").at(-1)!;
    expect(await b.t.query(api.protect.view, { token })).toBeNull();
    expect(await b.t.query(api.protect.view, { token: newer })).not.toBeNull();
    vi.setSystemTime(Date.now() + 9 * 24 * HOUR);
    expect(await b.t.query(api.protect.view, { token: newer })).toBeNull();
    await expect(b.t.mutation(api.protect.withdraw, { token: newer })).rejects.toThrow("Not found");
  });
});

describe("a visit the office booked", () => {
  it("is protected only after the customer agrees on their own page", async () => {
    const b = await bookProtected(stripe, { capabilities: { holds: true } });
    const { as, companyId } = b.c;
    const job = (await b.records()).jobs[0]!;
    const startsAt = b.startsAt + 24 * HOUR;
    const jobId = await as.mutation(api.jobs.create, { companyId, customerId: job.customerId, propertyId: job.propertyId, serviceType: "Deep clean", scope: "Everything.", priceCents: 20000, startsAt, endsAt: startsAt + 2 * HOUR });
    const { invoiceId } = await as.mutation(api.finance.createInvoice, { companyId, jobId });
    const draft = (await b.t.run((ctx) => ctx.db.get(invoiceId)))!;
    await as.mutation(api.finance.issueInvoice, { companyId, invoiceId, revision: draft.revision, dueDate: null });
    const { url } = await as.mutation(api.paymentHolds.sendLink, { companyId, invoiceId, send: true });
    const token = url.split("/").at(-1)!;
    const page = (await b.t.query(api.protect.view, { token }))!;
    expect(page.offer).toMatchObject({ capCents: 20000, words: expect.stringContaining("Pay nothing today. I authorize Alpha Cleaning to save my card and place a temporary hold of up to $200.00") });
    // Being sent the link agrees to nothing.
    expect(await b.t.run(async (ctx) => (await ctx.db.query("paymentHolds").collect()).filter((h) => h.jobId === jobId))).toEqual([]);
    expect(await b.t.mutation(api.protect.agree, { token, hash: "1".repeat(64), clientKey: "agree-wrong-0001" })).toMatchObject({ refused: expect.stringContaining("changed") });
    const agreed = (await b.t.mutation(api.protect.agree, { token, hash: page.offer!.hash, clientKey: "agree-right-0001" })) as { formId: Id<"cardForms"> };
    await soon(b.t);
    stripe.saveCard((await b.t.run((ctx) => ctx.db.get(agreed.formId)))!.intentId!);
    await b.t.mutation(api.protect.returned, { token, formId: agreed.formId });
    await soon(b.t);
    await b.to(startsAt - 48 * HOUR + 1000);
    const hold = await b.t.run(async (ctx) => (await ctx.db.query("paymentHolds").collect()).find((h) => h.jobId === jobId));
    expect(hold).toMatchObject({ state: "authorized", authorizedCents: 20000 });
    // The first link ended by itself a week after it was sent. The office sends another, and the customer stops it there.
    await expect(b.t.mutation(api.protect.withdraw, { token })).rejects.toThrow("Not found");
    const again = await as.mutation(api.paymentHolds.sendLink, { companyId, invoiceId, send: false });
    await b.t.mutation(api.protect.withdraw, { token: again.url.split("/").at(-1)! });
    await soon(b.t);
    expect(await b.t.run(async (ctx) => (await ctx.db.get(hold!._id))!.state)).toBe("released");
  });
});

describe("T15: companies that never asked for it", () => {
  it("offers nothing with every switch as it was, and never reads an older permission as this one", async () => {
    // The Owner chose a hold, and nothing else is switched on.
    const { t, c } = await shop300(stripe, { ...QUARTER, hold: HOLD }, {});
    const token = await toCheckout(t, c, 8);
    expect((await see(t, token)).hold).toBeNull();
    await saveRules(c, { capabilities: { holds: true } });
    vi.stubEnv("PAYMENT_HOLDS", "");
    expect((await see(t, token)).hold).toBeNull();
    // Real money needs both of Selestial's switches.
    vi.stubEnv("PAYMENT_HOLDS", "live");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_only");
    vi.stubEnv("STRIPE_PUBLISHABLE_KEY", "pk_live_only");
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("stripeAccounts").collect()) await ctx.db.patch(row._id, { livemode: true });
    });
    expect((await see(t, token)).hold).toBeNull();
    vi.stubEnv("BOOKING_AUTOMATIC_CHARGES", "live");
    expect((await see(t, token)).hold).not.toBeNull();
    vi.stubEnv("BOOKING_CAPABILITIES_OFF", "holds");
    expect((await see(t, token)).hold).toBeNull();
  });
});
