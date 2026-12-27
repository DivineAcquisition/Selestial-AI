/**
 * The Baltimore walkthrough (docs/marketing/06-meta-demo.md), as the sandbox runs it: a company with two campaigns already
 * running, one Instant Form and one page for office walkthroughs, followed from spend to money without rebuilding either. Meta is
 * the sandbox's simulator; everything after its answers is Selestial's own code. Nothing leaves the process.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { NOW, refusal, start, type T } from "../tests/harness";
import { META_ENV, metaCompany, settle, soon } from "../tests/metaHarness";
import { SANDBOX_ENV } from "../tests/sandboxSampleHarness";
import { api } from "./_generated/api";
import { SIM, SIM_CHECKBOX, simulatedMeta } from "./lib/marketing/metaSimulator";

vi.setConfig({ testTimeout: 60_000 });
const HOUR = 3_600_000;
let t: T;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  // The sandbox has none of Meta's settings: the demo needs none.
  for (const [name, value] of Object.entries({ ...SANDBOX_ENV, SANDBOX_FOUNDERS: "owner-m@example.com", MAILBOX_TOKEN_KEY: META_ENV.MAILBOX_TOKEN_KEY, CONVEX_SITE_URL: META_ENV.CONVEX_SITE_URL, APP_ORIGIN: "https://sandbox.selestial.test", SITE_ORIGIN: "https://sandbox.selestial.test" })) vi.stubEnv(name, value);
  t = start();
});
afterEach(async () => {
  await settle(t);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("runs from two existing campaigns to a paying customer, and puts everything back", async () => {
  const s = await metaCompany(t);
  await s.as.mutation(api.sandboxMeta.connect, { companyId: s.companyId });
  await settle(t);

  // Both campaigns are there as they are. Following them rebuilds nothing.
  const list = await s.as.query(api.marketingAdCampaigns.list, { companyId: s.companyId });
  expect(list.account!.name).toMatch(/simulated/);
  expect(list.campaigns).toHaveLength(3);
  const [homes, offices] = await s.as.mutation(api.marketingAdCampaigns.follow, { companyId: s.companyId, campaigns: [{ externalId: SIM.homeCampaign, channel: "meta_lead_form" }, { externalId: SIM.officeCampaign, channel: "meta_to_booking", alias: "office-walkthroughs" }] });

  // The form is chosen, a test comes through and isn't filed, then the wizard says it works.
  const { forms } = await s.as.query(api.marketingLeadDelivery.forms, { companyId: s.companyId });
  const form = forms.find((f) => f.metaId === SIM.homeForm)!;
  await s.as.mutation(api.marketingLeadDelivery.saveForm, { companyId: s.companyId, formId: form.id, mapping: form.mapping, kind: "residential", followUp: "review", consents: [{ checkboxKey: SIM_CHECKBOX.key, channel: "sms", wording: SIM_CHECKBOX.wording }] });
  const leads = async () => (await s.as.query(api.marketingMetaAccess.overview, { companyId: s.companyId })).capabilities.find((c) => c.key === "leads")!;
  expect((await leads()).state).toBe("awaiting_test");
  await s.as.mutation(api.sandboxMeta.send, { companyId: s.companyId, what: "test" });
  await settle(t);
  expect(await leads()).toMatchObject({ state: "active", simulated: true });
  const inquiries = () => t.run((ctx) => ctx.db.query("salesOpportunities").collect());
  expect(await inquiries()).toHaveLength(0);

  // Two people, one of them twice, and one who gave no permission.
  for (const what of ["new", "twice", "new", "unpermitted"] as const) {
    vi.setSystemTime(Date.now() + HOUR);
    await s.as.mutation(api.sandboxMeta.send, { companyId: s.companyId, what });
    await settle(t);
  }
  expect((await inquiries()).map((o) => o.title).sort()).toEqual(["Dana Whitlock", "Marcus Oyelaran", "Priya Raman"]);
  // Earlier leads, counted before they are brought in.
  const runId = await s.as.mutation(api.marketingLeadDelivery.previewHistory, { companyId: s.companyId, formId: form.id, since: NOW - 30 * 24 * HOUR, until: NOW });
  await settle(t);
  expect((await s.as.query(api.marketingLeadDelivery.history, { companyId: s.companyId, runId }))!.result).toMatchObject({ found: 5, known: 0, brought: false });
  expect(await inquiries()).toHaveLength(3);
  await s.as.mutation(api.marketingLeadDelivery.bringHistory, { companyId: s.companyId, runId });
  await settle(t);
  expect(await inquiries()).toHaveLength(8);

  // Booked, cleaned and paid, one with money given back.
  await s.as.mutation(api.sandboxMeta.progress, { companyId: s.companyId });
  const d = await s.as.query(api.marketingAdCampaigns.detail, { companyId: s.companyId, campaignId: homes });
  expect(d.reported.spendCents).toBeGreaterThan(20_000);
  expect(d.outcomes).toMatchObject({ inquiries: 8, booked: 3, completed: 2, newCustomers: 2, collectedCents: 39_000, refundedCents: 3_500 });
  expect(d.people.filter((p) => p.collectedCents > 0).map((p) => p.name)).toHaveLength(2);
  expect(d.figures.every((f) => f.value !== null)).toBe(true);
  expect((await s.as.query(api.marketingAdCampaigns.detail, { companyId: s.companyId, campaignId: offices })).link?.parameters ?? "utm_id={{campaign.id}}").toContain("utm_id={{campaign.id}}");

  // Nothing was written to any of these people.
  expect((await t.run((ctx) => ctx.db.query("messages").collect())).filter((m) => m.customerId)).toEqual([]);

  // Back as it was.
  await s.as.mutation(api.sandboxMeta.reset, { companyId: s.companyId });
  await soon(t);
  const left = await t.run(async (ctx) => ({ inquiries: await ctx.db.query("salesOpportunities").collect(), customers: await ctx.db.query("customers").collect(), payments: await ctx.db.query("payments").collect(), campaigns: await ctx.db.query("marketingCampaigns").collect(), deliveries: await ctx.db.query("marketingLeadDeliveries").collect(), stats: await ctx.db.query("marketingAdStats").collect(), tokens: (await ctx.db.query("marketingMetaGrants").collect()).filter((g) => g.sealedToken || g.sealedPageToken) }));
  expect(Object.fromEntries(Object.entries(left).map(([k, v]) => [k, v.length]))).toEqual({ inquiries: 0, customers: 0, payments: 0, campaigns: 0, deliveries: 0, stats: 0, tokens: 0 });
  await s.as.mutation(api.sandboxMeta.connect, { companyId: s.companyId });
});

it("isn't there anywhere but the sandbox, and stops while anything could leave it", async () => {
  const s = await metaCompany(t);
  vi.stubEnv("SANDBOX_ALLOWED_HOSTS", "graph.facebook.com");
  expect(await refusal(s.as.mutation(api.sandboxMeta.connect, { companyId: s.companyId }))).toMatch(/could reach a real service/);
  vi.stubEnv("SANDBOX_ALLOWED_HOSTS", "");
  vi.stubEnv("SANDBOX", "");
  vi.stubEnv("SANDBOX_DEPLOYMENT", "");
  expect(await refusal(s.as.mutation(api.sandboxMeta.connect, { companyId: s.companyId }))).toBe("Not found.");
  await expect(simulatedMeta()("https://graph.facebook.com/v27.0/me")).rejects.toThrow(/only on the sandbox/);
});
