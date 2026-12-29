/**
 * @vitest-environment edge-runtime
 *
 * Random buying journeys at one company that sells everything: plans, two visits, saved cards, credit and referrals.
 * Customers change their minds, pay old forms, lose Stripe's notice and come back; the office finishes, cancels, refunds,
 * records cash and flips every switch, in any order. Whatever happened, the money Stripe took is the money in the books,
 * each booking is made once, credit is never spent twice and nobody who paid is left without an answer.
 * JOURNEY_SEEDS=<how many>, JOURNEY_FROM=<first seed>.
 */
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ALPHA, bookingCompany, BOOKING_ENV, choosePolicy, connectStripe, editForm, giveDetails, saveRules, see, startBooking } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, start } from "../tests/harness";
import { alsoOffer, DEEP, ENDING, FRESH_START, HALF, offerToo, packageSpec, repeatSpec, STANDARD } from "../tests/offerHarness";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { payToken } from "./lib/finance/payLinks";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const MINUTE = 60_000;
const SEEDS = Array.from({ length: Number(process.env.JOURNEY_SEEDS ?? 6) }, (_, i) => Number(process.env.JOURNEY_FROM ?? 1) + i);
const ON = { pairs: true, plans: true, auto_balance: true, credits: true, referrals: true };
vi.setConfig({ testTimeout: 120_000 });
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, EMAIL_PROVIDER: "mock" })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});
function dice(seed: number) {
  let a = seed * 7919;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { chance: (p: number) => next() < p, int: (n: number) => Math.floor(next() * n), pick: <X>(all: readonly X[]): X => all[Math.floor(next() * all.length)]! };
}

async function journey(seed: number) {
  const r = dice(seed);
  const did: string[] = [];
  const stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  const t = start();
  const soon = async () => { for (let i = 0; i < 6; i += 1) { vi.advanceTimersByTime(5); await t.finishInProgressScheduledFunctions(); } };
  const later = async (minutes: number) => { vi.advanceTimersByTime(minutes * MINUTE); await soon(); };
  const c = await bookingCompany(t, { ...ALPHA, cleaners: 3, everyDay: true, spec: repeatSpec() });
  const { as, companyId } = c;
  await connectStripe(c, stripe, soon);
  await choosePolicy(c, { ...HALF, offerAutopay: true } as typeof HALF);
  const deep = await offerToo(c, DEEP());
  const second = await alsoOffer(c, STANDARD());
  const monthly = await offerToo(c, packageSpec());
  await saveRules(c, { capabilities: ON });
  await editForm(c, (def) => {
    def.services.offered.find((o) => o.serviceKey === c.serviceKey)!.repeat = { collect: "card", cancellation: ENDING, firstKey: deep };
    def.services.offered.find((o) => o.serviceKey === monthly)!.repeat = { collect: r.chance(0.5) ? "card" : "link", cancellation: ENDING };
    def.services.pairs = [{ ...FRESH_START, first: { serviceKey: deep }, second: { serviceKey: second, off: { kind: "percent", value: 50 } } }];
  });
  // Two customers the company already owes something.
  const granted = new Map<string, number>();
  for (const [i, cents] of [5000, 30000].entries()) {
    const id = await t.run((ctx) => ctx.db.insert("customers", { companyId, name: `Known ${i}`, kind: "home", email: `person${i}@example.com`, status: "active", source: "manual", createdAt: Date.now(), updatedAt: Date.now() }));
    await as.mutation(api.clientBilling.addCredit, { companyId, customerId: id, amountCents: cents, reason: "Sorry about last time." });
    granted.set(id, cents);
  }
  /** Runs one step. A refusal in words is an answer; anything else is a fault. */
  const go = async (what: string, run: () => Promise<unknown>) => {
    try { await run(); did.push(what); } catch (error) {
      if (!(error instanceof ConvexError)) throw new Error(`${what}: ${(error as Error).stack?.slice(0, 700)}\nafter: ${did.slice(-25).join(" > ")}`);
      did.push(`${what} (no)`);
    }
  };
  const all = async <N extends "payments" | "invoices" | "jobs" | "bookingSessions" | "servicePlans" | "refunds" | "creditUses" | "assignments">(table: N) => t.run((ctx) => ctx.db.query(table).collect()) as Promise<Doc<N>[]>;
  const settle = async (tell: boolean) => {
    const open = [...stripe.state.intents.values()].filter((pi) => pi.status === "requires_payment_method" || pi.status === "processing");
    if (!open.length) return;
    const pi = r.pick(open);
    const how = r.pick(["succeeded", "succeeded", "succeeded", "declined", "processing"] as const);
    stripe.settle(pi.id, how);
    did.push(`${how} ${pi.amount}${tell ? "" : ", untold"}`);
    const row = (await all("payments")).find((p) => p.stripe?.paymentIntentId === pi.id);
    if (tell && row) { await t.action(internal.financeStripe.syncPayment, { paymentId: row._id }); await soon(); }
  };

  const tokens: { token: string; person: number }[] = [];
  let keys = 0;
  const key = () => `fuzz-${seed}-key-${(keys += 1)}-0000`;
  for (let n = 0; n < 5; n += 1) {
    const person = n < 2 ? n : r.int(6);
    const token = await startBooking(t, c, "02108", `visitor-${seed}-${n}`);
    await t.mutation(api.bookingSessions.setContact, { token, firstName: `Person${person}`, lastName: "Fuzz", email: `person${person}@example.com`, phone: `(617) 555-01${10 + person}`, textOk: false });
    tokens.push({ token, person });
  }
  const open = async (token: string) => { const v = await t.query(api.bookingSessions.view, { token }); return v.ended ? null : v; };
  const choose = (token: string) => {
    const kind = r.pick(["deep", "home", "plan", "planDeep", "monthly", "pair"] as const);
    const every = { schedule: "every_14_days" };
    return go(`choose ${kind}`, () => t.mutation(api.bookingSessions.selectService, { token, addOns: [], answers: {}, ...{ deep: { serviceKey: deep }, home: { serviceKey: c.serviceKey }, plan: { serviceKey: c.serviceKey, ...every }, planDeep: { serviceKey: c.serviceKey, ...every, firstKey: deep }, monthly: { serviceKey: monthly, ...every }, pair: { serviceKey: deep, pairId: FRESH_START.id } }[kind] }));
  };
  const times = (token: string) => go("time", async () => {
    const day = async (visit?: 2) => { const open = ((await t.query(api.bookingSessions.days, { token, ...(visit ? { visit } : {}) }))?.days ?? []).filter((d) => d.available); return open.length ? r.pick(open.slice(0, 6)).date : null; };
    const take = async (visit?: 2) => {
      const date = await day(visit);
      if (!date) return;
      const slots = ((await t.query(api.bookingSessions.slots, { token, date, ...(visit ? { visit } : {}) })) ?? []).filter((s) => s.available);
      if (slots.length) await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: r.pick(slots).startsAt, ...(visit ? { visit } : {}) });
    };
    await take();
    if ((await open(token))?.selection?.pairId) await take(2);
  });
  const agree = (token: string) => go("agree", async () => {
    const v = await see(t, token);
    if (!v.quote?.grandTotalCents) return;
    await t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: v.quote.inputHash, termsHash: v.quote.termsHash ?? undefined, grandTotalCents: v.quote.grandTotalCents, dueNowCents: v.quote.dueNowCents, startsAt: v.schedule?.startsAt, followUpStartsAt: v.followUp?.startsAt });
  });
  const box = (token: string, allow: boolean) => go(allow ? "tick box" : "untick box", async () => { const v = await see(t, token); if (v.autopay) await t.mutation(api.bookingSessions.allowAutopay, { token, allow, hash: v.autopay.hash }); });
  const pay = (token: string) => go("pay", () => t.mutation(api.bookingSessions.startPayment, { token, clientKey: key() }));
  const credit = (token: string) => go("credit", async () => {
    await t.mutation(api.bookingSessions.askCreditCode, { token });
    const codes = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).flatMap((row) => ((row.args[0] as { code?: string })?.code ? [(row.args[0] as { code: string }).code] : [])));
    if (codes.length) await t.mutation(api.bookingSessions.enterCreditCode, { token, code: r.chance(0.8) ? codes.at(-1)! : "123456" });
  });
  const office = async () => {
    const roll = r.int(9);
    const jobs = (await all("jobs")).filter((j) => j.status === "scheduled" || j.status === "in_progress");
    const invoices = (await all("invoices")).filter((i) => i.status === "open");
    const paid = (await all("payments")).filter((p) => p.status === "succeeded" && p.refundedCents < p.amountCents);
    if (roll < 3 && jobs.length) {
      const job = r.pick(jobs);
      await go("finish visit", async () => {
        await t.run((ctx) => ctx.db.patch(job._id, { status: "in_progress", completionReportedAt: Date.now() }));
        await as.mutation(api.jobs.reviewCompletion, { companyId, jobId: job._id, decision: "close" });
      });
    } else if (roll === 3 && jobs.length) await go("cancel visit", () => as.mutation(api.jobs.cancel, { companyId, jobId: r.pick(jobs)._id, reason: "Changed plans" }));
    else if (roll === 4 && invoices.length) {
      const i = r.pick(invoices);
      await go("cash", () => as.mutation(api.finance.recordPayment, { companyId, invoiceId: i._id, amountCents: r.chance(0.5) ? i.totals.balanceCents : 1000, method: "cash", receivedOn: new Date(Date.now()).toISOString().slice(0, 10), reference: null, note: null, confirmedReceived: true, clientKey: key() }));
    } else if (roll === 5 && paid.length) {
      const p = r.pick(paid);
      await go("refund", async () => {
        const args = { companyId, paymentId: p._id, amountCents: r.chance(0.5) ? p.amountCents - p.refundedCents : 500, alsoCredit: r.chance(0.5) };
        const plan = await as.query(api.finance.refundPreview, args);
        await as.mutation(api.finance.requestRefund, { ...args, reason: "Refund", bindsTo: plan.bindsTo, clientKey: key(), ...(p.source === "manual" ? { confirmedReturned: true } : {}) });
      });
    } else if (roll === 6 && invoices.length) {
      const i = r.pick(invoices);
      await go("pay link", async () => { const token = (await payToken(i))!; const v = await t.query(api.pay.view, { token }); if (v?.requestedCents) await t.mutation(api.pay.start, { token, amountCents: v.requestedCents, clientKey: key() }); });
    } else if (roll === 7) await go("switches", () => saveRules(c, { capabilities: r.chance(0.5) ? ON : r.chance(0.5) ? {} : { plans: true, credits: true } }));
    else await go("sweeps", async () => { await t.mutation(internal.financeAutopay.sweep, {}); await t.mutation(internal.financeStripe.reconcile, {}); });
  };

  // Some go straight through, the rest wander.
  for (const { token } of tokens) {
    await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
    await choose(token);
  }
  for (let i = 0; i < 90; i += 1) {
    const { token } = r.pick(tokens);
    const roll = r.int(26);
    if (roll < 2) await choose(token);
    else if (roll < 5) await times(token);
    else if (roll < 7) await agree(token);
    else if (roll < 9) await go("details", () => giveDetails(t, token));
    else if (roll < 11) await box(token, r.chance(0.8));
    else if (roll < 13) await pay(token);
    else if (roll < 16) await settle(r.chance(0.7));
    else if (roll === 16) await credit(token);
    else if (roll === 17) await go("credit on or off", () => t.mutation(api.bookingSessions.useCredit, { token, use: r.chance(0.6) }));
    else if (roll === 18) await later(r.pick([1, 5, 16, 25, 70]));
    else if (roll < 22) { // Straight to the money, as most people go.
      await times(token); await agree(token); await go("details", () => giveDetails(t, token)); await agree(token); await box(token, true); await agree(token); await pay(token); await soon(); await settle(true);
    } else if (roll === 22) await go("finish free", () => t.mutation(api.bookingSessions.confirm, { token }));
    else if (roll === 23) await go("stop card", () => t.mutation(api.bookingSessions.stopCard, { token }));
    else await office();
    if (r.chance(0.7)) await soon();
  }
  // The dust settles: every notice that never came is read back, and every checkout left open is closed.
  for (let i = 0; i < 4; i += 1) { await later(25); await t.mutation(internal.financeStripe.reconcile, {}); await t.mutation(internal.financeAutopay.sweep, {}); await soon(); }
  for (const pi of stripe.state.intents.values()) if (pi.status === "processing") stripe.settle(pi.id, "succeeded");
  for (let i = 0; i < 3; i += 1) { await later(26 * 60); await t.mutation(internal.financeStripe.reconcile, {}); await t.mutation(internal.financeAutopay.sweep, {}); await soon(); }

  // ── What must be true ──
  const [payments, invoices, jobs, sessions, plans, refunds, uses] = await Promise.all([all("payments"), all("invoices"), all("jobs"), all("bookingSessions"), all("servicePlans"), all("refunds"), all("creditUses")]);
  const tasks = await t.run((ctx) => ctx.db.query("tasks").collect());
  const wrong: string[] = [];
  const must = (ok: boolean, words: string) => { if (!ok) wrong.push(words); };
  const intents = [...stripe.state.intents.values()];
  for (const pi of intents) {
    const rows = payments.filter((p) => p.stripe?.paymentIntentId === pi.id);
    must(rows.length === 1, `${pi.id} (${pi.status} ${pi.amount}) has ${rows.length} rows`);
    if (pi.status === "succeeded") must(rows[0]?.status === "succeeded" && rows[0].amountCents + (rows[0].tipCents ?? 0) === pi.amount, `${pi.id} took ${pi.amount}, the books say ${rows[0]?.status} ${rows[0]?.amountCents}`);
    else must(rows[0]?.status !== "succeeded", `${pi.id} is ${pi.status} at Stripe and paid in the books`);
    if (pi.status === "requires_payment_method" && rows[0]?.status !== "failed") must(false, `${pi.id} can still be paid a day later (${rows[0]?.status})`);
  }
  let over = 0;
  let late = 0;
  for (const i of invoices) {
    const rows = payments.filter((p) => p.invoiceId === i._id && p.status === "succeeded");
    must(i.totals.paidCents === rows.reduce((n, p) => n + p.amountCents, 0), `${i.number} says paid ${i.totals.paidCents}`);
    if (i.totals.balanceCents < 0) over += 1;
    // Paid at the very moment the customer changed something: the money is kept in the books, and a person or the booking has it.
    if (i.status === "void" && i.totals.paidCents - i.totals.refundedCents > 0) {
      const s = sessions.find((row) => row._id === i.bookingSessionId);
      const others = payments.filter((p) => p.status === "succeeded" && p.invoiceId !== i._id && invoices.some((o) => o._id === p.invoiceId && o.bookingSessionId === s?._id));
      late += 1;
      const told = tasks.some((x) => /Two payments for one booking/.test(x.title));
      must(others.length ? told : s?.status === "needs_attention", `${i.number} is void with ${i.totals.paidCents} paid; its booking is ${s?.status} ${s?.paymentState} ${JSON.stringify(s?.blockers)}, visits ${jobs.filter((j) => j._id === s?.jobId).length}, also paid ${JSON.stringify(others.map((p) => [p.amountCents, p.source]))}`);
    }
    must(rows.filter((p) => p.automatic).length <= 1, `${i.number} was charged by itself ${rows.filter((p) => p.automatic).length} times`);
  }
  for (const s of sessions) {
    const own = invoices.filter((i) => i.bookingSessionId === s._id);
    const money = payments.filter((p) => p.status === "succeeded" && own.some((i) => i._id === p.invoiceId));
    const kept = money.reduce((n, p) => n + p.amountCents - p.refundedCents, 0);
    // The office may record cash on a checkout the customer then changes; that invoice stays, as anything paid does.
    must(own.filter((i) => i.status !== "void" && !payments.some((p) => p.invoiceId === i._id && p.source === "manual" && p.status === "succeeded")).length <= 1, `${s._id} has ${own.filter((i) => i.status !== "void").length} live invoices`);
    // Cash the office wrote down on a checkout nobody finished is theirs to sort out: only money taken online counts here.
    if (s.status === "active") must(money.every((p) => p.source === "manual") || kept === 0 || s.answersState !== "complete", `${s._id} paid ${kept} and was never answered: ${s.paymentState} ${s.capacityState} ${JSON.stringify(s.blockers)}`);
    if (s.status === "confirmed") {
      const made = jobs.filter((j) => j._id === s.jobId || j.purchase?.sessionId === s._id);
      must(made.length === (s.selection?.pairId ? 2 : 1), `${s._id} confirmed with ${made.length} visits${s.selection?.pairId ? " of a pair" : ""}`);
      if (s.selection?.schedule) must(plans.filter((p) => p._id === s.planId).length === 1, `${s._id} has no plan for its schedule`);
    }
  }
  for (const [customerId, cents] of granted) {
    const used = uses.filter((u) => u.customerId === customerId && u.status !== "released").reduce((n, u) => n + u.cents, 0);
    must(used <= cents, `credit of ${cents} used for ${used}`);
  }
  for (const refund of refunds) must(["succeeded", "failed", "canceled", "recorded"].includes(refund.status), `a refund is still ${refund.status} days later`);
  const live = jobs.filter((j) => j.status !== "cancelled");
  for (const j of live) must(live.filter((o) => o.startsAt < j.endsAt && o.endsAt > j.startsAt).reduce((n, o) => n + (o.requiredCrew ?? 1), 0) <= 3, `more visits than cleaners at ${new Date(j.startsAt).toISOString()}`);
  if (wrong.length) throw new Error(`seed ${seed}:\n- ${[...new Set(wrong)].slice(0, 8).join("\n- ")}\nDid: ${did.join(" > ")}`);
  const count = (status: Doc<"bookingSessions">["status"]) => sessions.filter((s) => s.status === status).length;
  return { confirmed: count("confirmed"), attention: count("needs_attention"), plans: plans.length, pairs: sessions.filter((s) => s.status === "confirmed" && s.selection?.pairId).length, taken: intents.filter((pi) => pi.status === "succeeded").length, automatic: payments.filter((p) => p.automatic && p.status === "succeeded").length, credit: uses.filter((u) => u.status !== "released").length, refunds: refunds.length, over, late };
}

describe("random buying journeys", () => {
  it(`${SEEDS.length} of them keep the books right`, async () => {
    const bad: string[] = [];
    const sum: Record<string, number> = {};
    for (const seed of SEEDS) {
      vi.setSystemTime(NOW);
      try { for (const [name, n] of Object.entries(await journey(seed))) sum[name] = (sum[name] ?? 0) + n; } catch (error) { bad.push((error as Error).message.slice(0, 2600)); }
    }
    console.log(`journeys ${SEEDS[0]}-${SEEDS.at(-1)}: ${JSON.stringify(sum)}`);
    if (bad.length) console.log(`${bad.length} of ${SEEDS.length} went wrong:\n\n${bad.join("\n\n--------\n\n")}`);
    expect(bad.map((b) => b.split("\n").slice(0, 2).join(" "))).toEqual([]);
  });
});
