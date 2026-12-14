/**
 * @vitest-environment edge-runtime
 *
 * The Recruiter plan on its own (the Owner's decision of December 1, 2026): a company can view and export its
 * clients, jobs, invoices and other full-platform records, but adding or changing them, and Google Ads, need
 * Operate. Refused on the server whatever screen or script asks; recruiting itself is untouched.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, refusal, seedVisit, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { RECRUITER_ONLY_WORDS } from "./lib/builders";

const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });

async function onPlan(plan: "recruiter" | "operate") {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  billing.seed(owner.companyId, { plan, grant: plan === "recruiter" ? 300 : 1000 });
  await sync(t, owner.companyId);
  return { t, ...owner };
}

describe("full-platform records on the Recruiter plan", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("are view and export only: every write is refused on the server, reads and the export still work", async () => {
    const s = await onPlan("recruiter");
    expect(await s.as.query(api.billing.planScope, { companyId: s.companyId })).toEqual({ recruiterOnly: true, upgradeTo: "Operate" });
    expect(await refusal(s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Dana Whitfield", kind: "home" }))).toBe(RECRUITER_ONLY_WORDS);
    expect(await refusal(s.as.mutation(api.googleAds.draftCampaign, { companyId: s.companyId, accountId: "123", name: "Spring", dailyBudgetCents: 1000, keywords: ["house cleaning"], postalCodes: ["78701"], headline: "Cleaning", description: "Book a clean" }))).toBe(RECRUITER_ONLY_WORDS);
    // Records made before the plan was Recruiter alone stay visible.
    expect(await s.as.query(api.customers.list, { companyId: s.companyId })).toEqual(expect.any(Array));
    expect(await s.as.mutation(api.dataRights.requestExport, { companyId: s.companyId })).toMatchObject({ exportId: expect.any(String) });
    // Taking access away is always allowed.
    expect(await s.as.mutation(api.quickbooks.disconnect, { companyId: s.companyId })).toBeNull();
  });

  it("leaves recruiting alone, and opens again as soon as Autumn reports Operate", async () => {
    const s = await onPlan("recruiter");
    // Hiring keeps working: a role can be opened on the Recruiter plan.
    const needId = await s.as.mutation(api.hiringNeeds.create, { companyId: s.companyId, title: "House Cleaner", responsibilities: "Homes in Austin.", location: "Austin, TX", requiredAvailability: "Weekdays.", engagement: "contractor", openings: 1 });
    expect(await s.t.run((ctx) => ctx.db.get(needId))).toMatchObject({ title: "House Cleaner" });
    billing.customerFor(`company_${s.companyId}`).plan = "operate";
    await sync(s.t, s.companyId);
    expect(await s.as.query(api.billing.planScope, { companyId: s.companyId })).toEqual({ recruiterOnly: false, upgradeTo: null });
    expect(await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Dana Whitfield", kind: "home" })).toEqual(expect.any(String));
  });

  it("does not touch Operate, or a company still choosing its plan", async () => {
    const s = await onPlan("operate");
    expect(await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Dana Whitfield", kind: "home" })).toEqual(expect.any(String));
    const t = start();
    const fresh = await company(t, "owner-b", "Beta Cleaning");
    await seedVisit(fresh.as, fresh.companyId);
  });
});
