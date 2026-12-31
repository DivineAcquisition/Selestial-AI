/**
 * A plan bought from company setup, and what follows it: the whole selection decides the plan, nothing is charged twice,
 * and a verified payment builds the workspace exactly once, whether or not the browser is still there. Autumn and Stripe
 * are stand-ins (tests/fakeAutumn.ts, tests/fakeStripe.ts); the real sandboxes are a separate check.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeStripe } from "../tests/fakeStripe";
import { addMember, NOW, refusal, start } from "../tests/harness";
import { activationsOf, answer, buyFromSetup, launchOnSale, newOwner, outbound, overview, setupRow, soon, sync, tasksOf } from "../tests/onboardingHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");

describe("a plan bought from setup", () => {
  let stripe = fakeStripe();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.stubEnv("AGENT_PLAN_REQUIRED", "on");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_only_key");
    vi.stubEnv("STRIPE_PUBLISHABLE_KEY", "pk_test_only_key");
    vi.stubEnv("EARLY_OFFER", "off");
    stripe = fakeStripe();
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    setStripeTransportForTests(null);
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("recommends the plan that covers Sales and Retention together, whichever is first, and Launch when Launch is enough", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    const recommended = async (first: "sales" | "retention" | "quality" | "recruiter", rest: ("sales" | "retention" | "quality" | "dispatch")[]) => {
      await answer(owner, first, rest);
      return (await owner.as.query(api.setup.preview, { companyId: owner.companyId }))!.activate?.id;
    };
    expect(await recommended("sales", ["retention"])).toBe("operate");
    expect(await recommended("retention", ["sales"])).toBe("operate");
    expect(await recommended("sales", ["quality"])).toBe("operate");
    expect(await recommended("quality", ["sales"])).toBe("operate");
    expect(await recommended("recruiter", ["sales", "dispatch"])).toBe("essentials");
    const review = (await owner.as.query(api.setup.planReview, { companyId: owner.companyId }))!;
    expect(review).toMatchObject({ state: "recommended", upgrading: false, holdCents: 100, card: { last4: "4242" } });
    expect(review.options.map((row) => [row.plan, row.recommended, row.dueTodayCents])).toEqual([["essentials", true, 149_00], ["operate", false, 299_00]]);
  });

  it("vertical slice: Sales and Retention, one $1.00 hold released, one charge, one build with the browser closed, and a next step for both", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", ["retention"], { answers: { "services.cadence": "biweekly", "pricing.path": "later" }, step: "build" });
    const intentId = await buyFromSetup(t, owner);
    // Nothing is built before billing's own record shows the plan.
    expect(await activationsOf(t, owner.companyId)).toEqual([]);
    // The browser is gone from here on: only scheduled work runs.
    await soon(t, 120);

    const [hold] = [...stripe.state.platform.holds.values()];
    expect(hold).toMatchObject({ amount: 100, status: "canceled", payment_method: owner.pm });
    expect(stripe.state.platform.holds.size).toBe(1);
    expect(attaches()).toHaveLength(1);
    expect(attaches()[0].body).toMatchObject({ plan_id: "operate" });
    // Revenue is the plan's own invoice. The hold is never one.
    expect(billing.customerFor(`company_${owner.companyId}`).invoices.map((row) => row.total)).toEqual([299]);

    const setup = await setupRow(t, owner.companyId);
    expect(setup.attempt).toMatchObject({ intentId, state: "built", plan: "operate", selection: ["sales", "retention"] });
    expect(await activationsOf(t, owner.companyId)).toHaveLength(1);

    const status = await overview(owner);
    const by = Object.fromEntries(status.outcomes.map((row) => [row.id, row]));
    expect(status.access).toMatchObject({ state: "verified", planName: "Operate" });
    // Sales: a real quote form the Owner can open. Retention: a real plan to review, written for every two weeks.
    const form = by.sales.evidence.find((row) => row.kind === "booking_page")!;
    expect(form).toMatchObject({ state: "draft", made: "new" });
    const page = await t.run((ctx) => ctx.db.get(ctx.db.normalizeId("bookingExperiences", form.href.split("/").pop()!)!));
    expect(page).toMatchObject({ companyId: owner.companyId, status: "draft" });
    expect(by.retention).toMatchObject({ stage: "ready_for_review", next: { href: "/app/agents/retention/playbook#follow-up-plan" } });
    const plan = (await t.run((ctx) => ctx.db.get(owner.companyId)))!.retention!.followUpPlan!;
    expect(plan).toMatchObject({ cadence: "biweekly", eligible: 0, revision: 1 });
    expect(plan.message).toContain("every two weeks");
    expect(by.retention.evidence[0].notes.join(" ")).toMatch(/lists nobody/);
    expect(status.headline).toMatch(/^Harbor Home Cleaning: \d+ drafts ready/);
    expect(status.next).toMatchObject({ label: "Review Sales's draft" });
    // Nothing reached a customer.
    expect(await outbound(t, owner.companyId)).toEqual([]);
  });

  it("with the free trial on: both plans say nothing is due today, and setup builds during the trial with nothing invoiced", async () => {
    delete process.env.FREE_TRIAL;
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "recruiter", ["sales", "dispatch"]);
    const review = (await owner.as.query(api.setup.planReview, { companyId: owner.companyId }))!;
    expect(review.options.map((row) => [row.plan, row.trialDays, row.dueTodayCents])).toEqual([["essentials", 7, 0], ["operate", 7, 0]]);

    await answer(owner, "sales", ["retention"], { answers: { "services.cadence": "biweekly", "pricing.path": "later" }, step: "build" });
    await buyFromSetup(t, owner);
    await soon(t, 120);
    expect(attaches()).toHaveLength(1);
    expect(attaches()[0].body).toMatchObject({ plan_id: "operate", free_trial: { duration_length: 7, card_required: true } });
    expect(billing.customerFor(`company_${owner.companyId}`).invoices).toEqual([]);
    expect(await setupRow(t, owner.companyId)).toMatchObject({ attempt: { state: "built", plan: "operate" } });
    expect((await overview(owner)).access).toMatchObject({ state: "trial", planName: "Operate" });
  });

  it("builds once however often billing repeats itself: duplicate syncs, webhooks, sweeps and a second tab", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", ["recruiter"]);
    await buyFromSetup(t, owner);
    for (let i = 0; i < 4; i += 1) await sync(t, owner.companyId);
    await soon(t, 90);
    for (let i = 0; i < 3; i += 1) {
      await sync(t, owner.companyId);
      await t.mutation(internal.setup.sweepAttempts, {});
      await soon(t, 10);
    }
    await owner.as.mutation(api.setup.build, { companyId: owner.companyId });
    await soon(t, 30);
    expect(await activationsOf(t, owner.companyId)).toHaveLength(1);
    const tasks = await tasksOf(t, owner.companyId);
    expect(new Set(tasks.map((row) => row.template)).size).toBe(tasks.length);
    expect(attaches()).toHaveLength(1);
    const events = await t.run((ctx) => ctx.db.query("events").collect());
    expect(events.filter((row) => row.type === "setup.access_verified")).toHaveLength(1);
    expect(events.filter((row) => row.type === "setup.build_started")).toHaveLength(1);
  });

  it("closing the purchase before confirming ends it: the same plan bought elsewhere later builds nothing by itself", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", ["dispatch"]);
    const intentId = await owner.as.mutation(api.setup.startPlan, { companyId: owner.companyId });
    await soon(t, 3);
    expect(await owner.as.mutation(api.setup.cancelPlan, { companyId: owner.companyId, intentId })).toEqual({ canceled: true });
    expect((await setupRow(t, owner.companyId)).attempt).toMatchObject({ state: "canceled" });
    expect(await owner.as.query(api.setup.purchase, { companyId: owner.companyId })).toBeNull();

    const other = await owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "essentials" });
    await soon(t, 3);
    await owner.as.mutation(api.billing.confirmIntent, { companyId: owner.companyId, intentId: other });
    await soon(t, 90);
    expect((await overview(owner)).access).toMatchObject({ state: "verified", planName: "Launch" });
    expect(await activationsOf(t, owner.companyId)).toEqual([]);
    expect(attaches()).toHaveLength(1);
    // The Owner builds when they choose, with nothing more to pay.
    expect((await owner.as.query(api.setup.preview, { companyId: owner.companyId }))!).toMatchObject({ ready: true, activate: null });
    await owner.as.mutation(api.setup.build, { companyId: owner.companyId });
    expect(await activationsOf(t, owner.companyId)).toHaveLength(1);
  });

  it("answers changed after the plan was accepted: access is kept, nothing is built from the older answers, and Build uses the new ones", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", ["retention"], { answers: { "services.cadence": "biweekly" } });
    await buyFromSetup(t, owner);
    const revision = (await setupRow(t, owner.companyId)).revision;
    await owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: revision, step: "context", answers: { "services.cadence": "monthly" } });
    await soon(t, 90);
    expect((await overview(owner)).access.planName).toBe("Operate");
    expect(await activationsOf(t, owner.companyId)).toEqual([]);
    expect(await owner.as.query(api.setup.purchase, { companyId: owner.companyId })).toMatchObject({ state: "resume", words: expect.stringMatching(/You changed your answers after choosing it/) });
    await owner.as.mutation(api.setup.build, { companyId: owner.companyId });
    await soon(t, 90);
    expect((await t.run((ctx) => ctx.db.get(owner.companyId)))!.retention!.followUpPlan).toMatchObject({ cadence: "monthly" });
    expect((await setupRow(t, owner.companyId)).attempt).toMatchObject({ state: "built" });
    expect(attaches()).toHaveLength(1);
  });

  it("a plan that ends before anything was built from it is never still called active, with nothing more to pay", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", ["retention"], { answers: { "services.cadence": "biweekly" } });
    await buyFromSetup(t, owner);
    const revision = (await setupRow(t, owner.companyId)).revision;
    await owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: revision, step: "context", answers: { "services.cadence": "monthly" } });
    await soon(t, 90);
    const purchase = () => owner.as.query(api.setup.purchase, { companyId: owner.companyId });
    expect(await purchase()).toMatchObject({ state: "resume", words: expect.stringMatching(/Your plan is active/) });
    // Refunded and ended in billing before the Owner came back to build.
    billing.customerFor(`company_${owner.companyId}`).plan = null;
    await sync(t, owner.companyId);
    expect(await purchase()).toBeNull();
    expect(await owner.as.query(api.setup.planReview, { companyId: owner.companyId })).toMatchObject({ needsPlan: true, current: null });
    expect(await activationsOf(t, owner.companyId)).toEqual([]);
    // The same plan started again in billing is not mistaken for this purchase.
    billing.customerFor(`company_${owner.companyId}`).plan = "operate";
    await sync(t, owner.companyId);
    expect(await purchase()).toBeNull();
    await owner.as.mutation(api.setup.build, { companyId: owner.companyId });
    expect((await setupRow(t, owner.companyId)).build).toBeDefined();
  });

  it("a plan refunded between the payment and its build builds nothing, and says nothing about retrying", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", ["retention"]);
    const intentId = await buyFromSetup(t, owner);
    // The payment is verified, and the plan is gone again before the build that follows it ran.
    for (let step = 0; step < 60 && (await setupRow(t, owner.companyId)).attempt?.state === "open"; step += 1) await soon(t, 1);
    const row = await setupRow(t, owner.companyId);
    await t.run((ctx) => ctx.db.patch(row._id, { build: undefined, attempt: { ...row.attempt!, state: "verified", verifiedAt: Date.now(), closedAt: undefined, activationId: undefined } }));
    billing.customerFor(`company_${owner.companyId}`).plan = null;
    await sync(t, owner.companyId);
    await t.action(internal.setup.runContinue, { companyId: owner.companyId, intentId });
    await soon(t, 400);
    expect((await setupRow(t, owner.companyId)).build).toBeUndefined();
    expect((await setupRow(t, owner.companyId)).attempt).toBeUndefined();
    expect(await owner.as.query(api.setup.purchase, { companyId: owner.companyId })).toBeNull();
  });

  it("leaving with Save and exit, or moving between steps, is not a change of answers", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", ["dispatch"], { step: "build" });
    await buyFromSetup(t, owner);
    await owner.as.mutation(api.setup.exit, { companyId: owner.companyId });
    await soon(t, 90);
    expect((await setupRow(t, owner.companyId)).attempt).toMatchObject({ state: "built" });
    // Leaving isn't finishing, and neither is visiting Home.
    expect((await overview(owner)).owner).toMatchObject({ state: "entered", completedAt: null, built: true });
  });

  it("no card: the hosted page's address is offered, the card is checked when it arrives, and the build follows", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe, card: false });
    await answer(owner, "recruiter", ["sales"]);
    await buyFromSetup(t, owner);
    await soon(t, 20);
    expect(await owner.as.query(api.setup.purchase, { companyId: owner.companyId })).toMatchObject({ state: "card", url: "https://checkout.stripe.test/setup", planName: "Launch" });
    expect(attaches()).toHaveLength(0);
    expect(stripe.state.platform.holds.size).toBe(0);
    stripe.addCard(owner.customerId!, { last4: "1881", expMonth: 4, expYear: 2031 });
    billing.seed(owner.companyId, { plan: null, cardOnFile: true });
    // The Owner never came back to the tab: the sweep asks billing.
    await t.mutation(internal.setup.sweepAttempts, {});
    await soon(t, 90);
    expect((await setupRow(t, owner.companyId)).attempt).toMatchObject({ state: "built" });
    expect(stripe.state.platform.holds.size).toBe(1);
    expect(attaches()).toHaveLength(1);
  });

  it("a declined card starts nothing, charges nothing and keeps every answer; a new try works", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe, answer: "insufficient_funds" });
    await answer(owner, "sales", ["retention"], { answers: { "services.cadence": "weekly" } });
    await buyFromSetup(t, owner);
    await soon(t, 30);
    const purchase = await owner.as.query(api.setup.purchase, { companyId: owner.companyId });
    expect(purchase).toMatchObject({ state: "failed", words: expect.stringMatching(/declined.*Nothing was charged/) });
    expect(attaches()).toHaveLength(0);
    expect(await activationsOf(t, owner.companyId)).toEqual([]);
    expect((await setupRow(t, owner.companyId)).answers["services.cadence"]).toBe("weekly");
    // Another card, another try: checked again, one hold for it, one build.
    stripe.state.platform.cardAnswers.clear();
    await buyFromSetup(t, owner);
    await soon(t, 90);
    expect((await setupRow(t, owner.companyId)).attempt).toMatchObject({ state: "built" });
    expect(attaches()).toHaveLength(1);
  });

  it("a bank that wants the card check approved doesn't stop a full plan: the payment asks the bank itself, and one build follows", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe, answer: "authentication_required" });
    await answer(owner, "sales", ["retention"]);
    await buyFromSetup(t, owner);
    await soon(t, 90);
    expect((await setupRow(t, owner.companyId)).attempt).toMatchObject({ state: "built" });
    expect(attaches()).toHaveLength(1);
    expect(await activationsOf(t, owner.companyId)).toHaveLength(1);
  });

  it("paid on the provider's own page: nothing is built while the page is open or left, one build once it is paid, and never a different plan", async () => {
    vi.stubEnv("BILLING_HOSTED_CHECKOUT", "first_plan,upgrade");
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", ["retention"]);
    const intentId = await buyFromSetup(t, owner);
    await soon(t, 30);
    const purchase = async () => (await owner.as.query(api.setup.purchase, { companyId: owner.companyId }))!;
    expect(await purchase()).toMatchObject({ state: "payment", hosted: true, url: "https://checkout.useautumn.com/c/co_1" });
    // Coming back without paying proves nothing, and the same purchase is given back, not a second page.
    await sync(t, owner.companyId);
    await soon(t, 10);
    expect(await activationsOf(t, owner.companyId)).toEqual([]);
    expect(await owner.as.mutation(api.setup.startPlan, { companyId: owner.companyId })).toBe(intentId);
    expect(billing.state.pages).toHaveLength(1);
    // Setting Retention aside makes Launch enough. The open page is for Operate, so Launch isn't started beside it.
    await answer(owner, "sales", ["retention"], { deferred: ["retention"] });
    expect(await refusal(owner.as.mutation(api.setup.startPlan, { companyId: owner.companyId, plan: "essentials" }))).toMatch(/already (under way|open)/);
    await answer(owner, "sales", ["retention"], { deferred: [] });

    billing.payPage(owner.companyId);
    await sync(t, owner.companyId);
    await soon(t, 90);
    expect((await setupRow(t, owner.companyId)).attempt).toMatchObject({ state: "built" });
    expect(await activationsOf(t, owner.companyId)).toHaveLength(1);
    expect(attaches()).toHaveLength(1);
  });

  it("the free trial from setup with hosted checkout on: one card page, the $1.00 hold, then the build, and no second checkout", async () => {
    vi.stubEnv("BILLING_HOSTED_CHECKOUT", "first_plan,recruiter_start,upgrade,credits,messaging");
    delete process.env.FREE_TRIAL;
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe, card: false });
    await answer(owner, "sales", ["retention"]);
    await buyFromSetup(t, owner);
    await soon(t, 20);
    const purchase = () => owner.as.query(api.setup.purchase, { companyId: owner.companyId });
    expect(await purchase()).toMatchObject({ state: "card", hosted: true, url: "https://checkout.stripe.test/setup" });
    stripe.addCard(owner.customerId!, { last4: "4242", expMonth: 4, expYear: 2031 });
    billing.seed(owner.companyId, { plan: null, cardOnFile: true });
    await sync(t, owner.companyId);
    await soon(t, 90);
    expect((await setupRow(t, owner.companyId)).attempt).toMatchObject({ state: "built" });
    expect([...stripe.state.platform.holds.values()].map((hold) => hold.status)).toEqual(["canceled"]);
    expect(attaches().map((call) => call.body.redirect_mode)).toEqual(["if_required"]);
    expect(billing.state.pages).toHaveLength(0);
    expect(billing.customerFor(`company_${owner.companyId}`).invoices).toEqual([]);
  });

  it("a plan page opened in Plan & Usage is never taken for setup's own", async () => {
    vi.stubEnv("BILLING_HOSTED_CHECKOUT", "first_plan,upgrade");
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", ["retention"]);
    const other = await owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "essentials" });
    await soon(t, 5);
    const shown = (await owner.as.query(api.billing.intent, { companyId: owner.companyId, intentId: other }))!;
    await owner.as.mutation(api.billing.confirmIntent, { companyId: owner.companyId, intentId: other, expectedTotalCents: shown.preview!.dueNowCents });
    await soon(t, 30);
    expect(await refusal(owner.as.mutation(api.setup.startPlan, { companyId: owner.companyId }))).toMatch(/Another plan purchase is already open/);
    expect((await setupRow(t, owner.companyId)).attempt).toBeUndefined();
    billing.payPage(owner.companyId);
    await sync(t, owner.companyId);
    await soon(t, 60);
    expect((await overview(owner)).access.planName).toBe("Launch");
    expect(await activationsOf(t, owner.companyId)).toEqual([]);
  });

  it("billing goes quiet after the charge: nothing is sent twice, and the build follows once it answers", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", ["quality"]);
    // Autumn takes the purchase and its answer is lost on the way back.
    billing.state.loseAnswer.push("/v1/billing.attach");
    await buyFromSetup(t, owner);
    await soon(t, 30);
    expect(await activationsOf(t, owner.companyId)).toEqual([]);
    expect((await owner.as.query(api.setup.purchase, { companyId: owner.companyId }))!.state).toMatch(/checking|confirming/);
    // No sweep, webhook or open page is needed: billing's own second try reads the plan as soon as it is answered.
    await soon(t, 180);
    expect((await overview(owner)).access.planName).toBe("Operate");
    expect((await setupRow(t, owner.companyId)).attempt).toMatchObject({ state: "built" });
    expect(await activationsOf(t, owner.companyId)).toHaveLength(1);
    expect(billing.customerFor(`company_${owner.companyId}`).invoices).toHaveLength(1);
  });

  it("the build after payment fails: the plan stays, the Owner is told there is nothing more to pay, and Retry setup works", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", ["dispatch"]);
    await t.run((ctx) => ctx.db.patch(owner.companyId, { pausedAgents: ["sales"] }));
    await buyFromSetup(t, owner);
    await soon(t, 400);
    const purchase = (await owner.as.query(api.setup.purchase, { companyId: owner.companyId }))!;
    expect(purchase).toMatchObject({ state: "resume", words: expect.stringMatching(/Your plan is active and paid.*nothing more to pay/) });
    expect(await activationsOf(t, owner.companyId)).toEqual([]);
    await t.run((ctx) => ctx.db.patch(owner.companyId, { pausedAgents: [] }));
    await owner.as.mutation(api.setup.build, { companyId: owner.companyId });
    expect(await activationsOf(t, owner.companyId)).toHaveLength(1);
    expect(attaches()).toHaveLength(1);
  });

  it("two clicks or two tabs get the same purchase, and a different plan can't be started beside one under way", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe, card: false });
    await answer(owner, "sales", ["dispatch"]);
    const first = await owner.as.mutation(api.setup.startPlan, { companyId: owner.companyId });
    expect(await owner.as.mutation(api.setup.startPlan, { companyId: owner.companyId })).toBe(first);
    await soon(t, 3);
    await owner.as.mutation(api.billing.confirmIntent, { companyId: owner.companyId, intentId: first });
    await soon(t, 10);
    // Sent, and waiting for a card: the same purchase still, and no other plan beside it.
    expect(await owner.as.mutation(api.setup.startPlan, { companyId: owner.companyId })).toBe(first);
    expect(await refusal(owner.as.mutation(api.setup.startPlan, { companyId: owner.companyId, plan: "operate" }))).toMatch(/already under way/);
    expect(await owner.as.mutation(api.setup.cancelPlan, { companyId: owner.companyId, intentId: first })).toEqual({ canceled: false });
  });

  it("never drops an outcome for a cheaper plan: Launch is refused until the Owner sets Retention aside, and it comes back later", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", ["retention"]);
    expect(await refusal(owner.as.mutation(api.setup.startPlan, { companyId: owner.companyId, plan: "essentials" }))).toMatch(/Launch doesn't include bring customers back.*or choose Operate/);
    const { revision } = await setupRow(t, owner.companyId);
    await owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: revision, step: "build", deferred: ["retention"] });
    await buyFromSetup(t, owner, "essentials");
    await soon(t, 90);
    let status = await overview(owner);
    expect(status.access.planName).toBe("Launch");
    expect(status.outcomes.find((row) => row.id === "retention")).toMatchObject({ stage: "deferred", chosen: true, evidence: [] });
    expect((await tasksOf(t, owner.companyId)).filter((row) => row.agent === "retention")).toEqual([]);
    // Taken up again on Launch: it names the plan it needs, and nothing is prepared for it.
    await owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: (await setupRow(t, owner.companyId)).revision, step: "result", deferred: [] });
    status = await overview(owner);
    expect(status.outcomes.find((row) => row.id === "retention")).toMatchObject({ stage: "needs_plan", words: expect.stringMatching(/needs Operate/) });
    // The upgrade is prorated by billing, so no amount is guessed before it answers.
    const review = (await owner.as.query(api.setup.planReview, { companyId: owner.companyId }))!;
    expect(review).toMatchObject({ upgrading: true, current: { name: "Launch", leavesOut: ["retention"] }, options: [{ plan: "operate", dueTodayCents: null }] });
    await buyFromSetup(t, owner);
    await soon(t, 90);
    expect((await overview(owner)).outcomes.find((row) => row.id === "retention")).toMatchObject({ stage: "ready_for_review" });
    // The same batch went on: nothing Sales made was made again.
    expect(await activationsOf(t, owner.companyId)).toHaveLength(1);
    expect((await t.run((ctx) => ctx.db.query("bookingExperiences").collect())).filter((row) => row.companyId === owner.companyId)).toHaveLength(1);
  });

  it("an Owner whose plan already covers it is never asked to pay or to verify a card", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe, plan: "operate" });
    await answer(owner, "sales", ["retention", "quality"]);
    expect(await owner.as.query(api.setup.planReview, { companyId: owner.companyId })).toMatchObject({ needsPlan: false, state: "covered" });
    expect(await refusal(owner.as.mutation(api.setup.startPlan, { companyId: owner.companyId }))).toMatch(/already includes this/);
    await owner.as.mutation(api.setup.build, { companyId: owner.companyId });
    expect(attaches()).toHaveLength(0);
    expect(stripe.state.platform.holds.size).toBe(0);
  });

  it("only this company's Owner can start or close its purchase, and another company's purchase proves nothing", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    const other = await newOwner(t, { stripe, subject: "owner-b", name: "Second Company" });
    await answer(owner, "sales", []);
    await answer(other, "sales", []);
    const manager = await addMember(t, owner.as, owner.companyId, "manager-a", "manager");
    expect(await refusal(manager.mutation(api.setup.startPlan, { companyId: owner.companyId }))).toMatch(/Not allowed/);
    expect(await manager.query(api.setup.planReview, { companyId: owner.companyId })).toBeNull();
    expect(await manager.query(api.setup.purchase, { companyId: owner.companyId })).toBeNull();
    const theirs = await other.as.mutation(api.setup.startPlan, { companyId: other.companyId });
    expect(await owner.as.mutation(api.setup.cancelPlan, { companyId: owner.companyId, intentId: theirs })).toEqual({ canceled: false });
    // A row pointed at another company's purchase, however it got there, never builds.
    await owner.as.mutation(api.setup.startPlan, { companyId: owner.companyId });
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("companySetups").withIndex("by_company", (q) => q.eq("companyId", owner.companyId)).first())!;
      await ctx.db.patch(row._id, { attempt: { ...row.attempt!, intentId: theirs } });
      await ctx.db.patch(theirs, { stage: "done" });
    });
    billing.seed(owner.companyId, { plan: "essentials", grant: 400 });
    await sync(t, owner.companyId);
    await soon(t, 30);
    expect(await activationsOf(t, owner.companyId)).toEqual([]);
  });

  it("a payment confirmed long after it was started gives access and asks the Owner to build", async () => {
    const t = start();
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", []);
    await buyFromSetup(t, owner);
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("companySetups").withIndex("by_company", (q) => q.eq("companyId", owner.companyId)).first())!;
      await ctx.db.patch(row._id, { attempt: { ...row.attempt!, expiresAt: Date.now() - 1 } });
    });
    await soon(t, 60);
    expect((await overview(owner)).access.planName).toBe("Launch");
    expect((await setupRow(t, owner.companyId)).attempt).toMatchObject({ state: "resume", note: expect.stringMatching(/confirmed later than expected/) });
    expect(await activationsOf(t, owner.companyId)).toEqual([]);
  });
});
