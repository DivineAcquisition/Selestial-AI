/** Companies that were here before setup: described from their records, and changed by nothing but their Owner. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { dispatchPlace } from "../harness";
import { newOwner, sync } from "../onboardingHarness";
import { billing } from "../setupBilling";
import { begin, shot, sound, type Journey } from "./journey";

describe("a company that never went through setup", () => {
  let j: Journey;
  beforeEach(async () => {
    j = await begin();
  });
  afterEach(async () => {
    await j.close();
  });
  /** Made before setup existed: no setup row, some records. */
  async function established(plan: "operate" | null) {
    const owner = await newOwner(j.t, { plan, stripe: j.stripe, name: "Brightwater Cleaning Company of Greater Baltimore and Anne Arundel County" });
    await dispatchPlace(owner.as, owner.companyId);
    await j.t.run(async (ctx) => {
      for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
    });
    return owner;
  }
  const everything = () => j.t.run(async (ctx) => ({ clients: (await ctx.db.query("customers").collect()).length, services: (await ctx.db.query("services").collect()).length, tasks: (await ctx.db.query("activationTasks").collect()).length, permissions: (await ctx.db.query("permissions").collect()).length }));

  it("is told what is on record and what its plan allows, never that it is already working, and reviewing changes nothing", async () => {
    await established("operate");
    const { page } = await j.open("owner-a");
    const before = await everything();
    await page.goto("/app");
    await page.getByRole("region", { name: "Review your company setup" }).waitFor({ timeout: 15_000 });
    await sound(page, "Home before a review");
    await shot(page, "30-existing-home", false);
    expect(await page.getByText("Start my first agent tasks").count()).toBe(0);
    // An offer, not a fixture: hidden with one press, it stays hidden, starts no setup, and leaves a way back.
    await page.getByRole("button", { name: "Hide this" }).click();
    await page.getByRole("region", { name: "Review your company setup" }).waitFor({ state: "detached" });
    await page.reload();
    await page.getByRole("button", { name: "Review your company setup" }).waitFor({ timeout: 15_000 });
    expect(await page.getByRole("region", { name: "Review your company setup" }).count()).toBe(0);
    expect(await j.t.run(async (ctx) => (await ctx.db.query("companySetups").collect()).length)).toBe(0);
    expect(await everything()).toEqual(before);
    await page.getByRole("button", { name: "Review your company setup" }).click();
    await page.getByRole("link", { name: "Review my setup" }).click();
    await page.getByRole("heading", { level: 1, name: "Review your company setup" }).waitFor();
    const text = await page.locator("main").innerText();
    expect(text).not.toMatch(/already working|Everything is running/i);
    expect(text).toMatch(/Operate/);
    expect(text).toMatch(/customer/i);
    await sound(page, "the review");
    await shot(page, "31-existing-review");
    await page.getByRole("button", { name: "Review my setup" }).click();
    await page.getByRole("heading", { name: "What should your team help with first?" }).waitFor();
    expect(await everything()).toEqual(before);
    // They were working before: setup is a visit, not a gate.
    await page.goto("/app/clients");
    await page.waitForTimeout(1500);
    expect(new URL(page.url()).pathname).toBe("/app/clients");
    expect(j.problems).toEqual([]);
  });

  it("with no plan is told so, can preview, and is never shown an empty workspace as ready", async () => {
    const owner = await established(null);
    const { page } = await j.open("owner-a", { viewport: { width: 390, height: 844 } });
    await page.goto("/app/setup");
    await page.getByRole("heading", { level: 1, name: "Review your company setup" }).waitFor({ timeout: 15_000 });
    const text = await page.locator("main").innerText();
    expect(text).toMatch(/Nothing is prepared until a plan is active/);
    expect(text).not.toMatch(/already working|Everything is running/i);
    await sound(page, "the review without a plan");
    await shot(page, "32-existing-no-plan-390");
    // Paid elsewhere while this page is open: it says so by itself once billing is read again.
    billing.seed(owner.companyId, { plan: "operate", grant: 1000, cardOnFile: true });
    await sync(j.t, owner.companyId);
    await page.getByText(/Operate/).first().waitFor();
    expect(await owner.as.query(api.setup.state, { companyId: owner.companyId })).toMatchObject({ setup: null });
    expect(j.problems).toEqual([]);
  });
});
