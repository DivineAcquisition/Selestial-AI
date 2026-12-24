/**
 * @vitest-environment edge-runtime
 *
 * Recruiter activation: the card check for a new Recruiter start, the documents prepared for the role, and the setup
 * email (docs/recruiter/14-activation-repairs.md). Autumn, Stripe and email are stand-ins (tests/fakeAutumn.ts,
 * tests/fakeStripe.ts, the mock email provider): nothing here reaches a real card, bank or inbox.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, refusal, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockNotices as mockEmailOutbox } from "./lib/messaging/email";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import { AUTH_WAIT_MS, STRICT_AUTHENTICATION_WORDS } from "./billingCardCheck";

/** Mid-afternoon in Chicago, so a normal-priority notice isn't held for the morning. */
const DAYTIME = Date.UTC(2027, 2, 2, 20, 0);
let stripe = fakeStripe();
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
/** Runs what is due in the next half minute only, so a purchase waiting for the bank is still waiting. */
async function soon(t: T) {
  for (let step = 0; step < 30; step += 1) {
    vi.advanceTimersByTime(1_000);
    await t.finishInProgressScheduledFunctions();
  }
}
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");
const holds = () => [...stripe.state.platform.holds.values()];
const checks = (t: T) => t.run((ctx) => ctx.db.query("billingCardChecks").collect());

/** A company new to Selestial, with a card saved in Stripe unless `card` is false. */
async function newcomer(t: T, subject: string, card: { answer?: "insufficient_funds" | "authentication_required" } | false = {}) {
  const c = await company(t, subject, "Harbor Cleaning");
  const customerId = stripe.platformCustomer(c.companyId);
  const pm = card ? stripe.addCard(customerId, { last4: "4242", expMonth: 8, expYear: 2030 }) : null;
  if (card && pm && card.answer) stripe.state.platform.cardAnswers.set(pm, card.answer);
  billing.seed(c.companyId, { plan: null, cardOnFile: !!card });
  await sync(t, c.companyId);
  await c.as.mutation(api.recruiterOffer.enter, { companyId: c.companyId });
  return { ...c, customerId, pm };
}

const intentOf = (c: { as: ReturnType<T["withIdentity"]>; companyId: Id<"companies"> }, intentId: Id<"billingIntents">) => c.as.query(api.billing.intent, { companyId: c.companyId, intentId });

/** Recruiter Free, through the confirmation the Owner is shown. */
async function startFree(t: T, c: Awaited<ReturnType<typeof newcomer>>) {
  const intentId = await c.as.mutation(api.recruiterOffer.startFree, { companyId: c.companyId });
  await settle(t);
  const shown = await intentOf(c, intentId);
  if (shown?.stage === "awaiting_confirmation") {
    await c.as.mutation(api.billing.confirmIntent, { companyId: c.companyId, intentId });
    await settle(t);
  }
  return intentId;
}

/** The $39 first month, through the same confirmation. */
async function startIntro(t: T, c: Awaited<ReturnType<typeof newcomer>>, run: (t: T) => Promise<unknown> = settle) {
  const intentId = await c.as.mutation(api.recruiterOffer.start, { companyId: c.companyId });
  await run(t);
  await c.as.mutation(api.billing.confirmIntent, { companyId: c.companyId, intentId });
  await run(t);
  return intentId;
}

describe("the card check for a new Recruiter start", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(DAYTIME);
    stripe = fakeStripe();
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_only_key";
    process.env.RECRUITER_FREE = "on";
    process.env.RECRUITER_CHECKOUT = "on";
    delete process.env.EARLY_OFFER;
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    setStripeTransportForTests(null);
    for (const name of ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "PLAN_CARD_CHECK", "TRIAL_CARD_CHECK", "RECRUITER_FREE", "RECRUITER_CHECKOUT"]) delete process.env[name];
  });

  it("shows the plan, the amount due now and the card requirement before Recruiter Free is started", async () => {
    const t = start();
    const c = await newcomer(t, "free-preview");
    const intentId = await c.as.mutation(api.recruiterOffer.startFree, { companyId: c.companyId });
    await settle(t);
    // Nothing is attached and no hold is placed until the Owner confirms what they were shown.
    expect(await intentOf(c, intentId)).toMatchObject({ stage: "awaiting_confirmation", offer: "recruiter_free", preview: { dueNowCents: 0 } });
    expect(attaches()).toHaveLength(0);
    expect(holds()).toHaveLength(0);
    await c.as.mutation(api.billing.confirmIntent, { companyId: c.companyId, intentId });
    await settle(t);
    expect(await intentOf(c, intentId)).toMatchObject({ stage: "done" });
    expect(holds()).toHaveLength(1);
    expect(holds()[0]).toMatchObject({ amount: 100, status: "canceled" });
    expect(attaches().map((call) => call.body.plan_id)).toEqual(["recruiter_free"]);
  });

  it("never starts Recruiter Free without the check: a switched-off check or an unreadable card stops it, recoverably", async () => {
    const t = start();
    process.env.PLAN_CARD_CHECK = "off";
    const off = await newcomer(t, "free-off");
    const offIntent = await startFree(t, off);
    expect(await intentOf(off, offIntent)).toMatchObject({ stage: "failed", problem: expect.stringMatching(/couldn.t verify your card.*Nothing was charged/i) });
    delete process.env.PLAN_CARD_CHECK;

    // No Stripe key in Autumn's mode: the card can't be read, so it can't be checked.
    delete process.env.STRIPE_SECRET_KEY;
    const unread = await newcomer(t, "free-unread");
    const unreadIntent = await startFree(t, unread);
    expect(await intentOf(unread, unreadIntent)).toMatchObject({ stage: "failed" });
    expect(attaches()).toHaveLength(0);
    expect((await t.run((ctx) => ctx.db.get(unread.companyId)))!.plan).toBeUndefined();
  });

  it("doesn't start paid Recruiter when the bank wants the Owner to approve the check and nobody approved it", async () => {
    const t = start();
    const c = await newcomer(t, "intro-3ds", { answer: "authentication_required" });
    const intentId = await startIntro(t, c);
    expect(attaches()).toHaveLength(0);
    expect((await intentOf(c, intentId))?.stage).not.toBe("done");
    // Nothing captured.
    expect(holds().every((hold) => (hold.status as string) !== "succeeded")).toBe(true);
  });

  it("refuses a new start whose check didn't run, even on a retry after a lost answer", async () => {
    const t = start();
    const c = await newcomer(t, "retry-bypass");
    const intentId = await c.as.mutation(api.recruiterOffer.startFree, { companyId: c.companyId });
    await settle(t);
    // A retry counter set (as after a lost answer) with no check ever run must not be a way past the check.
    await t.run((ctx) => ctx.db.patch(intentId, { stage: "submitting", attempts: 1, preview: undefined }));
    await t.action(internal.billing.runIntent, { intentId });
    await settle(t);
    expect((await checks(t)).length).toBe(1);
    expect(attaches().length).toBeLessThanOrEqual(1);
    if (attaches().length) expect((await checks(t))[0].status).toBe("passed");
  });

  it("places exactly one hold for a normal paid start, never captures it, records its release, and attaches once", async () => {
    const t = start();
    const c = await newcomer(t, "intro-ok");
    const intentId = await startIntro(t, c);
    expect(await intentOf(c, intentId)).toMatchObject({ stage: "done", cardCheck: { status: "passed", strict: true } });
    expect(holds()).toHaveLength(1);
    expect(holds()[0]).toMatchObject({ amount: 100, status: "canceled" });
    const [check] = await checks(t);
    expect(check).toMatchObject({ strict: true, releaseOutcome: "released", paymentMethodId: c.pm, cardKey: expect.stringMatching(/4242 8\/2030$/) });
    expect(attaches().map((call) => call.body.plan_id)).toEqual(["recruiter_intro"]);
    // A refresh, a second confirm and a later sync place no second hold and attach nothing more.
    expect(await refusal(c.as.mutation(api.billing.confirmIntent, { companyId: c.companyId, intentId }))).toMatch(/already confirmed|no longer waiting/);
    await sync(t, c.companyId);
    await settle(t);
    expect(holds()).toHaveLength(1);
    expect(attaches()).toHaveLength(1);
  });

  it("asks the Owner to approve the hold in their bank's window, then starts Recruiter once the bank approves it", async () => {
    const t = start();
    const c = await newcomer(t, "intro-approve", { answer: "authentication_required" });
    const intentId = await startIntro(t, c, soon);
    expect(await intentOf(c, intentId)).toMatchObject({ stage: "checking_card", cardCheck: { status: "authenticating", strict: true } });
    const step = await c.as.query(api.billingCardCheck.authentication, { companyId: c.companyId, intentId });
    expect(step).toMatchObject({ clientSecret: expect.stringMatching(/_secret_test$/), publishableKey: "pk_test_only_key" });
    // Another company's Owner can't see it.
    const other = await newcomer(t, "someone-else");
    expect(await other.as.query(api.billingCardCheck.authentication, { companyId: other.companyId, intentId })).toBeNull();
    expect(attaches()).toHaveLength(0);
    // The browser's word isn't proof: "authenticated" before the bank approved changes nothing.
    await c.as.mutation(api.billingCardCheck.authenticated, { companyId: c.companyId, intentId });
    await soon(t);
    expect(attaches()).toHaveLength(0);
    stripe.authenticateHold(holds()[0].id, true);
    await c.as.mutation(api.billingCardCheck.authenticated, { companyId: c.companyId, intentId });
    await settle(t);
    expect(await intentOf(c, intentId)).toMatchObject({ stage: "done", cardCheck: { status: "passed" } });
    expect(holds()).toHaveLength(1);
    expect(holds()[0].status).toBe("canceled");
    expect(attaches().map((call) => call.body.plan_id)).toEqual(["recruiter_intro"]);
    // The secret is gone once the bank's step is over.
    expect((await checks(t)).find((row) => row.companyId === c.companyId)?.clientSecret).toBeUndefined();
  });

  it("starts nothing when the bank's approval is refused or never finished, and cancels the hold", async () => {
    const t = start();
    const refused = await newcomer(t, "intro-refused", { answer: "authentication_required" });
    const refusedIntent = await startIntro(t, refused, soon);
    stripe.authenticateHold(holds()[0].id, false);
    await refused.as.mutation(api.billingCardCheck.authenticated, { companyId: refused.companyId, intentId: refusedIntent });
    await settle(t);
    expect(await intentOf(refused, refusedIntent)).toMatchObject({ stage: "failed", problem: STRICT_AUTHENTICATION_WORDS });

    const gone = await newcomer(t, "intro-walked-away", { answer: "authentication_required" });
    const goneIntent = await startIntro(t, gone, soon);
    expect((await intentOf(gone, goneIntent))?.stage).toBe("checking_card");
    vi.advanceTimersByTime(AUTH_WAIT_MS + 1_000);
    await soon(t);
    expect(await intentOf(gone, goneIntent)).toMatchObject({ stage: "failed", problem: STRICT_AUTHENTICATION_WORDS });
    expect(holds().find((hold) => hold.metadata.selestial_company === gone.companyId)?.status).toBe("canceled");
    expect(attaches()).toHaveLength(0);
    // The $39 month a refused purchase reserved is given back.
    expect((await gone.as.query(api.recruiterOffer.state, { companyId: gone.companyId })).eligibility).toBe("eligible");
  });

  it("checks the new card when the card on file changed after an earlier check", async () => {
    const t = start();
    const c = await newcomer(t, "card-changed");
    const intentId = await c.as.mutation(api.recruiterOffer.startFree, { companyId: c.companyId });
    await settle(t);
    // An earlier check passed on the old card, then the Owner put a different card on file before it went through.
    await c.as.mutation(api.billing.confirmIntent, { companyId: c.companyId, intentId });
    await t.run(async (ctx) => {
      const checkId = await ctx.db.insert("billingCardChecks", { companyId: c.companyId, env: "sandbox", intentId, stripeCustomerId: c.customerId, status: "passed", cents: 100, attempts: 0, strict: true, cardKey: "visa 1111 1/2029", createdAt: Date.now(), updatedAt: Date.now() });
      await ctx.db.patch(intentId, { cardCheckId: checkId });
    });
    await settle(t);
    const rows = await checks(t);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ status: "passed", cardKey: expect.stringMatching(/4242/) });
    expect(holds()).toHaveLength(1);
  });

  it("places no hold for a company already on a plan: adding Recruiter roles never charges or checks again", async () => {
    const t = start();
    const c = await company(t, "entitled-owner", "Entitled Cleaning");
    billing.seed(c.companyId, { plan: "operate", grant: 300 });
    await sync(t, c.companyId);
    const needId = await c.as.mutation(api.hiringNeeds.create, { companyId: c.companyId, title: "Office Cleaner", responsibilities: "Offices.", location: "Austin, TX", requiredAvailability: "Evenings.", engagement: "employee", openings: 1 });
    await settle(t);
    expect(needId).toBeTruthy();
    expect(holds()).toHaveLength(0);
    expect(attaches()).toHaveLength(0);
    expect(await checks(t)).toHaveLength(0);
  });
});

describe("documents prepared for the role", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(DAYTIME);
  });
  afterEach(() => vi.useRealTimers());

  async function recruiterCompany() {
    const t = start();
    const owner = await company(t, "owner-docs", "Harbor Cleaning");
    billing.seed(owner.companyId, { plan: "recruiter", grant: 300 });
    await sync(t, owner.companyId);
    await owner.as.mutation(api.recruiterOffer.enter, { companyId: owner.companyId });
    await owner.as.mutation(api.recruiterOnboarding.saveCompany, { companyId: owner.companyId, name: "Harbor Cleaning", timezone: "America/New_York", city: "Baltimore", state: "MD" });
    return { t, ...owner };
  }
  const base = { title: "Residential Cleaner", openings: 1, location: "Baltimore, MD", requiredAvailability: "Weekdays.", responsibilities: "Clean homes." };

  it("drafts no contractor agreement for a role whose engagement the Owner never chose", async () => {
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterOnboarding.saveRole, { companyId: s.companyId, ...base });
    await settle(s.t);
    expect(await s.t.run((ctx) => ctx.db.query("agreements").collect())).toHaveLength(0);
  });

  it("doesn't take governing law from the company's address", async () => {
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterOnboarding.saveRole, { companyId: s.companyId, ...base, engagement: "contractor", pay: { kind: "share", shareBps: 4500 } });
    await settle(s.t);
    const [agreement] = await s.t.run((ctx) => ctx.db.query("agreements").collect());
    expect(agreement.terms.governingState).toBeUndefined();
  });

  it("never writes the Owner's own pay words into the agreement as a binding term", async () => {
    const s = await recruiterCompany();
    await s.as.mutation(api.recruiterOnboarding.saveRole, { companyId: s.companyId, ...base, engagement: "employee", payWords: "Depends on the job, we'll talk" });
    await settle(s.t);
    const [agreement] = await s.t.run((ctx) => ctx.db.query("agreements").collect());
    expect(agreement.docType).toBe("employee_offer");
    expect(agreement.terms.payRateText).toBeUndefined();
    const view = await s.as.query(api.recruiterOnboarding.state, { companyId: s.companyId });
    expect(view && "tasks" in view ? view.tasks.find((task) => task.key === "agreement") : null).toMatchObject({ state: "needs_info" });
  });

  it("uses the governing state and pay schedule the Owner chose, and refuses free-text schedules", async () => {
    const s = await recruiterCompany();
    expect(await refusal(s.as.mutation(api.recruiterOnboarding.saveRole, { companyId: s.companyId, ...base, engagement: "contractor", payFrequency: "Weekly, every Friday" }))).toMatch(/how often/);
    expect(await refusal(s.as.mutation(api.recruiterOnboarding.saveRole, { companyId: s.companyId, ...base, engagement: "contractor", governingState: "Maryland" }))).toMatch(/two-letter/);
    await s.as.mutation(api.recruiterOnboarding.saveRole, { companyId: s.companyId, ...base, engagement: "contractor", pay: { kind: "share", shareBps: 4500 }, payFrequency: "biweekly", governingState: "va" });
    await settle(s.t);
    const [agreement] = await s.t.run((ctx) => ctx.db.query("agreements").collect());
    expect(agreement).toMatchObject({ docType: "contractor_agreement", governingState: "VA" });
    expect(agreement.terms).toMatchObject({ governingState: "VA", payFrequency: "Every two weeks", payRateText: "45% of the job price" });
  });

  it("won't take pay before the Owner chose employee or independent contractor", async () => {
    const s = await recruiterCompany();
    expect(await refusal(s.as.mutation(api.recruiterOnboarding.saveRole, { companyId: s.companyId, ...base, pay: { kind: "share", shareBps: 4500 } }))).toMatch(/Choose employee or independent contractor/);
    const view = await s.as.query(api.recruiterOnboarding.state, { companyId: s.companyId });
    expect(view && "details" in view ? (view.details?.role?.engagement ?? null) : null).toBeNull();
  });

  it("prepares the right document for a role added later, once per input, with no charge or card check", async () => {
    const s = await recruiterCompany();
    stripe = fakeStripe();
    setStripeTransportForTests(stripe.fetch);
    const callsBefore = billing.state.calls.length;
    const needId = await s.as.mutation(api.hiringNeeds.create, { companyId: s.companyId, title: "Office Coordinator", responsibilities: "Schedule visits.", location: "Baltimore, MD", requiredAvailability: "Weekdays.", engagement: "employee", openings: 1 });
    const first = await s.as.mutation(api.recruiterOnboarding.prepareRole, { companyId: s.companyId, needId, payFrequency: "semimonthly" });
    const again = await s.as.mutation(api.recruiterOnboarding.prepareRole, { companyId: s.companyId, needId, payFrequency: "semimonthly" });
    expect(again).toMatchObject({ reused: true, agreementId: first.agreementId });
    const agreements = await s.t.run((ctx) => ctx.db.query("agreements").collect());
    expect(agreements).toHaveLength(1);
    expect(agreements[0]).toMatchObject({ docType: "employee_offer", title: "Employee Offer Letter: Office Coordinator" });
    expect(agreements[0].terms.payFrequency).toBe("Twice a month");
    expect(agreements[0].governingState).toBeUndefined();
    // Nothing billed, attached or held for adding and preparing a role.
    expect(billing.state.calls.slice(callsBefore).filter((call) => /attach|checkout/.test(call.path))).toHaveLength(0);
    expect(holds()).toHaveLength(0);
    // Another company's Owner can't prepare it.
    const other = await company(s.t, "other-docs", "Elsewhere Cleaning");
    billing.seed(other.companyId, { plan: "recruiter", grant: 300 });
    await sync(s.t, other.companyId);
    expect(await refusal(other.as.mutation(api.recruiterOnboarding.prepareRole, { companyId: other.companyId, needId }))).toMatch(/isn't in this company/);
    setStripeTransportForTests(null);
  });
});

describe("the setup email", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(DAYTIME);
    process.env.EMAIL_PROVIDER = "mock";
    process.env.APP_ORIGIN = "https://app.selestial.test";
    process.env.LINK_ORIGIN = "https://app.selestial.test";
    mockEmailOutbox.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.EMAIL_PROVIDER;
    delete process.env.APP_ORIGIN;
    delete process.env.LINK_ORIGIN;
  });

  it("names the role, links the live application, and links the exact agreement in the right company", async () => {
    const t = start();
    const owner = await company(t, "owner-mail", "Harbor Cleaning");
    billing.seed(owner.companyId, { plan: "recruiter", grant: 300 });
    await sync(t, owner.companyId);
    await owner.as.mutation(api.recruiterOffer.enter, { companyId: owner.companyId });
    await owner.as.mutation(api.recruiterOnboarding.saveCompany, { companyId: owner.companyId, name: "Harbor Cleaning", timezone: "America/Chicago", city: "Baltimore", state: "MD" });
    await owner.as.mutation(api.recruiterOnboarding.saveRole, { companyId: owner.companyId, title: "Residential Cleaner", engagement: "contractor", openings: 1, location: "Baltimore, MD", requiredAvailability: "Weekdays.", responsibilities: "Clean homes.", pay: { kind: "share", shareBps: 4500 } });
    await settle(t);
    await owner.as.mutation(api.recruiterOnboarding.chooseInbox, { companyId: owner.companyId, choice: "later" });
    await owner.as.mutation(api.recruiterOnboarding.setHandle, { companyId: owner.companyId, handle: "harbor" });
    await owner.as.mutation(api.recruiterOnboarding.publish, { companyId: owner.companyId, confirm: true });
    await settle(t);
    const mails = mockEmailOutbox.filter((mail) => /application/i.test(mail.subject));
    expect(mails).toHaveLength(1);
    const [mail] = mails;
    const [agreement] = await t.run((ctx) => ctx.db.query("agreements").collect());
    expect(mail.subject).toBe("Your Residential Cleaner application is live");
    expect(mail.html).toContain('href="https://app.selestial.test/apply/harbor/residential-cleaner"');
    expect(mail.html).toContain(`https://app.selestial.test/app/agreements/${agreement._id}?company=${owner.companyId}`);
    expect(mail.text).toContain("https://app.selestial.test/apply/harbor/residential-cleaner");
    expect(mail.text).toContain(`https://app.selestial.test/app/agreements/${agreement._id}?company=${owner.companyId}`);
  });

  async function published(subject: string, role: { engagement: "contractor" | "employee"; pay?: { kind: "share"; shareBps: number } | { kind: "hourly"; hourlyCents: number } }) {
    const t = start();
    const owner = await company(t, subject, "Harbor Cleaning");
    billing.seed(owner.companyId, { plan: "recruiter", grant: 300 });
    await sync(t, owner.companyId);
    await owner.as.mutation(api.recruiterOffer.enter, { companyId: owner.companyId });
    await owner.as.mutation(api.recruiterOnboarding.saveCompany, { companyId: owner.companyId, name: "Harbor Cleaning", timezone: "America/Chicago" });
    await owner.as.mutation(api.recruiterOnboarding.saveRole, { companyId: owner.companyId, title: "Residential Cleaner", openings: 1, location: "Baltimore, MD", requiredAvailability: "Weekdays.", responsibilities: "Clean homes.", ...role });
    await settle(t);
    await owner.as.mutation(api.recruiterOnboarding.chooseInbox, { companyId: owner.companyId, choice: "later" });
    await owner.as.mutation(api.recruiterOnboarding.setHandle, { companyId: owner.companyId, handle: subject });
    await owner.as.mutation(api.recruiterOnboarding.publish, { companyId: owner.companyId, confirm: true });
    await settle(t);
    return { t, ...owner };
  }
  const setupMails = () => mockEmailOutbox.filter((mail) => /Residential Cleaner|Recruiter setup/.test(mail.subject));

  it("links the offer letter, not a contractor agreement, for an employee role", async () => {
    const s = await published("harbor-employee", { engagement: "employee", pay: { kind: "hourly", hourlyCents: 2100 } });
    const [mail] = setupMails();
    const [agreement] = await s.t.run((ctx) => ctx.db.query("agreements").collect());
    expect(agreement.docType).toBe("employee_offer");
    expect(mail.text).toMatch(/Review your offer letter/);
    expect(mail.text).not.toMatch(/contractor agreement/i);
    expect(mail.html).toContain(`/app/agreements/${agreement._id}?company=${s.companyId}`);
  });

  it("never calls the application live when its address can't be verified", async () => {
    // A development backend with no link address: its public links point at a placeholder that opens nothing.
    delete process.env.LINK_ORIGIN;
    const cloud = process.env.CONVEX_CLOUD_URL;
    process.env.CONVEX_CLOUD_URL = "https://isolated-test-123.convex.cloud";
    try {
      await published("harbor-nolink", { engagement: "contractor" });
    } finally {
      if (cloud === undefined) delete process.env.CONVEX_CLOUD_URL;
      else process.env.CONVEX_CLOUD_URL = cloud;
    }
    const [mail] = setupMails();
    expect(mail.subject).not.toMatch(/live/);
    expect(mail.html).not.toContain(".invalid");
    expect(mail.text).toMatch(/Application: Not published yet/);
  });

  it("sends one follow-up when the document is finished after the first email, and never a second", async () => {
    const s = await published("harbor-later", { engagement: "contractor" });
    const row = await s.t.run((ctx) => ctx.db.query("recruiterOnboardings").first());
    // As if the agreement wasn't ready when the first email was planned.
    await s.t.run((ctx) => ctx.db.patch(row!._id, { noticedWithDocument: false }));
    for (let i = 0; i < 2; i += 1) {
      vi.advanceTimersByTime(60_000);
      await s.as.mutation(api.recruiterOnboarding.retry, { companyId: s.companyId, key: "agreement" });
      await settle(s.t);
    }
    const followUps = mockEmailOutbox.filter((mail) => /contractor agreement is ready to review/.test(mail.subject));
    expect(followUps).toHaveLength(1);
    expect(followUps[0].subject).toBe("Your Residential Cleaner contractor agreement is ready to review");
  });

  it("reports what happened to the email from its own record, and resends only on request, spaced out", async () => {
    const s = await published("harbor-resend", { engagement: "contractor" });
    const status = await s.as.query(api.recruiterOnboarding.emailStatus, { companyId: s.companyId });
    // The mock provider reports delivery at once; the words follow the record, whichever it says.
    expect(status?.emails[0]).toMatchObject({ kind: "setup", status: expect.stringMatching(/^(sent|delivered)$/), words: expect.stringMatching(/^(Delivered|Sent, delivery not confirmed yet)$/), to: expect.stringMatching(/^.•••@/) });
    expect(JSON.stringify(status)).not.toMatch(/owner-mail|harbor-resend@/);
    const before = setupMails().length;
    await s.as.mutation(api.recruiterOnboarding.resendEmail, { companyId: s.companyId });
    await settle(s.t);
    expect(setupMails().length).toBe(before + 1);
    expect(await refusal(s.as.mutation(api.recruiterOnboarding.resendEmail, { companyId: s.companyId }))).toMatch(/just sent again/);
    expect(setupMails().length).toBe(before + 1);
  });

  it("diagnoses one company read-only, with opaque ids and statuses only", async () => {
    const s = await published("harbor-diagnose", { engagement: "contractor", pay: { kind: "share", shareBps: 4500 } });
    const countBefore = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).length);
    const report = await s.t.query(internal.recruiterOnboarding.diagnose, { companyId: s.companyId });
    expect(report).toMatchObject({
      plan: { recruiterVerified: true },
      onboarding: { status: "complete", noticedWithDocument: true },
      role: { engagement: "contractor", engagementChosen: true },
      application: { routeVerified: true },
      agreement: { docType: "contractor_agreement", matches: true, governingStateSet: false },
    });
    expect(report?.notices.length).toBeGreaterThan(0);
    const text = JSON.stringify(report);
    // No address, card detail, secret, URL or document words.
    expect(text).not.toMatch(/@|4242|secret|https?:|Clean homes|45%/);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).length)).toBe(countBefore);
  });
});
