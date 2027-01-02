/** Settings › Connected apps as an Owner opens it: what works, what only connects, what isn't built, and a Jobber connection from before. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { newOwner } from "../onboardingHarness";
import { begin, shot, sound, type Journey } from "./journey";

describe("Integrations", () => {
  let j: Journey;
  beforeEach(async () => {
    j = await begin();
  });
  afterEach(async () => {
    await j.close();
  });

  it("offers only what works, takes a request for what isn't built, and shows Jobber to a company that has it", async () => {
    const owner = await newOwner(j.t, { plan: "operate", stripe: j.stripe });
    await j.t.run(async (ctx) => {
      for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
      const member = (await ctx.db.query("members").first())!;
      await ctx.db.insert("connectorConnections", { companyId: owner.companyId, system: "jobber", status: "expired", connectedBy: member._id, connectedAt: Date.now() });
    });
    for (const [name, options] of [["desk", {}], ["phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]] as const) {
      const { page, context } = await j.open("owner-a", options);
      await page.goto("/app/settings/connected-apps");
      const ask = page.getByRole("region", { name: "Request an integration" }).or(page.locator("section", { has: page.getByRole("heading", { name: "Request an integration" }) })).first();
      await ask.waitFor({ timeout: 15_000 });
      expect(await page.locator("main").innerText()).not.toMatch(/coming soon|early access/i);

      const paypal = ask.getByRole("listitem").filter({ hasText: "PayPal and Venmo" });
      if (name === "desk") await paypal.getByRole("button", { name: "Request" }).click();
      await paypal.getByText(/^Requested /).waitFor();

      await page.getByRole("link", { name: /Jobber[^]*Reconnect required/ }).waitFor();
      await sound(page, `Integrations on a ${name}`);
      await shot(page, `integrations-${name}`);

      await page.getByRole("button", { name: /QuickBooks Online/ }).click();
      await page.getByRole("dialog").getByText("Connection only.").waitFor();
      await shot(page, `integrations-${name}-quickbooks`, false);
      await context.close();
    }
    expect(await j.t.run(async (ctx) => (await ctx.db.query("integrationRequests").collect()).map((row) => row.integrationId))).toEqual(["paypal"]);
    expect(j.problems).toEqual([]);
  });
});
