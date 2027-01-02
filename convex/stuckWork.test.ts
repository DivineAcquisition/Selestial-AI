/**
 * Work whose job died (convex/stuckWork.ts). A test kills a job the way production loses one: it was scheduled, and it never ran.
 * Each checks three things: what the provider was asked, how many times, and what the record says in the end. Mocks only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeStripe } from "../tests/fakeStripe";
import { company, loseJob as kill, NOW, person, start, staffWith, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { sealTin } from "./lib/cleaners/tax";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import { autoTopUpWording } from "./messagingFunds";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const calls = (path: string) => billing.state.calls.filter((call) => call.path === path);
const updates = () => calls("/v1/billing.update");

/** `wait` passes, then the sweep looks, with everything it starts. */
async function after(t: T, wait: number) {
  vi.setSystemTime(Date.now() + wait);
  await t.mutation(internal.stuckWork.sweep, {});
  await settle(t);
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("These tests must use mocked providers; live network is disabled."); }));
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  setStripeTransportForTests(null);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("looks for one kind of work after another, never all in the same moment, and is done within half a minute", async () => {
  // On a real backend, 45 of them started together ran out of the second each has, and a lost answer went on saying it was being written.
  const t = start();
  await company(t, "owner-s", "Maple Cleaning");
  await settle(t);
  await t.mutation(internal.stuckWork.sweep, {});
  const looks = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.name === "stuckWork:look" && row.state.kind === "pending").map((row) => row.scheduledTime));
  expect(looks.length).toBeGreaterThan(40);
  expect(new Set(looks).size).toBe(looks.length);
  expect(Math.max(...looks) - Date.now()).toBeLessThan(30_000);
  await settle(t);
});

async function onPlan(plan: "operate" | "essentials" = "operate") {
  const t = start();
  const owner = await company(t, "owner-s", "Maple Cleaning");
  billing.seed(owner.companyId, { plan });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  const account = () => t.run(async (ctx) => (await ctx.db.query("billingAccounts").withIndex("by_company_env", (q) => q.eq("companyId", owner.companyId)).first())!);
  const intent = (id: Id<"billingIntents">) => t.run(async (ctx) => (await ctx.db.get(id))!);
  const notices = () => t.run(async (ctx) => (await ctx.db.query("memberNotices").collect()).map((row) => row.headline));
  return { t, ...owner, account, intent, notices, customer: billing.customerFor(`company_${owner.companyId}`) };
}

describe("a plan request whose job died", () => {
  it("cancels the plan once, twenty minutes later, instead of letting it renew", async () => {
    const s = await onPlan();
    const id = await s.as.mutation(api.billing.cancelPlan, { companyId: s.companyId });
    await kill(s.t, "billing:runIntent");
    await after(s.t, 10 * MINUTE);
    expect(updates()).toHaveLength(0);
    await after(s.t, 15 * MINUTE);
    expect(await s.intent(id)).toMatchObject({ stage: "done" });
    expect((await s.account()).subscription.endsAt).toEqual(expect.any(Number));
    await after(s.t, HOUR);
    expect(updates()).toHaveLength(1);
  });

  it("asks billing nothing when its own record already says the plan ends", async () => {
    const s = await onPlan();
    const id = await s.as.mutation(api.billing.cancelPlan, { companyId: s.companyId });
    await settle(s.t);
    expect(updates()).toHaveLength(1);
    await s.t.run((ctx) => ctx.db.patch(id, { stage: "submitting" }));
    await after(s.t, HOUR);
    expect(await s.intent(id)).toMatchObject({ stage: "done" });
    expect(updates()).toHaveLength(1);
  });

  it("never sends an old request to keep the plan after the Owner cancelled again", async () => {
    const s = await onPlan();
    await s.as.mutation(api.billing.cancelPlan, { companyId: s.companyId });
    await settle(s.t);
    const keep = await s.as.mutation(api.billing.resumePlan, { companyId: s.companyId });
    await kill(s.t, "billing:runIntent");
    vi.setSystemTime(Date.now() + 5 * MINUTE);
    await s.t.run(async (ctx) => {
      const { companyId, env, memberId, planId } = (await ctx.db.get(keep))!;
      await ctx.db.insert("billingIntents", { companyId, env, memberId, planId, kind: "cancel", stage: "done", createdAt: Date.now(), updatedAt: Date.now() });
    });
    await after(s.t, HOUR);
    expect(await s.intent(keep)).toMatchObject({ stage: "failed", problem: expect.stringMatching(/another change to your plan after this one/) });
    expect(updates()).toHaveLength(1);
    expect((await s.account()).subscription.endsAt).toEqual(expect.any(Number));
  });

  it.each([["billing can't be reached", "server"], ["billing refuses it", null]] as const)("tells the Owner their plan may still renew when %s on the later tries too", async (_name, outage) => {
    const s = await onPlan();
    const id = await s.as.mutation(api.billing.cancelPlan, { companyId: s.companyId });
    await kill(s.t, "billing:runIntent");
    if (outage) billing.state.outage = outage;
    else billing.state.refuseOnce.push("/v1/billing.update");
    await after(s.t, 25 * MINUTE);
    for (let i = 0; i < 4; i += 1) await after(s.t, HOUR);
    const ended = await s.intent(id);
    expect(ended.stage).toBe("failed");
    expect(ended.problem).not.toMatch(/invoices/);
    expect(await s.notices()).toEqual(["Your plan may still renew"]);
    expect((await s.account()).subscription.endsAt).toBeNull();
  });

  it("is never carried out days late: it is closed and the Owner is told the plan may still renew", async () => {
    const s = await onPlan();
    const id = await s.as.mutation(api.billing.cancelPlan, { companyId: s.companyId });
    await kill(s.t, "billing:runIntent");
    await after(s.t, 3 * DAY);
    expect(updates()).toHaveLength(0);
    expect(await s.intent(id)).toMatchObject({ stage: "failed", problem: expect.stringMatching(/your plan may still renew/) });
    expect(await s.notices()).toEqual(["Your plan may still renew"]);
    await after(s.t, HOUR);
    expect(await s.notices()).toHaveLength(1);
  });

  it("does nothing while a restored backup is being checked, and leaves what waited in it to the Owner", async () => {
    const s = await onPlan();
    const id = await s.as.mutation(api.billing.cancelPlan, { companyId: s.companyId });
    await kill(s.t, "billing:runIntent");
    const lockdown = await s.t.run((ctx) => ctx.db.insert("lockdowns", { reason: "Restored from the 03:00 backup", startedAt: Date.now() }));
    await after(s.t, HOUR);
    expect(await s.intent(id)).toMatchObject({ stage: "submitting" });
    expect(updates()).toHaveLength(0);
    await s.t.run((ctx) => ctx.db.patch(lockdown, { releasedAt: Date.now() }));
    await after(s.t, HOUR);
    // It may have been done after the backup was taken, and nobody here can tell.
    expect(await s.intent(id)).toMatchObject({ stage: "failed" });
    expect(await s.notices()).toEqual(["Your plan may still renew"]);
    expect(updates()).toHaveLength(0);
  });
});

describe("a purchase whose job died", () => {
  const attaches = () => calls("/v1/billing.attach");
  async function confirmed() {
    vi.stubEnv("BILLING_TOP_UP_PACKS", "480");
    const s = await onPlan();
    const id = await s.as.mutation(api.billing.startTopUp, { companyId: s.companyId });
    await settle(s.t);
    await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId: id });
    await kill(s.t, "billing:runIntent");
    return { ...s, id };
  }

  it("is sent once more as the same purchase, and charged once", async () => {
    const s = await confirmed();
    await after(s.t, 25 * MINUTE);
    expect(attaches()).toHaveLength(1);
    expect((await s.intent(s.id)).stage).not.toBe("submitting");
    await after(s.t, DAY);
    expect(attaches()).toHaveLength(1);
  });

  // Each try writes the row again, so "an hour since the last one" alone could go on past the 24 hours billing remembers a key,
  // when the same request is a second charge. What counts is when it was made.
  it.each([[5, 1], [7, 0], [23, 0]] as const)("made %i hours ago and last tried minutes ago, it is sent %i more time(s)", async (hours, times) => {
    const s = await confirmed();
    await s.t.run((ctx) => ctx.db.patch(s.id, { createdAt: Date.now() - hours * HOUR, attempts: 1 }));
    await after(s.t, 25 * MINUTE);
    expect(attaches()).toHaveLength(times);
    if (!times) expect(await s.intent(s.id)).toMatchObject({ stage: "failed", unconfirmed: true });
    await after(s.t, 2 * HOUR);
    expect(attaches()).toHaveLength(times);
  });

  it.each([2, 23, 72])("is not charged %i hours after it was pressed: it says it isn't known", async (hours) => {
    const s = await confirmed();
    await after(s.t, hours * HOUR);
    expect(attaches()).toHaveLength(0);
    expect(await s.intent(s.id)).toMatchObject({ stage: "failed", unconfirmed: true });
  });
});

describe("turning automatic messaging top-up off, when its job died", () => {
  async function turningOff() {
    vi.stubEnv("MESSAGING_BILLING", "on");
    const s = await onPlan();
    const amounts = { thresholdCents: 500, amountCents: 2_500, monthlyMaxCents: 10_000 };
    const wording = autoTopUpWording({ threshold: 50_000, amount: 250_000, monthlyMax: 1_000_000 });
    await s.as.mutation(api.messagingFunds.setAutoTopUp, { companyId: s.companyId, enabled: true, ...amounts, wording });
    await settle(s.t);
    await s.as.mutation(api.messagingFunds.setAutoTopUp, { companyId: s.companyId, enabled: false, ...amounts });
    await kill(s.t, "messagingFunds:applyAutoTopUp");
    const topUp = async () => (await s.account()).messagingControls!.autoTopUp;
    const autumn = () => (billing.state.billingControls.get(`company_${s.companyId}`) as { auto_topups: { enabled: boolean }[] }).auto_topups[0].enabled;
    return { ...s, topUp, autumn };
  }

  it("is asked again, so the card stops being charged and the button works again", async () => {
    const s = await turningOff();
    await after(s.t, HOUR);
    expect(await s.topUp()).toMatchObject({ enabled: true, turningOffAt: expect.any(Number) });
    expect(s.autumn()).toBe(true);
    await after(s.t, 90 * MINUTE);
    expect(await s.topUp()).toMatchObject({ enabled: false });
    expect(s.autumn()).toBe(false);
    expect((await s.topUp()).turningOffAt).toBeUndefined();
  });

  it("says it is still on when billing can't be reached this time either, and asks the Owner once", async () => {
    const s = await turningOff();
    billing.state.outage = "server";
    billing.state.outageOps = ["/v1/customers.update"];
    await after(s.t, 3 * HOUR);
    const asked = calls("/v1/customers.update").length;
    expect((await s.topUp()).turningOffAt).toBeUndefined();
    expect(s.autumn()).toBe(true);
    expect((await s.account()).notices.map((row) => row.text).join()).toMatch(/Automatic top-up is still on/);
    await after(s.t, 3 * HOUR);
    expect(calls("/v1/customers.update")).toHaveLength(asked);
  });

  it("days later says it is still on, for the Owner to turn off, and changes nothing by itself", async () => {
    const s = await turningOff();
    const before = billing.state.calls.length;
    await after(s.t, 3 * DAY);
    expect(billing.state.calls.length).toBe(before);
    expect(await s.topUp()).toMatchObject({ enabled: true });
    expect((await s.topUp()).turningOffAt).toBeUndefined();
    expect((await s.account()).notices.map((row) => row.text).join()).toMatch(/Automatic top-up is still on/);
  });
});

describe("an ended Enterprise contract", () => {
  const ADMIN = { subject: "staff-admin", email: "staff-admin@example.com", name: "Staff Admin" };
  async function active() {
    const s = await onPlan();
    await staffWith(s.t, ADMIN, ["billing.adjust"]);
    const admin = s.t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
    const contractId = await admin.mutation(api.enterprise.saveDraft, { companyId: s.companyId, monthlyCents: 1_250_00, includedCredits: 40_000, limits: { office_users: 40, active_cleaners: 300, locations: 6, objectives: 60 }, startsAt: NOW, note: "Signed order form." });
    await admin.mutation(api.enterprise.offer, { contractId });
    await settle(s.t);
    const intentId = await s.as.mutation(api.billing.acceptEnterprise, { companyId: s.companyId });
    await settle(s.t);
    await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId });
    await settle(s.t);
    const contract = () => s.t.run(async (ctx) => (await ctx.db.get(contractId))!);
    expect((await contract()).state).toBe("active");
    return { ...s, admin, contractId, contract };
  }

  it("is cancelled in Autumn even when the job that asks died, and asked once", async () => {
    const s = await active();
    const before = updates().length;
    await s.admin.mutation(api.enterprise.end, { contractId: s.contractId, reason: "The customer asked us to end it." });
    await kill(s.t, "enterprise:cancelInAutumn");
    expect(await s.contract()).toMatchObject({ state: "ended", cancelState: "waiting" });
    await after(s.t, 25 * MINUTE);
    expect(await s.contract()).toMatchObject({ cancelState: "done" });
    await after(s.t, HOUR);
    expect(updates()).toHaveLength(before + 1);
  });

  it("one that ended before this was kept is given to staff to check, never cancelled by itself", async () => {
    const s = await active();
    const before = updates().length;
    await s.admin.mutation(api.enterprise.end, { contractId: s.contractId, reason: "The customer asked us to end it." });
    await kill(s.t, "enterprise:cancelInAutumn");
    await s.t.run((ctx) => ctx.db.patch(s.contractId, { cancelState: undefined }));
    await after(s.t, 10 * DAY);
    expect(updates()).toHaveLength(before);
    expect(await s.contract()).toMatchObject({ cancelState: "staff", problem: expect.stringMatching(/Check it in Autumn/) });
  });
});

describe("the $1.00 card check, stopped part way", () => {
  async function checking() {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_not_real");
    const stripe = fakeStripe();
    setStripeTransportForTests(stripe.fetch as never);
    const s = await onPlan();
    const ids = await s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").first())!;
      const env = (await ctx.db.query("billingAccounts").first())!.env;
      const intentId = await ctx.db.insert("billingIntents", { companyId: s.companyId, env, kind: "plan_change", planId: "expand", memberId: member._id, stage: "checking_card", createdAt: Date.now(), updatedAt: Date.now() } as never);
      const checkId = await ctx.db.insert("billingCardChecks", { companyId: s.companyId, env, intentId, stripeCustomerId: "cus_none", status: "pending", cents: 100, attempts: 0, createdAt: Date.now(), updatedAt: Date.now() } as never);
      await ctx.db.patch(intentId, { cardCheckId: checkId });
      return { intentId, checkId };
    });
    return { ...s, ...ids, check: () => s.t.run(async (ctx) => (await ctx.db.get(ids.checkId))!) };
  }

  it("is read again, so the purchase ends one way or the other", async () => {
    const s = await checking();
    await after(s.t, 25 * MINUTE);
    expect((await s.check()).status).not.toBe("pending");
    expect((await s.intent(s.intentId)).stage).not.toBe("checking_card");
  });

  it("hours later the plan isn't started, nothing is charged, and it can be chosen again", async () => {
    const s = await checking();
    await after(s.t, 7 * HOUR);
    expect(await s.intent(s.intentId)).toMatchObject({ stage: "failed", problem: expect.stringMatching(/Nothing was charged/) });
    expect(calls("/v1/billing.attach")).toHaveLength(0);
  });
});

describe("a contractor's certified tax form whose document was never made", () => {
  async function certified() {
    const s = await onPlan();
    const { cleanerId } = await s.as.mutation(api.workforce.add, { companyId: s.companyId, person: { name: "Rosa Diaz", engagement: "contractor", phone: "+15125550101", email: "rosa@example.com", serviceAreas: ["78701"] } } as never);
    vi.stubEnv("TAX_ID_KEY", btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 7))));
    const tinSealed = (await sealTin("123456789", cleanerId))!;
    const docId = await s.t.run(async (ctx) => {
      const memberId = (await ctx.db.query("members").first())!._id;
      const linkId = await ctx.db.insert("portalLinks", { companyId: s.companyId, publicId: "tax-form-test", holder: "cleaner", cleanerId, purpose: "portal", allowed: ["view"], expiresAt: Date.now() + DAY, issuedAt: Date.now(), issuedBy: { kind: "member", memberId } });
      return ctx.db.insert("taxDocuments", { companyId: s.companyId, cleanerId, form: "w9", status: "preparing", legalName: "Rosa Diaz", tinType: "ssn", tinSealed, tinLast4: "6789", address: { line1: "1 Main St", city: "Austin", state: "TX", postalCode: "78701" }, certification: { typedName: "Rosa Diaz", words: "Certified.", at: Date.now(), linkId }, preparedAt: Date.now(), updatedAt: Date.now() });
    });
    return { ...s, doc: () => s.t.run(async (ctx) => (await ctx.db.get(docId))!) };
  }

  it("is made within half an hour, so it no longer holds up their pay", async () => {
    const s = await certified();
    await after(s.t, 25 * MINUTE);
    expect(await s.doc()).toMatchObject({ status: "completed", documentId: expect.any(String) });
  });

  it("that can't be made says so after two hours, and the office can try again", async () => {
    const s = await certified();
    await after(s.t, 3 * HOUR);
    expect(await s.doc()).toMatchObject({ status: "failed", problem: expect.stringMatching(/Try again/) });
  });
});
