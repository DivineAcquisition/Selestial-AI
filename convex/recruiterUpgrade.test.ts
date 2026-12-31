/**
 * @vitest-environment edge-runtime
 *
 * Phase 1 of the platform review (docs/platform-review/README.md): a company that bought Recruiter on its own,
 * against the stand-in for Autumn (tests/fakeAutumn.ts, which prorates an upgrade the way Stripe does by default).
 *
 *  - Moving to Operate changes the one subscription; what is due now is the provider's prorated amount, never a
 *    flat difference of the two monthly prices; nothing unlocks until Autumn's record says so.
 *  - An abandoned upgrade leaves Recruiter exactly as it was.
 *  - First work the Recruiter plan left out ("not on your plan") follows the plan's changes, and runs only when
 *    the Owner starts it: an upgrade never restarts work on its own.
 *  - The Recruiter plan sends recruiting messages only, whatever the charging switch and the route.
 *
 * None of this exercises Autumn or Stripe themselves: their real proration and checkout remain to be checked in
 * the sandbox (docs/launch/readiness.md, "Provider shapes to confirm").
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush as flushDispatch, setup as dispatchSetup } from "../tests/dispatchHarness";
import { addMember, company, NOW, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { Actor } from "./lib/events";
import { agentVerdict } from "./lib/billing/access";
import { queueMessage } from "./lib/messaging/outbox";

const DAY = 86_400_000;
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
/** The background work as the server runs it, with time moving forward a little at a time and no page open. */
async function drain(t: T, rounds = 30, stepMs = 20_000) {
  for (let i = 0; i < rounds; i += 1) {
    vi.advanceTimersByTime(stepMs);
    await t.finishInProgressScheduledFunctions();
  }
}

async function recruiterCompany(fields: Parameters<typeof billing.seed>[1] = {}) {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  billing.seed(owner.companyId, { plan: "recruiter", grant: 300, invoices: [{ id: "inv_1", plan_ids: ["recruiter"], status: "paid", total: 39, currency: "usd", created_at: NOW - 20 * DAY, hosted_invoice_url: null }], ...fields });
  await sync(t, owner.companyId);
  return { t, ...owner };
}

async function upgrade(s: Awaited<ReturnType<typeof recruiterCompany>>) {
  const intentId = await s.as.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: "operate" });
  await drain(s.t, 3);
  const shown = (await s.as.query(api.billing.intent, { companyId: s.companyId, intentId }))!;
  await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId });
  await drain(s.t, 3);
  return { intentId, shown };
}

const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");
const tasksOf = (t: T) => t.run(async (ctx) => Object.fromEntries((await ctx.db.query("activationTasks").collect()).map((row) => [row.template, row])));

describe("a Recruiter-only company moving to Operate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.MESSAGING_PROVIDER = "mock";
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.MESSAGING_PROVIDER;
    delete process.env.EMAIL_PROVIDER;
  });

  it("changes the one subscription, shows the provider's prorated charge and the next price, and unlocks only from Autumn's record", async () => {
    // With no early-user place on offer (switched off here), the upgrade is to Operate's full price.
    process.env.EARLY_OFFER = "off";
    // Ten days of the Recruiter month are left: the upgrade costs a third of the difference now, not $230.
    const s = await recruiterCompany({ periodEnd: NOW + 10 * DAY });
    expect(agentVerdict((await s.t.run((ctx) => ctx.db.get(s.companyId)))!, "sales").ok).toBe(false);
    const { intentId, shown } = await upgrade(s);
    // The amount is the provider's, read from its preview: about $76.67 for ten days left (a minute has passed).
    expect(shown.preview).toMatchObject({ nextCycleCents: 299_00, lostAgents: [] });
    expect(shown.preview!.dueNowCents).toBeGreaterThanOrEqual(75_67);
    expect(shown.preview!.dueNowCents).toBeLessThanOrEqual(76_67);
    expect(shown.preview!.lines.reduce((sum, line) => sum + line.cents, 0)).toBe(shown.preview!.dueNowCents);
    expect(shown.preview!.dueNowCents).not.toBe(299_00 - 69_00);
    expect(shown.offer).toBeNull();
    expect(attaches()).toHaveLength(1);
    expect(attaches()[0]).toMatchObject({ key: `intent:${intentId}`, body: { plan_id: "operate", customer_id: `company_${s.companyId}` } });
    // One customer, one plan: the Recruiter subscription was replaced, not joined by a second one.
    expect(billing.state.customers.size).toBe(1);
    expect(billing.customerFor(`company_${s.companyId}`).plan).toBe("operate");
    const company = (await s.t.run((ctx) => ctx.db.get(s.companyId)))!;
    expect(company.plan).toBe("operate");
    expect(agentVerdict(company, "sales").ok).toBe(true);
    // Refreshing, reopening or confirming again buys nothing more.
    expect(await refusal(s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId }))).toMatch(/already confirmed/);
    expect(await refusal(s.as.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: "operate" }))).toMatch(/already on Operate/);
    expect(attaches()).toHaveLength(1);
  });

  it("offers a Recruiter subscriber the $249 early-user price on the upgrade while places remain, and claims the place on payment", async () => {
    const s = await recruiterCompany({ periodEnd: NOW + 10 * DAY });
    expect(await s.as.query(api.earlyOffer.mine, { companyId: s.companyId })).toMatchObject({ kind: "available", monthlyCents: 249_00 });
    const { intentId, shown } = await upgrade(s);
    expect(shown).toMatchObject({ offer: "early", preview: { nextCycleCents: 249_00 } });
    // Prorated by the provider against $249, not $299: about $60.00 for ten days left.
    expect(shown.preview!.dueNowCents).toBeGreaterThanOrEqual(59_00);
    expect(shown.preview!.dueNowCents).toBeLessThanOrEqual(60_00);
    expect(attaches()).toHaveLength(1);
    expect(attaches()[0]).toMatchObject({ key: `intent:${intentId}`, body: { plan_id: "operate_early_249" } });
    expect(billing.customerFor(`company_${s.companyId}`).plan).toBe("operate_early_249");
    const company = (await s.t.run((ctx) => ctx.db.get(s.companyId)))!;
    expect(company.plan).toBe("operate");
    const place = await s.t.run(async (ctx) => (await ctx.db.query("earlyOffers").collect()).find((row) => row.companyId === s.companyId));
    expect(place).toMatchObject({ state: "claimed" });
    expect(await s.as.query(api.earlyOffer.mine, { companyId: s.companyId })).toMatchObject({ kind: "active", monthlyCents: 249_00 });
  });

  it("does not offer the early-user price to a company that paid for Operate before it went down to Recruiter", async () => {
    const s = await recruiterCompany({ invoices: [{ id: "inv_old", plan_ids: ["operate"], status: "paid", total: 299, currency: "usd", created_at: NOW - 90 * DAY, hosted_invoice_url: null }, { id: "inv_1", plan_ids: ["recruiter"], status: "paid", total: 39, currency: "usd", created_at: NOW - 20 * DAY, hosted_invoice_url: null }] });
    expect(await s.as.query(api.earlyOffer.mine, { companyId: s.companyId })).toEqual({ kind: "none" });
    const { shown } = await upgrade(s);
    expect(shown.offer).toBeNull();
    expect(attaches()[0]).toMatchObject({ body: { plan_id: "operate" } });
  });

  it("keeps Recruiter, and nothing more, when the upgrade's payment page is abandoned", async () => {
    const s = await recruiterCompany({ cardOnFile: false });
    const { intentId } = await upgrade(s);
    expect(await s.as.query(api.billing.intent, { companyId: s.companyId, intentId })).toMatchObject({ stage: "payment_needed", url: expect.stringContaining("checkout") });
    await sync(s.t, s.companyId);
    const company = (await s.t.run((ctx) => ctx.db.get(s.companyId)))!;
    expect(company.plan).toBe("recruiter");
    expect(agentVerdict(company, "recruiter").ok).toBe(true);
    expect(agentVerdict(company, "sales").ok).toBe(false);
  });

  it("lets the Owner start, after an upgrade, the first work the Recruiter plan left out, and never starts it alone", async () => {
    const s = await recruiterCompany();
    let { revision } = await s.as.mutation(api.setup.save, { companyId: s.companyId, expectedRevision: 0, step: "team", methods: ["manual"], facts: { "company.areas": "Austin", "services.categories": ["residential"], "contact.phone": "(512) 555-0100" } });
    ({ revision } = await s.as.mutation(api.setup.save, { companyId: s.companyId, expectedRevision: revision, step: "priority", priority: "recruiter", secondary: ["sales", "retention"] }));
    await s.as.mutation(api.setup.save, { companyId: s.companyId, expectedRevision: revision, step: "review", confirmContext: true });
    const { activationId } = await s.as.mutation(api.activation.start, { companyId: s.companyId, source: "workspace" });
    await drain(s.t);
    let tasks = await tasksOf(s.t);
    // Recruiter's own first work is real: a drafted role with its application form, waiting for the Owner's review.
    expect(tasks["recruiter.role_draft"]).toMatchObject({ state: "ready_for_review" });
    expect(tasks["recruiter.role_draft"].outputs.length).toBeGreaterThan(0);
    expect(tasks["sales.faq_answers"]).toMatchObject({ state: "unavailable", blocker: { kind: "plan", words: "Sales isn't part of the Recruiter plan." } });

    await upgrade(s);
    await drain(s.t, 3);
    tasks = await tasksOf(s.t);
    // The words follow the plan; nothing was queued, tried or charged by the upgrade itself.
    expect(tasks["sales.faq_answers"]).toMatchObject({ state: "unavailable", attempts: 0, outputs: [], blocker: { kind: "plan", action: { label: "Start this work" } } });
    expect(tasks["sales.faq_answers"].blocker!.words).toMatch(/Sales joined your plan/);
    expect(tasks["recruiter.role_draft"]).toMatchObject({ state: "ready_for_review" });
    const home = (await s.as.query(api.activation.current, { companyId: s.companyId }))!.activation!;
    expect(home.tasks.find((row) => row.title === tasks["sales.faq_answers"].title)).toMatchObject({ canStart: true });
    expect(home.tasks.find((row) => row.title === tasks["recruiter.role_draft"].title)).toMatchObject({ canStart: false });
    // Re-checking again changes nothing.
    await s.t.mutation(internal.activation.reevaluate, { companyId: s.companyId });
    expect((await tasksOf(s.t))["sales.faq_answers"]).toEqual(tasks["sales.faq_answers"]);

    // Only the Owner starts it.
    const manager = await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    expect(await refusal(manager.mutation(api.activation.retry, { companyId: s.companyId, taskId: tasks["sales.faq_answers"]._id }))).toMatch(/Not allowed/);
    await s.as.mutation(api.activation.retry, { companyId: s.companyId, taskId: tasks["sales.faq_answers"]._id });
    await drain(s.t);
    const started = (await tasksOf(s.t))["sales.faq_answers"];
    expect(["ready_for_review", "completed", "waiting_info"]).toContain(started.state);
    expect(started.steps.map((step) => step.words)).toContain("You started it after Sales joined your plan.");
    expect((await s.t.run((ctx) => ctx.db.get(activationId)))!.status).not.toBe("canceled");
    // Retention, which the Owner did not start, is still waiting for them.
    expect((await tasksOf(s.t))["retention.follow_up_plan"]).toMatchObject({ state: "unavailable", attempts: 0 });
  });

  it("puts the words back when the plan stops including the work, and refuses to start it then", async () => {
    const s = await recruiterCompany();
    let { revision } = await s.as.mutation(api.setup.save, { companyId: s.companyId, expectedRevision: 0, step: "team", methods: ["manual"], facts: { "company.areas": "Austin", "services.categories": ["residential"], "contact.phone": "(512) 555-0100" } });
    ({ revision } = await s.as.mutation(api.setup.save, { companyId: s.companyId, expectedRevision: revision, step: "priority", priority: "recruiter", secondary: ["sales"] }));
    await s.as.mutation(api.setup.save, { companyId: s.companyId, expectedRevision: revision, step: "review", confirmContext: true });
    await s.as.mutation(api.activation.start, { companyId: s.companyId, source: "workspace" });
    await drain(s.t);
    await upgrade(s);
    await drain(s.t, 3);
    // Autumn reports the plan ended (a cancellation reached the end of its period).
    billing.customerFor(`company_${s.companyId}`).plan = null;
    await sync(s.t, s.companyId);
    await drain(s.t, 3);
    const task = (await tasksOf(s.t))["sales.faq_answers"];
    expect(task).toMatchObject({ state: "unavailable", blocker: { kind: "plan", words: "Sales needs an active plan." } });
    expect(await refusal(s.as.mutation(api.activation.retry, { companyId: s.companyId, taskId: task._id }))).toBe("Sales needs an active plan.");
  });
});

describe("what the Recruiter plan sends", () => {
  const DISPATCH: Actor = { kind: "agent", agent: "dispatch" };
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    // Charging for messages is off: the documented default (docs/billing/03-messaging-billing.md).
    delete process.env.MESSAGING_BILLING;
  });
  afterEach(() => undo());

  it("sends recruiting messages only, even with message charging switched off", async () => {
    const s = await dispatchSetup(["Lena"]);
    billing.seed(s.companyId, { plan: "recruiter", grant: 300 });
    await sync(s.t, s.companyId);
    const queue = (purpose: "reminder" | "onboarding_reminder", key: string) =>
      s.t.run(async (ctx) => queueMessage(ctx, { companyId: s.companyId, purpose, cleaner: (await ctx.db.get(s.cleaners.Lena))!, body: "Alpha Cleaning: a note for you.", dedupeKey: key, actor: DISPATCH }));
    const reminder = await queue("reminder", "plan-scope-1");
    const onboarding = await queue("onboarding_reminder", "plan-scope-2");
    await flushDispatch(s.t);
    const [visit, hiring] = await s.t.run(async (ctx) => [await ctx.db.get(reminder._id), await ctx.db.get(onboarding._id)]);
    expect(visit).toMatchObject({ status: "not_sent", refusal: "no_plan", problem: expect.stringContaining("isn't part of the Recruiter plan") });
    expect(hiring!.status).not.toBe("not_sent");
  });
});
