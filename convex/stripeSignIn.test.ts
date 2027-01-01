/**
 * @vitest-environment edge-runtime
 *
 * A company connecting the Stripe account it already has (docs/finance/stripe-sign-in.md): coming back from Stripe connects
 * nothing until the Owner who started says so, no token is kept, nobody else's account is touched, and moving from an account
 * Selestial opened leaves what was already paid where it was. Stripe is a stand-in with Stripe's own rule that a code used
 * twice ends the connection.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ALPHA, BETA, BOOKING_ENV, bookingCompany, connectStripe } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { addMember, loseJob, NOW, refusal, start, type T } from "../tests/harness";
import { ownCompany, OWN_ACCOUNT, OWN_KEY } from "../tests/ownStripeHarness";
import { bookProtected, bookTheDeposit, HOUR, soon } from "../tests/protectionHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { payToken } from "./lib/finance/payLinks";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const CLIENT = "ca_TestClient0001";
const MINE = "acct_TheirOwn00000001";
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
let stripe = fakeStripe();
let codes = 0;
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, ACTION_LINK_SECRET: "a".repeat(40), PAYMENT_HOLDS: "test", STRIPE_CONNECT_CLIENT_ID: CLIENT })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

type C = { as: ReturnType<T["withIdentity"]>; companyId: Id<"companies"> };
type Account = Parameters<typeof stripe.state.accounts.set>[1];
/** A business's own Stripe account, which Selestial can't reach until its owner signs in. */
function theirAccount(id = MINE, over: Partial<Account> = {}) {
  stripe.state.accounts.set(id, { id, charges_enabled: true, payouts_enabled: true, details_submitted: true, currently_due: [], disabled_reason: null, name: "Alpha Older Stripe", controller: "account", ...over });
  stripe.state.oauth.revoked.add(id);
  return id;
}
/** They agree at Stripe: the code its address would carry. */
function agree(account: string, over: Partial<{ scope: string; livemode: boolean }> = {}) {
  const code = `ac_test_${(codes += 1)}`;
  stripe.state.oauth.codes.set(code, { account, uses: 0, scope: "read_write", livemode: false, ...over });
  return code;
}
async function begin(c: C) {
  const { url } = await c.as.mutation(api.stripeSignIn.start, { companyId: c.companyId });
  return { url: new URL(url), state: new URL(url).searchParams.get("state")! };
}
async function back(t: T, params: Record<string, string>) {
  const response = await t.fetch(`/oauth/stripe/callback?${new URLSearchParams(params)}`);
  expect(response.status).toBe(302);
  return new URL(response.headers.get("Location")!);
}
/** To Stripe and back, up to the question whether it is their business. */
async function signIn(t: T, c: C, account = MINE) {
  const { state } = await begin(c);
  const at = await back(t, { state, code: agree(account) });
  expect(at.searchParams.get("own")).toBe("confirm");
  return at.searchParams.get("s")!;
}
const say = (c: C, token: string) => c.as.mutation(api.stripeSignIn.confirm, { companyId: c.companyId, token });
const look = (c: C, token: string) => c.as.query(api.stripeSignIn.pendingSignIn, { companyId: c.companyId, token });
const state = async (c: C) => (await c.as.query(api.finance.settings, { companyId: c.companyId })).stripe;
const reached = (account: string) => !stripe.state.oauth.revoked.has(account);
const rows = (t: T) => t.run((ctx) => ctx.db.query("stripeAccounts").collect());
const waiting = (t: T) => t.run((ctx) => ctx.db.query("stripeSignIns").collect());

async function alpha() {
  const t = start();
  return { t, c: await bookingCompany(t, ALPHA) };
}

describe("an account nobody kept", () => {
  it("is let go even when the first try is lost with its machine", async () => {
    const { t, c } = await alpha();
    theirAccount();
    await c.as.mutation(api.stripeSignIn.cancel, { companyId: c.companyId, token: await signIn(t, c) });
    await loseJob(t, "stripeSignIn:letGo");
    expect(reached(MINE)).toBe(true);
    await settle(t);
    expect(reached(MINE)).toBe(false);
    expect(await waiting(t)).toEqual([]);
  });

  it("is let go once Stripe answers again, and stops being asked about when it never does", async () => {
    const { t, c } = await alpha();
    theirAccount();
    let down = 2, asked = 0;
    const flaky = (async (url: string, init?: RequestInit) => {
      if (!String(url).endsWith("/oauth/deauthorize")) return stripe.fetch(url, init);
      asked += 1;
      return (down -= 1) >= 0 ? new Response("{}", { status: 503 }) : stripe.fetch(url, init);
    }) as typeof stripe.fetch;
    setStripeTransportForTests(flaky);
    await c.as.mutation(api.stripeSignIn.cancel, { companyId: c.companyId, token: await signIn(t, c) });
    await settle(t);
    expect([asked, reached(MINE)]).toEqual([3, false]);

    down = 99;
    asked = 0;
    await c.as.mutation(api.stripeSignIn.cancel, { companyId: c.companyId, token: await signIn(t, c) });
    // An hour at a time: run all at once, two days pass before one answer does.
    for (let hour = 0; hour < 48; hour += 1) {
      vi.advanceTimersByTime(HOUR);
      await t.finishInProgressScheduledFunctions();
    }
    expect(asked).toBe(4);
    expect(await waiting(t)).toEqual([]);
  });

  it("is kept when the Owner signs in with it again before the next try, and says yes", async () => {
    const { t, c } = await alpha();
    theirAccount();
    await c.as.mutation(api.stripeSignIn.cancel, { companyId: c.companyId, token: await signIn(t, c) });
    await loseJob(t, "stripeSignIn:letGo");
    expect(await say(c, await signIn(t, c))).toEqual({ result: "connected" });
    await settle(t);
    expect(reached(MINE)).toBe(true);
    expect(await waiting(t)).toEqual([]);
  });
});

describe("signing in", () => {
  it("connects the company's own account once the Owner says it is theirs, and keeps no token", async () => {
    const { t, c } = await alpha();
    theirAccount();
    const { url, state: sent } = await begin(c);
    expect(`${url.origin}${url.pathname}`).toBe("https://connect.stripe.com/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ response_type: "code", client_id: CLIENT, scope: "read_write", redirect_uri: "https://test-backend.convex.site/oauth/stripe/callback" });
    // Their address here may not be the one they use at Stripe.
    expect(url.search).not.toMatch(/email|%40/);
    const code = agree(MINE);
    const at = await back(t, { state: sent, code });
    expect(`${at.origin}${at.pathname}${at.hash}`).toBe("https://app.selestial.test/app/finance/setup#stripe");
    expect(at.search).not.toContain(MINE);
    // Nothing is connected by coming back.
    expect(await rows(t)).toEqual([]);
    expect((await state(c)).state).toBe("not_connected");
    const token = at.searchParams.get("s")!;
    expect(await look(c, token)).toEqual({ businessName: "Alpha Older Stripe", ending: "0001", testMode: true, refused: null, same: false, moving: null, held: 0, cannotPay: false });

    const everything = JSON.stringify([await waiting(t), await t.run((ctx) => ctx.db.query("events").collect())]);
    for (const secret of ["never_kept", code, sent, token]) expect(everything).not.toContain(secret);

    expect(await say(c, token)).toEqual({ result: "connected" });
    await settle(t);
    expect(await state(c)).toMatchObject({ state: "active", canPayByCard: true, openedHere: false, businessName: "Alpha Older Stripe" });
    expect(await rows(t)).toMatchObject([{ accountId: MINE, controlled: false, livemode: false }]);
    expect(await waiting(t)).toEqual([]);
    expect(stripe.state.oauth.codes.get(code)!.uses).toBe(1);
    expect(reached(MINE)).toBe(true);
    // Stripe makes its set-up pages only for accounts a platform opened.
    expect(await c.as.mutation(api.financeStripe.connect, { companyId: c.companyId })).toMatchObject({ ok: false, problem: expect.stringMatching(/Stripe Dashboard/) });
  });

  it("uses a code once, whatever the browser repeats, and connects nothing from an old, unknown or refused return", async () => {
    const { t, c } = await alpha();
    theirAccount();
    const { state: sent } = await begin(c);
    const code = agree(MINE);
    const [one, two] = await Promise.all([back(t, { state: sent, code }), back(t, { state: sent, code })]);
    expect([one, two].map((u) => u.searchParams.get("own")).sort()).toEqual(["confirm", "expired"]);
    expect(stripe.state.oauth.codes.get(code)!.uses).toBe(1);
    expect(reached(MINE)).toBe(true);

    const other = agree(MINE);
    expect((await back(t, { state: "made-up", code: other })).searchParams.get("own")).toBe("failed");
    expect((await back(t, { code: other })).searchParams.get("own")).toBe("failed");
    expect((await back(t, { state: (await begin(c)).state, error: "access_denied" })).searchParams.get("own")).toBe("declined");
    const late = (await begin(c)).state;
    vi.setSystemTime(Date.now() + 31 * 60_000);
    expect((await back(t, { state: late, code: other })).searchParams.get("own")).toBe("expired");
    expect(stripe.state.oauth.codes.get(other)!.uses).toBe(0);
    expect(await rows(t)).toEqual([]);
  });

  it("connects nothing when Stripe answers for the other mode, gives less access, or doesn't answer", async () => {
    const { t, c } = await alpha();
    theirAccount();
    for (const over of [{ livemode: true }, { scope: "read_only" }]) {
      expect((await back(t, { state: (await begin(c)).state, code: agree(MINE, over) })).searchParams.get("own")).toBe("failed");
    }
    const sent = (await begin(c)).state;
    setStripeTransportForTests(async () => { throw new Error("down"); });
    expect((await back(t, { state: sent, code: agree(MINE) })).searchParams.get("own")).toBe("failed");
    // Signed in, and then Stripe wouldn't say whose account it is: the access is given back.
    setStripeTransportForTests((async (input, init) => (String(input).includes("/v1/accounts/") ? new Response("{}", { status: 500 }) : stripe.fetch(input, init))) as typeof fetch);
    expect((await back(t, { state: (await begin(c)).state, code: agree(MINE) })).searchParams.get("own")).toBe("failed");
    await settle(t);
    expect(reached(MINE)).toBe(false);
    expect(await rows(t)).toEqual([]);
  });

  it("ends on the test backend when it began there, though that backend passes older addresses on to the live one", async () => {
    vi.stubEnv("CONVEX_CLOUD_URL", "https://terrific-avocet-835.convex.cloud");
    vi.stubEnv("MOVED_TO", "https://stoic-gazelle-731.convex.site");
    const { t, c } = await alpha();
    theirAccount();
    const token = await signIn(t, c);
    expect(await say(c, token)).toEqual({ result: "connected" });
  });

  it("isn't there without Selestial's client ID, and what companies have now stays as it is", async () => {
    vi.stubEnv("STRIPE_CONNECT_CLIENT_ID", "");
    const { t, c } = await alpha();
    expect((await state(c)).canSignIn).toBe(false);
    expect(await refusal(c.as.mutation(api.stripeSignIn.start, { companyId: c.companyId }))).toMatch(/isn't available/);
    await connectStripe(c, stripe, () => settle(t));
    expect(await state(c)).toMatchObject({ state: "active", openedHere: true, canSignIn: false });
  });
});

describe("whose account it is", () => {
  it("only the Owner who started can say yes", async () => {
    const { t, c } = await alpha();
    const b = await bookingCompany(t, BETA);
    theirAccount();
    const token = await signIn(t, c);
    expect(await look(b, token)).toBeNull();
    expect(await refusal(say(b, token))).toMatch(/isn't waiting/);
    const manager = await addMember(t, c.as, c.companyId, "manager-a", "manager");
    expect(await refusal(manager.mutation(api.stripeSignIn.start, { companyId: c.companyId }))).toBeTruthy();
    expect(await refusal(manager.mutation(api.stripeSignIn.confirm, { companyId: c.companyId, token }))).toBeTruthy();
    // Another Owner of the same company, who finds the address in a shared browser.
    const [mine, theirs] = await t.run(async (ctx) => [(await ctx.db.query("stripeSignIns").first())!, (await ctx.db.query("members").collect()).find((m) => m.companyId === c.companyId && m.role === "manager")!._id]);
    await t.run((ctx) => ctx.db.patch(mine._id, { memberId: theirs }));
    expect(await look(c, token)).toBeNull();
    expect(await refusal(say(c, token))).toMatch(/Only the person who started/);
    await t.run((ctx) => ctx.db.patch(mine._id, { memberId: mine.memberId }));
    expect(await rows(t)).toEqual([]);
    expect(await say(c, token)).toEqual({ result: "connected" });
    expect(await refusal(say(c, token))).toMatch(/isn't waiting/);
  });

  it("refuses an account someone else here uses, and never ends their use of it", async () => {
    const { t, c } = await alpha();
    const b = await bookingCompany(t, BETA);
    const theirs = await connectStripe(b, stripe, () => settle(t));
    expect(theirs).toMatch(/^acct_/);
    const taken = theirAccount("acct_BetaTakes00000001"), pays = theirAccount("acct_BetaPays000000001"), cleaner = theirAccount("acct_ACleaner00000001");
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("stripeAccounts").first())!;
      await ctx.db.patch(row._id, { accountId: taken });
      const member = (await ctx.db.query("members").first())!._id, cleanerId = (await ctx.db.query("cleaners").first())!._id;
      await ctx.db.insert("companyStripes", { companyId: b.companyId, mode: "test", account: pays.slice(5), sealedKey: "x", hint: "abcd", status: "ready", attempt: 1, connectedBy: member, connectedAt: 1, updatedAt: 1 });
      await ctx.db.insert("connectPayees", { companyId: b.companyId, cleanerId, mode: "test", account: cleaner, status: "ready", askedAt: 1 });
    });
    for (const [account, why] of [[taken, "taken"], [pays, "taken"], [cleaner, "paid_into"]] as const) {
      const token = await signIn(t, c, account);
      expect((await look(c, token))!.refused).toBe(why);
      expect(await say(c, token)).toEqual({ result: why });
      await settle(t);
      expect([account, reached(account)]).toEqual([account, true]);
    }
    expect((await rows(t)).filter((r) => r.companyId === c.companyId)).toEqual([]);
  });

  it("refuses Selestial's own account and one outside the US, and gives back access nobody uses", async () => {
    const { t, c } = await alpha();
    const selestial = theirAccount("acct_SelestialMain001");
    vi.stubEnv("STRIPE_SECRET_KEY", `sk_test_5${selestial.slice(5)}${"x".repeat(40)}`);
    const abroad = theirAccount("acct_Canada0000000001", { country: "CA" });
    for (const [account, why, kept] of [[selestial, "selestial", true], [abroad, "country", false]] as const) {
      expect(await say(c, await signIn(t, c, account))).toEqual({ result: why });
      await settle(t);
      expect(reached(account)).toBe(kept);
    }
    // "Not this one", and a sign-in nobody answers.
    theirAccount();
    await c.as.mutation(api.stripeSignIn.cancel, { companyId: c.companyId, token: await signIn(t, c) });
    await soon(t);
    expect(reached(MINE)).toBe(false);
    const token = await signIn(t, c);
    vi.setSystemTime(Date.now() + 16 * 60_000);
    expect((await look(c, token))!.refused).toBe("expired");
    await settle(t);
    expect(reached(MINE)).toBe(false);
    expect(await waiting(t)).toEqual([]);
    expect(await rows(t)).toEqual([]);
  });

  it("keeps the access while another sign-in with the same account waits, or once it is in use", async () => {
    const { t, c } = await alpha();
    theirAccount();
    const first = await signIn(t, c), second = await signIn(t, c);
    await c.as.mutation(api.stripeSignIn.cancel, { companyId: c.companyId, token: first });
    await soon(t);
    expect(reached(MINE)).toBe(true);
    const third = await signIn(t, c);
    expect(await say(c, second)).toEqual({ result: "connected" });
    // The third is left unanswered, and forgotten when its time is up.
    expect((await look(c, third))!.same).toBe(true);
    await settle(t);
    expect(await waiting(t)).toEqual([]);
    expect(reached(MINE)).toBe(true);
    expect((await state(c)).state).toBe("active");
    expect(await say(c, await signIn(t, c))).toEqual({ result: "same" });
    await settle(t);
    expect(await rows(t)).toHaveLength(1);
    expect(reached(MINE)).toBe(true);
  });
});

describe("moving from the account Selestial opened", () => {
  it("sends new payments to the new account, and follows and refunds old ones where they were made", async () => {
    const b = await bookTheDeposit(stripe, { autopay: true });
    const { t, c } = b;
    const old = (await rows(t))[0]!.accountId!;
    theirAccount();

    const token = await signIn(t, c);
    expect(await look(c, token)).toMatchObject({ refused: null, moving: { savedCards: 1 }, held: 0 });
    expect(await say(c, token)).toEqual({ result: "connected" });
    await soon(t);
    expect(await rows(t)).toMatchObject([{ accountId: old, status: "active", replacedAt: expect.any(Number) }, { accountId: MINE, status: "active" }]);
    expect((await state(c)).businessName).toBe("Alpha Older Stripe");

    // The deposit is refunded from the account it was paid into.
    const preview = await c.as.query(api.finance.refundPreview, { companyId: c.companyId, paymentId: b.paymentId, amountCents: 1000, alsoCredit: false });
    await c.as.mutation(api.finance.requestRefund, { companyId: c.companyId, paymentId: b.paymentId, amountCents: 1000, reason: "Late crew", alsoCredit: false, bindsTo: preview.bindsTo, clientKey: "refund-key-0000", confirmedReturned: false });
    await soon(t);
    expect(stripe.state.calls.filter((x) => x.method === "POST" && x.path === "/v1/refunds")).toMatchObject([{ account: old }]);
    // Stripe's notices about the old account are still heard.
    const intent = (await t.run((ctx) => ctx.db.get(b.paymentId)))!.stripe!.paymentIntentId!;
    expect(await t.mutation(internal.financeStripe.webhookReceived, { event: { id: "evt_old_1", type: "payment_intent.succeeded", account: old, livemode: false, objectId: intent, objectType: "payment_intent", paymentIntentId: null, disputeStatus: null, amount: null } })).toEqual({ handled: true });

    // The visit is finished. The card saved at the old account isn't charged, there or at the new one: they pay by link.
    await t.run((ctx) => ctx.db.patch(b.jobId, { status: "in_progress", completionReportedAt: Date.now() }));
    await c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: b.jobId, decision: "close" });
    await soon(t);
    const books = await b.records();
    expect(books.payments.filter((p) => p.automatic)).toEqual([]);
    expect(books.tasks.some((x) => x.key?.startsWith("autopay:"))).toBe(true);

    const invoice = books.invoices[0]!;
    const link = (await payToken(invoice))!;
    const { paymentId } = await t.mutation(api.pay.start, { token: link, amountCents: invoice.totals.balanceCents, clientKey: "client-key-new-0000" });
    await soon(t);
    const paid = (await t.run((ctx) => ctx.db.get(paymentId!)))!;
    expect(paid.stripe!.accountId).toBe(MINE);
    expect(stripe.state.intents.get(paid.stripe!.paymentIntentId!)!.account).toBe(MINE);
    stripe.settle(paid.stripe!.paymentIntentId!, "succeeded");
    await t.action(internal.financeStripe.syncPayment, { paymentId: paymentId! });
    await soon(t);
    expect((await t.run((ctx) => ctx.db.get(b.invoiceId)))!.totals.balanceCents).toBe(0);
  });

  it("finishes a payment a customer had open, in the account it began in", async () => {
    const b = await bookTheDeposit(stripe, { tick: false });
    const { t, c } = b;
    const old = (await rows(t))[0]!.accountId!;
    await t.run((ctx) => ctx.db.patch(b.jobId, { status: "in_progress", completionReportedAt: Date.now() }));
    await c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: b.jobId, decision: "close" });
    await soon(t);
    const invoice = (await b.records()).invoices[0]!;
    const token = (await payToken(invoice))!;
    const started = await t.mutation(api.pay.start, { token, amountCents: invoice.totals.balanceCents, clientKey: "client-key-open-0000" });
    await soon(t);
    theirAccount();
    expect(await say(c, await signIn(t, c))).toEqual({ result: "connected" });
    await soon(t);
    const form = await t.query(api.pay.attempt, { token, paymentId: started.paymentId! });
    expect(form).toMatchObject({ provider: "stripe", accountId: old });
    const row = (await t.run((ctx) => ctx.db.get(started.paymentId!)))!;
    stripe.settle(row.stripe!.paymentIntentId!, "succeeded");
    await t.action(internal.financeStripe.syncPayment, { paymentId: started.paymentId! });
    await soon(t);
    expect((await t.run((ctx) => ctx.db.get(b.invoiceId)))!.totals.balanceCents).toBe(0);
  });

  it("waits while money is held on a customer's card, and a hold agreed for later asks the customer again", async () => {
    const b = await bookProtected(stripe);
    const { t, c } = b;
    theirAccount();
    const waitingToken = await signIn(t, c);
    await b.to(b.startsAt - 48 * HOUR);
    expect((await b.hold())!.state).toBe("authorized");
    expect(await refusal(begin(c))).toMatch(/1 customer's card has money on hold/);
    // A sign-in that began before the hold can't pass it either (its own time is long over).
    expect(await look(c, waitingToken)).toBeNull();
    expect((await rows(t))[0]!.replacedAt).toBeUndefined();

    const next = await bookProtected((stripe = fakeStripe(), setStripeTransportForTests(stripe.fetch), stripe));
    theirAccount();
    expect(await say(next.c, await signIn(next.t, next.c))).toEqual({ result: "connected" });
    await next.to(next.startsAt - 48 * HOUR);
    expect((await next.hold())!.state).not.toBe("authorized");
    expect(stripe.holdBooks(MINE)).toEqual({ reserved: [], taken: [], released: 0 });
  });

  it("refuses at the last press if a hold was placed meanwhile, and lets it through once it is released", async () => {
    const b = await bookProtected(stripe);
    const { t, c } = b;
    await b.to(b.startsAt - 48 * HOUR - 5 * 60_000);
    theirAccount();
    const token = await signIn(t, c);
    await b.to(b.startsAt - 48 * HOUR);
    expect((await b.hold())!.state).toBe("authorized");
    expect(await look(c, token)).toMatchObject({ held: 1, refused: null });
    expect(await refusal(say(c, token))).toMatch(/money on hold/);
    expect((await rows(t))).toHaveLength(1);
    await c.as.mutation(api.paymentHolds.release, { companyId: c.companyId, holdId: (await b.hold())!._id, reason: "We changed Stripe accounts.", askByLink: true });
    await soon(t);
    expect(await look(c, token)).toMatchObject({ held: 0 });
    expect(await say(c, token)).toEqual({ result: "connected" });
  });

  it("never moves a company that takes cards to an account that can't", async () => {
    const { t, c } = await alpha();
    const old = await connectStripe(c, stripe, () => settle(t));
    theirAccount(MINE, { charges_enabled: false, currently_due: ["individual.id_number"] });
    const token = await signIn(t, c);
    expect((await look(c, token))!.refused).toBe("not_ready");
    expect(await say(c, token)).toEqual({ result: "not_ready" });
    await settle(t);
    expect(await rows(t)).toMatchObject([{ accountId: old, status: "active" }]);
    expect((await rows(t))[0]!.replacedAt).toBeUndefined();
  });

  it("doesn't fall back to the old account by itself, and an operator can go back when the Owner asks", async () => {
    const { t, c } = await alpha();
    const old = await connectStripe(c, stripe, () => settle(t));
    theirAccount();
    await say(c, await signIn(t, c));
    await settle(t);
    // They remove Selestial inside Stripe.
    stripe.state.oauth.revoked.add(MINE);
    await c.as.mutation(api.financeStripe.refreshAccount, { companyId: c.companyId });
    await settle(t);
    expect((await state(c)).state).toBe("disconnected");
    expect(await refusal(t.mutation(internal.stripeSignIn.goBack, { companyId: c.companyId, reason: "asked" }))).toMatch(/who asked/);
    await t.mutation(internal.stripeSignIn.goBack, { companyId: c.companyId, reason: "The Owner asked by email on Dec 30: Stripe closed the other account." });
    await settle(t);
    expect(await state(c)).toMatchObject({ state: "active", openedHere: true });
    expect((await rows(t)).find((r) => r.accountId === old)!.replacedAt).toBeUndefined();
  });
});

describe("paying contractors from it", () => {
  const cards = (s: Awaited<ReturnType<typeof ownCompany>>, controlled?: boolean) =>
    s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").first())!._id;
      for (const row of await ctx.db.query("stripeAccounts").collect()) await ctx.db.delete(row._id);
      await ctx.db.insert("stripeAccounts", { companyId: s.companyId, accountId: `acct_${OWN_ACCOUNT}`, livemode: false, status: "active", chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: 0, businessName: "Alpha Older Stripe", controlled, createAttempt: 1, connectedBy: member, createdAt: 1, updatedAt: 1 });
    });

  it("takes a key for the account customers pay into only when the company opened it itself", async () => {
    const s = await ownCompany({ key: null });
    for (const controlled of [true, undefined]) {
      await cards(s, controlled);
      expect((await s.setup()) as object).toMatchObject({ own: { cards: null } });
      expect(await refusal(s.as.mutation(api.ownStripe.saveKey, { companyId: s.companyId, key: OWN_KEY }))).toMatch(/Selestial opened/);
    }
    await cards(s, false);
    expect((await s.setup()) as object).toMatchObject({ own: { cards: "Alpha Older Stripe" } });
    await s.connect();
    expect(await s.row()).toMatchObject({ account: OWN_ACCOUNT, status: "ready" });
  });

  it("says so when Stripe reports that a platform controls the account that signed in", async () => {
    const { t, c } = await alpha();
    theirAccount(MINE, { controller: "application" });
    const token = await signIn(t, c);
    expect((await look(c, token))!.cannotPay).toBe(true);
    expect(await say(c, token)).toEqual({ result: "connected" });
    expect((await state(c)).openedHere).toBe(true);
  });
});
