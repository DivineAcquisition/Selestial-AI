import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { anyone, append, book, busy, connectSquare, each, hire, host, intent, owner, publish, read, ready, rules, RUN, saveCard, shop, siteSecret, spread, square, stripe, until, URL_, words, work, type Booking, type Shop } from "./development";
import { details, enterZip, forward, range } from "../booking/journey";
import { signForTests } from "../../convex/lib/finance/stripe";
import { HOLD, ON_FILE, QUARTER } from "../protectionHarness";
import { takesCards, type TestAccount } from "./provider";

const STATE = process.env.HOLDS_STATE ?? path.join(tmpdir(), `holds-${RUN}.json`);
export const save = (more: object) => writeFileSync(STATE, JSON.stringify({ ...load(), ...more }, null, 1));
export const load = (): Record<string, never> & { stripe?: Shop; account?: string } => { try { return JSON.parse(readFileSync(STATE, "utf8")); } catch { return {}; } };
describe.runIf(ready)("the development deployment", () => {
  it("setup: a company that takes cards through Stripe's test mode and holds what is left", async () => {
    const cleaners = Number(process.env.HOLDS_CLEANERS ?? 5);
    const c = await shop("stripe", cleaners).catch((e) => { throw new Error(words(e)); });
    const accounts = (await (await fetch("https://api.stripe.com/v1/accounts?limit=50", { headers: { Authorization: "Bearer sk_test_added_by_the_proxy" } })).json()) as { data: TestAccount[] };
    const account = accounts.data.find(takesCards)!.id;
    const now = Date.now();
    const me = await read<string>(`return (await ctx.db.query("members").withIndex("by_company_user", q => q.eq("companyId", "${c.companyId}")).first())._id;`);
    await append("stripeAccounts", [{ companyId: c.companyId, accountId: account, livemode: false, status: "active", chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: 0, createAttempt: 1, connectedBy: me, createdAt: now, updatedAt: now }]);
    await owner().mutation(api.financeStripe.refreshAccount, { companyId: c.companyId });
    // Read back from Stripe by the deployment itself, with its own key.
    await until("Stripe's word on the account", () => read<boolean>(`const r = await ctx.db.query("stripeAccounts").withIndex("by_company", q => q.eq("companyId", "${c.companyId}")).first(); return !!r?.checkedAt;`));
    // The plan, from the sandbox's stand-in for billing, asked for as the Owner would.
    await owner().mutation(api.billing.refresh, { companyId: c.companyId });
    await until("the plan", () => read<boolean>(`return !!(await ctx.db.get("${c.companyId}")).plan;`));
    await publish(c).catch((e) => { throw new Error(words(e)); });
    await rules(c, { capabilities: { holds: true } }).catch((e) => { throw new Error(words(e)); });
    const got = await owner().query(api.bookingExperiences.rules, { companyId: c.companyId });
    console.log("holds:", JSON.stringify(got.holds));
    expect(got.holds).toMatchObject({ ready: true });
    save({ stripe: c, account });
  });

  it("hours: the companies open around the clock, so there is always a visit about to start", async () => {
    for (const file of process.env.HOLDS_SHOPS!.split(",")) {
      const { companyId } = (JSON.parse(readFileSync(file, "utf8")) as { stripe: Shop }).stripe;
      const now = await owner().query(api.settings.business, { companyId });
      await owner().mutation(api.settings.saveBusiness, { companyId, expectedRevision: now.revision, name: now.name, timezone: now.timezone, services: now.services, hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 0, endMinute: 1440 })) } as never).catch((e) => { throw new Error(words(e)); });
    }
  });

  it("hire: more made-up cleaners, for more visits at one time", async () => {
    const file = JSON.parse(readFileSync(STATE, "utf8")) as { stripe: Shop };
    save({ stripe: { ...file.stripe, cleaners: [...file.stripe.cleaners, ...(await hire(file.stripe.companyId, Number(process.env.HOLDS_CLEANERS ?? 40)))] } });
  });

  it("square: the company connects a Square Sandbox seller, and holds are ready there", async () => {
    const c = JSON.parse(readFileSync(process.env.HOLDS_FROM!, "utf8")).stripe as Shop;
    await connectSquare(c).catch((e) => { throw new Error(words(e)); });
    const got = await owner().query(api.bookingExperiences.rules, { companyId: c.companyId });
    console.log("holds:", JSON.stringify(got.holds));
    expect(got.holds).toMatchObject({ ready: true });
    save({ stripe: c, account: "square" });
  });

  it("one: $75 paid, $225 held at once for a visit today, reviewed, and collected once", async () => {
    const { stripe: c, account } = load() as { stripe: Shop; account: string };
    const b = await book(c, account, "one");
    const held = await b.hold((h) => h.state === "authorized");
    const at = await intent(account, held.intentId!);
    console.log("held:", JSON.stringify({ state: held.state, placedAfterMs: held.checkedAt! - b.paidAt, atStripe: at.status, capturable: at.amount_capturable }));
    expect(at).toMatchObject({ status: "requires_capture", amount: 22500, amount_capturable: 22500, amount_received: 0, livemode: false });
    expect((await b.invoice()).totals).toMatchObject({ paidCents: 7500, balanceCents: 22500 });
    await work(c, b, 0);
    expect((await b.invoice()).totals).toMatchObject({ paidCents: 7500, balanceCents: 22500 });
    await owner().mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: b.jobId, decision: "close" }).catch((e) => { throw new Error(words(e)); });
    await b.hold((h) => h.state === "captured");
    expect(await b.invoice()).toMatchObject({ status: "paid", totals: { totalCents: 30000, paidCents: 30000, balanceCents: 0 } });
    expect(await intent(account, held.intentId!)).toMatchObject({ status: "succeeded", amount_received: 22500, amount_capturable: 0 });
  });

  const shopNow = () => load() as unknown as { stripe: Shop; account: string };
  /** What the app wrote for one booking, and what Stripe says, side by side. */
  async function books(c: Shop, account: string, b: { invoiceId: string; holdId: string }) {
    const app = await read<{ paid: number; owed: number; status: string; state: string; intents: string[]; rows: number; ops: string[] }>(`
      const inv = await ctx.db.get("${b.invoiceId}"); const h = await ctx.db.get("${b.holdId}");
      const pays = (await ctx.db.query("payments").withIndex("by_company_invoice", q => q.eq("companyId", inv.companyId).eq("invoiceId", inv._id)).collect());
      const ops = await ctx.db.query("holdOperations").withIndex("by_company_hold", q => q.eq("companyId", inv.companyId).eq("holdId", h._id)).collect();
      return { paid: inv.totals.paidCents, owed: inv.totals.balanceCents, status: inv.status, state: h.state, rows: pays.filter(p => p.status === "succeeded").length, intents: [...new Set(ops.map(o => o.intentId).filter(Boolean))], ops: ops.map(o => o.kind + ":" + o.status) };`);
    const at = await Promise.all(app.intents.map((id) => intent(account, id)));
    return { ...app, reserved: at.reduce((n, p) => n + (p.status === "requires_capture" ? p.amount_capturable : 0), 0), taken: at.reduce((n, p) => n + p.amount_received, 0), holds: at.length };
  }

  it("contention: a hundred requests at one moment place one hold and collect once", async () => {
    const { stripe: c, account } = shopNow();
    for (const n of [1, 2]) {
      const b = await book(c, account, `same${n}`, undefined, 0, (holdId) => Promise.allSettled(Array.from({ length: 50 }, () => host().mutation(internal.paymentHolds.lookAt, { holdId }))));
      await b.hold((h) => h.state === "authorized");
      expect(await books(c, account, b)).toMatchObject({ holds: 1, reserved: 22500, taken: 0, ops: ["authorize:done"] });
      await work(c, b, n);
      const { companyId } = c;
      const at = Date.now();
      const all = await Promise.allSettled([
        ...Array.from({ length: 10 }, () => owner().mutation(api.jobs.reviewCompletion, { companyId, jobId: b.jobId, decision: "close" })),
        ...Array.from({ length: 30 }, () => owner().mutation(api.financeAutopay.chargeNow, { companyId, invoiceId: b.invoiceId })),
        ...Array.from({ length: 30 }, () => host().mutation(internal.financeAutopay.run, { invoiceId: b.invoiceId })),
        ...Array.from({ length: 30 }, () => host().mutation(internal.paymentHolds.lookAt, { holdId: b.holdId })),
      ]);
      await b.hold((h) => h.state === "captured");
      const why = [...new Set(all.flatMap((r) => (r.status === "rejected" ? [words(r.reason)] : [])))];
      console.log(`contention ${n}: 100 at once, ${all.filter((r) => r.status === "fulfilled").length} accepted, collected ${Date.now() - at} ms later. Refusals:`, JSON.stringify(why).slice(0, 600));
      expect(await books(c, account, b)).toEqual({ paid: 30000, owed: 0, status: "paid", state: "captured", rows: 2, intents: [expect.any(String)], ops: ["authorize:done", "capture:done"], reserved: 0, taken: 22500, holds: 1 });
    }
  });

  /** Two things done to one held visit at the same moment. Whichever comes first, the app and Stripe end the same way. */
  const settled = (r: Awaited<ReturnType<typeof books>>) =>
    (r.state === "captured" && r.taken === 22500 && r.reserved === 0 && r.paid === 30000 && r.owed === 0 && r.status === "paid" && r.rows === 2) ||
    (["released", "not_needed"].includes(r.state) && r.taken === 0 && r.reserved === 0 && r.paid === 7500 && r.rows === 1);
  const RACES: Record<string, (c: Shop, b: Booking) => [() => Promise<unknown>, () => Promise<unknown>]> = {
    "close and cancel": (c, b) => [() => close(c, b), () => owner().mutation(api.jobs.cancel, { companyId: c.companyId, jobId: b.jobId, reason: "The customer called it off." })],
    "collect and release": (c, b) => [() => close(c, b), () => owner().mutation(api.paymentHolds.release, { companyId: c.companyId, holdId: b.holdId, reason: "They will pay another way.", askByLink: false })],
    "close and the customer's withdrawal": (c, b) => [() => close(c, b), () => anyone().mutation(api.bookingSessions.stopCard, { token: b.token })],
  };
  const close = (c: Shop, b: { jobId: Booking["jobId"] }) => owner().mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: b.jobId, decision: "close" });
  for (const [name, both] of Object.entries(RACES)) {
    it(`race: ${name}`, async () => {
      const { stripe: c, account } = shopNow();
      const rounds = Number(process.env.HOLDS_ROUNDS ?? 6);
      const ends: Record<string, number> = {};
      const got = await each(Array.from({ length: rounds }, (_, i) => i), 3, async (i) => {
        const b = await book(c, account, `${name.replace(/[^a-z]/g, "").slice(0, 12)}${i}`);
        await b.hold((h) => h.state === "authorized");
        await work(c, b, i);
        // The second starts a little later each round, so it lands before, during and after the collection.
        const [first, second] = both(c, b);
        const answers = await Promise.allSettled([first(), new Promise((r) => setTimeout(r, i * 300)).then(second)]);
        await b.hold((h) => ["captured", "released", "not_needed"].includes(h.state));
        const r = await until("the invoice to follow", async () => { const now = await books(c, account, b); return settled(now) ? now : null; }, 20_000, 1000).catch(() => books(c, account, b));
        ends[r.state] = (ends[r.state] ?? 0) + 1;
        if (!settled(r)) throw new Error(`does not agree: ${JSON.stringify(r)} ${JSON.stringify(answers.map((a) => (a.status === "rejected" ? words(a.reason) : "ok")))}`);
      });
      console.log(`race ${name}: ${rounds} rounds, ended`, JSON.stringify(ends));
      expect(got.filter((r) => !r.ok)).toEqual([]);
    });
  }

  it("race: the visit is cancelled while its hold is being placed", async () => {
    const { stripe: c, account } = shopNow();
    const got = await each(Array.from({ length: Number(process.env.HOLDS_ROUNDS ?? 6) }, (_, i) => i), 3, async (i) => {
      const b = await book(c, account, `placing${i}`, undefined, 0, async (holdId) => {
        await new Promise((r) => setTimeout(r, i * 150));
        const { jobId } = await read<{ jobId: Booking["jobId"] }>(`return await ctx.db.get("${holdId}");`);
        await owner().mutation(api.jobs.cancel, { companyId: c.companyId, jobId, reason: "The customer called it off." });
      });
      await b.hold((h) => ["released", "not_needed"].includes(h.state));
      const r = await books(c, account, b);
      if (r.reserved !== 0 || r.taken !== 0 || r.paid !== 7500) throw new Error(`does not agree: ${JSON.stringify(r)}`);
      return `${r.state}/${r.holds}`;
    });
    console.log("race place and cancel:", JSON.stringify(got.map((r) => (r.ok ? r.value : r.why))));
    expect(got.filter((r) => !r.ok)).toEqual([]);
  });

  it("volume: many customers at once, held, worked, reviewed and collected", async () => {
    const shops = (process.env.HOLDS_SHOPS ?? STATE).split(",").map((file) => JSON.parse(readFileSync(file, "utf8")) as { stripe: Shop; account: string });
    const total = Number(process.env.HOLDS_BOOKINGS ?? 20), most = Number(process.env.HOLDS_AT_ONCE ?? 10);
    const began = Date.now();
    const made = await each(Array.from({ length: total }, (_, i) => i), most, async (i) => {
      const { stripe: c, account } = shops[i % shops.length]!;
      const b = await book(c, account, `vol${i}`);
      const h = await b.hold((x) => x.state === "authorized", 240_000);
      return { c, account, b, held: h.checkedAt! - b.confirmedAt };
    });
    const ok = made.flatMap((r) => (r.ok ? [r.value] : []));
    console.log(`volume: ${total} bookings, ${most} at once, ${shops.length} companies: ${ok.length} booked and held in ${Math.round((Date.now() - began) / 1000)} s. Not: ${JSON.stringify(made.flatMap((r) => (r.ok ? [] : [r.why.slice(0, 160)])))}`);
    console.log("pay to confirmed:", spread(ok.map((r) => r.b.confirmedAt - r.b.paidAt)), "| confirmed to held:", spread(ok.map((r) => Math.max(0, r.held))), "| pressed again:", JSON.stringify(busy));
    const done = await each(ok, most, async (r, i) => {
      await work(r.c, r.b, i);
      const at = Date.now();
      await owner().mutation(api.jobs.reviewCompletion, { companyId: r.c.companyId, jobId: r.b.jobId, decision: "close" });
      const closed = Date.now();
      await r.b.hold((x) => x.state === "captured", 240_000);
      return { closing: closed - at, collected: Date.now() - closed, books: await books(r.c, r.account, r.b) };
    });
    const got = done.flatMap((r) => (r.ok ? [r.value] : []));
    console.log(`closed and collected: ${got.length}. closing:`, spread(got.map((r) => r.closing)), "| closed to collected:", spread(got.map((r) => r.collected)), "Not:", JSON.stringify(done.flatMap((r) => (r.ok ? [] : [r.why.slice(0, 160)]))));
    const sum = got.reduce((n, r) => ({ app: n.app + r.books.paid, stripe: n.stripe + r.books.taken + 7500, reserved: n.reserved + r.books.reserved, holds: n.holds + r.books.holds }), { app: 0, stripe: 0, reserved: 0, holds: 0 });
    console.log("money:", JSON.stringify(sum));
    expect(sum).toEqual({ app: got.length * 30000, stripe: got.length * 30000, reserved: 0, holds: got.length });
    expect(got.length).toBe(total);
  });

  it("declined: a saved card the bank refuses is told once, tried no more, and another card is held and collected", async () => {
    const { stripe: c, account } = shopNow();
    const got = await owner().query(api.bookingExperiences.get, { companyId: c.companyId, experienceId: c.experienceId });
    await rules(c, { paymentPolicies: [{ ...QUARTER, hold: HOLD }, { ...ON_FILE, hold: HOLD }] });
    const definition = structuredClone(got.draft);
    definition.behavior.paymentPolicyId = ON_FILE.id;
    await owner().mutation(api.bookingExperiences.saveDraft, { companyId: c.companyId, experienceId: c.experienceId, expectedRevision: got.experience.draftRevision, definition });
    await publish(c);
    const b = await book(c, account, "refused", "pm_card_chargeCustomerFail");
    const refused = await b.hold((h) => h.state === "action_required" || h.state === "failed");
    console.log("declined:", JSON.stringify({ state: refused.state, refusal: refused.refusal, attempts: refused.attempts, problem: refused.problem }), JSON.stringify((await b.see()).confirmation.hold).slice(0, 400));
    expect((await b.see()).status).toBe("confirmed");
    const tasks = await read<string[]>(`return (await ctx.db.query("tasks").withIndex("by_company_key", q => q.eq("companyId", "${c.companyId}").eq("key", "hold:${b.holdId}")).collect()).map(t => t.status + ": " + t.title + " / " + t.nextAction);`);
    console.log("task:", JSON.stringify(tasks));
    expect(tasks).toHaveLength(1);
    await saveCard(account, "pm_card_visa", (clientKey) => anyone().mutation(api.bookingSessions.openHoldCard, { token: b.token, clientKey }), (formId) => anyone().mutation(api.bookingSessions.cardReturned, { token: b.token, formId }), "again");
    const held = await b.hold((h) => h.state === "authorized");
    expect(held.capturableCents).toBe(30000);
    await work(c, b, 0);
    await owner().mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: b.jobId, decision: "close" });
    await b.hold((h) => h.state === "captured");
    expect(await books(c, account, b)).toMatchObject({ paid: 30000, owed: 0, status: "paid", reserved: 0, taken: 30000 });
  });

  it("waiting: a hold planned for later places itself 48 hours before the visit, untouched", async () => {
    const { stripe: c, account } = shopNow();
    const now = await owner().query(api.bookingExperiences.rules, { companyId: c.companyId });
    await rules(c, { scheduling: { ...now.scheduling, slotMinutes: 15 } });
    const b = await book(c, account, "waits", undefined, 0, undefined, Date.now() + 48 * 3_600_000 + 90_000);
    const planned = await read<{ state: string; dueAt: number; visitStartsAt: number; intentId?: string }>(`return await ctx.db.get("${b.holdId}");`);
    console.log("planned:", planned.state, "due in", Math.round((planned.dueAt - Date.now()) / 1000), "s, visit minus due:", (planned.visitStartsAt - planned.dueAt) / 3_600_000, "h");
    expect(planned).toMatchObject({ state: "scheduled" });
    expect(planned.intentId).toBeUndefined();
    const wait = planned.dueAt - Date.now();
    await new Promise((r) => setTimeout(r, Math.max(0, wait - 20_000)));
    expect((await b.hold(() => true)).state).toBe("scheduled");
    const held = await b.hold((h) => h.state === "authorized", 15 * 60_000);
    console.log("placed by itself", Math.round((held.checkedAt! - planned.dueAt) / 100) / 10, "s after it was due");
    expect(held.checkedAt!).toBeGreaterThanOrEqual(planned.dueAt);
    expect(await books(c, account, b)).toMatchObject({ paid: 7500, owed: 22500, reserved: 22500, holds: 1 });
    // Called off two days ahead: the money is let go.
    await owner().mutation(api.jobs.cancel, { companyId: c.companyId, jobId: b.jobId, reason: "The customer called it off." });
    await b.hold((h) => h.state === "released");
    expect(await books(c, account, b)).toMatchObject({ paid: 7500, reserved: 0, taken: 0 });
  });

  /** A booking whose $225 was held and collected, with the payment that collected it. */
  async function collected(c: Shop, account: string, name: string) {
    const b = await book(c, account, name);
    const held = await b.hold((h) => h.state === "authorized");
    await work(c, b, 0);
    await owner().mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: b.jobId, decision: "close" });
    await b.hold((h) => h.state === "captured");
    const paymentId = await read<string>(`return (await ctx.db.query("payments").withIndex("by_company_invoice", q => q.eq("companyId", "${c.companyId}").eq("invoiceId", "${b.invoiceId}")).collect()).find(p => p.holdId)._id;`);
    return { b, paymentId, intentId: held.intentId! };
  }

  it("refund: part and then the rest of what a hold collected goes back once, and nothing is asked for again", async () => {
    const { stripe: c, account } = shopNow();
    const { b, paymentId } = await collected(c, account, "refunded");
    const back = async (amountCents: number, key: string) => {
      const plan = await owner().query(api.finance.refundPreview, { companyId: c.companyId, paymentId, amountCents, alsoCredit: true });
      // Pressed three times at once.
      const said = await Promise.allSettled([1, 2, 3].map(() => owner().mutation(api.finance.requestRefund, { companyId: c.companyId, paymentId, amountCents, alsoCredit: true, reason: "The oven was missed.", bindsTo: plan.bindsTo, clientKey: `refund-${RUN}-${key}` } as never)));
      if (said.every((r) => r.status === "rejected")) throw new Error(words((said[0] as PromiseRejectedResult).reason));
    };
    const state = () => read<{ refunded: number; paid: number; owed: number; status: string; asks: number; hold: string }>(`const i = await ctx.db.get("${b.invoiceId}"); const ps = await ctx.db.query("payments").withIndex("by_company_invoice", q => q.eq("companyId", i.companyId).eq("invoiceId", i._id)).collect(); return { refunded: i.totals.refundedCents, paid: i.totals.paidCents, owed: i.totals.balanceCents, status: i.status, asks: ps.filter(p => ["awaiting_customer", "processing", "checking"].includes(p.status)).length, hold: (await ctx.db.get("${b.holdId}")).state };`);
    await back(5000, "part");
    await until("the first refund", async () => (await state()).refunded === 5000, 90_000, 1000);
    const charges = async () => (account === "square" ? null : (await stripe<{ data: { amount_refunded: number; amount_captured: number }[] }>("GET", "/v1/charges", account, { payment_intent: (await b.hold(() => true)).intentId! })).data);
    console.log("refund: after $50", JSON.stringify(await state()), JSON.stringify((await charges())?.map((x) => [x.amount_captured, x.amount_refunded])));
    await back(17500, "rest");
    await until("the second refund", async () => (await state()).refunded === 22500, 90_000, 1000);
    const end = await state();
    console.log("refund: after the rest", JSON.stringify(end), JSON.stringify((await charges())?.map((x) => [x.amount_captured, x.amount_refunded])));
    expect(end).toMatchObject({ refunded: 22500, owed: 0, asks: 0, hold: "captured" });
    if (account !== "square") expect(await charges()).toEqual([expect.objectContaining({ amount_captured: 22500, amount_refunded: 22500 })]);
  });

  it("notices: Stripe's own words a hundred times, late, and about somebody else's account, change nothing", async () => {
    const { stripe: c, account } = shopNow();
    const { b, intentId } = await collected(c, account, "noticed");
    const before = await books(c, account, b);
    const send = async (type: string, on: string, id: string, n: number) => {
      const body = JSON.stringify({ id: `evt_${RUN}_${n}`, type, account: on, livemode: false, data: { object: { id, object: "payment_intent" } } });
      return (await fetch("http://127.0.0.1:3211/webhooks/stripe", { method: "POST", headers: { "stripe-signature": await signForTests("whsec_private_backend_only", body, Math.floor(Date.now() / 1000)) }, body })).status;
    };
    const types = ["payment_intent.amount_capturable_updated", "payment_intent.succeeded", "payment_intent.canceled", "payment_intent.payment_failed"];
    let resent = 0;
    // As Stripe does: one that wasn't taken in is sent again, a little later each time.
    const got = await Promise.all(Array.from({ length: 100 }, async (_, i) => {
      for (let n = 0; ; n += 1) {
        const status = await send(types[i % 4]!, account, intentId, i % 25);
        if (status === 200 || n >= 5) return status;
        resent += 1;
        await new Promise((r) => setTimeout(r, 1000 * (n + 1)));
      }
    }));
    const other = await send("payment_intent.canceled", "acct_somebodyelse", intentId, 900);
    const forged = (await fetch("http://127.0.0.1:3211/webhooks/stripe", { method: "POST", headers: { "stripe-signature": "t=1,v1=00" }, body: "{}" })).status;
    await new Promise((r) => setTimeout(r, 5000));
    console.log("notices: 100 sent at once,", resent, "sent again, answered", JSON.stringify([...new Set(got)]), "another account's:", other, "forged:", forged);
    expect(got.every((status) => status === 200)).toBe(true);
    expect(forged).toBeGreaterThanOrEqual(400);
    expect(await books(c, account, b)).toEqual(before);
  });

  it("lost: Stripe collects and its answer never arrives; asked about again, it is collected once", async () => {
    const { stripe: c, account } = shopNow();
    const relay = async (n: number) => (await (await fetch(`http://127.0.0.1:8899/lose/${n}`)).json()) as { losing: number; lost: number };
    for (const losses of [1, 3]) {
      const b = await book(c, account, `lost${losses}`);
      await b.hold((h) => h.state === "authorized");
      await work(c, b, losses);
      const { lost } = await relay(losses);
      const at = Date.now();
      await owner().mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: b.jobId, decision: "close" });
      const seen = new Set<string>();
      await b.hold((h) => (seen.add(h.state), h.state === "captured"), 15 * 60_000);
      const after = await relay(0);
      console.log(`lost: ${after.lost - lost} answers lost, settled ${Math.round((Date.now() - at) / 1000)} s later, through`, [...seen].join(" > "));
      expect(after.lost - lost).toBe(losses);
      const end = await until("the invoice", async () => { const r = await books(c, account, b); return r.paid === 30000 ? r : null; }, 60_000, 1000);
      expect(end).toMatchObject({ paid: 30000, owed: 0, status: "paid", state: "captured", rows: 2, reserved: 0, taken: 22500, holds: 1 });
    }
  });

  it("ended: a hold that ends at Stripe without us is seen, and the rest is asked for another way", async () => {
    const { stripe: c, account } = shopNow();
    const b = await book(c, account, "ended");
    const held = await b.hold((h) => h.state === "authorized");
    await stripe("POST", `/v1/payment_intents/${held.intentId}/cancel`, account);
    await host().action(internal.paymentHolds.check, { holdId: b.holdId });
    const over = await b.hold((h) => ["released", "expired"].includes(h.state));
    console.log("ended:", over.state, JSON.stringify(await books(c, account, b)), JSON.stringify((await b.see()).confirmation.hold).slice(0, 300));
    await work(c, b, 1);
    await owner().mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: b.jobId, decision: "close" });
    await new Promise((r) => setTimeout(r, 6000));
    // Nothing is charged by itself: what is left is still owed.
    expect(await books(c, account, b)).toMatchObject({ paid: 7500, owed: 22500, reserved: 0, taken: 0 });
  });

  it("on: holds switched on for these companies, with a start time every hour", async () => {
    for (const file of process.env.HOLDS_SHOPS!.split(",")) {
      const { companyId } = (JSON.parse(readFileSync(file, "utf8")) as { stripe: Shop }).stripe;
      const now = await owner().query(api.bookingExperiences.rules, { companyId });
      await rules({ companyId }, { capabilities: { holds: true }, scheduling: { ...now.scheduling, slotMinutes: 60 } }).catch((e) => { throw new Error(words(e)); });
    }
  });

  it("full: everybody at the company is away for most of the month", async () => {
    const { stripe: c } = shopNow();
    const now = Date.now();
    await append("timeOff", c.cleaners.map((cleanerId) => ({ companyId: c.companyId, cleanerId, startsAt: now + 3 * 86_400_000, endsAt: now + 33 * 86_400_000, note: "Made up for a test.", createdAt: now })));
  });

  it("calendar: a month of days for a large company, alone and for ten people at once", async () => {
    const { stripe: c } = shopNow();
    const them = anyone();
    const started = await them.mutation(api.bookingPublic.start, { secret: await siteSecret(), handle: c.handle, slug: c.slug, postalCode: "02108", attribution: { source: "", medium: "", campaign: "", referrer: "", landing: "/b" }, visitorKey: `visitor-${RUN}-calendar` });
    const token = started.token as string;
    await them.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Calendar", email: `${RUN}-calendar@example.com`, phone: "(617) 555-0188", textOk: false });
    await them.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
    await them.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} });
    const facts = await read<{ cleaners: number; visits: number }>(`return { cleaners: (await ctx.db.query("cleaners").withIndex("by_company_status", q => q.eq("companyId", "${c.companyId}").eq("status", "ready")).collect()).length, visits: (await ctx.db.query("jobs").withIndex("by_company_status_start", q => q.eq("companyId", "${c.companyId}").eq("status", "scheduled")).collect()).length };`);
    const time = async () => {
      const at = Date.now();
      const got = await them.query(api.bookingSessions.days, { token }).catch((e) => ({ failed: words(e) }));
      return { ms: Date.now() - at, ok: !!got && "days" in got };
    };
    const alone = [];
    for (let i = 0; i < 8; i += 1) alone.push(await time(), await them.mutation(api.bookingSessions.setHome, { token, bedrooms: 2 + (i % 2), bathrooms: 1, halfBaths: 0 }).then(() => null));
    const one = alone.filter((x): x is { ms: number; ok: boolean } => !!x);
    const many = await Promise.all(Array.from({ length: 10 }, time));
    console.log(`calendar: ${facts.cleaners} cleaners, ${facts.visits} visits ahead. Alone: ${spread(one.map((x) => x.ms))}, failed ${one.filter((x) => !x.ok).length}. Ten at once: ${spread(many.map((x) => x.ms))}, failed ${many.filter((x) => !x.ok).length}`);
    expect([...one, ...many].filter((x) => !x.ok)).toEqual([]);
  });

  it("cleanup: nothing these companies made is still held, and their customers are gone from the test accounts", async () => {
    for (const file of process.env.HOLDS_SHOPS!.split(",")) {
      const { stripe: c } = JSON.parse(readFileSync(file, "utf8")) as { stripe: Shop };
      const holds = () => read<{ _id: string; state: string; intentId?: string }[]>(`return (await ctx.db.query("paymentHolds").withIndex("by_company_state", q => q.eq("companyId", "${c.companyId}")).collect()).map(h => ({ _id: h._id, state: h.state, intentId: h.intentId }));`);
      const open = (await holds()).filter((h) => !["captured", "released", "expired", "not_needed", "failed"].includes(h.state));
      const let_ = await each(open, 5, (h) => owner().mutation(api.paymentHolds.release, { companyId: c.companyId, holdId: h._id as never, reason: "The test is over.", askByLink: false }));
      await until("every hold to end", async () => (await holds()).every((h) => ["captured", "released", "expired", "not_needed", "failed"].includes(h.state)), 90_000, 2000);
      // The provider's own word on every hold ever asked for here, not the app's.
      const ids = await read<string[]>(`return [...new Set((await ctx.db.query("paymentHolds").withIndex("by_company_state", q => q.eq("companyId", "${c.companyId}")).collect()).map(h => h.intentId).concat((await ctx.db.query("holdOperations").withIndex("by_company_hold", q => q.eq("companyId", "${c.companyId}")).collect()).map(o => o.intentId)).filter(Boolean))];`);
      const at = await each(ids, 6, (id) => intent(id.startsWith("pi_") ? process.env.HOLDS_STRIPE_ACCOUNT! : "square", id));
      const states: Record<string, number> = {};
      for (const r of at) { const k = r.ok ? r.value.status : r.why; states[k] = (states[k] ?? 0) + 1; }
      const people = await read<{ stripe: string[]; square: string[] }>(`const a = await ctx.db.query("paymentAuthorizations").withIndex("by_company_scope_invoice", q => q.eq("companyId", "${c.companyId}")).collect(); return { stripe: [...new Set(a.map(x => x.stripe?.customerId).filter(Boolean))], square: [...new Set(a.map(x => x.square?.customerId).filter(Boolean))] };`);
      await each(people.square, 5, (id) => square("DELETE", `/v2/customers/${id}`));
      await each(people.stripe, 5, (id) => stripe("DELETE", `/v1/customers/${id}`, process.env.HOLDS_STRIPE_ACCOUNT!));
      console.log(`cleanup ${path.basename(file)}: released now ${let_.filter((r) => r.ok).length} of ${open.length}; at the provider: ${JSON.stringify(states)}; customers removed: Stripe ${people.stripe.length}, Square ${people.square.length}`);
      expect(states.requires_capture ?? 0).toBe(0);
    }
  });

  describe.runIf(process.env.HOLDS_BROWSER)("browser: the website with Stripe's own card form", () => {
    let site: ChildProcess | undefined, browser: Browser | undefined;
    const shots = process.env.HOLDS_SHOTS;
    beforeAll(async () => {
      if (!process.env.HOLDS_BROWSER) return;
      if (await fetch("http://127.0.0.1:3401").then(() => true, () => false)) throw new Error("Something already answers on port 3401.");
      const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CONVEX_|VITEST|STRIPE_|SQUARE_)/.test(name)));
      // The site must have been built against this deployment: NEXT_PUBLIC_CONVEX_URL is baked in.
      site = spawn("npx", ["next", "start", "-H", "127.0.0.1", "-p", "3401"], { env: { ...env, NODE_ENV: "production", NODE_USE_ENV_PROXY: "1", NEXT_PUBLIC_CONVEX_URL: URL_, LINK_ORIGIN: "http://localhost:3401", PUBLIC_FORM_SECRET: await siteSecret() } as unknown as NodeJS.ProcessEnv, stdio: "ignore", detached: true });
      await until("the site", () => fetch("http://127.0.0.1:3401/robots.txt").then((r) => r.ok, () => false), 40_000);
      const { chromium } = createRequire(path.join(process.cwd(), "package.json"))("playwright") as typeof import("playwright");
      browser = await chromium.launch({ ...(existsSync(chromium.executablePath()) ? {} : { executablePath: "/opt/pw-browsers/chromium" }), ...(process.env.HTTPS_PROXY ? { args: [`--proxy-server=${process.env.HTTPS_PROXY}`, "--proxy-bypass-list=127.0.0.1;localhost"] } : {}) });
    }, 90_000);
    afterAll(async () => {
      await browser?.close();
      if (site?.pid) process.kill(-site.pid, "SIGTERM");
    });

    for (const [card, words_, width] of [["4242424242424242", "an ordinary card", 390], ["4000002760003184", "a card whose bank asks the customer", 1440]] as const) {
      it.skipIf(Boolean(process.env.HTTPS_PROXY) && card.startsWith("400000276"))(`pays $75 with ${words_}, and the rest is held`, async () => {
        const { stripe: c, account } = shopNow();
        const page = await (await browser!.newContext({ baseURL: "http://localhost:3401", viewport: { width, height: 900 } })).newPage();
        page.setDefaultTimeout(25_000);
        const problems: string[] = [];
        page.on("pageerror", (e) => problems.push(e.message));
        // What Stripe answered to its own form: the state and the reason only.
        const wire: string[] = [];
        page.on("response", async (r) => {
          const u = new URL(r.url());
          if (u.hostname !== "api.stripe.com" || r.request().method() !== "POST") return;
          const body = (await r.json().catch(() => ({}))) as { status?: string; error?: { code?: string; type?: string; message?: string } };
          wire.push(`${r.status()} ${u.pathname.replace(/pi_\w+/, "pi_…")} ${body.status ?? ""} ${body.error ? `${body.error.type}/${body.error.code}: ${body.error.message?.slice(0, 160)}` : ""}`);
        });
        page.on("requestfailed", (r) => { const u = new URL(r.url()); if (/stripe|hcaptcha/.test(u.hostname)) wire.push(`failed ${u.hostname}${u.pathname.slice(0, 50)} ${r.failure()?.errorText}`); });
        const email = `${RUN}-b${width}@example.com`;
        const keep = async (name: string) => { if (shots) await page.screenshot({ path: `${shots}/dev-${name}-${width}.png` }); };
        try {
          await page.goto(`/b/${c.handle}/${c.slug}`);
          await enterZip(page, "02108");
          await page.getByLabel("First name").fill("Dana");
          await page.getByLabel("Last name").fill(`Browser${width}`);
          await page.getByLabel("Email").fill(email);
          await page.getByLabel("Phone number").fill(`+1 (617) 555-0${String(width).slice(-3)}`);
          await page.getByRole("button", { name: "See my price" }).click();
          await range(page);
          await page.getByRole("button", { name: /^Choose Flat clean/ }).click();
          await page.getByRole("button", { name: "Selected" }).waitFor();
          await page.getByRole("button", { name: /^(January|February|March|April|May|June|July|August|September|October|November|December) \d+$/ }).and(page.locator("button:enabled")).first().click();
          await page.getByRole("button", { name: /^(Arrives|Starts)/ }).and(page.locator("button:enabled")).first().click();
          await page.locator('button[aria-pressed="true"][aria-label^="Arrives"]').waitFor();
          await forward(page);
          await details(page, `${width} Beacon St`);
          await forward(page);
          const box = page.getByRole("region", { name: "Card hold before your visit" }).getByRole("checkbox");
          await box.waitFor();
          expect(await box.isChecked()).toBe(false);
          await box.click();
          // Agreeing opens a new payment, whose form takes the place of the first.
          await page.waitForTimeout(3500);
          if (account === "square") {
            const form = page.frameLocator('iframe[src*="single-card-element-iframe"]').first();
            await form.getByPlaceholder(/card number/i).pressSequentially("4111111111111111", { delay: 20 });
            await form.getByPlaceholder(/MM\/YY/i).pressSequentially("1232", { delay: 20 });
            await form.getByPlaceholder(/CVV/i).pressSequentially("111", { delay: 20 });
            await form.getByPlaceholder(/ZIP|Postal/i).pressSequentially("10003", { delay: 20 });
          } else {
            // Stripe's own fields, in Stripe's own frame.
            const form = page.frameLocator('iframe[title="Secure payment input frame"]').first();
            await form.locator('input[name="number"]').pressSequentially(card, { delay: 15 });
            await form.locator('input[name="expiry"]').pressSequentially("1232", { delay: 15 });
            await form.locator('input[name="cvc"]').pressSequentially("123", { delay: 15 });
            const zip = form.locator('input[name="postalCode"]');
            if (await zip.count()) await zip.pressSequentially("10003", { delay: 15 });
          }
          await keep("form");
          // Where a proxy adds the secret key to every request (this repository's cloud sessions), Stripe takes its own form's last
          // request for a server's and refuses it. It is sent on as a server would: the same payment, one of Stripe's test cards.
          if (process.env.HTTPS_PROXY) {
            await page.route(/api\.stripe\.com\/v1\/payment_intents\/pi_\w+\/confirm/, async (route) => {
              const asked = new URLSearchParams(route.request().postData() ?? "");
              expect(asked.get("payment_method_data[type]")).toBe("card");
              const id = /pi_\w+/.exec(route.request().url())![0];
              const answer = await stripe<Record<string, unknown>>("POST", `/v1/payment_intents/${id}/confirm`, account, { payment_method: "pm_card_visa", return_url: asked.get("return_url") ?? "https://sandbox.selestial.io/" });
              await route.fulfill({ status: answer.error ? 402 : 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://js.stripe.com", "access-control-allow-credentials": "true" }, body: JSON.stringify(answer) });
            });
          }
          await page.getByRole("button", { name: "Pay $75.00" }).click();
          const pressed = Date.now();
          if (card.startsWith("400000276")) {
            // The bank's own window, some frames deep.
            await until("the bank's window", async () => {
              for (const f of page.frames()) {
                const yes = f.locator("#test-source-authorize-3ds");
                if (await yes.count().catch(() => 0)) return yes.first().click({ timeout: 5000 }).then(() => true, () => false);
              }
              return false;
            }, 45_000).catch(async (e) => { console.log("frames:", page.frames().map((f) => f.url().slice(0, 70)).join("\n")); throw e; });
          }
          await page.getByText("Booking confirmed").waitFor({ timeout: 90_000 });
          console.log(`browser ${width}: pressed Pay, confirmed ${Date.now() - pressed} ms later`);
          const b = await until("the hold", () => read<{ holdId: string; invoiceId: string; state: string } | null>(`const s = (await ctx.db.query("bookingSessions").withIndex("by_company_created", q => q.eq("companyId", "${c.companyId}")).order("desc").take(20)).find(x => x.contact?.email === "${email}"); const h = s?.invoiceId ? await ctx.db.query("paymentHolds").withIndex("by_company_invoice", q => q.eq("companyId", "${c.companyId}").eq("invoiceId", s.invoiceId)).first() : null; return h && !["scheduled", "authorizing"].includes(h.state) ? { holdId: h._id, invoiceId: h.invoiceId, state: h.state } : null;`));
          await page.waitForTimeout(1500);
          await keep("confirmed");
          const now = await books(c, account, b);
          console.log(`browser ${width}:`, JSON.stringify({ state: now.state, paid: now.paid, owed: now.owed, reserved: now.reserved }), (await page.locator("body").innerText()).match(/[^\n]*(hold|held)[^\n]*/gi)?.slice(0, 4));
          expect(now).toMatchObject({ paid: 7500, owed: 22500, state: "authorized", reserved: 22500, taken: 0 });
          expect(problems).toEqual([]);
        } catch (e) {
          await keep("failed");
          console.log(`wire ${width}:\n  ${[...new Set(wire)].join("\n  ")}`);
          throw new Error(`${words(e)}\n${(await page.locator("body").innerText().catch(() => "")).slice(0, 1500)}\n${problems.join("; ")}`);
        }
      });
    }
  });
});
