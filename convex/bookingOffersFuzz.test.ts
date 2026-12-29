/**
 * @vitest-environment edge-runtime
 *
 * Every kind of offer at once, in any order: one visit, two visits sold together and a plan started online, with credit, a
 * card kept for the rest, answers from Stripe that get lost, holds that run out, visits the office cancels or closes, cash
 * recorded and taken back, and the switches turned off halfway. Whatever happens, no time is sold twice, a purchase is all of its visits or none, nobody
 * pays more than their invoice, credit is spent once, and no card is charged without a permission. Stripe is a stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ALPHA, bookingCompany, BOOKING_ENV, choosePolicy, connectStripe, editForm, giveDetails, records, saveRules, startBooking } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, start, type T } from "../tests/harness";
import { alsoOffer, DEEP, ENDING, FRESH_START, HALF, repeatSpec, STANDARD } from "../tests/offerHarness";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { amountRequested } from "./lib/finance/invoiceState";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const SEEDS = (process.env.FUZZ_SEEDS ?? "1,2").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 100);
const CLEANERS = 2;
const MINUTE = 60_000;
const ALL = { pairs: true, plans: true, auto_balance: true, credits: true, referrals: true };
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
/** Runs what is due now, without letting time pass. */
const flush = async (t: T) => {
  for (let i = 0; i < 6; i += 1) {
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
  }
};
const online = (payments: Doc<"payments">[]) => payments.filter((p) => p.source === "stripe" && p.status === "succeeded");
let stripe = fakeStripe();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, ACTION_LINK_SECRET: "a".repeat(40), EMAIL_PROVIDER: "mock" })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

async function shop() {
  const t = start();
  const c = await bookingCompany(t, { ...ALPHA, spec: repeatSpec(), cleaners: CLEANERS, everyDay: true });
  await connectStripe(c, stripe, () => t.finishAllScheduledFunctions(vi.runAllTimers));
  await choosePolicy(c, { ...HALF, offerAutopay: true } as typeof HALF);
  const [deep, standard] = [await alsoOffer(c, DEEP()), await alsoOffer(c, STANDARD())];
  await saveRules(c, { capabilities: ALL, referrals: { rewardCents: 2500 } });
  await editForm(c, (def) => {
    const own = def.services.offered.find((row) => row.serviceKey === c.serviceKey)!;
    for (const serviceKey of [deep, standard]) def.services.offered.push({ ...def.services.offered[0]!, serviceKey });
    own.repeat = { collect: "card", cancellation: ENDING };
    def.services.pairs = [{ ...FRESH_START, first: { serviceKey: deep }, second: { serviceKey: standard, off: { kind: "percent", value: 50 } } }];
  });
  // Two people with credit, one of whom books again and again.
  const customers: Id<"customers">[] = [];
  for (const n of [0, 1]) {
    customers.push(await t.run((ctx) => ctx.db.insert("customers", { companyId: c.companyId, name: "Dana Whitfield", kind: "home", email: `c${n}@example.com`, status: "active", source: "manual", createdAt: Date.now(), updatedAt: Date.now() } as never)));
    await c.as.mutation(api.clientBilling.addCredit, { companyId: c.companyId, customerId: customers[n]!, amountCents: 7000, reason: "Sorry about last time." });
  }
  return { t, c, deep };
}

describe("every offer at once, in any order", () => {
  it.each(SEEDS)("keeps the calendar, the money and the credit right (seed %i)", async (seed) => {
    const { t, c, deep } = await shop();
    const next = random(seed);
    const pick = <V,>(from: readonly V[]): V | undefined => from[Math.floor(next() * from.length)];
    const people: string[] = [];
    const join = async () => {
      const n = people.length;
      const token = await startBooking(t, c, "02108", `visitor-fuzz-${n}`);
      await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: `c${n % 4}@example.com`, phone: "(617) 555-0199", textOk: false });
      await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
      people.push(token);
    };
    for (let i = 0; i < 4; i += 1) await join();
    const read = async () => ({
      ...(await records(t, c.companyId)),
      ...(await t.run(async (ctx) => ({
        plans: await ctx.db.query("servicePlans").collect(),
        credits: await ctx.db.query("customerCredits").collect(),
        uses: await ctx.db.query("creditUses").collect(),
        permissions: await ctx.db.query("paymentAuthorizations").collect(),
      }))),
    });
    const done: string[] = [];
    const tally: Record<string, number> = {};
    for (let n = 0; n < STEPS; n += 1) {
      const token = pick(people)!;
      const twice = next() < 0.25;
      let what = "nothing";
      const go = async (name: string, work: () => Promise<unknown>) => {
        what = `${name}${twice ? " x2" : ""}`;
        for (const row of await Promise.allSettled(twice ? [work(), work()] : [work()])) {
          if (row.status === "rejected") {
            if ((row.reason as { data?: unknown }).data === undefined) throw new Error(`FAULT at step ${n} (${name}), after ${done.slice(-6).join(" > ")}: ${String((row.reason as Error).stack ?? row.reason).slice(0, 900)}`);
            what += " refused";
          } else if (row.value && typeof row.value === "object" && (("ok" in row.value && !row.value.ok) || "refused" in row.value)) what += " no";
        }
      };
      if (next() < 0.12) stripe.state.losses.push({ path: /POST \/v1\/payment_intents$/, when: next() < 0.5 ? "before" : "after" });
      const before = await read();
      const mine = before.sessions[people.indexOf(token)]!;
      const view = await t.query(api.bookingSessions.view, { token });
      const open = view.ended ? null : view;
      // Mostly what a customer would do next, and otherwise anything at all.
      const waiting = before.payments.filter((p) => p.stripe?.clientSecret && stripe.state.intents.get(p.stripe.paymentIntentId!)?.status === "requires_payment_method");
      const own = waiting.filter((p) => p.invoiceId === mine.invoiceId);
      const due = !mine.selection || !open ? "service" : !open.schedule || (open.status === "active" && !before.holds.some((h) => h.sessionId === mine._id && h.status === "held" && h.expiresAt > Date.now() && h.visit !== 2)) ? "time" : open.pair && !open.followUp ? "second" : !open.accepted || mine.quoteState === "changed" ? (next() < 0.35 && open.credit ? "credit" : "accept") : !mine.address ? "details" : !open.request && open.autopay && !open.autopay.accepted && next() < 0.8 ? "card" : own.length ? "bank" : open.status === "confirmed" ? pick(["close", "cancel", "join", "wait"])! : open.request ? "confirm" : "pay";
      const act = next() < 0.75 ? due : pick(["service", "time", "second", "accept", "credit", "credit off", "details", "card", "pay", "bank", "bank", "confirm", "cash", "cash", "take back", "cancel", "close", "close", "switch", "join", "wait", "wait", "plan"])!;
      if (act === "service") {
        const kind = pick(["one", "pair", "pair", "plan", "plan"]);
        await go(`choose ${kind}`, () => t.mutation(api.bookingSessions.selectService, { token, serviceKey: kind === "pair" ? deep : c.serviceKey, ...(kind === "pair" ? { pairId: FRESH_START.id } : {}), ...(kind === "plan" ? { schedule: "every_14_days" } : {}), addOns: [], answers: {} }));
      } else if (act === "time" || act === "second") {
        const visit = act === "second" ? ({ visit: 2 } as const) : {};
        const days = open ? ((await t.query(api.bookingSessions.days, { token, ...visit }))?.days.filter((d) => d.available) ?? []) : [];
        const day = pick(days.slice(0, act === "second" ? 2 : 1));
        const slot = day && pick(((await t.query(api.bookingSessions.slots, { token, date: day.date, ...visit })) ?? []).filter((s) => s.available).slice(0, 4));
        // The second of two at once is somebody else, after the same time.
        const both = [token, act === "time" && next() < 0.7 ? pick(people)! : token];
        if (slot) await go(act, () => t.mutation(api.bookingSessions.chooseTime, { token: both.shift()!, startsAt: slot.startsAt, ...visit }));
      } else if (act === "accept") {
        const q = open?.quote;
        if (q?.grandTotalCents) await go("accept", () => t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: q.inputHash, termsHash: q.termsHash ?? undefined, grandTotalCents: q.grandTotalCents!, dueNowCents: q.dueNowCents, startsAt: open!.schedule?.startsAt, followUpStartsAt: open!.followUp?.startsAt }));
      } else if (act === "credit") {
        if (open?.credit?.verified) await go("use credit", () => t.mutation(api.bookingSessions.useCredit, { token, use: true }));
        else {
          await go("ask code", () => t.mutation(api.bookingSessions.askCreditCode, { token }));
          const code = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).flatMap((row) => ((row.args[0] as { code?: string })?.code ? [(row.args[0] as { code: string }).code] : [])).at(-1));
          if (code) await go("enter code", () => t.mutation(api.bookingSessions.enterCreditCode, { token, code }));
        }
      } else if (act === "credit off") await go("no credit", () => t.mutation(api.bookingSessions.useCredit, { token, use: false }));
      else if (act === "details") await go("details", () => giveDetails(t, token));
      else if (act === "card") {
        const box = open?.autopay;
        if (box) { const allow = next() < 0.85; await go(allow ? "allow card" : "refuse card", () => t.mutation(api.bookingSessions.allowAutopay, { token, allow, hash: box.hash })); }
      } else if (act === "pay") { const clientKey = `client-key-${seed}-${n}-0000`; await go("pay", () => t.mutation(api.bookingSessions.startPayment, { token, clientKey })); }
      else if (act === "bank") {
        const at = pick(next() < 0.8 && own.length ? own : waiting);
        if (at) { const good = next() < 0.85; what = good ? "card succeeded" : "card declined"; if (good) stripe.settle(at.stripe!.paymentIntentId!, "succeeded"); for (let i = 0; i < (twice ? 2 : 1); i += 1) await t.action(internal.financeStripe.syncPayment, { paymentId: at._id }); }
      } else if (act === "confirm") await go("confirm", () => t.mutation(api.bookingSessions.confirm, { token }));
      else if (act === "cancel") { const job = pick(before.jobs.filter((j) => j.status === "scheduled")); if (job && next() < 0.5) await go("office cancels", () => c.as.mutation(api.jobs.cancel, { companyId: c.companyId, jobId: job._id, reason: "Random" })); }
      else if (act === "close") {
        const job = pick(before.jobs.filter((j) => j.status === "scheduled"));
        if (job) { await t.run((ctx) => ctx.db.patch(job._id, { status: "in_progress", completionReportedAt: Date.now() })); await go("visit closed", () => c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: job._id, decision: "close" })); }
      } else if (act === "cash") {
        // The Owner was paid at the door for a booking somebody left at its payment, or for the rest of one that is booked.
        const invoice = pick(before.invoices.filter((i) => i.status === "open" && i.totals.balanceCents > i.totals.processingCents));
        const owed = invoice ? invoice.totals.balanceCents - invoice.totals.processingCents : 0;
        const clientKey = `cash-key-${seed}-${n}-0000`;
        if (invoice) await go("cash", () => c.as.mutation(api.finance.recordPayment, { companyId: c.companyId, invoiceId: invoice._id, amountCents: next() < 0.5 ? Math.min(owed, invoice.depositCents ?? owed) : Math.min(owed, 3000), method: "cash", receivedOn: new Date(Date.now()).toISOString().slice(0, 10), reference: null, note: null, confirmedReceived: true, clientKey }));
      } else if (act === "take back") {
        const payment = pick(before.payments.filter((p) => p.source === "manual" && p.status === "succeeded"));
        if (payment) {
          const { bindsTo } = await c.as.query(api.finance.voidPaymentPreview, { companyId: c.companyId, paymentId: payment._id });
          await go("cash taken back", () => c.as.mutation(api.finance.voidPayment, { companyId: c.companyId, paymentId: payment._id, reason: "Recorded by mistake.", bindsTo }));
        }
      } else if (act === "plan") { const plan = pick(before.plans.filter((p) => p.state === "active")); if (plan) await go("book ahead", () => t.mutation(internal.servicePlans.bookPlan, { planId: plan._id })); }
      else if (act === "switch") { const off = next() < 0.5; what = off ? "switches off" : "switches on"; await saveRules(c, { capabilities: off ? {} : ALL }); }
      else if (act === "join") { if (people.length < 9) { await join(); what = "another customer"; } }
      else { vi.advanceTimersByTime(Math.floor(next() * 12) * MINUTE); what = "wait"; }
      await flush(t);
      // Past Stripe's own retries, when an answer was lost.
      if (stripe.state.losses.length || next() < 0.3) { vi.advanceTimersByTime(MINUTE); await flush(t); }
      if (next() < 0.2) { await t.mutation(internal.bookingOps.sweep, {}); await t.mutation(internal.financeAutopay.sweep, {}); await t.mutation(internal.financeStripe.reconcile, {}); await flush(t); }
      done.push(what);
      tally[what] = (tally[what] ?? 0) + 1;

      const succeeded = () => [...stripe.state.intents.values()].filter((pi) => pi.status === "succeeded");
      let after = await read();
      // An answer that was lost, even several times running, is asked for again by itself: soon, and by the regular check.
      for (let i = 0; i < 14 && online(after.payments).length !== succeeded().length; i += 1) {
        vi.advanceTimersByTime(10 * MINUTE);
        await t.mutation(internal.financeStripe.reconcile, {});
        await flush(t);
        after = await read();
      }
      const now = Date.now();
      const where = `seed ${seed}, step ${n}: ${done.slice(-12).join(" > ")}`;

      // The calendar.
      const busy = [
        ...after.jobs.filter((j) => j.status === "scheduled" || j.status === "in_progress").map((j) => ({ from: j.startsAt, to: j.endsAt })),
        ...after.holds.filter((h) => h.status === "held" && h.expiresAt > now).map((h) => ({ from: h.startsAt, to: h.endsAt })),
      ];
      for (const at of busy) expect(busy.filter((row) => row.from <= at.from && row.to > at.from).length, `${where}: more visits at once than cleaners`).toBeLessThanOrEqual(CLEANERS);

      // The purchase: all of its visits, once.
      for (const s of after.sessions) {
        const own = after.holds.filter((h) => h.sessionId === s._id);
        const made = own.filter((h) => h.jobId).length;
        const pair = after.holds.some((h) => h.sessionId === s._id && h.jobId && h.visit === 2);
        if (s.status === "confirmed") expect(made, `${where}: a booking of ${pair ? "two" : "one"} made ${made} visits`).toBe(pair ? 2 : 1);
        else expect(made, `${where}: a booking that is ${s.status} has visits`).toBe(0);
        const bills = after.invoices.filter((i) => i.bookingSessionId === s._id && i.status !== "void");
        expect(bills.length, `${where}: one booking, ${bills.length} invoices`).toBeLessThanOrEqual(1);
        const plans = after.plans.filter((p) => p.billing?.sessionId === s._id);
        expect(plans.length, `${where}: one enrollment, ${plans.length} plans`).toBeLessThanOrEqual(1);
        if (plans.length) expect(s.status, `${where}: a plan for a booking that is ${s.status}`).toBe("confirmed");
      }

      // The money.
      expect(online(after.payments).length, `${where}: payments here and at Stripe differ`).toBe(succeeded().length);
      for (const invoice of after.invoices) {
        const got = after.payments.filter((p) => p.invoiceId === invoice._id && p.status === "succeeded");
        const sum = got.reduce((total, p) => total + p.amountCents, 0);
        expect(sum, `${where}: ${sum} taken for an invoice of ${invoice.totals.totalCents} less ${invoice.totals.creditedCents}`).toBeLessThanOrEqual(invoice.totals.totalCents - invoice.totals.creditedCents);
        expect(online(got).filter((p) => !p.automatic).length, `${where}: a deposit was taken twice`).toBeLessThanOrEqual(1);
        const session = after.sessions.find((s) => s._id === invoice.bookingSessionId);
        // Recorded by hand and not enough yet: with a task that says so. Enough, with every detail given: booked, or a person has it.
        const byHand = got.length > 0 && online(got).length === 0;
        if (byHand && session?.status === "active") expect(amountRequested(invoice) === 0 ? session.answersState !== "complete" : after.tasks.some((task) => task.key === `booking-cash:${session._id}` && task.status !== "done"), `${where}: cash of ${sum} was recorded and nothing came of it`).toBe(true);
        if (sum > 0 && session && !byHand) expect(["confirmed", "needs_attention"].includes(session.status) || (session.status === "active" && session.expiresAt > now), `${where}: money arrived for a booking that is ${session.status}`).toBe(true);
      }
      for (const p of after.payments.filter((row) => row.automatic)) expect(after.permissions.some((a) => a._id === p.authorizationId), `${where}: a card was charged without a permission`).toBe(true);

      // The credit: never more than there is, and on an invoice exactly when it was used.
      for (const credit of after.credits) {
        const used = after.uses.filter((u) => u.creditId === credit._id && u.status !== "released").reduce((total, u) => total + u.cents, 0);
        expect(used, `${where}: ${used} of a credit of ${credit.cents}`).toBeLessThanOrEqual(credit.cents);
      }
      for (const use of after.uses.filter((u) => u.status === "applied")) expect(after.sessions.find((s) => s._id === use.sessionId)?.status, `${where}: credit was spent on a booking that isn't confirmed`).toBe("confirmed");
    }
    if (process.env.FUZZ_OUT) {
      const end = await read();
      const made = { booked: end.sessions.filter((s) => s.status === "confirmed").length, pairs: end.holds.filter((h) => h.jobId && h.visit === 2).length, plans: end.plans.length, requests: end.sessions.filter((s) => s.status === "requested").length, cardCharged: end.payments.filter((p) => p.automatic && p.status === "succeeded").length, byCash: end.sessions.filter((s) => s.status === "confirmed" && end.payments.some((p) => p._id === s.paymentId && p.source === "manual")).length, creditSpent: end.uses.filter((u) => u.status === "applied").length };
      (await import("node:fs")).appendFileSync(process.env.FUZZ_OUT, `${JSON.stringify({ seed, made, tally })}\n`);
    }
  }, 180_000);
});
