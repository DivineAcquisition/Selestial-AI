/**
 * @vitest-environment edge-runtime
 *
 * Who may buy each plan (convex/subscriptions.ts, lib/subscriptions/release.ts), against the stand-in for Autumn.
 * Expand and Enterprise are never bought from their waitlists by any route; Essentials opens to the public only through
 * the audited release control; the public pricing read never carries Expand's internal price.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, person, refusal, start, staffWith, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const ADMIN = { subject: "staff-admin", email: "staff-admin@example.com", name: "Staff Admin" };
const PLAIN = { subject: "staff-plain", email: "staff-plain@example.com", name: "Staff Plain" };

async function staff(t: T, who = ADMIN, capabilities: "billing.adjust"[] = ["billing.adjust"]) {
  await staffWith(t, who, capabilities);
  return t.withIdentity(person(who.subject, { email: who.email, name: who.name }));
}

async function intentOf(t: T, intentId: Id<"billingIntents">) {
  return t.run(async (ctx) => (await ctx.db.get(intentId))!);
}

describe("plan availability", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("shows the public only what it may see: Essentials hidden until released, Expand and Enterprise on waitlists, no internal price", async () => {
    const t = start();
    const pricing = await t.query(api.subscriptions.pricing, {});
    const byId = Object.fromEntries(pricing.plans.map((plan) => [plan.id, plan]));
    expect(byId.essentials).toMatchObject({ shown: false, cta: "none" });
    expect(byId.operate).toMatchObject({ shown: true, cta: "checkout", monthlyCents: 29900, monthlyCredits: 5000 });
    expect(byId.expand).toMatchObject({ shown: true, cta: "waitlist", monthlyCents: null });
    expect(byId.enterprise).toMatchObject({ shown: true, cta: "waitlist", monthlyCents: null, monthlyCredits: null });
    expect(JSON.stringify(pricing)).not.toMatch(/69900|699/);
  });

  it("never sells Expand from its waitlist, whoever asks and however", async () => {
    const t = start();
    const owner = await company(t, "owner-x", "Xenon Cleaning");
    expect(await refusal(owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "expand" }))).toMatch(/Expand isn't open to new companies yet\. Join the Expand waitlist/);
    // A Selestial test company can't either: the waitlist state opens to nobody.
    await t.run((ctx) => ctx.db.patch(owner.companyId, { excludeFromCounts: true }));
    expect(await refusal(owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "expand" }))).toMatch(/waitlist/);
    // No purchase reached the provider, and no intent was opened.
    expect(billing.state.calls.filter((call) => call.path.includes("attach"))).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("billingIntents").collect())).toEqual([]);
  });

  it("keeps Expand for a company already on it, with its price", async () => {
    const t = start();
    const owner = await company(t, "owner-e", "Echo Cleaning");
    billing.seed(owner.companyId, { plan: "expand" });
    await sync(t, owner.companyId);
    const view = await owner.as.query(api.billing.planAndUsage, { companyId: owner.companyId });
    expect(view.catalog.plans.find((plan) => plan.id === "expand")).toMatchObject({ monthlyCents: 69900, onSale: false });
  });

  it("opens Expand by invitation only to the invited company, once the Owner reviewed its economics", async () => {
    const t = start();
    const admin = await staff(t);
    const invited = await company(t, "owner-i", "Invited Cleaning");
    const other = await company(t, "owner-o", "Other Cleaning");
    expect(await refusal(admin.mutation(api.subscriptions.setRelease, { plan: "expand", state: "invitation_only", reason: "Opening to the first waitlist companies" }))).toMatch(/reviewed its economics/);
    await admin.mutation(api.subscriptions.setRelease, { plan: "expand", state: "invitation_only", reason: "Opening to the first waitlist companies", expandEconomicsReviewed: true });
    await t.run(async (ctx) => {
      await ctx.db.insert("waitlistEntries", { plan: "expand", email: "owner-i@example.com", name: "Owner I", companyName: "Invited Cleaning", teamSize: "30_74", locations: "2_3", platform: "jobber", reasons: ["new_locations"], companyId: invited.companyId, source: "app", consent: { waitlistAt: NOW, wording: "test" }, qualification: "qualified", notes: [], invitation: { state: "invited", at: NOW, companyId: invited.companyId }, submissions: 1, createdAt: NOW, updatedAt: NOW });
    });
    expect(await refusal(other.as.mutation(api.billing.startPlanChange, { companyId: other.companyId, plan: "expand" }))).toMatch(/invitation only/);
    const intentId = await invited.as.mutation(api.billing.startPlanChange, { companyId: invited.companyId, plan: "expand" });
    await settle(t);
    expect((await intentOf(t, intentId)).stage).toBe("awaiting_confirmation");
    // Still not on the public page with a price.
    const pricing = await t.query(api.subscriptions.pricing, {});
    expect(pricing.plans.find((plan) => plan.id === "expand")).toMatchObject({ cta: "waitlist", monthlyCents: null });
  });

  it("sells Essentials only to Selestial's test companies in internal testing, then to everyone once released", async () => {
    delete process.env.FREE_TRIAL; // on, as in production
    const t = start();
    const owner = await company(t, "owner-n", "November Cleaning");
    const tester = await company(t, "owner-t", "Test Cleaning");
    await t.run((ctx) => ctx.db.patch(tester.companyId, { excludeFromCounts: true }));
    expect(await refusal(owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "essentials" }))).toMatch(/Launch isn't available to new companies yet/);
    const testIntent = await tester.as.mutation(api.billing.startPlanChange, { companyId: tester.companyId, plan: "essentials" });
    await settle(t);
    expect((await intentOf(t, testIntent)).stage).toBe("awaiting_confirmation");

    const admin = await staff(t);
    expect(await refusal(admin.mutation(api.subscriptions.setRelease, { plan: "essentials", state: "public", reason: "Autumn plan pushed and checked" }))).toMatch(/checkout was verified/);
    await admin.mutation(api.subscriptions.setRelease, { plan: "essentials", state: "public", reason: "Autumn plan pushed and checked", checkoutVerified: true });
    const intentId = await owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "essentials" });
    await settle(t);
    const intent = await intentOf(t, intentId);
    expect(intent).toMatchObject({ stage: "awaiting_confirmation", planId: "essentials" });
    // The 7-day trial, and no early-user price, on Essentials.
    expect(intent.trialDays).toBe(7);
    expect(intent.offer).toBeUndefined();
    const pricing = await t.query(api.subscriptions.pricing, {});
    expect(pricing).toMatchObject({ operateTrialDays: 7, launchTrialDays: 7 });
    expect(pricing.plans.find((plan) => plan.id === "essentials")).toMatchObject({ shown: true, cta: "checkout", monthlyCents: 14900, monthlyCredits: 1500 });
  });

  it("releases from an operator's terminal under the same rules, recorded against a named staff member", async () => {
    const t = start();
    const owner = await company(t, "owner-o", "Oscar Cleaning");
    await staffWith(t, ADMIN, ["billing.adjust"]);
    await staffWith(t, PLAIN, []);
    const run = (args: { staffEmail: string; checkoutVerified?: boolean }) => t.mutation(internal.subscriptions.setReleaseAsOperator, { plan: "essentials", state: "public", reason: "Launch plan live in Autumn and Stripe", ...args });
    expect(await refusal(run({ staffEmail: "nobody@example.com", checkoutVerified: true }))).toMatch(/No active staff member/);
    expect(await refusal(run({ staffEmail: PLAIN.email, checkoutVerified: true }))).toMatch(/billing\.adjust/);
    expect(await refusal(run({ staffEmail: ADMIN.email }))).toMatch(/checkout was verified/);
    expect(await refusal(owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "essentials" }))).toMatch(/isn't available to new companies yet/);

    const result = await run({ staffEmail: "  Staff-Admin@Example.com ", checkoutVerified: true });
    expect(result.changed).toBe(true);
    expect(result.exemptionsGranted).not.toBeNull();
    const adminId = await t.run(async (ctx) => (await ctx.db.query("staff").withIndex("by_email", (q) => q.eq("email", ADMIN.email)).first())!._id);
    const events = await t.run((ctx) => ctx.db.query("planReleaseEvents").collect());
    expect(events).toMatchObject([{ plan: "essentials", from: "internal_testing", to: "public", by: adminId, reason: "Launch plan live in Autumn and Stripe" }]);
    const intentId = await owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "essentials" });
    await settle(t);
    expect((await intentOf(t, intentId)).stage).toBe("awaiting_confirmation");
    // Running it again changes nothing.
    expect(await run({ staffEmail: ADMIN.email, checkoutVerified: true })).toEqual({ changed: false, exemptionsGranted: null });
  });

  it("launches Essentials once at deploy, and never undoes a later withdrawal", async () => {
    const t = start();
    const owner = await company(t, "owner-l", "Lima Cleaning");
    expect(await refusal(t.mutation(internal.subscriptions.launchEssentialsOnce, {}))).toMatch(/No active staff member/);
    await staffWith(t, PLAIN, []);
    await staffWith(t, ADMIN, ["billing.adjust"]);
    const first = await t.mutation(internal.subscriptions.launchEssentialsOnce, {});
    expect(first).toMatchObject({ changed: true, note: `Recorded against ${ADMIN.email}.` });
    expect(first.exemptionsGranted).not.toBeNull();
    const intentId = await owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "essentials" });
    await settle(t);
    expect((await intentOf(t, intentId)).stage).toBe("awaiting_confirmation");
    // Staff pull it back; the next deploy leaves it alone.
    await t.mutation(internal.subscriptions.setReleaseAsOperator, { plan: "essentials", state: "internal_testing", reason: "Pulled back for a fix", staffEmail: ADMIN.email });
    expect(await t.mutation(internal.subscriptions.launchEssentialsOnce, {})).toMatchObject({ changed: false });
    expect((await t.query(api.subscriptions.pricing, {})).plans.find((plan) => plan.id === "essentials")).toMatchObject({ shown: false });
  });

  it("opens Essentials' internal testing to a company staff marked internal, and only while testing", async () => {
    const t = start();
    const marked = await company(t, "owner-i", "Internal Cleaning");
    const admin = await staff(t);
    const staffId = await t.run(async (ctx) => (await ctx.db.query("staff").first())!._id);
    await t.run((ctx) => ctx.db.insert("internalCompanyMarks", { companyId: marked.companyId, internal: true, by: staffId, note: "Selestial's own test company", at: NOW }));
    const intentId = await marked.as.mutation(api.billing.startPlanChange, { companyId: marked.companyId, plan: "essentials" });
    await settle(t);
    expect((await intentOf(t, intentId)).stage).toBe("awaiting_confirmation");

    // The mark opens internal testing only: a draft plan stays closed.
    await admin.mutation(api.subscriptions.setRelease, { plan: "essentials", state: "draft", reason: "Pulled back for a fix" });
    expect(await refusal(marked.as.mutation(api.billing.startPlanChange, { companyId: marked.companyId, plan: "essentials" }))).toMatch(/isn't available to new companies yet/);

    // Unmarking closes it again.
    await admin.mutation(api.subscriptions.setRelease, { plan: "essentials", state: "internal_testing", reason: "Fix shipped, testing again" });
    await t.run((ctx) => ctx.db.insert("internalCompanyMarks", { companyId: marked.companyId, internal: false, by: staffId, note: "Testing finished", at: NOW + 1 }));
    expect(await refusal(marked.as.mutation(api.billing.startPlanChange, { companyId: marked.companyId, plan: "essentials" }))).toMatch(/isn't available to new companies yet/);
  });

  it("lets a Launch company move up to Operate now, as an upgrade of the same subscription", async () => {
    const t = start();
    const owner = await company(t, "owner-up", "Upgrade Cleaning");
    billing.seed(owner.companyId, { plan: "essentials" });
    await sync(t, owner.companyId);
    const intentId = await owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "operate" });
    await settle(t);
    const intent = await intentOf(t, intentId);
    expect(intent).toMatchObject({ stage: "awaiting_confirmation", planId: "operate" });
    expect(intent.trialDays).toBeUndefined();
    expect(intent.preview?.nextCycleCents).toBe(299_00);
  });

  it("refuses at confirmation a plan withdrawn since its preview, and sends nothing", async () => {
    const t = start();
    const tester = await company(t, "owner-w", "Withdrawn Cleaning");
    await t.run((ctx) => ctx.db.patch(tester.companyId, { excludeFromCounts: true }));
    const intentId = await tester.as.mutation(api.billing.startPlanChange, { companyId: tester.companyId, plan: "essentials" });
    await settle(t);
    const admin = await staff(t);
    await admin.mutation(api.subscriptions.setRelease, { plan: "essentials", state: "draft", reason: "Pulled back for a fix" });
    expect(await refusal(tester.as.mutation(api.billing.confirmIntent, { companyId: tester.companyId, intentId }))).toMatch(/isn't available to new companies yet/);
    expect(billing.state.calls.filter((call) => call.path.endsWith("/attach"))).toEqual([]);
  });

  it("records Essentials' launch: companies already on Operate or Expand are exempt from the team limits, with a source", async () => {
    const t = start();
    const operate = await company(t, "owner-op", "Operate Cleaning");
    const recruiter = await company(t, "owner-rc", "Recruiter Cleaning");
    billing.seed(operate.companyId, { plan: "operate" });
    billing.seed(recruiter.companyId, { plan: "recruiter" });
    await sync(t, operate.companyId);
    await sync(t, recruiter.companyId);
    const admin = await staff(t);
    const result = await admin.mutation(api.subscriptions.setRelease, { plan: "essentials", state: "public", reason: "Launch of Essentials", checkoutVerified: true });
    expect(result).toEqual({ changed: true, exemptionsGranted: 1 });
    const exemptions = await t.run((ctx) => ctx.db.query("planLimitExemptions").collect());
    expect(exemptions).toHaveLength(1);
    expect(exemptions[0]).toMatchObject({ companyId: operate.companyId, source: "pre_essentials_launch", plan: "operate" });
    expect(exemptions[0].since).toBeGreaterThanOrEqual(NOW);
    // A second release later grants nothing again; the launch time is kept.
    await admin.mutation(api.subscriptions.setRelease, { plan: "essentials", state: "internal_testing", reason: "Paused for a fix" });
    expect(await admin.mutation(api.subscriptions.setRelease, { plan: "essentials", state: "public", reason: "Back on sale again", checkoutVerified: true })).toEqual({ changed: true, exemptionsGranted: null });
    const view = await admin.query(api.subscriptions.releases, {});
    const essentials = view.plans.find((row) => row.plan === "essentials")!;
    // The launch time is the moment of the first public release, the same as the exemptions' start.
    expect(essentials).toMatchObject({ state: "public", isDefault: false, firstPublicAt: exemptions[0].since });
    expect(essentials.history.map((row) => `${row.from}→${row.to}`)).toEqual(["internal_testing→public", "public→internal_testing", "internal_testing→public"]);
    expect(essentials.history[2]).toMatchObject({ by: ADMIN.name, reason: "Launch of Essentials", exemptionsGranted: 1 });
  });

  it("keeps the release control to staff holding billing adjustments, and Enterprise is never sold online", async () => {
    const t = start();
    const owner = await company(t, "owner-c", "Charlie Cleaning");
    expect(await refusal(owner.as.mutation(api.subscriptions.setRelease, { plan: "essentials", state: "public", reason: "Trying to open it", checkoutVerified: true }))).toMatch(/not found/i);
    const plain = await staff(t, PLAIN, []);
    expect(await refusal(plain.mutation(api.subscriptions.setRelease, { plan: "essentials", state: "public", reason: "Trying to open it", checkoutVerified: true }))).toMatch(/not allowed|permission/i);
    const admin = await staff(t);
    expect(await refusal(admin.mutation(api.subscriptions.setRelease, { plan: "enterprise", state: "public", reason: "Selling it online" }))).toMatch(/can't be put in that state/);
    expect(await refusal(admin.mutation(api.subscriptions.setRelease, { plan: "operate", state: "public", reason: "short" }))).toMatch(/10 to 500 characters/);
  });
});

describe("the limits exemption", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("ends, for good, when the company leaves Operate or higher, and is kept while it moves between them", async () => {
    const t = start();
    const owner = await company(t, "owner-ex", "Exempt Cleaning");
    billing.seed(owner.companyId, { plan: "operate" });
    await sync(t, owner.companyId);
    const admin = await staff(t);
    await admin.mutation(api.subscriptions.setRelease, { plan: "essentials", state: "public", reason: "Launch of Essentials", checkoutVerified: true });
    const exemption = async () => t.run(async (ctx) => (await ctx.db.query("planLimitExemptions").collect())[0]);
    billing.seed(owner.companyId, { plan: "expand" });
    await sync(t, owner.companyId);
    expect((await exemption()).endedAt).toBeUndefined();
    billing.seed(owner.companyId, { plan: "essentials" });
    await sync(t, owner.companyId);
    expect(await exemption()).toMatchObject({ endedReason: "Moved to Launch." });
    // Back on Operate later: a new subscription, so the new limits apply. The ended record is kept.
    billing.seed(owner.companyId, { plan: "operate" });
    await sync(t, owner.companyId);
    const rows = await t.run((ctx) => ctx.db.query("planLimitExemptions").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].endedAt).toBeDefined();
  });
});

describe("the staff overview", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("counts subscriptions by plan and recurring revenue from billing's record, leaving out trials, free plans, one-time purchases and test companies", async () => {
    const t = start();
    const seed = async (subject: string, fields: Parameters<typeof billing.seed>[1], test = false) => {
      const made = await company(t, subject, `${subject} Cleaning`);
      billing.seed(made.companyId, fields);
      await sync(t, made.companyId);
      if (test) await t.run((ctx) => ctx.db.patch(made.companyId, { excludeFromCounts: true }));
      return made;
    };
    await seed("op", { plan: "operate" });
    await seed("early", { plan: "operate_early" });
    await seed("early at 249", { plan: "operate_early_249" });
    await seed("ess", { plan: "essentials" });
    await seed("trial", { plan: "operate", trialEndsAt: NOW + 5 * 86_400_000 });
    await seed("free", { plan: "recruiter_free" });
    await seed("staff-test", { plan: "expand" }, true);
    const admin = await staff(t);
    const view = await admin.query(api.subscriptionsOverview.overview, {});
    expect(view.byPlan).toEqual({ recruiter_free: 1, recruiter: 0, essentials: 1, operate: 2, operate_early_249: 1, operate_early: 1, operate_founding_partner: 0, expand: 0 });
    expect(view.active).toBe(6);
    // $299 + $249 + $199 (bought before the price rose) + $149: the trial and the free plan add nothing yet; the test company is left out.
    expect(view.mrrCents).toBe(299_00 + 249_00 + 199_00 + 149_00);
    expect(view.paying).toBe(4);
  });
});
