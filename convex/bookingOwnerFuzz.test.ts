/**
 * @vitest-environment edge-runtime
 *
 * Customers book while the Owner changes everything under them: prices, deposits, the order of the form, the area, the crew,
 * the form itself and the Stripe account. Stripe's notices come twice, in the wrong order, late or forged. Nobody ever pays an
 * amount they didn't see, a visit is made for the price and time they agreed to, and another company notices nothing.
 * OWNER_SEEDS=<how many>, OWNER_FROM=<first seed>.
 */
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ALPHA, BETA, BOOKING_ENV, bookingCompany, choosePolicy, connectStripe, deepSpec, editForm, giveDetails, records, saveCoverage, saveRules, see, startBooking, toAccepted } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, start } from "../tests/harness";
import { HALF, offerToo } from "../tests/offerHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";

const SEEDS = Array.from({ length: Number(process.env.OWNER_SEEDS ?? 6) }, (_, i) => Number(process.env.OWNER_FROM ?? 1) + i);
vi.setConfig({ testTimeout: 60_000 + SEEDS.length * 20_000 });
beforeEach(() => {
  vi.useFakeTimers();
  for (const [name, value] of Object.entries(BOOKING_ENV)) vi.stubEnv(name, value);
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
  vi.setSystemTime(NOW);
  const r = dice(seed);
  const did: string[] = [];
  const wrong: string[] = [];
  const must = (ok: boolean, words: string) => { if (!ok) wrong.push(words); };
  const stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  const t = start();
  const soon = async (times = 5) => { for (let i = 0; i < times; i += 1) { vi.advanceTimersByTime(5); await t.finishInProgressScheduledFunctions(); } };
  const c = await bookingCompany(t, { ...ALPHA, cleaners: 3, everyDay: true, payFirst: r.chance(0.6) });
  await connectStripe(c, stripe, soon);
  await choosePolicy(c, HALF);
  const deep = await offerToo(c, deepSpec());
  const { as, companyId } = c;
  const crew = (await t.run((ctx) => ctx.db.query("cleaners").collect())).filter((x) => x.companyId === companyId).map((x) => x._id);
  const services = (await t.run((ctx) => ctx.db.query("services").collect())).filter((x) => x.companyId === companyId);

  // Another company, with a paid booking from a customer who books here too.
  const other = await bookingCompany(t, { ...BETA, cleaners: 2, everyDay: true });
  await connectStripe(other, stripe, soon);
  await choosePolicy(other, HALF);
  const theirs = await startBooking(t, other);
  await toAccepted(t, other, theirs, { email: "owner0@example.com" });
  await giveDetails(t, theirs);
  await t.mutation(api.bookingSessions.startPayment, { token: theirs, clientKey: `other-${seed}-key-0000` });
  await soon();
  const before = [...stripe.state.intents.values()].at(-1)!;
  stripe.settle(before.id, "succeeded");
  const notice = async (intentId: string, type: string, secret = BOOKING_ENV.STRIPE_CONNECT_WEBHOOK_SECRET!) => {
    const event = JSON.stringify({ id: `evt_${intentId}_${type}_${r.int(3)}`, type, account: stripe.state.intents.get(intentId)!.account, livemode: false, data: { object: { id: intentId, object: "payment_intent" } } });
    return t.fetch("/webhooks/stripe", { method: "POST", headers: { "stripe-signature": await signForTests(secret, event, Math.floor(Date.now() / 1000)), "content-type": "application/json" }, body: event });
  };
  expect((await notice(before.id, "payment_intent.succeeded")).status).toBe(200);
  await soon();
  const snapshot = async () => { const { jobs, invoices, payments, sessions } = await records(t, other.companyId); return JSON.stringify([jobs.map((x) => [x._id, x.status, x.startsAt, x.priceCents]), invoices.map((x) => [x._id, x.status, x.totals]), payments.map((x) => [x._id, x.status, x.amountCents]), sessions.map((x) => [x._id, x.status, x.accepted])]); };
  const untouched = await snapshot();
  expect(JSON.parse(untouched)[0]).toHaveLength(1);

  const go = async (what: string, run: () => Promise<unknown>) => {
    try { await run(); did.push(what); } catch (error) {
      if (!(error instanceof ConvexError)) throw new Error(`${what}: ${(error as Error).stack?.slice(0, 700)}\nafter: ${did.slice(-20).join(" > ")}`);
      did.push(`${what} (no: ${String((error.data as { message?: string }).message).slice(0, 60)})`);
    }
  };
  /** What each payment was for, as the customer saw it when they pressed pay. */
  const saw = new Map<Id<"payments">, { due: number; total: number; startsAt: number }>();
  const tokens: string[] = [];
  let keys = 0;
  const join = () => go("new customer", async () => {
    const token = await startBooking(t, c, r.pick(["02108", "02109"]), `owner-${seed}-${(keys += 1)}`);
    tokens.push(token);
    await t.mutation(api.bookingSessions.setContact, { token, firstName: `Owner${keys}`, lastName: "Fuzz", email: `owner${r.int(4)}@example.com`, phone: `(617) 555-01${30 + (keys % 60)}`, textOk: false });
    await t.mutation(api.bookingSessions.setHome, { token, sizeKey: r.pick(["area-0-1000", "area-1000-2000"]), bedrooms: 1 + r.int(3), bathrooms: 1 });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: r.pick([c.serviceKey, deep]), addOns: [], answers: {} });
  });
  const customer: Record<string, (token: string) => Promise<unknown>> = {
    service: (token) => go("service", () => t.mutation(api.bookingSessions.selectService, { token, serviceKey: r.pick([c.serviceKey, deep]), addOns: [], answers: {} })),
    time: (token) => go("time", async () => {
      const days = ((await t.query(api.bookingSessions.days, { token }))?.days ?? []).filter((d) => d.available);
      // Everybody wants the same few times.
      const slots = days.length ? ((await t.query(api.bookingSessions.slots, { token, date: days[r.int(2)]?.date ?? days[0]!.date })) ?? []).filter((x) => x.available) : [];
      if (slots.length) await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slots[r.int(3)]?.startsAt ?? slots[0]!.startsAt });
    }),
    agree: (token) => go("agree", async () => {
      const v = await see(t, token);
      if (v.quote?.grandTotalCents) await t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: v.quote.inputHash, termsHash: v.quote.termsHash ?? undefined, grandTotalCents: v.quote.grandTotalCents, dueNowCents: v.quote.dueNowCents, startsAt: v.schedule?.startsAt });
    }),
    details: (token) => go("details", async () => { const v = await see(t, token); await t.mutation(api.bookingSessions.setDetails, { token, address: { line1: "12 Beacon St", city: "Boston", region: "MA", postalCode: v.postalCode! }, answers: { pets: "No pets", access: "Key under the mat", "service:way-in": "Key under the mat" } }); }),
    pay: (token) => go("pay", async () => {
      const v = await see(t, token);
      const got = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `owner-${seed}-pay-${(keys += 1)}-0000` });
      if (!("paymentId" in got)) return void did.push(`refused: ${got.refused.slice(0, 50)}`);
      if (!saw.has(got.paymentId)) saw.set(got.paymentId, { due: v.quote!.dueNowCents, total: v.quote!.grandTotalCents!, startsAt: v.schedule!.startsAt });
      if (r.chance(0.6)) await soon();
    }),
    card: () => go("card", async () => {
      const open = [...stripe.state.intents.values()].filter((x) => x.status === "requires_payment_method" || x.status === "processing");
      if (!open.length) return;
      const intent = r.pick(open);
      stripe.settle(intent.id, r.pick(["succeeded", "succeeded", "succeeded", "declined", "processing"] as const));
      // Twice, in the wrong order, or not at all.
      for (let i = r.int(4); i > 0; i -= 1) expect((await notice(intent.id, r.pick(["payment_intent.succeeded", "payment_intent.payment_failed", "payment_intent.processing"]))).status).toBe(200);
      if (r.chance(0.2)) expect((await notice(intent.id, "payment_intent.succeeded", "whsec_somebody_else")).status).toBeGreaterThanOrEqual(400);
    }),
  };
  const price = () => go("price", async () => {
    const service = r.pick(services);
    const { revision } = await as.mutation(api.services.editLive, { companyId, serviceId: service._id });
    const draft = (await t.run((ctx) => ctx.db.query("serviceDrafts").collect())).find((x) => x.serviceId === service._id)!;
    const spec = structuredClone(draft.spec);
    if (spec.pricing.method === "bed_bath") spec.pricing.baseCents = 10000 + r.int(8) * 1000;
    if (spec.pricing.method === "size_bands") for (const band of spec.pricing.bands) band.amountCents = (band.amountCents ?? 0) + r.pick([-2000, 3000, 5000]);
    const saved = await as.mutation(api.services.saveDraft, { companyId, serviceId: service._id, expectedRevision: revision, spec, step: "pricing" });
    if (saved.ok) await as.mutation(api.services.publishDraft, { companyId, serviceId: service._id, expectedRevision: saved.revision, reason: "New price." });
    await editForm(c, () => undefined);
  });
  const owner: (() => Promise<unknown>)[] = [
    price, price,
    () => go("deposit", () => choosePolicy(c, r.pick([{ ...HALF, percent: 25 }, { ...HALF, percent: 100 }, { id: "forty", label: "Deposit", kind: "deposit_fixed" as const, cents: 4000, balanceTerms: "Invoiced after the visit" }, HALF]))),
    () => go("order of the form", () => editForm(c, (def) => void (def.behavior.detailsTiming = r.pick(["before_payment", "after_payment"])))),
    () => go("requests or bookings", () => editForm(c, (def) => void (def.behavior.mode = r.pick(["instant", "instant", "instant", "estimate_request"])))),
    () => go("hide a service", () => editForm(c, (def) => { const row = r.pick(def.services.offered); row.hidden = !row.hidden; })),
    () => go("area", () => saveCoverage(c, { serviceAreas: r.pick([["02108", "02109"], ["02108", "02109"], ["02108"], ["02109", "02111"]]) })),
    () => go("notice", () => saveRules(c, { scheduling: { mode: "capacity", noticeHours: r.pick([12, 48]), horizonDays: 30, slotMinutes: 60, holdMinutes: r.pick([5, 15]), defaultWindowMinutes: 60 } })),
    () => go("crew", () => as.mutation(api.cleaners.setStatus, { companyId, cleanerId: r.pick(crew), status: r.pick(["ready", "ready", "onboarding"] as const) })),
    () => go("take the form down", async () => { await as.mutation(api.bookingExperiences.unpublish, { companyId, experienceId: c.experienceId }); if (r.chance(0.8)) { await soon(1); await editForm(c, () => undefined); } }),
    () => go("stripe restricts the account", async () => {
      const row = (await t.run((ctx) => ctx.db.query("stripeAccounts").collect())).find((x) => x.companyId === companyId)!;
      const account = stripe.state.accounts.get(row.accountId!)!;
      account.charges_enabled = !account.charges_enabled;
      await t.mutation(internal.financeStripe.webhookReceived, { event: { id: `evt_account_${did.length}`, type: "account.updated", account: row.accountId!, livemode: false, objectId: row.accountId!, objectType: "account", paymentIntentId: null, disputeStatus: null, amount: null } });
      await soon(2);
    }),
    () => go("cancel a visit", async () => { const jobs = (await records(t, companyId)).jobs.filter((x) => x.status === "scheduled"); if (jobs.length) await as.mutation(api.jobs.cancel, { companyId, jobId: r.pick(jobs)._id, reason: "Changed plans" }); }),
  ];

  for (let i = 0; i < 4; i += 1) await join();
  for (let i = 0; i < 75; i += 1) {
    const roll = r.int(20);
    if (roll < 5) await r.pick(owner)();
    else if (roll === 5 && tokens.length < 9) await join();
    else if (roll < 11 && tokens.length) { const token = r.pick(tokens); for (const step of ["time", "agree", "details", "agree", "pay", "card", "details"]) { await customer[step]!(token); if (r.chance(0.12)) await r.pick(owner)(); } }
    else if (tokens.length) await customer[r.pick(Object.keys(customer))]!(r.pick(tokens));
    if (r.chance(0.15)) vi.advanceTimersByTime(r.pick([60_000, 6 * 60_000, 20 * 60_000]));
    if (r.chance(0.6)) await soon(2);
  }
  // Everything settles: lost notices are read back, forms left open are closed, and those who paid finish.
  for (const account of stripe.state.accounts.values()) account.charges_enabled = true;
  for (const intent of stripe.state.intents.values()) if (intent.status === "processing") stripe.settle(intent.id, "succeeded");
  for (let i = 0; i < 4; i += 1) {
    vi.advanceTimersByTime(25 * 60_000);
    await t.mutation(internal.financeStripe.reconcile, {});
    await soon();
    for (const token of tokens) { const v = await see(t, token).catch(() => null); if (v?.status === "active" && v.payment.state === "succeeded" && v.states.answers !== "complete") { await customer.details!(token); await soon(); } }
  }

  const all = await records(t, companyId);
  for (const intent of stripe.state.intents.values()) {
    if (intent.id === before.id) continue;
    const rows = all.payments.filter((p) => p.stripe?.paymentIntentId === intent.id);
    must(rows.length === 1, `${intent.id} has ${rows.length} rows`);
    const agreed = rows[0] ? saw.get(rows[0]._id) : undefined;
    must(!agreed || agreed.due === intent.amount, `the customer saw ${agreed?.due} due and Stripe was asked for ${intent.amount}`);
    must((intent.status === "succeeded") === (rows[0]?.status === "succeeded"), `${intent.id} is ${intent.status}, the books say ${rows[0]?.status}`);
  }
  for (const session of all.sessions) {
    const own = all.invoices.filter((x) => x.bookingSessionId === session._id);
    const paid = all.payments.filter((p) => p.status === "succeeded" && own.some((x) => x._id === p.invoiceId));
    const visit = all.jobs.filter((j) => j._id === session.jobId);
    if (paid.length) must(session.status === "confirmed" || session.status === "needs_attention", `paid, and ${session.status}: ${session.answersState} ${JSON.stringify(session.blockers)}`);
    if (paid.length > 1) must(all.tasks.some((task) => /Two payments/.test(task.title)), "paid twice and nobody was told");
    if (session.status !== "confirmed") { must(!visit.length, `${session.status} with a visit`); continue; }
    must(paid.length >= 1, "confirmed without a payment");
    const agreed = paid.map((p) => saw.get(p._id)!).filter(Boolean);
    must(visit.length === 1 && agreed.some((x) => x.total === visit[0]!.priceCents), `the visit costs ${visit[0]?.priceCents}, the customer agreed to ${agreed.map((x) => x.total)}`);
    must(agreed.some((x) => x.startsAt === visit[0]!.startsAt) || session.accepted?.startsAt === visit[0]?.startsAt, "the visit is at a time nobody chose");
    must(own.some((x) => x.status !== "void" && x.jobId === visit[0]!._id && x.totals.totalCents === visit[0]!.priceCents && x.totals.paidCents > 0), `no live invoice for ${visit[0]?.priceCents}: ${JSON.stringify(own.map((x) => [x.status, x.totals.totalCents, x.totals.paidCents, Boolean(x.jobId)]))}`);
  }
  const live = all.jobs.filter((x) => x.status !== "cancelled");
  for (const job of live) must(live.filter((o) => o.startsAt < job.endsAt && o.endsAt > job.startsAt).reduce((n, o) => n + (o.requiredCrew ?? 1), 0) <= 3, "more visits at once than cleaners");
  must((await snapshot()) === untouched, "the other company's records changed");
  if (wrong.length) throw new Error(`seed ${seed}:\n- ${[...new Set(wrong)].slice(0, 6).join("\n- ")}\nDid: ${did.join(" > ").slice(-2600)}`);
  if (process.env.OWNER_SHOW) for (const x of all.tasks) if (/needs a person/.test(x.title)) console.log(`WHY ${x.nextAction}`);
  const count = (status: string) => all.sessions.filter((x) => x.status === status).length;
  return { customers: all.sessions.length, confirmed: count("confirmed"), person: count("needs_attention"), paid: all.payments.filter((p) => p.status === "succeeded").length, owner: did.filter((x) => /^(price|deposit|order|requests|hide|area|notice|crew|take|stripe|cancel)/.test(x) && !/\(no/.test(x)).length, refusedChanges: did.filter((x) => /^(price|deposit|order|requests|hide|area|notice|crew|take|stripe|cancel).*\(no/.test(x)).length };
}

it(`${SEEDS.length} busy Owners never change what a customer already agreed to pay`, async () => {
  const bad: string[] = [];
  const sum: Record<string, number> = {};
  for (const seed of SEEDS) {
    try { for (const [name, n] of Object.entries(await journey(seed))) sum[name] = (sum[name] ?? 0) + n; } catch (error) { bad.push((error as Error).message.slice(0, 3200)); }
  }
  console.log(`owners ${SEEDS[0]}-${SEEDS.at(-1)}: ${JSON.stringify(sum)}`);
  if (bad.length) console.log(`${bad.length} of ${SEEDS.length} went wrong:\n\n${bad.join("\n\n")}`);
  expect(bad.map((words) => words.split("\n").slice(0, 2).join(" "))).toEqual([]);
});
