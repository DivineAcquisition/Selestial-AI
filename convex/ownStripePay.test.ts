import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AFTER, approveAll, DAY, HOUR, later, MIN, runDue, worked } from "../tests/achHarness";
import { connectCompany, paidOut, PAY_KEY } from "../tests/connectPayHarness";
import { loseJob, person, sweepAfter } from "../tests/harness";
import { OWN_ACCOUNT, OWN_KEY, ownCompany, type OwnCompany } from "../tests/ownStripeHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => { vi.useFakeTimers({ now: AFTER, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] }); vi.stubEnv("CONNECT_PAY_COMPANIES", ""); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const refused = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (e: { data?: { message?: string }; message?: string }) => e.data?.message ?? e.message ?? "refused");
const state = async (s: OwnCompany, id: Id<"payReleaseBatches">) => (await s.run(id)).collection!.state;
const owed = async (s: OwnCompany) => [await s.ready(s.ana), await s.ready(s.ben)];
const everything = (s: OwnCompany) => s.t.run(async (ctx) => JSON.stringify([
  ...(await Promise.all((["companyStripes", "connectPayees", "payReleaseBatches", "teamPayments", "events", "memberNotices"] as const).map((table) => ctx.db.query(table).collect()))),
  await ctx.db.system.query("_scheduled_functions").collect(),
]));

describe("a run from the company's own Stripe balance, start to finish", () => {
  it("charges nobody, holds nothing, and pays each contractor once from the company's own account with its own key", async () => {
    const s = await ownCompany();
    const p = await s.preview();
    expect(p).toMatchObject({ gate: { ok: true }, charge: null, totalCents: 58000, feesCents: 0, own: { availableCents: 100_000, shortCents: 0 }, testMode: true });
    expect(p.lines.join(" ")).toContain("I authorize $580.00 to be paid to these contractors from Alpha Cleaning's own Stripe balance on Mar 9.");
    expect(p.recipients.map((r) => [r.name, r.method, r.amountCents])).toEqual([["Ana Lopez", "Bank ending 1111", 35000], ["Ben Ortiz", "Bank ending 2222", 23000]]);

    const { batchId } = await s.approve();
    await runDue(s.t);
    expect(paidOut(s)).toEqual([{ to: (await s.payee(s.ana))!.account, cents: 35000, from: null }, { to: (await s.payee(s.ben))!.account, cents: 23000, from: null }]);
    expect(s.stripe.world.balance).toBe(42_000);
    for (const path of ["payment_intents", "refunds", "customers", "checkout/sessions"]) expect(s.stripe.posts(path)).toEqual([]);
    expect(new Set(s.stripe.world.calls.map((c) => c.auth))).toEqual(new Set([`Bearer ${OWN_KEY}`]));
    expect(s.stripe.posts("transfers").map((c) => c.key)).toEqual((await s.payments()).map((x) => x.provider!.operationKey));

    const [b] = await s.runs();
    expect(b.run).toMatchObject({ stage: "sent", canCancel: false, collection: { own: true, cents: 58000, feeCents: 0, bank: "your Stripe balance", steps: [{ id: "paid", done: true }] } });
    expect(b.recipients.map((r) => r.transfer!.stage)).toEqual(["sent", "sent"]);
    expect(await state(s, batchId)).toBe("done");
    expect(await s.incidents()).toEqual([]);
    // Sent is not received: only the Owner's own word closes it.
    await s.as.mutation(api.teamPay.confirmPaid, { companyId: s.companyId, paymentId: b.recipients[0].paymentId, paidOn: "2027-03-09", confirmedPaid: true } as never);
    expect((await s.runs())[0].recipients[0].transfer!.stage).toBe("receipt_confirmed");
  });

  it("waits for the day the Owner picked, and can be canceled until then", async () => {
    const s = await ownCompany();
    const at = Date.now() + DAY;
    const { batchId } = await s.approve({ at });
    await s.at(at - MIN);
    expect(paidOut(s)).toEqual([]);
    expect((await s.runs())[0].run!.words).toMatch(/^Sends from your Stripe balance /);
    await s.cancel(batchId);
    await s.at(at + HOUR);
    expect([paidOut(s), await owed(s)]).toEqual([[], [35000, 23000]]);
    expect((await s.runs())[0].run!.words).toBe("Canceled. Nothing was sent.");
  });
});

describe("the key", () => {
  it("is sealed, never comes back out, and is in no record, event, notice or scheduled step", async () => {
    const s = await ownCompany();
    await s.approve();
    await runDue(s.t);
    const stored = await everything(s);
    const shown = JSON.stringify([await s.setup(), await s.preview(), await s.runs(), await s.view()]);
    for (const text of [stored, shown]) for (const part of [OWN_KEY, "k".repeat(40), `rk_test_5${OWN_ACCOUNT}`]) expect(text).not.toContain(part);
    expect(shown).not.toContain((await s.row())!.sealedKey);
    expect((await s.setup()).own).toMatchObject({ connected: true, hint: "Zz9Q", availableCents: 100_000 });
  });

  it("is checked again when its first check died, and the page doesn't wait on it for good", async () => {
    const s = await ownCompany();
    const again = async () => { await s.as.mutation(api.ownStripe.saveKey, { companyId: s.companyId, key: OWN_KEY }); await loseJob(s.t, "ownStripe:check"); };
    await again();
    expect(await s.row()).toMatchObject({ status: "checking" });
    await sweepAfter(s.t, 25 * MIN);
    expect(await s.row()).toMatchObject({ status: "ready", availableCents: 100_000 });
    await again();
    await sweepAfter(s.t, 3 * HOUR);
    expect(await s.row()).toMatchObject({ status: "stopped", problem: "own_unreachable" });
  });

  it("opens nothing for another company or another account", async () => {
    const { openKey } = await import("./lib/finance/ownStripe");
    const s = await ownCompany();
    const row = (await s.row())!;
    expect(await openKey(row)).toBe(OWN_KEY);
    expect(await openKey({ ...row, account: "SomebodyElse0001" })).toBeNull();
    expect(await openKey({ ...row, companyId: "another" as Id<"companies"> })).toBeNull();
  });

  it("is refused when it isn't a restricted key of the company's own account, and nothing is kept", async () => {
    const s = await ownCompany({ key: null });
    const tail = "k".repeat(44);
    vi.stubEnv("STRIPE_SECRET_KEY", `sk_test_5SelestialBilling${tail}`.replace("SelestialBilling", "SelestialBill001"));
    await s.t.run(async (ctx) => { await ctx.db.insert("stripeAccounts", { companyId: s.companyId, accountId: "acct_OpenedBySelest01", livemode: false, status: "active", chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: 0, createAttempt: 1, connectedBy: s.ownerId, createdAt: Date.now(), updatedAt: Date.now() } as never); });
    for (const [key, words] of [
      [`sk_test_5${OWN_ACCOUNT}${tail}`, "secret key"], [`pk_test_5${OWN_ACCOUNT}${tail}`, "publishable key"], ["rk_test_short", "whole restricted key"], ["hello", "whole restricted key"],
      [`rk_live_5${OWN_ACCOUNT}${tail}`, "only a test key"], [`rk_test_5SelestialBill001${tail}`, "isn't from your company's"], [`rk_test_5OpenedBySelest01${tail}`, "Selestial opened for your customers"],
    ]) expect(await refused(s.connect(key)), key).toContain(words);
    expect([await s.row(), s.stripe.world.calls]).toEqual([null, []]);
  });

  it("is refused for an account another company already uses, and from anyone but the Owner themselves", async () => {
    const s = await ownCompany();
    const other = await connectCompany({ t: s.t, subject: "owner-b", name: "Bravo Cleaning", stripe: s.stripe, bank: false, payees: false });
    vi.stubEnv("COMPANY_STRIPE_PAY", "all");
    expect(await refused(other.as.mutation(api.ownStripe.saveKey, { companyId: other.companyId, key: OWN_KEY }))).toContain("already used by another company");
    expect(await refused(other.as.mutation(api.ownStripe.saveKey, { companyId: s.companyId, key: OWN_KEY }))).toBeTruthy();
    const pretending = s.t.withIdentity({ ...person("owner-a"), act: { sub: "staff-1" } } as never);
    expect(await refused(pretending.mutation(api.ownStripe.saveKey, { companyId: s.companyId, key: OWN_KEY }))).toContain("signed in as themselves");
    expect(await refused(pretending.mutation(api.ownStripe.removeKey, { companyId: s.companyId }))).toContain("signed in as themselves");
  });

  it("isn't taken where this isn't open, or where it couldn't be sealed", async () => {
    const s = await ownCompany({ key: null });
    vi.stubEnv("MAILBOX_TOKEN_KEY", "");
    expect(await refused(s.connect())).toContain("nothing was saved");
    vi.stubEnv("COMPANY_STRIPE_PAY", "");
    expect(await refused(s.connect())).toContain("isn't open");
    expect((await s.t.withIdentity(person("owner-a")).query(api.connectPay.setup, { companyId: s.companyId, asOf: Date.now() })).open).toBe(false);
    expect(await s.row()).toBeNull();
  });

  it.each([
    ["Connect is off", { on: "POST accounts", status: 400, message: "You can only create new accounts if you've signed up for Connect, which you can do at https://dashboard.stripe.com/connect." }, "Connect isn't turned on"],
    ["the platform profile isn't finished", { on: "POST accounts", status: 400, message: "Please review the responsibilities of managing losses for connected accounts at https://dashboard.stripe.com/settings/connect/platform-profile." }, "finish your Connect setup"],
    ["the key can't write", { on: "POST accounts", status: 403, message: "The provided key does not have the required permissions for this endpoint" }, "can't do everything"],
    ["the key can't read the balance", { on: "GET balance", status: 403, message: "The provided key does not have the required permissions for this endpoint" }, "can't do everything"],
    ["the key was rolled", { on: "*", status: 401, message: "Expired API Key provided" }, "doesn't accept your key"],
    ["Stripe is having a bad moment", { on: "*", status: 500, message: "" }, "couldn't be reached"],
  ])("says exactly what to do in Stripe when %s, and works once it's done", async (_, unready, words) => {
    const s = await ownCompany({ key: null });
    s.stripe.world.unready = unready;
    await s.connect();
    const { bank } = await s.setup();
    expect(bank).toMatchObject({ ok: false, words: expect.stringContaining(words), next: expect.any(String) });
    expect((await s.preview()).gate).toMatchObject({ ok: false, words: expect.stringContaining(words) });
    expect(JSON.stringify(await s.setup())).not.toContain("dashboard.stripe.com/settings/connect/platform-profile");
    s.stripe.world.unready = null;
    await s.check();
    expect((await s.setup()).bank).toMatchObject({ ok: true, last4: "Zz9Q" });
  });

  it("proves itself by making the first contractor's empty payout account once, and says they haven't started", async () => {
    const s = await ownCompany({ payees: false });
    expect(s.stripe.posts("accounts")).toHaveLength(1);
    expect((await s.setup()).contractors.map((c) => [c.name, c.ready, c.words])).toEqual([["Ana Lopez", false, "Hasn't set up their payout account."], ["Ben Ortiz", false, "Hasn't set up their payout account."]]);
    await s.check(); await s.check();
    expect(s.stripe.posts("accounts")).toHaveLength(1);
  });
});

describe("only money that is there", () => {
  it("won't approve a run now that the balance doesn't cover, but takes a later day", async () => {
    const s = await ownCompany({ balance: 57_999 });
    expect(await s.preview()).toMatchObject({ gate: { ok: false, words: expect.stringContaining("$0.01 short") }, own: { shortCents: 1 } });
    expect(await refused(s.approve())).toContain("$0.01 short");
    const at = Date.now() + DAY;
    await s.approve({ at });
    s.stripe.world.balance = 58_000;
    await s.at(at + 1);
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000, 23000]);
  });

  it("pays nobody when the balance is short once the time comes, says by how much, and everyone is owed again", async () => {
    const s = await ownCompany();
    const at = Date.now() + DAY;
    await s.approve({ at });
    s.stripe.world.balance = 50_000;
    await s.at(at + 1);
    expect([paidOut(s), await owed(s)]).toEqual([[], [35000, 23000]]);
    expect((await s.runs())[0].run).toMatchObject({ stage: "failed", shortfallCents: 8000, words: expect.stringContaining("didn't cover the whole run") });
    expect((await s.notices()).map((n) => n.headline)).toEqual(["A pay run didn't send"]);
  });

  it("stops at whoever the balance ran out before, if it was spent meanwhile, and they stay owed", async () => {
    const s = await ownCompany();
    s.stripe.world.before = ({ method, path }) => { if (method === "POST" && path === "transfers" && s.stripe.world.transfers.size === 1) s.stripe.world.balance = 100; };
    await s.approve();
    await runDue(s.t);
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000]);
    const [b] = await s.runs();
    expect(b.run!.stage).toBe("partial");
    expect(b.recipients[1].transfer!).toMatchObject({ stage: "failed", words: expect.stringContaining("Your Stripe balance ran out") });
    expect(await owed(s)).toEqual([0, 23000]);
  });

  it("runs two approved together one after the other, never on the same money", async () => {
    const s = await ownCompany({ balance: 40_000 });
    const at = Date.now() + DAY;
    await s.approve({ who: [s.ana], at });
    await s.approve({ who: [s.ben], at });
    await s.at(at + 1);
    await later(s.t, 10 * MIN, MIN);
    expect(paidOut(s)).toHaveLength(1);
    const stopped = (await s.runs()).find((b) => b.run!.stage === "failed")!;
    expect(stopped.run!.words).toContain("didn't cover the whole run");
    expect(s.stripe.world.balance).toBe(40_000 - paidOut(s)[0].cents);
  });

  it("pays nobody on a guess when Stripe won't say what is there, and goes once it does", async () => {
    const s = await ownCompany();
    s.stripe.world.unready = { on: "GET balance", status: 500, message: "" };
    await s.approve();
    await runDue(s.t);
    expect(paidOut(s)).toEqual([]);
    s.stripe.world.unready = null;
    await later(s.t, 5 * MIN, MIN);
    expect(paidOut(s)).toHaveLength(2);
  });
});

describe("when something goes wrong on the way", () => {
  it.each(["lost", "error", "never"] as const)("pays once when Stripe's answer is %s", async (what) => {
    const s = await ownCompany();
    s.stripe.world.next.set("transfers", [what]);
    const { batchId } = await s.approve();
    await runDue(s.t);
    expect((await s.runs())[0].recipients[0].transfer!.stage).toBe("unknown");
    await s.finish(batchId);
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000, 23000]);
    expect(s.stripe.world.balance).toBe(42_000);
  });

  it("stops asking for anything while sending is off, and carries on after", async () => {
    const s = await ownCompany();
    s.stripe.world.before = ({ method, path }) => { if (method === "POST" && path === "transfers") vi.stubEnv("COMPANY_STRIPE_PAY_SEND", ""); };
    const { batchId } = await s.approve();
    await runDue(s.t);
    await later(s.t, 5 * HOUR, HOUR);
    expect(paidOut(s)).toHaveLength(1);
    s.stripe.world.before = null;
    vi.stubEnv("COMPANY_STRIPE_PAY_SEND", "test");
    await s.finish(batchId);
    expect(paidOut(s)).toHaveLength(2);
  });

  it("can't be disconnected or moved to another account while contractors are being paid, but takes a new key of the same one", async () => {
    const s = await ownCompany();
    s.stripe.world.next.set("transfers", ["never"]);
    const { batchId } = await s.approve();
    await runDue(s.t);
    expect(await state(s, batchId)).toBe("paying");
    expect(await refused(s.as.mutation(api.ownStripe.removeKey, { companyId: s.companyId }))).toContain("being paid from it right now");
    expect(await refused(s.connect(OWN_KEY.replace(OWN_ACCOUNT, "AnotherAccount01")))).toContain("isn't finished");
    const fresh = OWN_KEY.replace("Zz9Q", "Nw7K");
    await s.connect(fresh);
    await s.finish(batchId);
    expect(paidOut(s)).toHaveLength(2);
    expect(s.stripe.world.calls.at(-1)!.auth).toBe(`Bearer ${fresh}`);
  });

  it("stops a scheduled run whose account was disconnected, and never asks Selestial's account instead", async () => {
    const s = await ownCompany();
    const at = Date.now() + DAY;
    await s.approve({ at });
    vi.stubEnv("CONNECT_PAY_KEY", PAY_KEY); vi.stubEnv("CONNECT_PAY_SEND", "test"); vi.stubEnv("CONNECT_PAY_COMPANIES", s.companyId);
    await s.as.mutation(api.ownStripe.removeKey, { companyId: s.companyId });
    const before = s.stripe.world.calls.length;
    await s.at(at + 1);
    await s.t.action(internal.connectPay.payeePage, { companyId: s.companyId, cleanerId: s.ana });
    await s.t.action(internal.connectPay.readPayees, { companyId: s.companyId });
    expect(s.stripe.world.calls.slice(before)).toEqual([]);
    expect(await owed(s)).toEqual([35000, 23000]);
    expect((await s.runs())[0].run!.stage).toBe("failed");
  });

  it("cancels what hasn't gone, and nothing has to come back", async () => {
    const s = await ownCompany();
    s.stripe.world.next.set("transfers", ["never"]);
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.cancel(batchId);
    await s.finish(batchId);
    // Ana's was already asked for, so it is followed to its end. Ben's never was.
    expect([paidOut(s).map((p) => p.cents), s.stripe.posts("refunds"), await owed(s)]).toEqual([[35000], [], [0, 23000]]);
  });

  it("owes it again and tells the Owner when a payment is taken back in their Stripe", async () => {
    const s = await ownCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    await s.finish(batchId);
    const [first] = s.stripe.world.transfers.values();
    (first as Record<string, unknown>).amount_reversed = first.cents;
    await later(s.t, 2 * DAY, 12 * HOUR);
    expect((await s.runs())[0].recipients[0].transfer!).toMatchObject({ stage: "returned", next: expect.stringContaining("in your Stripe account") });
    expect(await s.ready(s.ana)).toBe(35000);
    expect((await s.notices()).at(-1)!.summary).toContain("Look at it in your Stripe account");
  });

  it("tells the Owner when their key stops working as a contractor sets up, and stops new runs", async () => {
    const s = await ownCompany({ payees: false });
    s.stripe.world.unready = { on: "*", status: 401, message: "Invalid API Key provided" };
    await s.t.action(internal.connectPay.payeePage, { companyId: s.companyId, cleanerId: s.ana });
    expect((await s.setup()).bank).toMatchObject({ ok: false, code: "key_refused" });
    expect((await s.notices()).map((n) => n.headline)).toEqual(["Your Stripe account needs you"]);
  });
});

describe("a key that stops working around a run", () => {
  const rolled = { on: "*", status: 401, message: "Expired API Key provided" };

  it("stops a run about to begin with the reason, tells the Owner it's their key, and pays nobody", async () => {
    const s = await ownCompany();
    const at = Date.now() + DAY;
    await s.approve({ at });
    s.stripe.world.unready = rolled;
    await s.at(at + 10 * MIN);
    expect((await s.runs())[0].run).toMatchObject({ stage: "failed", words: expect.stringContaining("Stripe doesn't accept your key"), next: expect.stringContaining("Make a new restricted key") });
    expect([paidOut(s), await owed(s)]).toEqual([[], [35000, 23000]]);
    expect((await s.notices()).map((n) => n.headline)).toEqual(["Your Stripe account needs you", "A pay run didn't send"]);
  });

  it.each([["rolled", rolled], ["no longer allowed", { on: "*", status: 403, message: "The provided key does not have the required permissions" }]])("pauses a run part way when the key is %s, tells the Owner once, and pays the rest after a new key", async (_, unready) => {
    const s = await ownCompany();
    s.stripe.world.before = ({ method, path }) => { if (method === "POST" && path === "transfers") s.stripe.world.before = ({ method: m }) => { if (m === "GET" && s.stripe.world.transfers.size === 1) s.stripe.world.unready = unready; }; };
    const { batchId } = await s.approve();
    await runDue(s.t);
    await later(s.t, 6 * HOUR, HOUR);
    expect([paidOut(s).length, await state(s, batchId)]).toEqual([1, "paying"]);
    expect((await s.notices()).map((n) => n.headline)).toEqual(["Your Stripe account needs you"]);
    s.stripe.world.before = null; s.stripe.world.unready = null;
    await s.connect(OWN_KEY.replace("Zz9Q", "Nw7K"));
    await later(s.t, 5 * MIN, MIN);
    expect([paidOut(s).map((p) => p.cents), await state(s, batchId)]).toEqual([[35000, 23000], "done"]);
  });

  it("leaves nobody out when the key may read but not pay: everyone is paid once it may", async () => {
    const s = await ownCompany();
    s.stripe.world.unready = { on: "POST transfers", status: 403, message: "The provided key does not have the required permissions" };
    const { batchId } = await s.approve();
    await runDue(s.t);
    expect([paidOut(s), await state(s, batchId), (await s.setup()).bank]).toMatchObject([[], "paying", { ok: false, code: "key_permissions" }]);
    s.stripe.world.unready = null;
    await s.check();
    await later(s.t, 5 * MIN, MIN);
    expect([paidOut(s).map((p) => p.cents), await owed(s), await state(s, batchId)]).toEqual([[35000, 23000], [0, 0], "done"]);
  });
});

describe("one contractor's payout account is gone from the company's Stripe", () => {
  const goneFor = async (s: OwnCompany, code?: string) => ({ on: `GET accounts/${(await s.payee(s.ben))!.account}`, status: 403, code, message: "The provided key 'rk_test_***' does not have access to account 'acct_1' (or that account does not exist). Application access may have been revoked." });

  it.each([["with its code", "account_invalid"], ["with only its words", undefined]])("before the run: stops it with who it is, and never blames the key, %s", async (_, code) => {
    const s = await ownCompany();
    const at = Date.now() + DAY;
    await s.approve({ at });
    s.stripe.world.unready = await goneFor(s, code);
    await s.at(at + 5 * MIN);
    expect((await s.runs())[0].run).toMatchObject({ stage: "failed", words: expect.stringContaining("Their payout account doesn't match them") });
    expect([paidOut(s), await owed(s), (await s.setup()).bank.ok]).toEqual([[], [35000, 23000], true]);
    expect((await s.preview()).recipients.map((r) => [r.name, r.blocked !== null])).toEqual([["Ana Lopez", false], ["Ben Ortiz", true]]);
  });

  it("after the first is paid: leaves only them out, finishes, and the key stays good", async () => {
    const s = await ownCompany();
    const unready = await goneFor(s, "account_invalid");
    s.stripe.world.before = ({ method, path }) => { if (method === "POST" && path === "transfers") s.stripe.world.unready = unready; };
    const { batchId } = await s.approve();
    await runDue(s.t);
    expect([paidOut(s).map((p) => p.cents), await state(s, batchId), (await s.setup()).bank.ok, await owed(s)]).toEqual([[35000], "done", true, [0, 23000]]);
    expect((await s.runs())[0].recipients[1].transfer!.stage).toBe("failed");
    expect((await s.notices()).map((n) => n.headline)).not.toContain("Your Stripe account needs you");
  });
});

describe("answers that come late", () => {
  it("never writes one account's check on another connected since", async () => {
    const s = await ownCompany({ key: null });
    const other = "AnotherAccount01";
    // Connected, removed while Stripe is being asked, and another account connected in its place.
    s.stripe.world.before = async ({ method, path }) => {
      if (method !== "POST" || path !== "accounts") return;
      s.stripe.world.before = null;
      await s.as.mutation(api.ownStripe.removeKey, { companyId: s.companyId });
      s.stripe.world.unready = { on: "POST accounts", status: 400, message: "You can only create new accounts if you've signed up for Connect" };
      await s.as.mutation(api.ownStripe.saveKey, { companyId: s.companyId, key: OWN_KEY.replace(OWN_ACCOUNT, other) });
      s.stripe.world.unready = null;
    };
    await s.as.mutation(api.ownStripe.saveKey, { companyId: s.companyId, key: OWN_KEY });
    const first = (await s.row())!;
    await s.t.action(internal.ownStripe.check, { companyId: s.companyId, attempt: first.attempt });
    expect(await s.row()).toMatchObject({ account: other, status: "checking" });
    expect(await s.payee(s.ana)).toBeNull();
  });

  it("never stops a new key because the old one was refused", async () => {
    const s = await ownCompany();
    const old = (await s.row())!;
    await s.connect(OWN_KEY.replace("Zz9Q", "Nw7K"));
    await s.t.mutation(internal.ownStripe.keyFailed, { companyId: s.companyId, account: OWN_ACCOUNT, attempt: old.attempt, code: "key_refused" });
    expect(await s.row()).toMatchObject({ status: "ready", hint: "Nw7K" });
    expect(await s.notices()).toEqual([]);
  });
});

describe("a key saved while Stripe is down", () => {
  it("puts itself right for a run already going, without the Owner", async () => {
    const s = await ownCompany();
    s.stripe.world.next.set("transfers", ["never"]);
    const { batchId } = await s.approve();
    await runDue(s.t);
    s.stripe.world.down = true;
    await s.connect(OWN_KEY.replace("Zz9Q", "Nw7K"));
    expect((await s.setup()).bank).toMatchObject({ ok: false, code: "own_unreachable" });
    s.stripe.world.down = false;
    await later(s.t, 3 * HOUR, 10 * MIN);
    expect([await state(s, batchId), paidOut(s).length]).toEqual(["done", 2]);
  });

  it("holds a run that is due until Stripe answers, and stops it once its hour is up", async () => {
    const s = await ownCompany();
    const at = Date.now() + DAY;
    await s.approve({ at });
    await s.at(at - 10 * MIN);
    s.stripe.world.down = true;
    await s.connect(OWN_KEY.replace("Zz9Q", "Nw7K"));
    await s.at(at + 5 * MIN);
    expect((await s.runs())[0].status).toBe("scheduled");
    await later(s.t, 2 * HOUR, 10 * MIN);
    expect((await s.runs())[0].run).toMatchObject({ stage: "failed", words: expect.stringContaining("within an hour") });
    expect(await owed(s)).toEqual([35000, 23000]);
  });
});

describe("beside the way over Selestial's account", () => {
  it("never pays someone's account from another Stripe account: they set it up again", async () => {
    const s = await ownCompany();
    await s.connect(OWN_KEY.replace(OWN_ACCOUNT, "AnotherAccount01"));
    expect((await s.setup()).contractors.map((c) => c.words)).toEqual(expect.arrayContaining([expect.stringContaining("no longer use")]));
    expect((await s.preview()).gate.ok).toBe(false);
    expect(await refused(s.approve())).toBeTruthy();
  });

  it("finishes a run already charged the older way after a company moves to its own account", async () => {
    const s = await connectCompany();
    const { batchId } = await s.approve();
    await runDue(s.t);
    vi.stubEnv("COMPANY_STRIPE_PAY", s.companyId); vi.stubEnv("COMPANY_STRIPE_PAY_SEND", "test"); vi.stubEnv("MAILBOX_TOKEN_KEY", btoa("0123456789abcdef0123456789abcdef"));
    await s.clearAndWait(batchId);
    // Their payout accounts are still needed where the money is, so its own account waits.
    expect(await refused(s.as.mutation(api.ownStripe.saveKey, { companyId: s.companyId, key: OWN_KEY }))).toContain("isn't finished");
    await s.finish(batchId);
    expect(paidOut(s).map((p) => p.cents)).toEqual([35000, 23000]);
    expect(paidOut(s).every((p) => p.from !== null)).toBe(true);
    expect(await refused(s.as.mutation(api.ownStripe.saveKey, { companyId: s.companyId, key: OWN_KEY }))).toBeNull();
    s.stripe.world.unready = { on: "*", status: 500, message: "" };
    // A new one doesn't go that way any more.
    await worked(s.t, s.as, s.companyId, s.ana, 10000); await approveAll(s.as, s.companyId);
    expect((await s.preview({ who: [s.ana] })).gate).toMatchObject({ ok: false, words: expect.stringContaining("Stripe is being asked") });
  });

  it("is never counted as contractors' money in Selestial's balance", async () => {
    const s = await ownCompany();
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_older_key_without_its_account");
    s.stripe.world.next.set("transfers", ["never"]);
    await s.approve();
    await runDue(s.t);
    expect(await s.t.query(internal.connectPay.setAside, {})).toBe(0);
  });
});
