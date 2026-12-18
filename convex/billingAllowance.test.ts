/**
 * @vitest-environment edge-runtime
 *
 * The free initial Recruiter setup (convex/lib/billing/allowance.ts), the purchase return pages
 * (convex/lib/billing/returns.ts, billing.returning) and the catalog drift guard (billing/catalog.plan.ts),
 * against the stand-in for Autumn (tests/fakeAutumn.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { catalogDrift, plannedCatalog } from "../billing/catalog.plan";
import { company, NOW, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { RECRUITER_SETUP_ALLOWANCE } from "./lib/billing/allowance";
import { finishExecution } from "./lib/billing/executions";
import { purchaseReturnUrl } from "./lib/billing/returns";
import { mockChat } from "./lib/chat/model";

let keys = 0;
const key = () => `allowance-key-${(keys += 1)}`;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const executions = (t: T) => t.run(async (ctx) => ctx.db.query("aiExecutions").collect());
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const locks = () => billing.state.calls.filter((call) => call.path === "/v1/balances.check" && call.body.feature_id === "selestial_credits");

async function recruiterCompany(plan: "recruiter" | "operate" | null = "recruiter", subject = "owner-a", name = "Alpha Cleaning") {
  const t = start();
  const { as, companyId } = await company(t, subject, name);
  billing.seed(companyId, { plan });
  await sync(t, companyId);
  return { t, as, companyId };
}
type World = Awaited<ReturnType<typeof recruiterCompany>>;

async function askSetup(w: World, text = "I need two residential cleaners in Austin") {
  const { setupId } = await w.as.mutation(api.recruiterSetup.open, { companyId: w.companyId });
  mockChat.script = [{ text: "Saved." }];
  await w.as.mutation(api.chat.send, { companyId: w.companyId, text, clientKey: key(), origin: { kind: "recruiter_setup", setupId } });
  await settle(w.t);
}

describe("billing allowances and purchase returns", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.CHAT_MODEL = "mock";
    mockChat.script = [];
    mockChat.seen = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.CHAT_MODEL;
    delete process.env.RECRUITER_CHECKOUT;
    delete process.env.SELESTIAL_RECRUITER_CREDITS;
  });

  describe("the free initial Recruiter setup", () => {
    it("pays for setup answers on a verified Recruiter plan without holding or charging any credits, and records them", async () => {
      const w = await recruiterCompany("recruiter");
      await askSetup(w);
      const [row] = await executions(w.t);
      expect(row).toMatchObject({ agent: "recruiter", task: "chat_response_standard", allowance: "recruiter_setup", state: "completed", credits: 0, charged: 0, settlement: "none" });
      expect(row.history?.[0].note).toMatch(/Free initial Recruiter setup \(1 of 40\)/);
      // Billing was asked nothing for it: no hold, no confirm.
      expect(locks()).toHaveLength(0);
      expect(billing.state.calls.some((call) => call.path === "/v1/balances.finalize")).toBe(false);
      const allowance = await w.t.run(async (ctx) => ctx.db.query("billingAllowances").collect());
      expect(allowance).toMatchObject([{ companyId: w.companyId, env: "sandbox", kind: "recruiter_setup", used: 1, cap: RECRUITER_SETUP_ALLOWANCE.answers }]);
    });

    it("is bounded: once the allowance is used up, setup answers are charged like any Recruiter work", async () => {
      const w = await recruiterCompany("recruiter");
      await askSetup(w, "first");
      await w.t.run(async (ctx) => {
        const row = (await ctx.db.query("billingAllowances").first())!;
        await ctx.db.patch(row._id, { used: row.cap });
      });
      await askSetup(w, "second");
      const rows = (await executions(w.t)).sort((a, b) => a.createdAt - b.createdAt);
      expect(rows[1]).toMatchObject({ state: "completed", charged: 1, settlement: "confirmed" });
      expect(rows[1].allowance).toBeUndefined();
      expect(locks()).toHaveLength(1);
    });

    it("never pays for Company Chat or a company without a verified plan", async () => {
      const operate = await recruiterCompany("operate");
      mockChat.script = [{ text: "Ten visits." }];
      await operate.as.mutation(api.chat.send, { companyId: operate.companyId, text: "How many visits today?", clientKey: key() });
      await settle(operate.t);
      const [chat] = await executions(operate.t);
      expect(chat).toMatchObject({ agent: "chat", charged: 1 });
      expect(chat.allowance).toBeUndefined();

      const none = await recruiterCompany(null, "owner-b", "Beta Cleaning");
      const { setupId } = await none.as.mutation(api.recruiterSetup.open, { companyId: none.companyId }).catch(() => ({ setupId: null }));
      if (setupId) await expect(none.as.mutation(api.chat.send, { companyId: none.companyId, text: "hello", clientKey: key(), origin: { kind: "recruiter_setup", setupId } })).rejects.toThrow();
      expect(await none.t.run(async (ctx) => ctx.db.query("billingAllowances").collect())).toEqual([]);
    });

    it("gives a free answer back when the work fails, so failed work never uses the allowance", async () => {
      const w = await recruiterCompany("recruiter");
      await askSetup(w);
      const [done] = await executions(w.t);
      // A second free answer that fails.
      const id = await w.t.run(async (ctx) => {
        const company = (await ctx.db.get(w.companyId))!;
        const { openExecution } = await import("./lib/billing/executions");
        const opened = await openExecution(ctx, { company, key: "manual-fail", agent: "recruiter", task: "chat_response_standard", units: 1, autonomous: false, allowance: "recruiter_setup" });
        if (!opened.ok) throw new Error(opened.message);
        return opened.executionId;
      });
      expect((await w.t.run(async (ctx) => ctx.db.query("billingAllowances").first()))!.used).toBe(2);
      await w.t.run(async (ctx) => finishExecution(ctx, id, { ended: "failed" }));
      expect((await w.t.run(async (ctx) => ctx.db.query("billingAllowances").first()))!.used).toBe(1);
      expect(await w.t.run(async (ctx) => ctx.db.get(id))).toMatchObject({ state: "failed", charged: 0, settlement: "none" });
      expect(done.state).toBe("completed");
    });
  });

  describe("coming back from a payment page", () => {
    it("builds the return address on the server, only into Selestial's own pages", () => {
      expect(purchaseReturnUrl("https://app.selestial.io", "recruiter_start", "abc123", "co456")).toBe("https://app.selestial.io/app/recruiter-start?billing=returned&purchase=abc123&checkout=returned&company=co456");
      expect(purchaseReturnUrl("https://app.selestial.io", "billing", "abc123", "co456")).toBe("https://app.selestial.io/app/settings/billing?billing=returned&purchase=abc123");
      expect(purchaseReturnUrl("https://app.selestial.io", undefined, "abc123")).toBe("https://app.selestial.io/app/settings/billing?billing=returned&purchase=abc123");
      // A misconfigured origin never becomes a redirect target.
      expect(purchaseReturnUrl("javascript:alert(1)", "billing", "x")).toMatch(/^https:\/\/app\.selestial\.io\//);
      expect(purchaseReturnUrl("https://evil.example/path", "billing", "x")).toMatch(/^https:\/\/app\.selestial\.io\//);
    });

    it("sends a Recruiter purchase back to the Recruiter page, and confirms it only once Autumn shows it paid", async () => {
      process.env.RECRUITER_CHECKOUT = "on";
      process.env.SELESTIAL_RECRUITER_CREDITS = "300";
      const w = await recruiterCompany(null);
      billing.seed(w.companyId, { plan: null, cardOnFile: false });
      // A company new to Recruiter gets the introductory first month (convex/lib/demo/intro.ts).
      const intentId = await w.as.mutation(api.recruiterOffer.start, { companyId: w.companyId });
      await settle(w.t);
      const preview = billing.state.calls.find((call) => call.path === "/v1/billing.preview_attach")!;
      expect(preview.body).toMatchObject({ plan_id: "recruiter_intro" });
      expect(preview.body.success_url).toBe(`https://app.selestial.io/app/recruiter-start?billing=returned&purchase=${intentId}&checkout=returned&company=${w.companyId}`);
      const intent = await w.as.query(api.billing.intent, { companyId: w.companyId, intentId });
      // What the Owner agrees to is shown before paying.
      expect(intent?.terms).toMatchObject({ planName: "Recruiter", regularMonthlyCents: 4900, includedCredits: 300, agents: ["Recruiter"] });
      await w.as.mutation(api.billing.confirmIntent, { companyId: w.companyId, intentId });
      await settle(w.t);
      // Sent to the payment page: the redirect back alone proves nothing.
      expect(await w.as.query(api.billing.returning, { companyId: w.companyId, purchase: intentId })).toMatchObject({ state: "confirming", url: "https://checkout.stripe.test/session" });
      expect((await w.t.run(async (ctx) => ctx.db.get(w.companyId)))!.plan).toBeUndefined();
      billing.payCheckout(w.companyId);
      await w.as.mutation(api.billing.refresh, { companyId: w.companyId });
      await settle(w.t);
      expect(await w.as.query(api.billing.returning, { companyId: w.companyId, purchase: intentId })).toMatchObject({ state: "confirmed", planName: "Recruiter" });
      expect((await w.t.run(async (ctx) => ctx.db.get(w.companyId)))!.plan).toBe("recruiter");
    });

    it("lets a brand-new company preview its first plan before any billing account exists", async () => {
      const t = start();
      const { as, companyId } = await company(t, "owner-new", "New Cleaning");
      billing.state.defaultPlan = null;
      expect(await t.run(async (ctx) => ctx.db.query("billingAccounts").collect())).toEqual([]);
      const intentId = await as.mutation(api.billing.startPlanChange, { companyId, plan: "operate" });
      await settle(t);
      expect(await as.query(api.billing.intent, { companyId, intentId })).toMatchObject({ stage: "awaiting_confirmation", terms: { planName: "Operate", includedCredits: 4000 } });
    });

    it("answers nothing for another company's purchase or for something that isn't an id", async () => {
      const a = await recruiterCompany(null);
      const b = await company(a.t, "owner-b", "Beta Cleaning");
      billing.seed(a.companyId, { plan: null });
      const intentId = await a.as.mutation(api.billing.startPlanChange, { companyId: a.companyId, plan: "operate" });
      await settle(a.t);
      expect(await b.as.query(api.billing.returning, { companyId: b.companyId, purchase: intentId })).toBeNull();
      expect(await a.as.query(api.billing.returning, { companyId: a.companyId, purchase: "not-an-id" })).toBeNull();
      expect(await refusal(b.as.query(api.billing.returning, { companyId: a.companyId, purchase: intentId }))).toBeTruthy();
    });
  });

  describe("the catalog drift guard", () => {
    const env = { SELESTIAL_OPERATE_CREDITS: "5000", SELESTIAL_EXPAND_CREDITS: "10000" };
    it("keeps every live plan and feature, so a push never deletes one", () => {
      const planned = plannedCatalog(env);
      expect(planned.features.map((row) => row.id)).toContain("agent_team_coordinator");
      const drift = catalogDrift(planned, {
        plans: [
          { id: "operate", price: { amount: 299 }, items: [{ feature_id: "selestial_credits", included: 5000 }] },
          { id: "operate_early", price: { amount: 199 }, items: [{ feature_id: "agent_quality" }] },
          { id: "expand", price: { amount: 499 }, items: [{ feature_id: "agent_team_coordinator" }] },
          { id: "messaging_top_up", price: null, items: [{ feature_id: "messaging_balance", price: { amount: 1, billing_units: 10000 } }] },
        ],
        features: [{ id: "agent_team_coordinator" }, { id: "selestial_credits" }],
      });
      expect(drift.blocking).toEqual([]);
    });

    it("refuses deletions and in-place price edits", () => {
      const planned = plannedCatalog(env);
      const drift = catalogDrift(planned, {
        plans: [
          { id: "operate", price: { amount: 249 } },
          { id: "credit_top_up", price: null },
          { id: "credit_pack_25", items: [{ feature_id: "selestial_credits", price: { amount: 30, billing_units: 480 } }] },
          { id: "messaging_top_up", items: [{ feature_id: "messaging_balance", price: { amount: 2, billing_units: 10000 } }] },
        ],
        features: [{ id: "agent_legacy" }],
      });
      expect(drift.blocking.join("\n")).toMatch(/"agent_legacy".*delete/);
      expect(drift.blocking.join("\n")).toMatch(/Plan "credit_top_up".*delete/);
      expect(drift.blocking.join("\n")).toMatch(/credit_pack_25.*never edited in place/);
      // 249 is not the approved Scenario B repricing (299 to 349), so it still blocks.
      expect(drift.blocking.join("\n")).toMatch(/Plan "operate" costs 249 live and 349 planned/);
      expect(drift.blocking.join("\n")).toMatch(/messaging_top_up.*never edited in place/);
    });

    it("reports the Owner's approved repricing as a change, and only that exact one", () => {
      const planned = plannedCatalog(env);
      const approved = catalogDrift(planned, { plans: [{ id: "operate", price: { amount: 299 } }, { id: "operate_early", price: { amount: 199 } }, { id: "recruiter", price: { amount: 39 } }, { id: "recruiter_intro", price: { amount: 29 } }, { id: "essentials", price: { amount: 129 } }, { id: "expand", price: { amount: 499 } }], features: [] });
      expect(approved.blocking).toEqual([]);
      expect(approved.warnings.filter((line) => line.includes("repriced"))).toHaveLength(6);
      expect(approved.warnings.join("\n")).toMatch(/Plan "operate" is repriced from 299 to 349 \(approved: Scenario B/);
      // Any other live price is still refused.
      expect(catalogDrift(planned, { plans: [{ id: "operate", price: { amount: 279 } }], features: [] }).blocking.join("\n")).toMatch(/costs 279 live and 349 planned/);
    });

    it("plans Essentials as a new plan in the same group, added without touching a live plan", () => {
      const planned = plannedCatalog(env);
      const essentials = planned.plans.find((row) => row.id === "essentials")!;
      expect(essentials).toMatchObject({ name: "Launch", group: "selestial", monthlyCents: 14900 });
      expect(essentials.items.map((item) => item.featureId)).toEqual(["selestial_credits", "agent_sales", "agent_recruiter", "agent_dispatch", "feature_client_triage"]);
      expect(essentials.items[0]).toMatchObject({ included: 1500, reset: "month" });
      // Live Autumn has no Essentials yet: the push adds it and its feature flag, and refuses nothing.
      const drift = catalogDrift(planned, { plans: [{ id: "operate", price: { amount: 299 }, items: [{ feature_id: "selestial_credits", included: 5000 }] }], features: [{ id: "selestial_credits" }] });
      expect(drift.blocking).toEqual([]);
      expect(drift.additions).toContain('New plan "essentials" (Launch).');
      expect(drift.additions).toContain('New feature "feature_client_triage".');
      expect(plannedCatalog({ ...env, SELESTIAL_ESSENTIALS_CREDITS: "400" }).plans.find((row) => row.id === "essentials")!.items[0]).toMatchObject({ included: 400 });
    });

    it("builds Recruiter and the credit packs from the approved values only", () => {
      const planned = plannedCatalog(env);
      expect(planned.plans.map((row) => row.id)).toEqual(["essentials", "operate", "operate_early", "expand", "operate_founding_partner", "recruiter", "recruiter_intro", "recruiter_free", "credit_pack_10", "credit_pack_25", "credit_pack_50", "credit_pack_100", "messaging_top_up"]);
      const credits = (id: string) => planned.plans.find((row) => row.id === id)!.items.find((item) => item.featureId === "selestial_credits");
      expect(credits("recruiter")).toMatchObject({ included: 500, reset: "month" });
      expect(credits("recruiter_intro")).toMatchObject({ included: 500 });
      expect(planned.plans.find((row) => row.id === "recruiter_intro")?.monthlyCents).toBe(3900);
      // One billing unit is the whole pack: buying it is quantity = its credits, charged exactly its price.
      expect(planned.plans.filter((row) => row.id.startsWith("credit_pack_")).map((row) => [row.addOn, row.items[0].price])).toEqual([
        [true, { amount: 10, billingUnits: 185, interval: "one_off", billingMethod: "prepaid" }],
        [true, { amount: 25, billingUnits: 480, interval: "one_off", billingMethod: "prepaid" }],
        [true, { amount: 50, billingUnits: 1000, interval: "one_off", billingMethod: "prepaid" }],
        [true, { amount: 100, billingUnits: 2090, interval: "one_off", billingMethod: "prepaid" }],
      ]);
      expect(() => plannedCatalog({})).toThrow(/SELESTIAL_OPERATE_CREDITS/);
    });
  });
});
