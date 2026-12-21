/**
 * What a move to a cheaper plan changes, shown before the Owner confirms (convex/lib/billing/planChange.ts): released
 * agents only, the company's own grants counted, each agent's open work, and anything over the new plan's limits.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, person, start, staffWith, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { lostOnChange, releaseAgentForTests, resetAgentReleasesForTests } from "./lib/billing/catalog";

const ADMIN = { subject: "staff-admin", email: "staff-admin@example.com", name: "Staff Admin" };
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });

async function limitsInForce(t: T) {
  await staffWith(t, ADMIN, ["billing.adjust"]);
  const admin = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
  await admin.mutation(api.subscriptions.setRelease, { plan: "essentials", state: "public", reason: "Launch of Essentials", checkoutVerified: true });
}

describe("what a move down changes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    resetAgentReleasesForTests();
  });

  it("lists only what the company can use today", () => {
    // Prospector (December 18, 2026) and Quality (December 19, 2026) are on Operate and Expand: moving from Expand to Operate keeps both.
    expect(lostOnChange("expand", "operate").agents).toEqual([]);
    // Moving from Operate to Launch gives Quality up, unless an early-user Quality grant keeps it.
    expect(lostOnChange("operate", "essentials").agents).toContain("Quality");
    expect(lostOnChange("operate", "essentials", [{ agent: "quality" }]).agents).not.toContain("Quality");
    // Moving to Launch gives Prospector up; an agent that isn't released is nothing to lose.
    expect(lostOnChange("operate", "essentials").agents).toContain("Prospector");
    releaseAgentForTests("prospector", false);
    expect(lostOnChange("operate", "essentials").agents).not.toContain("Prospector");
    // Features that aren't built aren't listed.
    expect(lostOnChange("expand", "operate").features).not.toContain("Customer portal");
  });

  it("names each agent's open work and every limit the company would be over, and removes nothing", async () => {
    const t = start();
    await limitsInForce(t);
    const owner = await company(t, "owner-a", "Alpha Cleaning");
    billing.seed(owner.companyId, { plan: "operate" });
    await sync(t, owner.companyId);
    for (let i = 0; i < 7; i += 1) await owner.as.mutation(api.cleaners.create, { companyId: owner.companyId, name: `Cleaner ${i}`, engagement: "contractor" });
    await t.run(async (ctx) => {
      for (const title of ["Win back the Okafor household", "Follow up after a missed visit"]) {
        await ctx.db.insert("tasks", { companyId: owner.companyId, agent: "retention", title, completionCondition: "Answered", status: "open", dueAt: NOW + 86_400_000, createdAt: NOW });
      }
    });

    const effects = await owner.as.query(api.billing.planChangeEffects, { companyId: owner.companyId, plan: "essentials" });
    expect(effects).toMatchObject({ from: "operate", to: "essentials", toName: "Launch" });
    expect(effects!.agents.map((row) => [row.name, row.openTasks])).toEqual([
      ["Retention", 2],
      ["Marketing", 0],
      ["Quality", 0],
      ["Care", 0],
      ["Prospector", 0],
    ]);
    expect(effects!.limits.find((row) => row.resource === "active_cleaners")).toMatchObject({ used: 7, limit: 5, over: 2 });
    expect(effects!.lines).toContain("Retention isn't part of Launch: it stops taking on new work. Its 2 open tasks stay where they are for a person to finish. Its records stay readable and exportable.");
    expect(effects!.lines).toContain("You have 7 active cleaners; Launch allows 5. Nobody is removed or set inactive, but you can't add more until you're under 5.");
    // An upgrade changes nothing to warn about.
    expect(await owner.as.query(api.billing.planChangeEffects, { companyId: owner.companyId, plan: "expand" })).toBeNull();
    // Nothing was changed by asking.
    expect(await t.run(async (ctx) => (await ctx.db.query("cleaners").collect()).filter((row) => row.status !== "paused").length)).toBe(7);
  });
});
