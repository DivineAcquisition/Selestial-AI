/**
 * The team limits at every way of adding a cleaner or an office seat (lib/subscriptions/limits.ts, the Owner's decisions
 * of December 12 and 13, 2026): checked on the server before anything is written, only after Essentials' launch, never for
 * a company exempt from them, and with words that name the next plan only while anyone can buy it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, person, refusal, start, staffWith, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const ADMIN = { subject: "staff-admin", email: "staff-admin@example.com", name: "Staff Admin" };
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });

async function launchEssentials(t: T) {
  await staffWith(t, ADMIN, ["billing.adjust"]);
  const admin = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
  await admin.mutation(api.subscriptions.setRelease, { plan: "essentials", state: "public", reason: "Launch of Essentials", checkoutVerified: true });
  return admin;
}

async function onPlan(t: T, subject: string, name: string, plan: "essentials" | "operate") {
  const made = await company(t, subject, name);
  billing.seed(made.companyId, { plan });
  await sync(t, made.companyId);
  return made;
}

type Made = Awaited<ReturnType<typeof company>>;
const addCleaner = (made: Made, name: string) => made.as.mutation(api.cleaners.create, { companyId: made.companyId, name, engagement: "contractor" });

const FULL = "You’ve reached your current allowance of five active cleaners on Launch. Operate supports up to 25, alongside three additional AI agents. You can upgrade in Plan & Usage.";

describe("the team limits", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("limits nothing before Essentials launches, even on Essentials", async () => {
    const t = start();
    const tester = await onPlan(t, "owner-pre", "Before Launch Cleaning", "essentials");
    for (let i = 0; i < 6; i += 1) await addCleaner(tester, `Cleaner ${i}`);
    expect(await t.run(async (ctx) => (await ctx.db.query("cleaners").collect()).length)).toBe(6);
  });

  it("stops the sixth active cleaner on Essentials, before anything is written, and names Operate while it is on sale", async () => {
    const t = start();
    await launchEssentials(t);
    const owner = await onPlan(t, "owner-ess", "Essentials Cleaning", "essentials");
    const ids: Id<"cleaners">[] = [];
    for (let i = 0; i < 5; i += 1) ids.push(await addCleaner(owner, `Cleaner ${i}`));
    expect(await refusal(addCleaner(owner, "Cleaner 6"))).toBe(FULL);
    // The refusal also carries the allowance, so the app can explain the next step (src/lib/app/plan-limit.ts).
    const caught = await addCleaner(owner, "Cleaner 6").then(() => null, (error: { data?: unknown }) => error.data);
    expect(caught).toMatchObject({ code: "plan", limit: { what: "active cleaners", used: 5, limit: 5, plan: "Launch" } });
    expect(await t.run(async (ctx) => (await ctx.db.query("cleaners").collect()).length)).toBe(5);
    // Through the workforce screen too.
    expect(await refusal(owner.as.mutation(api.workforce.add, { companyId: owner.companyId, person: { name: "Cleaner 7", engagement: "contractor" } }))).toBe(FULL);

    // A paused cleaner frees the place; making them active again needs it back.
    await owner.as.mutation(api.cleaners.setStatus, { companyId: owner.companyId, cleanerId: ids[0], status: "paused" });
    const sixth = await addCleaner(owner, "Cleaner 6");
    expect(sixth).toBeTruthy();
    expect(await refusal(owner.as.mutation(api.cleaners.setStatus, { companyId: owner.companyId, cleanerId: ids[0], status: "ready" }))).toBe(FULL);
    // Moving between onboarding and ready never counts twice.
    await owner.as.mutation(api.cleaners.setStatus, { companyId: owner.companyId, cleanerId: ids[1], status: "ready" });
  });

  it("points to the waitlist, not a plan, when the next plan up isn't open", async () => {
    const t = start();
    const admin = await launchEssentials(t);
    await admin.mutation(api.subscriptions.setRelease, { plan: "operate", state: "internal_testing", reason: "Operate paused for new companies" });
    const owner = await onPlan(t, "owner-wl", "Waitlist Cleaning", "essentials");
    for (let i = 0; i < 5; i += 1) await addCleaner(owner, `Cleaner ${i}`);
    expect(await refusal(addCleaner(owner, "Cleaner 6"))).toBe("You’ve reached your current allowance of five active cleaners on Launch. Selestial’s team can help with a larger setup: join the waitlist from Plan & Usage.");
  });

  it("never limits a company exempt since before the launch, and limits a new Operate subscription at 25", async () => {
    const t = start();
    const exempt = await onPlan(t, "owner-old", "Long Standing Cleaning", "operate");
    await launchEssentials(t);
    const fresh = await onPlan(t, "owner-new", "New Operate Cleaning", "operate");
    await t.run(async (ctx) => {
      for (const companyId of [exempt.companyId, fresh.companyId]) {
        for (let i = 0; i < 25; i += 1) await ctx.db.insert("cleaners", { companyId, name: `Seeded ${i}`, engagement: "contractor", status: "ready", skills: [], serviceAreas: [], createdAt: NOW });
      }
    });
    expect(await addCleaner(exempt, "Twenty-sixth")).toBeTruthy();
    expect(await refusal(addCleaner(fresh, "Twenty-sixth"))).toMatch(/^You’ve reached your current allowance of 25 active cleaners on Operate\. Selestial’s team can help with a larger setup/);
  });

  it("holds the second office seat on Essentials: an open invitation counts, an expired one does not", async () => {
    process.env.ACTION_LINK_SECRET = "test-link-secret-test-link-secret-0123456789";
    const t = start();
    await launchEssentials(t);
    const owner = await onPlan(t, "owner-seat", "Seat Cleaning", "essentials");
    await owner.as.mutation(api.invitations.create, { companyId: owner.companyId, email: "mia@example.com", name: "Mia", role: "manager" });
    expect(await refusal(owner.as.mutation(api.invitations.create, { companyId: owner.companyId, email: "noah@example.com", name: "Noah", role: "office" }))).toBe(
      "You’ve reached your current allowance of two office users on Launch. Operate supports up to 5, alongside three additional AI agents. You can upgrade in Plan & Usage.",
    );
    // Once Mia's invitation has run out, her seat is free again.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("invitations").collect()) await ctx.db.patch(row._id, { expiresAt: NOW - 1 });
    });
    await owner.as.mutation(api.invitations.create, { companyId: owner.companyId, email: "noah@example.com", name: "Noah", role: "office" });
    delete process.env.ACTION_LINK_SECRET;
  });

  it("shows the team against the plan on Plan & Usage, with the next plan only while it is open", async () => {
    const t = start();
    const exempt = await onPlan(t, "owner-team-old", "Older Cleaning", "operate");
    await launchEssentials(t);
    const owner = await onPlan(t, "owner-team", "Team Cleaning", "essentials");
    for (let i = 0; i < 4; i += 1) await addCleaner(owner, `Cleaner ${i}`);
    const team = await owner.as.query(api.subscriptions.teamOnPlan, { companyId: owner.companyId });
    expect(team).toMatchObject({ plan: "essentials", planName: "Launch", status: "in_force", next: { plan: "operate", name: "Operate", open: true, limits: { active_cleaners: 25 } } });
    expect(team.rows.find((row) => row.resource === "active_cleaners")).toMatchObject({ used: 4, limit: 5 });
    expect(team.rows.find((row) => row.resource === "office_users")).toMatchObject({ used: 1, limit: 2 });
    // A company on Operate since before the launch sees its limits for reference only; Expand is a waitlist, never "open".
    expect(await exempt.as.query(api.subscriptions.teamOnPlan, { companyId: exempt.companyId })).toMatchObject({ status: "exempt", next: { plan: "expand", open: false } });
  });
});
