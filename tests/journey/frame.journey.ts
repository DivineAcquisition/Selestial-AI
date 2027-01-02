/**
 * The workspace around every page (menu, notices, chat, help) reads a good deal of its own. One of those reads failing
 * must never replace the menu and the page with an error: what it was for goes missing, and the rest carries on.
 */
import { afterEach, beforeEach, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { newOwner } from "../onboardingHarness";
import { still } from "./everything";
import { begin, type Journey } from "./journey";

let j: Journey;
beforeEach(async () => {
  j = await begin();
}, 120_000);
afterEach(() => j.close());

/** Without these there is no workspace to show: who this is, which company, and whether setup comes first. */
const NEEDED = new Set(["companies:mine", "companies:get", "teamSecurity:mine", "setup:state"]);

it("one failed read of the frame's own never takes the workspace down", async () => {
  const owner = await newOwner(j.t, { plan: "operate" });
  await owner.as.mutation(api.setup.enter, { companyId: owner.companyId });
  const { page } = await j.open("owner-a");
  // A page on the full plan, and one with little on it: what both ask for is the frame's, with the plan notice's own.
  const asks = async (path: string) => {
    j.bridge.asked.clear();
    await page.goto(path);
    await still(page);
    return new Set(j.bridge.asked);
  };
  const [first, second] = [await asks("/app/clients/new"), await asks("/app/help")];
  const frame = [...first].filter((name) => second.has(name) || name === "billing:planScope").sort();
  expect(frame.length).toBeGreaterThan(5);
  const down: string[] = [];
  for (const name of frame) {
    if (NEEDED.has(name)) continue;
    j.bridge.broken.set(name, "fails");
    await page.goto("/app/clients/new");
    await page.locator("main[data-crash], main#content").first().waitFor();
    // A read that fails does so after the frame is first drawn.
    await page.waitForTimeout(700);
    if (await page.locator("main[data-crash]").count()) down.push(name);
    j.bridge.broken.delete(name);
  }
  expect(down).toEqual([]);

  // Home, where the frame asks for more, with everything failing at once: the page says so, and the menu still works.
  for (const name of await asks("/app")) if (!NEEDED.has(name)) j.bridge.broken.set(name, "fails");
  await page.goto("/app");
  await page.getByRole("region", { name: "Page recovery" }).waitFor();
  j.bridge.broken.clear();
  await page.getByRole("link", { name: "Clients", exact: true }).first().click();
  await page.getByText("No clients yet").first().waitFor();
});
