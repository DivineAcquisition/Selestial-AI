import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import { AFTER, approveAll, DAY, directDeposit, HOUR, later, MIN, runDue, worked } from "../tests/achHarness";
import { connectCompany, paidOut, PAY_KEY, type ConnectCompany } from "../tests/connectPayHarness";
import type { Behavior } from "../tests/fakeStripeConnect";
import { fakeStripeConnect } from "../tests/fakeStripeConnect";
import { dispatchCleaner, person, staffWith } from "../tests/harness";
import type { Id } from "./_generated/dataModel";

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => { vi.useFakeTimers({ now: AFTER, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] }); vi.stubEnv("CONNECT_PAY_COMPANIES", ""); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const collection = async (s: ConnectCompany, id: Parameters<ConnectCompany["run"]>[0]) => (await s.run(id)).collection!;
/** What a person would be told, or null when it went through. */
const refused = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (e: { data?: { message?: string }; message?: string }) => e.data?.message ?? e.message ?? "refused");

/** On top of the $580.00 both are owed: 1% ($5.80), and what Stripe charges to pay them ($1.45, 25¢ each, $2.00 each the first time in a month). */
const FEE = 1175;

describe("one run, start to finish", () => {
  it("charges the company's bank once for exactly the pay, waits, then pays each contractor from that charge", async () => {
    const s = await connectCompany();
    const p = await s.preview();
    expect(p.gate).toEqual({ ok: true });
    expect(p.charge).toMatchObject({ cents: 58000 + FEE, payCents: 58000, feeCents: 580, payoutCents: 595, dueCents: 0, bank: "CHASE", last4: "6789", clearsOn: "2027-03-15", paysOn: "2027-03-17" });
    expect(p.lines.join(" ")).toContain("I authorize Selestial to charge $591.75 once to Alpha Cleaning's CHASE account ending 6789 on Mar 9: $580.00 for these contractors, paid after it clears, and $11.75 in fees");
    expect(p.recipients.map((r) => [r.name, r.method, r.amountCents])).toEqual([["Ana Lopez", "Bank ending 1111", 35000], ["Ben Ortiz", "Bank ending 2222", 23000]]);

    const { batchId } = await s.approve();
    await runDue(s.t);
    expect(s.stripe.posts("payment_intents")).toHaveLength(1);
    expect(s.stripe.posts("payment_intents")[0]).toMatchObject({ key: `cpay_collect_${batchId}`, auth: `Bearer ${PAY_KEY}`, body: { amount: "59175", currency: "usd", off_session: "true", confirm: "true" } });
    expect((await s.runs())[0].run).toMatchObject({ stage: "collecting", canCancel: true });

    const payFrom = await s.clearAndWait(batchId);
    // Cleared Tuesday, then two full bank days: Thursday at 9:00 in New York. Not a minute earlier.
    expect(new Date(payFrom).toISOString()).toBe("2027-03-11T14:00:00.000Z");
    await s.at(payFrom - MIN);
    expect(paidOut(s)).toEqual([]);
    expect((await s.runs())[0].run!.stage).toBe("clearing");

    await s.finish(batchId);
    const charge = s.stripe.chargeOf().chargeId;
    expect(paidOut(s)).toEqual([{ to: await s.accountOf(s.ana), cents: 35000, from: charge }, { to: await s.accountOf(s.ben), cents: 23000, from: charge }]);
    expect(s.stripe.world.balance).toBe(FEE);
    expect(s.stripe.posts("refunds")).toHaveLength(0);
    const [b] = await s.runs();
    expect(b.run).toMatchObject({ stage: "sent" });
    expect(b.recipients.map((r) => [r.status, r.transfer!.stage, r.transfer!.action])).toEqual([["started", "sent", "confirm_receipt"], ["started", "sent", "confirm_receipt"]]);
    // Sent is not received: only the Owner's own word closes it.
    await s.as.mutation(api.teamPay.confirmPaid, { companyId: s.companyId, paymentId: b.recipients[0].paymentId, paidOn: "2027-03-11", confirmedPaid: true } as never);
    expect((await s.runs())[0].recipients[0].transfer!.stage).toBe("receipt_confirmed");
  });

  it("charges a scheduled run when its time comes, and not before", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve({ at: AFTER + 2 * DAY });
    await s.at(AFTER + 2 * DAY - MIN);
    expect(s.stripe.posts("payment_intents")).toHaveLength(0);
    await s.at(AFTER + 2 * DAY + MIN);
    expect(s.stripe.posts("payment_intents")).toHaveLength(1);
    expect((await collection(s, batchId)).state).toBe("processing");
  });
});

describe("off until it is opened, and never on the wrong key", () => {
  const cases: [string, () => void][] = [
    ["unset", () => vi.stubEnv("CONNECT_PAY_KEY", "")],
    ["not opened for this company", () => vi.stubEnv("CONNECT_PAY_COMPANIES", "some_other_company")],
    ["the switch is off", () => vi.stubEnv("CONNECT_PAY_SEND", "")],
    ["the switch is for real money", () => vi.stubEnv("CONNECT_PAY_SEND", "live")],
    ["a live key outside production", () => vi.stubEnv("CONNECT_PAY_KEY", PAY_KEY.replace("test", "live"))],
    ["test money on the live deployment", () => vi.stubEnv("CONNECT_PAY_LIVE_URL", process.env.CONVEX_CLOUD_URL!)],
    ["something that isn't a key", () => vi.stubEnv("CONNECT_PAY_KEY", "whsec_nope")],
    ["a key that doesn't say whose account it is", () => vi.stubEnv("CONNECT_PAY_KEY", "sk_test_an_older_key")],
  ];
  it.each(cases)("%s: nothing can be approved and Stripe is never called", async (_, change) => {
    const s = await connectCompany();
    const p = await s.preview();
    change();
    const calls = s.stripe.world.calls.length;
    expect((await s.preview()).gate.ok).toBe(false);
    expect((await s.view()).routes.connect.ok).toBe(false);
    expect(await refused(s.as.mutation(api.payRelease.release, { ...s.ask(), bindsTo: p.bindsTo, clientKey: "blocked-run-key", confirmed: true }))).toBeTruthy();
    await runDue(s.t);
    expect(s.stripe.world.calls).toHaveLength(calls);
    expect(await s.payments()).toEqual([]);
  });

  it("may use Selestial's main Stripe account, with a key of its own and never the billing key itself", async () => {
    const { connectPlatform } = await import("./lib/finance/stripeConnectPay");
    const key = (account: string) => `sk_live_5${account}${"a".repeat(30)}`;
    vi.stubEnv("CONVEX_CLOUD_URL", "https://live.convex.cloud"); vi.stubEnv("CONNECT_PAY_LIVE_URL", "https://live.convex.cloud"); vi.stubEnv("SELESTIAL_ENV", "production");
    const told = () => { const f = connectPlatform(); return f.ok ? (f.platform.shared ? "shared" : "its own") : f.problem; };
    // Only a backend that is production takes a live key at all. Where this one isn't, every live key is refused outright.
    const [shared, own, same] = (() => { vi.stubEnv("STRIPE_SECRET_KEY", ""); vi.stubEnv("CONNECT_PAY_KEY", key("ContractorPay001")); return told() === "bad_key" ? ["bad_key", "bad_key", "bad_key"] : ["shared", "its own", "shared_key"]; })();
    vi.stubEnv("STRIPE_SECRET_KEY", key("BillingAccount01"));
    vi.stubEnv("CONNECT_PAY_KEY", key("BillingAccount01") + "x");
    expect(told()).toBe(shared);
    vi.stubEnv("CONNECT_PAY_KEY", key("BillingAccount01"));
    expect(told()).toBe(same);
    vi.stubEnv("CONNECT_PAY_KEY", key("ContractorPay001"));
    expect(told()).toBe(own);
    // A billing key that doesn't say whose account it is could be this one, so the money is kept apart as if it were.
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_older_key_without_its_account");
    expect(told()).toBe(shared);
  });
});

describe("in the same Stripe account as Selestial's own money", () => {
  /** The billing key is another key of the very same account. */
  const beside = async (options: Parameters<typeof connectCompany>[0] = {}) => { const s = await connectCompany(options); vi.stubEnv("STRIPE_SECRET_KEY", `${PAY_KEY}billing`); return s; };
  const setAside = (s: ConnectCompany) => s.t.query(internal.connectPay.setAside, {});

  it("charges nobody while that account pays out by itself, says so, and tells Selestial's team", async () => {
    const s = await beside();
    s.stripe.world.payouts = "daily";
    await s.approve();
    await runDue(s.t);
    expect(s.stripe.posts("payment_intents")).toHaveLength(0);
    const [stopped] = await s.runs();
    expect(stopped.run).toMatchObject({ stage: "failed", words: expect.stringContaining("Your bank wasn't charged") });
    expect(await s.incidents()).toEqual(["contractor_pay_payouts_automatic"]);
    // Put right, the same people can be paid.
    s.stripe.world.payouts = "manual";
    const { batchId } = await s.approve();
    await runDue(s.t);
    expect(s.stripe.posts("payment_intents")).toHaveLength(1);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000, 23000]);
  });

  it("doesn't charge on a guess when Stripe won't say, and goes on once it does", async () => {
    const s = await beside();
    s.stripe.world.payouts = null;
    await s.approve();
    await runDue(s.t);
    expect(s.stripe.posts("payment_intents")).toHaveLength(0);
    s.stripe.world.payouts = "manual";
    await later(s.t, 5 * MIN, MIN);
    expect(s.stripe.posts("payment_intents")).toHaveLength(1);
  });

  it("raises the alarm if payouts are switched to automatic while contractors' money waits, until it is put right", async () => {
    const s = await beside();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(batchId);
    expect(await s.incidents()).toEqual([]);
    s.stripe.world.payouts = "daily";
    await later(s.t, DAY, 6 * HOUR);
    expect(await s.incidents()).toContain("contractor_pay_payouts_automatic");
    s.stripe.world.payouts = "manual";
    await s.finish(batchId);
    expect(await s.incidents()).toEqual([]);
  });

  it("knows how much of the balance is contractors', from when a bank is asked until the last of it leaves", async () => {
    const s = await beside();
    const { batchId } = await s.approve();
    // Counted from when the bank is asked: Stripe can have the money before Selestial hears.
    await runDue(s.t);
    expect(await setAside(s)).toBe(58000);
    await s.clearAndWait(batchId);
    expect(await setAside(s)).toBe(58000);
    expect(s.stripe.world.balance - (await setAside(s))).toBe(FEE);
    // Ben is paused midway: Ana is paid, and Ben's share is the company's until it is back with them.
    await s.as.mutation(api.payRelease.pause, { companyId: s.companyId, cleanerId: s.ben, earningIds: [], category: "verification", reason: "Checking hours", reviewerId: s.ownerId, reviewOn: "2027-03-20" });
    await s.finish(batchId);
    expect(s.stripe.posts("refunds")).toHaveLength(1);
    expect([await setAside(s), s.stripe.world.balance]).toEqual([0, FEE]);
    // With an account of its own there is nothing to keep apart.
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_5SomeoneElses0000000000000000000000000000");
    await worked(s.t, s.as, s.companyId, s.ana, 10000); await approveAll(s.as, s.companyId);
    const next = await s.approve({ who: [s.ana] });
    await runDue(s.t); await s.clearAndWait(next.batchId);
    expect(await setAside(s)).toBe(0);
  });

  it("is never taken for Selestial's own income, and its chargeback never for a plan's", async () => {
    const s = await beside();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(batchId);
    const charge = (await collection(s, batchId)).charge!;
    expect(await s.t.query(internal.connectPay.contractorCharges, { charges: [charge, "ch_a_plan_payment", charge] })).toEqual([charge]);
    const { chargeOfMovement } = await import("./lib/finance/stripe");
    expect([{ object: "charge", id: charge }, { object: "refund", id: "re_1", charge }, { object: "dispute", id: "dp_1", charge: { id: charge } }, "tr_1", null].map((source) => chargeOfMovement({ source }))).toEqual([charge, charge, charge, null, null]);
    // The billing webhook hears of this account's every dispute.
    const own = fetch;
    vi.stubEnv("AUTUMN_SECRET_KEY", "am_sk_test_x");
    vi.stubGlobal("fetch", vi.fn(async (target: string, init?: RequestInit) => (String(target).includes("/disputes/") ? Response.json({ id: "dp_1", object: "dispute", charge, amount: 59175, currency: "usd", status: "needs_response", created: 1 }) : own(target, init))));
    expect(await s.t.action(internal.billingDisputes.received, { eventId: "evt_1", disputeId: "dp_1" })).toBe("contractor_pay");
    expect(await s.t.run((ctx) => ctx.db.query("billingDisputes").collect())).toEqual([]);
  });

  /** Partners to pay from the same balance, each let go by staff, and what Stripe was really asked to send them. */
  const partners = async (s: ConnectCompany, cents: number[]) => {
    const ids = await s.t.run(async (ctx) => {
      const [at, by] = [Date.now(), await ctx.db.insert("staff", { email: "staff@example.com", name: "Sam", role: "admin", status: "active", addedAt: Date.now(), addedBy: "test" } as never)];
      await ctx.db.insert("partnerProgram", { rulesVersion: 1, published: true, updatedAt: at });
      const batchId = await ctx.db.insert("partnerPayoutBatches", { preparedBy: by, createdAt: at, status: "released", period: "2027-02" } as never);
      return Promise.all(cents.map(async (amount, i) => {
        const partnerId = await ctx.db.insert("partners", { userId: `u${i}`, issuer: "i", email: `p${i}@example.com`, name: "Pat", kind: "individual", channels: [], country: "US", code: `pat${i}`, source: "external", status: "active", approvedForPayout: true, termsVersion: 1, payoutsEnabled: true, payoutDetailsSubmitted: true, createdAt: at, updatedAt: at } as never);
        return ctx.db.insert("partnerPayouts", { partnerId, batchId, cents: amount, status: "processing", stripeAccountId: "acct_1", attempts: 1, idempotencyKey: `partner-${i}`, createdAt: at, updatedAt: at } as never);
      }));
    });
    const own = fetch, sent: { id: string; cents: number }[] = [], { world } = s.stripe;
    /** What happens while the balance is being read: after Stripe looked, before Selestial hears. */
    const during = { read: null as null | (() => Promise<unknown>), lost: false };
    vi.stubGlobal("fetch", vi.fn(async (target: string, init?: RequestInit) => {
      const url = new URL(String(target));
      if (url.pathname === "/v1/balance") {
        const answer = Response.json({ object: "balance", available: [{ amount: world.balance, currency: "usd" }] });
        const next = during.read; during.read = null; await next?.();
        return answer;
      }
      if (url.pathname === "/v1/transfers" && (init?.method ?? "GET") === "GET" && ids.some((id) => id === url.searchParams.get("transfer_group"))) return Response.json({ data: sent.filter((t) => t.id === `tr_${url.searchParams.get("transfer_group")}`) });
      const body = new URLSearchParams(String(init?.body ?? "")), group = body.get("transfer_group") as never;
      if (url.pathname === "/v1/transfers" && ids.includes(group)) {
        const cents = Number(body.get("amount"));
        world.balance -= cents; sent.push({ id: `tr_${group}`, cents });
        if (during.lost) { during.lost = false; throw new TypeError("fetch failed"); }
        return Response.json({ id: `tr_${group}`, amount: cents });
      }
      return own(target, init);
    }));
    const send = (which = ids) => Promise.all(which.map((payoutId) => s.t.action(internal.partners.sendPayout, { payoutId })));
    const read = () => s.t.run((ctx) => Promise.all(ids.map(async (id) => { const p = (await ctx.db.get(id))!; return { status: p.status, problem: p.problem }; })));
    return { ids, sent, during, send, read };
  };
  const held = async (s: ConnectCompany) => { const { batchId } = await s.approve(); await runDue(s.t); await s.clearAndWait(batchId); return batchId; };

  it("never pays a partner with contractors' money", async () => {
    const s = await beside();
    await held(s);
    // The balance holds $591.75, and $580.00 of it is contractors'. $50.00 for a partner isn't there.
    const p = await partners(s, [5000]);
    await p.send();
    expect(p.sent).toEqual([]);
    expect(await p.read()).toEqual([{ status: "processing", problem: expect.stringContaining("contractors' pay") }]);
    // Selestial's own money covers it: it goes.
    s.stripe.world.balance += 5000;
    await p.send();
    expect([p.sent.length, (await p.read())[0].status]).toEqual([1, "transferred"]);
  });

  it.each([
    ["the contractor pay key is pulled", () => vi.stubEnv("CONNECT_PAY_KEY", "")],
    ["that key is now another account's", () => vi.stubEnv("CONNECT_PAY_KEY", "sk_test_5SomeoneElses0000000000000000000000000000")],
    ["everything about it is unset", () => { for (const name of ["CONNECT_PAY_KEY", "CONNECT_PAY_SEND", "CONNECT_PAY_COMPANIES", "CONNECT_PAY_LIVE_URL"]) vi.stubEnv(name, ""); }],
    ["the billing key doesn't say whose it is", () => vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_older_key_without_its_account")],
    ["the billing key is of no kind known", () => vi.stubEnv("STRIPE_SECRET_KEY", "something_else")],
  ])("still keeps contractors' money apart when %s while it waits", async (_, change) => {
    const s = await beside();
    await held(s);
    change();
    expect(await setAside(s)).toBe(58000);
    const p = await partners(s, [5000]);
    await p.send();
    expect(p.sent).toEqual([]);
    await staffWith(s.t, { subject: "staff-a", email: "a@selestial.test", name: "A" }, []);
    const view = await s.t.withIdentity(person("staff-a", { email: "a@selestial.test" })).query(api.staffFinance.overview, {});
    expect(view.connected && view.contractorPayCents).toBe(58000);
  });

  it("counts nothing in a balance contractors' money was never in", async () => {
    const s = await beside();
    await held(s);
    for (const key of ["sk_test_5SomeoneElses0000000000000000000000000000", PAY_KEY.replace("_test_", "_live_"), ""]) {
      vi.stubEnv("STRIPE_SECRET_KEY", key);
      expect(await setAside(s)).toBe(0);
    }
  });

  it("lets partner payouts started together go only as far as Selestial's own money reaches, then the rest one by one", async () => {
    const s = await beside();
    await held(s);
    const p = await partners(s, Array.from({ length: 10 }, () => 50000));
    const mine = async () => s.stripe.world.balance - (await setAside(s));
    s.stripe.world.balance += 60000 - (await mine());
    await p.send();
    expect(p.sent).toHaveLength(1);
    expect(await mine()).toBe(10000);
    // The nine that wait hold nobody back: as money comes in they go, never past it.
    for (let gone = 1; gone < 10; gone += 1) {
      await later(s.t, 15_000);
      s.stripe.world.balance += 50000 - (await mine());
      await p.send();
      expect([p.sent.length, await mine()]).toEqual([gone + 1, 0]);
    }
    expect((await p.read()).map((r) => r.status)).toEqual(Array(10).fill("transferred"));
    expect(new Set(p.sent.map((t) => t.id)).size).toBe(10);
  });

  it("counts a payout that went while the balance was being read, and one whose answer was lost", async () => {
    const s = await beside();
    await held(s);
    const [p, mine] = [await partners(s, [50000, 50000]), async () => s.stripe.world.balance - (await setAside(s))];
    const [first, second] = p.ids;
    s.stripe.world.balance += 50000 - (await mine());
    // The second hears a balance the first's money is still in.
    p.during.read = () => p.send([first]);
    await p.send([second]);
    expect([p.sent.map((t) => t.id), await mine()]).toEqual([[`tr_${first}`], 0]);
    // Its own transfer goes through and the answer never comes: it is found, and never sent twice.
    await later(s.t, 15_000);
    s.stripe.world.balance += 50000;
    p.during.lost = true;
    await p.send([second]);
    expect((await p.read())[1].status).toBe("processing");
    await p.send([second]);
    expect([p.sent.length, (await p.read())[1].status, await mine()]).toEqual([2, "transferred", 0]);
  });
});

describe("what must be ready first", () => {
  it("needs a business bank, connected on Stripe's own page", async () => {
    const s = await connectCompany({ bank: false });
    expect((await s.preview()).gate).toMatchObject({ ok: false, words: expect.stringContaining("No company bank is connected") });
    await s.as.mutation(api.connectPay.openBank, { companyId: s.companyId });
    await runDue(s.t);
    expect((await s.setup() as { page: { url: string } }).page.url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    // Coming back proves nothing: until Stripe says it is finished, nothing changes.
    await s.as.mutation(api.connectPay.checkBank, { companyId: s.companyId });
    await runDue(s.t);
    expect((await s.preview()).gate.ok).toBe(false);
    s.stripe.finishBank({ holder: "individual" });
    await s.as.mutation(api.connectPay.checkBank, { companyId: s.companyId });
    await runDue(s.t);
    expect((await s.preview()).gate).toMatchObject({ ok: false, words: expect.stringContaining("personal bank account") });
    await s.connectBank();
    expect((await s.preview()).gate).toEqual({ ok: true });
  });

  it.each([
    ["never set up", null, "Hasn't set up"],
    ["not finished", { details_submitted: false }, "Started setting up"],
    ["Stripe needs more", { transfers: "pending" }, "needs something else"],
    ["payouts off", { payouts_enabled: false }, "needs something else"],
    ["refused by Stripe", { payouts_enabled: false, reason: "rejected.fraud" }, "can't pay this person"],
  ] as const)("a contractor who has %s stops the run and says why", async (_, over, words) => {
    const s = await connectCompany({ payees: false });
    await s.enroll(s.ana);
    if (over) await s.enroll(s.ben, over);
    const p = await s.preview();
    expect(p.gate).toMatchObject({ ok: false, words: expect.stringContaining("Ben Ortiz") });
    expect(p.recipients[1].blocked!.words).toContain(words);
    expect((await s.preview({ who: [s.ana] })).gate).toEqual({ ok: true });
  });

  it("another company's payout account under this one's contractor is refused", async () => {
    const s = await connectCompany();
    const account = s.stripe.world.accounts.get(await s.accountOf(s.ben))!;
    account.metadata = { selestial_company: "someone_else", selestial_cleaner: s.ben } as never;
    await s.approve();
    await runDue(s.t);
    expect(s.stripe.posts("payment_intents")).toHaveLength(0);
    expect((await s.runs())[0].run!.stage).toBe("failed");
  });
});

describe("the approval is exactly what was reviewed", () => {
  it.each<[string, (s: ConnectCompany) => Promise<unknown>]>([
    ["the bank", async (s) => s.connectBank({ last4: "0001" })],
    ["an amount", async (s) => { await worked(s.t, s.as, s.companyId, s.ana, 10000); await approveAll(s.as, s.companyId); }],
    ["a payout account's bank", async (s) => s.enroll(s.ana, { last4: "9999" })],
  ])("refuses it when %s changed since", async (_, change) => {
    const s = await connectCompany();
    const p = await s.preview();
    const asOf = Date.now();
    await change(s);
    expect(await refused(s.as.mutation(api.payRelease.release, { ...s.ask({ asOf }), bindsTo: p.bindsTo, clientKey: "changed-since-key", confirmed: true }))).toBeTruthy();
    expect(s.stripe.posts("payment_intents")).toHaveLength(0);
  });

  it("makes one run from a double click, and refuses an unticked box", async () => {
    const s = await connectCompany();
    const p = await s.preview();
    const args = { ...s.ask(), bindsTo: p.bindsTo, clientKey: "one-click-key" };
    expect(await refused(s.as.mutation(api.payRelease.release, { ...args, confirmed: false }))).toContain("Confirm");
    const [one, two] = [await s.as.mutation(api.payRelease.release, { ...args, confirmed: true }), await s.as.mutation(api.payRelease.release, { ...args, confirmed: true })];
    expect(two).toMatchObject({ batchId: one.batchId, repeated: true });
    await runDue(s.t);
    expect(s.stripe.posts("payment_intents")).toHaveLength(1);
  });

  it("keeps a second run from paying the same jobs", async () => {
    const s = await connectCompany();
    await s.approve();
    await runDue(s.t);
    expect((await s.preview()).recipients).toEqual([]);
    expect(await refused(s.approve())).toBeTruthy();
  });

  it("refuses more than the run limit", async () => {
    vi.stubEnv("CONNECT_PAY_MAX_RUN_CENTS", "57999");
    const s = await connectCompany();
    expect((await s.preview()).gate).toMatchObject({ ok: false, words: expect.stringContaining("over your limit") });
  });
});

describe("a scheduled run is checked again before the bank is charged", () => {
  it.each<[string, (s: ConnectCompany) => Promise<unknown> | void]>([
    ["the bank was changed", (s) => s.connectBank({ last4: "0001" })],
    ["the bank was removed", (s) => s.as.mutation(api.connectPay.removeBank, { companyId: s.companyId })],
    ["sending was turned off", () => { vi.stubEnv("CONNECT_PAY_SEND", ""); }],
    ["the company was closed to it", () => { vi.stubEnv("CONNECT_PAY_COMPANIES", ""); }],
    ["the approver left", (s) => s.t.run((ctx) => ctx.db.patch(s.ownerId, { status: "removed" } as never))],
    ["the company was suspended", (s) => s.t.run((ctx) => ctx.db.patch(s.companyId, { suspendedAt: Date.now() } as never))],
    ["a contractor's payout account was restricted", async (s) => s.stripe.finishPayee(await s.accountOf(s.ben), { transfers: "inactive" })],
    ["a contractor is now an employee", (s) => s.t.run((ctx) => ctx.db.patch(s.ben, { engagement: "employee" }))],
  ])("%s: nothing is charged and all of it is owed again", async (_, change) => {
    const s = await connectCompany();
    const { batchId } = await s.approve({ at: AFTER + DAY });
    await change(s);
    await s.at(AFTER + DAY + MIN);
    expect(s.stripe.posts("payment_intents")).toHaveLength(0);
    expect((await s.run(batchId)).status).toBe("canceled");
    expect((await s.payments()).map((p) => p.status)).toEqual(["canceled", "canceled"]);
    // Nobody is left to tell when the only Owner is the one who left.
    if (_ !== "the approver left") expect((await s.notices()).length).toBeGreaterThan(0);
    vi.stubEnv("CONNECT_PAY_COMPANIES", s.companyId);
  });

  it("gives up after an hour when Stripe can't be asked, and never charges late", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    s.stripe.world.down = true;
    await later(s.t, 70 * MIN);
    s.stripe.world.down = false;
    await later(s.t, 30 * MIN);
    expect(s.stripe.world.charges.size).toBe(0);
    expect((await s.run(batchId)).stopped?.code).toBe("missed_window");
    expect(await s.ready(s.ana)).toBe(35000);
  });
});

describe("a lost answer never becomes a second charge or a second payment", () => {
  it.each<Behavior>(["lost", "never", "error", "wrong"])("charging the bank: %s", async (behavior) => {
    const s = await connectCompany();
    s.stripe.world.next.set("payment_intents", [behavior]);
    const { batchId } = await s.approve();
    await runDue(s.t);
    await later(s.t, 20 * MIN);
    expect(s.stripe.world.charges.size).toBe(1);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000, 23000]);
    expect(s.stripe.world.balance).toBe(FEE);
  });

  it.each<Behavior>(["lost", "never", "error", "wrong"])("paying a contractor: %s", async (behavior) => {
    const s = await connectCompany();
    s.stripe.world.next.set("transfers", [behavior]);
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000, 23000]);
    expect(s.stripe.world.balance).toBe(FEE);
    expect((await s.payments()).map((p) => p.provider!.state)).toEqual(["submitted", "submitted"]);
  });

  it("stops asking after 20 hours, even though Stripe never answered", async () => {
    const s = await connectCompany();
    s.stripe.world.before = ({ method, path }) => { if (method === "POST" && path === "payment_intents") throw new TypeError("fetch failed"); };
    const { batchId } = await s.approve();
    await runDue(s.t);
    await later(s.t, 22 * HOUR, HOUR);
    s.stripe.world.before = null;
    await later(s.t, 5 * HOUR, HOUR);
    expect(s.stripe.world.charges.size).toBe(0);
    expect((await s.run(batchId)).stopped?.code).toBe("never_charged");
    expect(await s.ready(s.ben)).toBe(23000);
  });

  it("believes a refusal only when Stripe's list shows nothing", async () => {
    const s = await connectCompany();
    s.stripe.world.next.set("payment_intents", ["refuse"]);
    const { batchId } = await s.approve();
    await runDue(s.t);
    expect((await s.run(batchId)).stopped?.code).toBe("charge_refused");
    expect(await s.ready(s.ana)).toBe(35000);
  });

  it("survives a worker dying after any request, and ignores extra workers", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    // Taken, then nothing: that worker died before asking.
    await s.t.mutation(internal.connectPay.claim, { batchId });
    await Promise.all(Array.from({ length: 6 }, () => s.t.action(internal.connectPay.step, { batchId })));
    expect(s.stripe.world.charges.size).toBe(0);
    await later(s.t, 10 * MIN);
    expect(s.stripe.world.charges.size).toBe(1);
    await s.at(await s.clearAndWait(batchId) + MIN);
    for (let i = 0; i < 5; i += 1) await Promise.all(Array.from({ length: 4 }, () => s.t.action(internal.connectPay.step, { batchId })));
    await s.finish(batchId);
    expect(s.stripe.world.charges.size).toBe(1);
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000, 23000]);
  });
});

describe("the bank doesn't pay", () => {
  it.each([["insufficient_funds", true], ["account_closed", false], ["debit_not_authorized", false]] as const)("%s: nobody is paid, and everyone is owed again", async (reason, bankStays) => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    s.stripe.refuse(reason);
    await later(s.t, 10 * MIN);
    expect((await s.run(batchId)).stopped?.code).toBe(`bounced:${reason}`);
    expect(paidOut(s)).toEqual([]);
    expect([await s.ready(s.ana), await s.ready(s.ben)]).toEqual([35000, 23000]);
    expect((await s.bank())!.status).toBe(bankStays ? "ready" : "stopped");
    expect((await s.bank())!.owedCents).toBeUndefined();
    expect((await s.preview()).gate.ok).toBe(bankStays);
    expect((await s.runs())[0].run!.words).toMatch(/^Nobody was paid\./);
  });

  it("taken back while it is held: nobody is paid", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    const payFrom = await s.clearAndWait(batchId);
    s.stripe.dispute();
    await s.at(payFrom + MIN);
    await s.finish(batchId);
    expect(paidOut(s)).toEqual([]);
    expect(s.stripe.world.balance).toBe(0);
    expect(await s.ready(s.ana)).toBe(35000);
  });

  it("taken back after they were paid: they keep it, the company owes it, and nothing new can run", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    s.stripe.dispute();
    await later(s.t, 2 * DAY, 6 * HOUR);
    expect(await s.bank()).toMatchObject({ status: "stopped", owedCents: 58000 + FEE + 1500 });
    expect((await s.payments()).map((p) => p.provider!.state)).toEqual(["submitted", "submitted"]);
    expect(s.stripe.world.calls.some((c) => c.path.includes("reversal"))).toBe(false);
    expect((await s.runs())[0].run).toMatchObject({ stage: "needs_attention", words: expect.stringContaining("They keep their pay") });
    // Connecting another bank doesn't wipe out what is owed.
    await s.connectBank();
    await worked(s.t, s.as, s.companyId, s.ana, 10000);
    await approveAll(s.as, s.companyId);
    expect((await s.preview({ who: [s.ana] })).gate).toMatchObject({ ok: false, words: expect.stringContaining("Contact Selestial Support") });
    expect(await refused(s.t.mutation(internal.connectPay.settleOwed, { companyId: s.companyId, cents: 1, evidence: "Wire received on March 20, reference 1234" }))).toContain("isn't the amount");
    await s.t.mutation(internal.connectPay.settleOwed, { companyId: s.companyId, cents: 58000 + FEE + 1500, evidence: "Wire received on March 20, reference 1234" });
    expect((await s.preview({ who: [s.ana] })).gate).toEqual({ ok: true });
  });

  it("tells Selestial's own team what is out of place, until it is put right", async () => {
    const { detectorFor } = await import("./lib/operations/detectors");
    const check = detectorFor("contractor_pay");
    const s = await connectCompany();
    const found = () => s.t.run(async (ctx) => (await Promise.all((await check.scan(ctx, Date.now())).map((r) => check.evaluate(ctx, r, Date.now())))).filter((f) => f !== null).map((f) => [f.kind, f.severity]));
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect(await found()).toEqual([]);
    s.stripe.dispute();
    await later(s.t, 2 * DAY, 6 * HOUR);
    expect(await found()).toEqual([["contractor_pay_owed", "high"]]);
    await s.t.mutation(internal.connectPay.settleOwed, { companyId: s.companyId, cents: 58000 + FEE + 1500, evidence: "Wire received on March 20, reference 1234" });
    expect(await found()).toEqual([]);
  });

  it("tells them when a company's money couldn't be returned, or a charge has no answer", async () => {
    const { detectorFor } = await import("./lib/operations/detectors");
    const check = detectorFor("contractor_pay");
    const s = await connectCompany();
    const found = () => s.t.run(async (ctx) => (await Promise.all((await check.scan(ctx, Date.now())).map((r) => check.evaluate(ctx, r, Date.now())))).filter((f) => f !== null).map((f) => f.kind));
    s.stripe.world.before = ({ method, path }) => { if (method === "POST" && path === "payment_intents") throw new TypeError("fetch failed"); };
    const { batchId } = await s.approve();
    await runDue(s.t);
    await later(s.t, 90 * MIN);
    expect(await found()).toEqual(["contractor_pay_stuck"]);
    s.stripe.world.before = null;
    await later(s.t, 2 * HOUR, 30 * MIN);
    expect(await found()).toEqual([]);
    await s.cancel(batchId);
    s.stripe.world.next.set("refunds", ["refuse"]);
    await s.clearAndWait(batchId);
    await later(s.t, 4 * DAY, 6 * HOUR);
    expect(await found()).toEqual(["contractor_pay_return_failed"]);
    expect((await s.runs())[0].run!.collection!.steps.at(-1)!.words).toContain("Selestial has to send it another way");
  });

  it("taken back halfway: whoever was paid keeps it, and the rest is owed again and never sent", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(batchId);
    let sent = 0;
    s.stripe.world.before = ({ method, path }) => { if (method === "POST" && path === "transfers") sent += 1; else if (sent === 1 && path.startsWith("payment_intents/")) { s.stripe.dispute(); s.stripe.world.before = null; } };
    await s.finish(batchId);
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000]);
    expect(await s.ready(s.ben)).toBe(23000);
    expect((await s.bank())!.owedCents).toBe(35000 + FEE + 1500);
  });
});

describe("the company covers what its own charges cost", () => {
  const due = async (s: ConnectCompany) => (await s.bank())!.feesDueCents ?? 0;
  const bounceOnce = async (s: ConnectCompany) => {
    await s.approve();
    await runDue(s.t);
    s.stripe.refuse("insufficient_funds");
    await later(s.t, 10 * MIN);
  };

  it("a refused charge's cost is on the next run, shown before it is approved, and only once", async () => {
    const s = await connectCompany();
    await bounceOnce(s);
    expect(await due(s)).toBe(400);
    const p = await s.preview();
    expect(p.charge).toMatchObject({ cents: 58000 + FEE + 400, dueCents: 400 });
    expect(p.lines.join(" ")).toContain("charge $595.75 once");
    const { batchId } = await s.approve();
    expect(await due(s)).toBe(0);
    await runDue(s.t);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect(paidOut(s).map((x) => x.cents)).toEqual([35000, 23000]);
    expect(s.stripe.world.refunds.size).toBe(0);
    expect(s.stripe.world.balance).toBe(FEE + 400);
    await worked(s.t, s.as, s.companyId, s.ana, 10000);
    await approveAll(s.as, s.companyId);
    expect((await s.preview({ who: [s.ana] })).charge).toMatchObject({ cents: 10250, feeCents: 200, payoutCents: 50, dueCents: 0 }); // No second $2 for Ana in March.
  });

  it.each<[string, (s: ConnectCompany, id: Parameters<ConnectCompany["run"]>[0]) => Promise<unknown>, number]>([
    ["is canceled before its charge", (s, id) => s.cancel(id), 400],
    ["is stopped before its charge", async (s) => { vi.stubEnv("CONNECT_PAY_SEND", ""); await s.at(AFTER + DAY + MIN); }, 400],
    ["is refused by the bank too", async (s) => { await s.at(AFTER + DAY + MIN); s.stripe.refuse("account_closed"); await later(s.t, 10 * MIN); }, 800],
    ["is refused by Stripe", async (s) => { s.stripe.world.next.set("payment_intents", ["refuse"]); await s.at(AFTER + DAY + MIN); }, 400],
  ])("waits for the one after when the next run %s", async (_, end, left) => {
    const s = await connectCompany();
    await bounceOnce(s);
    const { batchId } = await s.approve({ at: AFTER + DAY });
    expect(await due(s)).toBe(0);
    await end(s, batchId);
    expect(await due(s)).toBe(left);
  });

  it("money taken back before anyone was paid costs the company Stripe's $15 and its charge, not Selestial", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    const payFrom = await s.clearAndWait(batchId);
    s.stripe.dispute();
    await s.at(payFrom + MIN);
    await s.finish(batchId);
    expect(await due(s)).toBe(1500 + 500);
  });

  it("makes contractors' accounts the way Stripe asks when money is charged here and transferred on", async () => {
    const s = await connectCompany();
    for (const c of s.stripe.posts("accounts")) expect(c.body).toMatchObject({ controller: { fees: { payer: "application" }, losses: { payments: "application" }, stripe_dashboard: { type: "express" }, requirement_collection: "stripe" } });
  });
});

describe("Stripe's $2 a month for each contractor", () => {
  const months = (s: ConnectCompany, id: Id<"cleaners">) => s.t.run(async (ctx) => ((await ctx.db.query("connectPayees").collect()).find((p) => p.cleanerId === id)!.months ?? []).map((m) => [m.month, m.paid]));
  const due = async (s: ConnectCompany) => (await s.bank())!.feesDueCents ?? 0;
  const moreWork = async (s: ConnectCompany, ...who: Id<"cleaners">[]) => { for (const id of who) await worked(s.t, s.as, s.companyId, id, 10000); await approveAll(s.as, s.companyId); };
  const wholeRun = async (s: ConnectCompany, input: Parameters<ConnectCompany["approve"]>[0] = {}) => {
    const { batchId } = await s.approve(input);
    await runDue(s.t);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    return batchId;
  };
  const payouts = async (s: ConnectCompany, input: Parameters<ConnectCompany["preview"]>[0] = {}) => (await s.preview(input)).charge!.payoutCents;

  it("is charged once a month for each of them, whichever run they are paid in", async () => {
    const s = await connectCompany();
    await wholeRun(s, { who: [s.ana] });
    expect(await months(s, s.ana)).toEqual([["2027-03", true]]);
    await moreWork(s, s.ana);
    // Ana's March is paid for. Ben's isn't yet.
    expect(await payouts(s, { who: [s.ana, s.ben] })).toBe(Math.ceil(33000 / 400) + 50 + 200);
    // A run that pays in April starts a new month for both.
    expect(await payouts(s, { who: [s.ana, s.ben], at: Date.UTC(2027, 2, 25, 15) })).toBe(Math.ceil(33000 / 400) + 50 + 400);
    expect((await s.setup() as { contractors: { name: string; firstThisMonth: boolean }[] }).contractors.map((c) => [c.name, c.firstThisMonth])).toEqual([["Ana Lopez", false], ["Ben Ortiz", true]]);
  });

  it("moves to the month they were really paid in when the bank is slow, and isn't charged twice for it", async () => {
    const s = await connectCompany();
    // Charged March 22, so expected in March. The bank takes until April.
    const { batchId } = await s.approve({ at: Date.UTC(2027, 2, 22, 15) });
    expect(await months(s, s.ana)).toEqual([["2027-03", false]]);
    await s.at(Date.UTC(2027, 3, 2, 15));
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect(await months(s, s.ana)).toEqual([["2027-04", true]]);
    expect(await due(s)).toBe(0);
    await moreWork(s, s.ana);
    expect(await payouts(s, { who: [s.ana] })).toBe(50);
  });

  it("moves back a month when the bank is quicker than expected", async () => {
    const s = await connectCompany();
    // Charged March 24, so expected to pay on April 1. It clears the same day.
    const { batchId } = await s.approve({ at: Date.UTC(2027, 2, 24, 15) });
    expect(await months(s, s.ana)).toEqual([["2027-04", false]]);
    await s.at(Date.UTC(2027, 2, 24, 15) + MIN);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect(await months(s, s.ana)).toEqual([["2027-03", true]]);
    expect(await due(s)).toBe(0);
  });

  it("is still covered when the run that carried it is refused after another was approved without it", async () => {
    const s = await connectCompany();
    const first = await s.approve();
    await runDue(s.t);
    await moreWork(s, s.ana, s.ben);
    expect(await payouts(s)).toBe(Math.ceil(20000 / 400) + 50);
    const second = await s.approve();
    await runDue(s.t);
    const [one] = [...s.stripe.world.charges.keys()];
    s.stripe.refuse("insufficient_funds", one);
    await later(s.t, 10 * MIN);
    expect((await collection(s, first.batchId)).state).toBe("failed");
    expect(await due(s)).toBe(400);
    s.stripe.clear((await collection(s, second.batchId)).intent);
    await s.clearAndWait(second.batchId);
    await s.finish(second.batchId);
    expect(paidOut(s).map((p) => p.cents)).toEqual([10000, 10000]);
    expect(await due(s)).toBe(400 + 2 * 200);
    // The next run carries that, and March is paid for.
    expect((await s.preview()).charge).toMatchObject({ dueCents: 800, payoutCents: 195 });
  });

  it("is owed again when its run never charged the bank", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve({ at: AFTER + DAY });
    await s.cancel(batchId);
    expect(await payouts(s)).toBe(595);
  });

  it("stays paid for when the company canceled a run it had already been charged for, and even carries over an unused month", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.cancel(batchId);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect(await payouts(s)).toBe(195);
    await s.at(Date.UTC(2027, 3, 5, 15));
    expect(await payouts(s)).toBe(195);
    await wholeRun(s);
    expect(await months(s, s.ana)).toEqual([["2027-04", true]]);
    expect(await due(s)).toBe(0);
  });

  it("a review from before the month was paid for has to be looked at again", async () => {
    const s = await connectCompany();
    const args = s.ask({ who: [s.ben] });
    const p = await s.as.query(api.payRelease.preview, args);
    const { batchId } = await s.approve({ who: [s.ana] });
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query("connectPayees").collect()).find((r) => r.cleanerId === s.ben)!;
      await ctx.db.patch(row._id, { months: [{ month: "2027-03", batchId, paid: true }] });
    });
    expect(await refused(s.as.mutation(api.payRelease.release, { ...args, bindsTo: p.bindsTo, clientKey: "stale-review-key", confirmed: true }))).toMatch(/changed since you reviewed/i);
  });
});

describe("what isn't used goes back to the company", () => {
  it.each<[string, (s: ConnectCompany) => Promise<unknown>]>([
    ["paused", (s) => s.as.mutation(api.payRelease.pause, { companyId: s.companyId, cleanerId: s.ben, earningIds: [], category: "other", reason: "Checking something first", reviewerId: s.ownerId, reviewOn: "2027-03-12" })],
    ["restricted by Stripe", async (s) => s.stripe.finishPayee(await s.accountOf(s.ben), { transfers: "inactive" })],
    ["refused by Stripe", async (s) => { s.stripe.world.next.set("transfers", ["ok", "refuse"]); }],
  ])("a contractor %s after the charge: the other is paid, theirs is owed again, and exactly their share is returned", async (_, change) => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(batchId);
    await change(s);
    await s.finish(batchId);
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000]);
    expect([...s.stripe.world.refunds.values()].map((r) => r.cents)).toEqual([23000]);
    expect(s.stripe.world.balance).toBe(FEE);
    expect((await s.paymentOf(s.ben)).status).toBe("canceled");
    expect((await s.runs())[0].run!.collection!.steps.at(-1)).toMatchObject({ id: "returned", label: "$230.00 back to your bank", done: false });
  });

  it.each<Behavior>(["lost", "never", "error"])("returns it once when the answer is %s", async (behavior) => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.cancel(batchId);
    s.stripe.world.next.set("refunds", [behavior]);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect([...s.stripe.world.refunds.values()].map((r) => r.cents)).toEqual([58000]);
    expect(s.stripe.world.balance).toBe(FEE);
  });

  it("still returns it when everything was switched off for two days just as it was due", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.cancel(batchId);
    const payFrom = await s.clearAndWait(batchId);
    vi.stubEnv("CONNECT_PAY_SEND", "");
    await s.at(payFrom + MIN);
    await later(s.t, 2 * DAY, 3 * HOUR);
    expect(s.stripe.world.refunds.size).toBe(0);
    vi.stubEnv("CONNECT_PAY_SEND", "test");
    await later(s.t, 2 * HOUR, 30 * MIN);
    expect([...s.stripe.world.refunds.values()].map((r) => r.cents)).toEqual([58000]);
    expect(s.stripe.world.balance).toBe(FEE);
  });

  it("canceled before the charge: the bank is never asked", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve({ at: AFTER + DAY });
    await s.cancel(batchId);
    await s.at(AFTER + 2 * DAY);
    expect(s.stripe.posts("payment_intents")).toHaveLength(0);
    expect(await s.ready(s.ana)).toBe(35000);
  });

  it("canceled while the money is on its way: nobody is paid and all of it goes back, after the same wait", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    expect(await s.cancel(batchId)).toMatchObject({ canceled: 2 });
    expect(await s.ready(s.ana)).toBe(35000);
    const payFrom = await s.clearAndWait(batchId);
    await s.at(payFrom - MIN);
    expect(s.stripe.world.refunds.size).toBe(0);
    await s.finish(batchId);
    expect(paidOut(s)).toEqual([]);
    expect([...s.stripe.world.refunds.values()].map((r) => r.cents)).toEqual([58000]);
    // And the jobs can be paid by a new run, once.
    const again = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(again.batchId);
    await s.finish(again.batchId);
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000, 23000]);
    expect(s.stripe.world.balance).toBe(FEE + FEE - 400); // March was already paid for by the first run.
  });
});

describe("the switch stops everything at once", () => {
  it("holds a cleared run where it is, and carries on when it is turned back on", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    const payFrom = await s.clearAndWait(batchId);
    vi.stubEnv("CONNECT_PAY_SEND", "");
    await s.at(payFrom + MIN);
    await later(s.t, DAY, 3 * HOUR);
    expect(paidOut(s)).toEqual([]);
    vi.stubEnv("CONNECT_PAY_SEND", "test");
    await s.finish(batchId);
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000, 23000]);
  });
});

describe("one company's money is never another's", () => {
  it("pays each company's contractors from its own charge only", async () => {
    const a = await connectCompany();
    const b = await connectCompany({ t: a.t, stripe: a.stripe, subject: "owner-b", name: "Beta Cleaning" });
    const [one, two] = [await a.approve(), await b.approve()];
    await runDue(a.t);
    const charges = { a: (await collection(a, one.batchId)).charge!, b: (await collection(b, two.batchId)).charge! };
    expect(charges.a).not.toBe(charges.b);
    // Only Alpha's money ever arrives. Beta's contractors wait, however much sits in the account.
    const payFrom = await a.clearAndWait(one.batchId);
    a.stripe.world.balance += 1_000_000;
    await a.at(payFrom + DAY);
    await a.finish(one.batchId);
    const mine = new Set([await a.accountOf(a.ana), await a.accountOf(a.ben)]);
    expect(paidOut(a)).toHaveLength(2);
    expect(paidOut(a).every((p) => mine.has(p.to) && p.from === charges.a)).toBe(true);
    expect((await collection(b, two.batchId)).state).toBe("processing");
    expect(await refused(b.as.mutation(api.payRelease.cancelScheduled, { companyId: b.companyId, batchId: one.batchId, reason: "" }))).toBeTruthy();
    expect(await refused(b.as.query(api.connectPay.setup, { companyId: a.companyId, asOf: Date.now() }))).toBeTruthy();
  });

  it("every payment ever asked for names the company's own charge", async () => {
    const s = await connectCompany();
    s.stripe.world.next.set("transfers", ["never", "lost", "error"]);
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    const charge = s.stripe.chargeOf().chargeId;
    for (const c of s.stripe.posts("transfers")) expect(c.body).toMatchObject({ source_transaction: charge, transfer_group: batchId });
  });
});

/** The worker that asked is gone: whatever Stripe did, nobody writes it down. */
const dieAt = (s: ConnectCompany, path: string, slowly = 0) => {
  s.stripe.world.before = async (call) => {
    if (slowly && call.method === "GET" && call.path.startsWith("accounts/")) vi.advanceTimersByTime(slowly);
    if (call.method !== "POST" || call.path !== path) return;
    s.stripe.world.before = null;
    await s.t.run(async (ctx) => { for (const b of await ctx.db.query("payReleaseBatches").collect()) if (b.collection) await ctx.db.patch(b._id, { collection: { ...b.collection, token: b.collection.token + 1 } }); });
  };
};

describe("a run is never left standing with the company's money in it", () => {
  it.each(["payment_intents", "transfers", "refunds"])("the worker dies right after asking for %s, slowly", async (path) => {
    const s = await connectCompany();
    if (path !== "payment_intents") { /* reached below */ } else dieAt(s, path, 1500);
    const { batchId } = await s.approve();
    await runDue(s.t);
    await later(s.t, 10 * MIN);
    if (path === "refunds") await s.cancel(batchId);
    await s.clearAndWait(batchId);
    if (path !== "payment_intents") dieAt(s, path, 1500);
    await s.finish(batchId);
    await later(s.t, DAY, 6 * HOUR);
    const [out, back] = [paidOut(s).reduce((n, p) => n + p.cents, 0), [...s.stripe.world.refunds.values()].reduce((n, r) => n + r.cents, 0)];
    expect([s.stripe.world.charges.size, out, back]).toEqual(path === "refunds" ? [1, 0, 58000] : [1, 58000, 0]);
  });

  it("every step waiting to run is lost: it is taken up again within minutes", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    const payFrom = await s.clearAndWait(batchId);
    await s.loseSteps();
    await s.at(payFrom + 10 * MIN);
    expect(paidOut(s)).toEqual([]);
    for (let i = 0; i < 4; i += 1) { await s.sweep(); await later(s.t, 10 * MIN); }
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000, 23000]);
    // And a finished run isn't taken up for ever.
    await later(s.t, 80 * DAY, DAY);
    expect(await s.t.mutation(internal.connectPay.sweep, {})).toBe(0);
  });

  it("a contractor's payout account that no longer exists holds up nobody else", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(batchId);
    s.stripe.world.accounts.delete(await s.accountOf(s.ana));
    await s.finish(batchId);
    expect(paidOut(s).map((p) => p.cents)).toEqual([23000]);
    expect([...s.stripe.world.refunds.values()].map((r) => r.cents)).toEqual([35000]);
    expect(await s.ready(s.ana)).toBe(35000);
  });

  it("tells staff when a cleared run still hasn't moved two days after contractors were due", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    const payFrom = await s.clearAndWait(batchId);
    vi.stubEnv("CONNECT_PAY_SEND", "");
    await s.at(payFrom + DAY);
    expect(await s.incidents()).toEqual([]);
    await later(s.t, 2 * DAY, 6 * HOUR);
    expect(await s.incidents()).toEqual(["contractor_pay_stuck"]);
    vi.stubEnv("CONNECT_PAY_SEND", "test");
    await s.finish(batchId);
    expect(await s.incidents()).toEqual([]);
  });
});

describe("a run is only followed up in the Stripe account it was charged in", () => {
  /** Another real account, with the key to it. Asked about this company's run, it truthfully knows nothing. */
  const elsewhere = () => {
    const other = fakeStripeConnect();
    return { other, swap: () => { vi.stubEnv("CONNECT_PAY_KEY", PAY_KEY.replace("51ContractorPay00", "51SomebodyElses00")); vi.stubGlobal("fetch", other.request); } };
  };
  const back = (s: ConnectCompany) => { vi.stubEnv("CONNECT_PAY_KEY", PAY_KEY); vi.stubGlobal("fetch", s.stripe.request); };

  it.each([["another account's", (swap: () => void) => swap()], ["one that can't be read", (swap: () => void) => { swap(); vi.stubEnv("CONNECT_PAY_KEY", "sk_test_an_older_key"); }]] as const)("the key becomes %s while the charge has no answer: it is never taken for a charge that wasn't made", async (_, change) => {
    const s = await connectCompany();
    s.stripe.world.next.set("payment_intents", ["lost"]);
    const { other, swap } = elsewhere();
    s.stripe.world.before = ({ method, path }) => { if (method === "GET" && path === "payment_intents") throw new TypeError("fetch failed"); };
    const { batchId } = await s.approve();
    await runDue(s.t);
    expect((await collection(s, batchId)).state).toBe("asked");
    expect(s.stripe.world.charges.size).toBe(1);
    change(swap);
    await later(s.t, 2 * DAY, HOUR);
    expect((await collection(s, batchId)).state).toBe("asked");
    expect(other.world.calls).toEqual([]);
    expect(await s.ready(s.ana), "still set aside: the bank was charged").toBe(0);
    expect(await s.incidents()).toContain("contractor_pay_stuck");
    // The right key again: the charge is found, and everything carries on.
    s.stripe.world.before = null;
    back(s);
    await later(s.t, 2 * HOUR, 30 * MIN);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect(s.stripe.world.charges.size).toBe(1);
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000, 23000]);
  });

  it("the key changes in the middle of a question: the other account's answer is thrown away", async () => {
    const s = await connectCompany();
    const { other, swap } = elsewhere();
    s.stripe.world.next.set("payment_intents", ["lost"]);
    let hidden = true;
    s.stripe.world.before = ({ method, path }) => { if (hidden && method === "GET" && path === "payment_intents") throw new TypeError("fetch failed"); };
    const { batchId } = await s.approve();
    await runDue(s.t);
    hidden = false;
    // The next request is made after the run was taken with the right key, and lands in the other account.
    other.world.next.set("payment_intents", ["refuse", "refuse"]);
    vi.stubGlobal("fetch", (...args: Parameters<typeof fetch>) => { swap(); return other.request(...args); });
    await later(s.t, 10 * MIN, MIN);
    expect(other.world.calls.length).toBeGreaterThan(0);
    expect((await collection(s, batchId)).state).toBe("asked");
    expect(await s.ready(s.ana)).toBe(0);
    back(s);
    await later(s.t, 2 * HOUR, 30 * MIN);
    expect((await collection(s, batchId)).state).toBe("processing");
    expect(s.stripe.world.charges.size).toBe(1);
  });

  it.each(["ready", "processing", "held", "paying", "returning", "done"] as const)("while it is %s, nothing is asked of the other account", async (state) => {
    const s = await connectCompany();
    const { other, swap } = elsewhere();
    const { batchId } = await s.approve(state === "ready" ? { at: AFTER + HOUR } : {});
    await runDue(s.t);
    if (state === "returning") await s.cancel(batchId);
    if (["held", "paying", "returning", "done"].includes(state)) {
      const payFrom = await s.clearAndWait(batchId);
      if (state !== "held") {
        // Stopped just before it moves on, so the change of key is met in exactly this state.
        if (state !== "done") vi.stubEnv("CONNECT_PAY_SEND", "");
        await s.at(payFrom + MIN);
        if (state === "done") await s.finish(batchId);
      }
    }
    expect((await collection(s, batchId)).state).toBe(state);
    swap();
    vi.stubEnv("CONNECT_PAY_SEND", "test");
    const asked = s.stripe.world.calls.length;
    await later(s.t, 2 * DAY, 3 * HOUR);
    expect([other.world.calls.length, s.stripe.world.calls.length - asked]).toEqual([0, 0]);
    if (state === "ready") return expect((await s.runs())[0].run).toMatchObject({ stage: "failed", words: expect.stringContaining("setup changed after you approved") });
    expect((await collection(s, batchId)).state).toBe(state);
    back(s);
    await later(s.t, 2 * HOUR, 30 * MIN);
    if (state === "processing") await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect(paidOut(s).map((p) => p.cents)).toEqual(state === "returning" ? [] : [35000, 23000]);
  });
});

describe("what the Owner takes back stays taken back", () => {
  it("a run canceled while its charge had no answer never charges the bank afterwards", async () => {
    const s = await connectCompany();
    s.stripe.world.next.set("payment_intents", ["never"]);
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.cancel(batchId);
    await s.as.mutation(api.connectPay.removeBank, { companyId: s.companyId });
    await later(s.t, 25 * HOUR, HOUR);
    expect(s.stripe.world.charges.size).toBe(0);
    expect((await collection(s, batchId)).state).toBe("failed");
    // Paid by a new run from a new bank, once.
    await s.connectBank();
    const again = await s.approve();
    await runDue(s.t);
    expect(s.stripe.world.charges.size).toBe(1);
    expect((await collection(s, again.batchId)).state).toBe("processing");
  });

  it("if that charge had really gone through, it is found and all of it goes back", async () => {
    const s = await connectCompany();
    s.stripe.world.next.set("payment_intents", ["lost"]);
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.cancel(batchId);
    await later(s.t, 10 * MIN);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect([s.stripe.world.charges.size, paidOut(s).length, s.stripe.world.balance]).toEqual([1, 0, FEE]);
  });
});

describe("whose money it is stays right when several things go wrong", () => {
  const benRefused = async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(batchId);
    s.stripe.world.next.set("transfers", ["ok", "refuse"]);
    return { s, batchId };
  };

  it("the bank takes it back just before a refund is asked for: the debt is recorded, and nobody is told to return money", async () => {
    const { s, batchId } = await benRefused();
    s.stripe.world.before = ({ method, path }) => { if (method === "GET" && path.startsWith("payment_intents/") && s.stripe.posts("transfers").length === 2) { s.stripe.dispute(); s.stripe.world.before = null; } };
    await s.finish(batchId);
    expect(s.stripe.posts("refunds")).toHaveLength(0);
    expect(s.stripe.world.balance).toBe(-35000);
    expect((await s.bank())!.owedCents).toBe(35000 + FEE + 1500);
    expect(await s.incidents()).toEqual(["contractor_pay_owed"]);
  });

  it("the bank takes it back after Stripe refused the refund: the same", async () => {
    const { s, batchId } = await benRefused();
    s.stripe.world.next.set("refunds", ["refuse"]);
    for (let i = 0; i < 20 && (await collection(s, batchId)).returned?.state !== "failed"; i += 1) await s.at((await collection(s, batchId)).nextAt + 1000);
    expect(await s.incidents()).toEqual(["contractor_pay_return_failed"]);
    s.stripe.dispute();
    await later(s.t, 2 * DAY, 6 * HOUR);
    expect((await s.bank())!.owedCents).toBe(35000 + FEE + 1500);
    expect(await s.incidents()).toEqual(["contractor_pay_owed"]);
  });

  it("the bank takes it back after a refund was made: the company owes both", async () => {
    const { s, batchId } = await benRefused();
    await s.finish(batchId);
    expect([...s.stripe.world.refunds.values()].map((r) => r.cents)).toEqual([23000]);
    s.stripe.world.refunds.forEach((r) => { r.status = "succeeded"; });
    await later(s.t, 2 * DAY, 6 * HOUR);
    s.stripe.dispute();
    await later(s.t, 2 * DAY, 6 * HOUR);
    expect(s.stripe.world.balance).toBe(-58000);
    expect((await s.bank())!.owedCents).toBe(58000 + FEE + 1500);
  });

  it("pay somebody reversed at Stripe goes back to the company, once", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    const [, ben] = s.stripe.world.transfers.values();
    ben.amount_reversed = ben.cents;
    s.stripe.world.balance += ben.cents;
    await later(s.t, 3 * DAY, 6 * HOUR);
    expect([...s.stripe.world.refunds.values()].map((r) => r.cents)).toEqual([23000]);
    expect(s.stripe.world.balance).toBe(FEE);
    expect(await s.ready(s.ben)).toBe(23000);
  });

  it("money returned by hand closes it, with evidence and for the exact amount only", async () => {
    const { s, batchId } = await benRefused();
    s.stripe.world.next.set("refunds", ["refuse"]);
    for (let i = 0; i < 12; i += 1) await s.at((await collection(s, batchId)).nextAt + 1000);
    expect(await refused(s.t.mutation(internal.connectPay.settleReturn, { batchId, cents: 1, evidence: "Wire sent on March 20, reference 1234" }))).toBeTruthy();
    await s.t.mutation(internal.connectPay.settleReturn, { batchId, cents: 23000, evidence: "Wire sent on March 20, reference 1234" });
    expect(await s.incidents()).toEqual([]);
    await later(s.t, 3 * DAY, 6 * HOUR);
    expect(s.stripe.world.refunds.size).toBe(0);
  });

  it("a refund that never arrived is asked for afresh after a day, and still made once", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.cancel(batchId);
    s.stripe.world.next.set("refunds", ["never"]);
    const payFrom = await s.clearAndWait(batchId);
    await s.at(payFrom + MIN);
    vi.stubEnv("CONNECT_PAY_SEND", "");
    await later(s.t, 2 * DAY, 3 * HOUR);
    vi.stubEnv("CONNECT_PAY_SEND", "test");
    await later(s.t, 3 * HOUR, 30 * MIN);
    expect([...s.stripe.world.refunds.values()].map((r) => r.cents)).toEqual([58000]);
  });

  it("a company can't be deleted with a run in progress or money owed, and what it owes outlives its setup", async () => {
    const { preconditions } = await import("./companyDeletion");
    const s = await connectCompany();
    const state = () => s.t.run(async (ctx) => (await preconditions(ctx, (await ctx.db.get(s.companyId))!, [{ key: "payments", reason: "x", at: 0 } as never])).find((p) => p.key === "contractor_pay")!);
    expect((await state()).state).toBe("ok");
    const { batchId } = await s.approve();
    await runDue(s.t);
    expect(await state()).toMatchObject({ state: "blocking", waivable: false });
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect((await state()).state).toBe("ok");
    await s.t.run(async (ctx) => ctx.db.delete((await ctx.db.query("connectBanks").first())!._id));
    s.stripe.dispute();
    await later(s.t, 2 * DAY, 6 * HOUR);
    expect((await s.bank())!.owedCents).toBe(58000 + FEE + 1500);
    expect(await s.incidents()).toEqual(["contractor_pay_owed"]);
    expect((await state()).state).toBe("blocking");
  });

  it("test money is refused on the backend that holds real pay records", async () => {
    const { connectPlatform } = await import("./lib/finance/stripeConnectPay");
    vi.stubEnv("CONNECT_PAY_KEY", PAY_KEY);
    vi.stubEnv("CONVEX_CLOUD_URL", "https://stoic-gazelle-731.convex.cloud");
    expect(connectPlatform()).toEqual({ ok: false, problem: "wrong_deployment" });
  });
});

describe("the biggest run a company can approve", () => {
  /** Ten contractors with 148 approved jobs each: just under the 1,500 one look at the records holds. Convex's own limits apply. */
  const crowd = async () => {
    vi.stubEnv("CONNECT_PAY_MAX_RUN_CENTS", "1000000000");
    const s = await connectCompany();
    const everyone = [s.ana, s.ben];
    for (let i = 0; i < 8; i += 1) {
      const id = await dispatchCleaner(s.as, s.companyId, `Cleaner ${i}`);
      await directDeposit(s.t, s.companyId, id, s.ownerId);
      await s.enroll(id);
      everyone.push(id);
    }
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...e } = (await ctx.db.query("earnings").collect()).find((row) => row.cleanerId === s.ana)!;
      void [_id, _creationTime];
      for (const cleanerId of everyone) for (let i = cleanerId === s.ana || cleanerId === s.ben ? 1 : 0; i < 148; i += 1) await ctx.db.insert("earnings", { ...e, cleanerId });
    });
    return { s, everyone };
  };
  const tally = (s: ConnectCompany) => s.t.run(async (ctx) => {
    const count: Record<string, number> = {};
    for (const e of await ctx.db.query("earnings").collect()) count[e.status] = (count[e.status] ?? 0) + 1;
    return count;
  });
  const TOTAL = 1479 * 35000 + 23000;
  /** $6.00, 0.25% of it all, and $2.25 each for ten people. */
  const FEES = 600 + TOTAL / 400 + 10 * 225;

  it("charges once and pays all ten", { timeout: 120_000 }, async () => {
    const { s, everyone } = await crowd();
    const { batchId } = await s.approve({ who: everyone });
    expect(await tally(s)).toEqual({ payment_started: 1480 });
    await runDue(s.t);
    expect(s.stripe.posts("payment_intents").map((p) => p.body.amount)).toEqual([String(TOTAL + FEES)]);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    expect(paidOut(s)).toHaveLength(10);
    expect(paidOut(s).reduce((sum, p) => sum + p.cents, 0)).toBe(TOTAL);
    expect(s.stripe.world.balance).toBe(FEES);
  });

  it("taken back while it is held: every job is owed again", { timeout: 120_000 }, async () => {
    const { s, everyone } = await crowd();
    const { batchId } = await s.approve({ who: everyone });
    await runDue(s.t);
    const payFrom = await s.clearAndWait(batchId);
    s.stripe.dispute();
    await s.at(payFrom + MIN);
    await s.finish(batchId);
    expect(paidOut(s)).toEqual([]);
    expect(await tally(s)).toEqual({ approved: 1480 });
  });

  it("canceled before the charge: every job is owed again and the bank is never asked", { timeout: 120_000 }, async () => {
    const { s, everyone } = await crowd();
    const { batchId } = await s.approve({ who: everyone, at: Date.now() + DAY });
    await s.cancel(batchId);
    await later(s.t, 2 * DAY, 6 * HOUR);
    expect(s.stripe.posts("payment_intents")).toEqual([]);
    expect(await tally(s)).toEqual({ approved: 1480 });
  });

  it("refuses more jobs than one transfer or one run can cover, in words", { timeout: 120_000 }, async () => {
    const { s, everyone } = await crowd();
    const more = (cleanerId: Id<"cleaners">, n: number) => s.t.run(async (ctx) => {
      const { _id, _creationTime, ...e } = (await ctx.db.query("earnings").collect()).find((row) => row.cleanerId === cleanerId)!;
      void [_id, _creationTime];
      for (let i = 0; i < n; i += 1) await ctx.db.insert("earnings", e);
    });
    await more(s.ana, 3);
    expect(await refused(s.approve({ who: everyone }))).toMatch(/Ana Lopez has more than 150 jobs/);
    await more(s.ben, 17);
    expect(await refused(s.approve({ who: everyone.slice(2) }))).toMatch(/too many approved jobs to check in one run/);
  });
});

describe("who may do it, and what is kept", () => {
  it("only the Owner, signed in as themselves", async () => {
    const s = await connectCompany();
    const p = await s.preview();
    const acting = s.t.withIdentity({ subject: "owner-a", issuer: "https://clerk.test", email: "owner-a@example.test", emailVerified: true, act: { sub: "staff" } } as never);
    expect(await refused(acting.mutation(api.payRelease.release, { ...s.ask(), bindsTo: p.bindsTo, clientKey: "acting-as-owner", confirmed: true }))).toBeTruthy();
    expect(await refused(acting.mutation(api.connectPay.openBank, { companyId: s.companyId }))).toBeTruthy();
    expect(await refused(s.t.withIdentity({ subject: "nobody" }).query(api.connectPay.setup, { companyId: s.companyId, asOf: Date.now() }))).toBeTruthy();
    await s.t.run((ctx) => ctx.db.patch(s.ownerId, { role: "manager" }));
    expect(await refused(s.as.mutation(api.connectPay.openBank, { companyId: s.companyId }))).toBeTruthy();
    expect(s.stripe.world.charges.size).toBe(0);
  });

  it("keeps no key, bank number or words of Stripe's anywhere a person or a log could read", async () => {
    const s = await connectCompany();
    s.stripe.world.next.set("payment_intents", ["refuse"]);
    await s.approve();
    await runDue(s.t);
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    const seen = JSON.stringify([await s.runs(), await s.setup(), await s.preview(), await s.t.run(async (ctx) => [await ctx.db.query("events").collect(), await ctx.db.query("memberNotices").collect()])]);
    for (const secret of [PAY_KEY, "sk_test", "routing", "110000000", "Stripe's own words", s.stripe.chargeOf().id, s.stripe.chargeOf().chargeId, await s.accountOf(s.ana), (await s.bank())!.bank!.id, (await s.bank())!.bank!.mandate, (await s.bank())!.customer!]) expect(seen).not.toContain(secret);
  });

  it("notices a payment somebody reversed at Stripe, and says it is owed again", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.clearAndWait(batchId);
    await s.finish(batchId);
    const [, ben] = s.stripe.world.transfers.values();
    ben.amount_reversed = ben.cents;
    await later(s.t, 2 * DAY, 6 * HOUR);
    expect((await s.paymentOf(s.ben)).provider!.state).toBe("returned");
    expect((await s.paymentOf(s.ana)).provider!.state).toBe("submitted");
    expect((await s.notices()).some((n) => n.dedupeKey.includes("reversed"))).toBe(true);
  });
});
