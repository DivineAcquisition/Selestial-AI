/** An Owner from company creation to useful work, in a real browser over the real server functions. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { person } from "../harness";
import { outbound, overview } from "../onboardingHarness";
import { billing } from "../setupBilling";
import { begin, card, company as companyScreens, companyOf, saveCardOnStripe, shot, sound, type Journey } from "./journey";

const WORDS = "We're in Baltimore with six cleaners. I need more of my estimates to turn into biweekly customers.";

describe("onboarding, as an Owner sees it", () => {
  let j: Journey;
  beforeEach(async () => {
    j = await begin();
  });
  afterEach(async () => {
    await j.close();
  });

  it("from company creation, in the Owner's own words, through a real plan purchase, to a draft they can open", async () => {
    const { page } = await j.open("rosa", { timezoneId: "America/New_York", welcome: true });
    await page.goto("/app");
    await page.getByLabel("Company name").fill("Harbor Home Cleaning");
    await page.getByRole("checkbox", { name: /I accept the Terms/ }).check();
    await shot(page, "01-create-company");
    await page.getByRole("button", { name: "Create company" }).click();

    // 1. What they want help with.
    await page.waitForURL("**/app/setup*");
    await page.getByRole("heading", { name: "What should your team help with first?" }).waitFor();
    // The first lesson never opens over setup. It waits for the workspace.
    const lesson = page.getByRole("dialog", { name: "Set up your company and find your first result" });
    await page.waitForTimeout(1_000);
    expect(await lesson.count()).toBe(0);
    const company = await companyOf(j, "Harbor Home Cleaning");
    card(j, company, false);
    await page.getByText("Or tell us in your own words").click();
    await page.getByLabel("Tell us in your own words").fill(WORDS);
    await page.getByText("Because you wrote “biweekly customers”.").first().waitFor();
    await sound(page, "outcomes");
    await shot(page, "02-in-their-words");
    await page.getByRole("button", { name: /without the optional one/ }).click();
    await page.getByRole("button", { name: "Add Dispatch" }).click();
    await expect.poll(() => page.locator("header [data-save]").getAttribute("data-save")).toBe("saved");
    await page.getByText(/\d agents on your team/).waitFor();
    await shot(page, "03-outcomes-chosen");
    await page.getByRole("button", { name: "Continue" }).click();

    // 2. Their company: what they already said is there to confirm, not asked again.
    await companyScreens(page);
    await page.getByText("How you work today").click();
    // "Six cleaners" was confirmed a step ago, so it is already chosen here.
    expect(await page.getByRole("radio", { name: /6 to 15/ }).getAttribute("aria-checked")).toBe("true");
    await sound(page, "essentials");
    await shot(page, "04-company");
    await page.getByRole("button", { name: "Continue" }).click();

    // 3. How it should work. No prices: customers ask for a quote.
    await page.getByText("I'll finish pricing later", { exact: true }).waitFor();
    await sound(page, "context");
    await shot(page, "05-how-it-should-work");
    await page.getByText("I'll finish pricing later", { exact: true }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    // The first agent's own questions, one to a screen; the other agents' can all wait.
    const review = page.getByRole("heading", { name: "Here’s what they’ll make." });
    const later = page.getByRole("button", { name: "Do the rest later" });
    for (let n = 0; n < 12 && !(await later.isVisible()) && !(await review.isVisible()); n += 1) {
      const before = await page.getByRole("heading", { level: 1 }).innerText();
      const phone = page.getByText("Phone calls", { exact: true });
      if (await phone.isVisible()) await phone.click();
      else if (await page.getByText("Choose one, or decide later.").isVisible()) await page.getByText("Decide later", { exact: true }).click();
      await sound(page, before);
      await page.getByRole("contentinfo").getByRole("button").last().click();
      await expect.poll(() => page.getByRole("heading", { level: 1 }).innerText()).not.toBe(before);
    }
    if (await later.isVisible()) await later.click();

    // 4. Review: a private preview for each agent, then one plan for all of them.
    await page.getByRole("heading", { name: "Here’s what they’ll make." }).waitFor();
    const sheet = page.getByRole("dialog");
    await page.getByRole("region", { name: "Your preview" }).getByRole("button", { name: /^Bring customers back/ }).click();
    await sheet.getByText("Preview from your details").waitFor();
    expect(await sheet.innerText()).toMatch(/every two weeks|Every two weeks|biweekly/);
    await shot(page, "07-review-retention", false);
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await page.getByRole("heading", { name: "The plan for what you chose" }).waitFor();
    await sound(page, "review");
    await shot(page, "06-review");
    // Nothing has been made, sent or bought: a preview isn't a record.
    expect(await j.t.run(async (ctx) => (await ctx.db.query("activationTasks").collect()).length)).toBe(0);
    await page.getByRole("contentinfo").getByRole("button", { name: "Review Operate" }).click();
    const purchase = page.getByRole("region", { name: /Move to Operate/ });
    await purchase.getByText("Total due today").waitFor();
    await sound(page, "purchase");
    await shot(page, "08-purchase");
    expect(await purchase.innerText()).toMatch(/renews automatically each month|What you're agreeing to/);
    // Confirming asks for a card, on Stripe's page and nowhere here.
    await purchase.getByRole("button", { name: /Confirm|Verify/ }).click();
    await purchase.getByRole("button", { name: "Add your card on Stripe" }).waitFor();
    expect(await page.locator("iframe, input[autocomplete^=cc-]").count()).toBe(0);
    await shot(page, "09-card-needed");
    await purchase.getByRole("button", { name: "Add your card on Stripe" }).click();
    await saveCardOnStripe(j, page, company);

    // 5. The build runs once on the server, and the results open by themselves.
    await page.getByRole("heading", { level: 1, name: /You’ve got a team|Your team is setting up/ }).waitFor({ timeout: 20_000 });
    await expect.poll(() => new URL(page.url()).search).toBe("?step=result");
    expect(await j.t.run(async (ctx) => (await ctx.db.query("activations").collect()).length)).toBe(1);
    expect(billing.state.calls.filter((call) => call.path === "/v1/billing.attach").length).toBe(1);
    const owner = { as: j.t.withIdentity(person("rosa")), companyId: company };
    await expect.poll(async () => (await overview(owner)).counts.running, { timeout: 20_000 }).toBe(0);
    const status = await overview(owner);
    await page.getByRole("heading", { level: 1, name: "You’ve got a team." }).waitFor();
    await sound(page, "results");
    await shot(page, "10-first-results");

    // The first result opens as a real page, with the way back on it.
    await page.getByRole("button", { name: "See it" }).click();
    await page.waitForURL("**/app/agents/sales/**");
    await page.getByRole("region", { name: "Setup in progress" }).waitFor();
    await page.getByRole("button", { name: "Test booking" }).or(page.getByRole("link", { name: "Test booking" })).first().waitFor({ timeout: 15_000 });
    await sound(page, "the first draft");
    await shot(page, "11-first-draft", false);
    await page.getByRole("link", { name: /Return to setup/ }).or(page.getByRole("button", { name: /Return to setup/ })).first().click();
    await page.getByRole("heading", { level: 1, name: "You’ve got a team." }).waitFor();

    // Retention's plan is on its own page, with the words it was previewed with.
    await page.getByText("Everything they made").click();
    await page.locator("main").getByRole("link", { name: "Open: Customer follow-up plan" }).click();
    await page.waitForURL("**/app/agents/retention/playbook*");
    await page.getByText("we can come back every two weeks").waitFor();
    await sound(page, "the follow-up plan");
    await shot(page, "12-follow-up-plan", false);
    await page.goBack();
    await page.getByRole("heading", { level: 1, name: "You’ve got a team." }).waitFor();

    // Home: the same counts, and one next step.
    await page.getByRole("button", { name: "Open my workspace" }).click();
    await page.waitForURL("**/app");
    // Landing in the workspace opens the first lesson, once, and it waits to be played.
    await lesson.waitFor();
    expect(await lesson.locator("video").evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
    await lesson.getByRole("button", { name: "Close tutorial" }).click();
    await lesson.waitFor({ state: "hidden" });
    await page.reload();
    await page.getByRole("region", { name: status.headline }).waitFor({ timeout: 15_000 });
    await page.waitForTimeout(1_000);
    expect(await lesson.count()).toBe(0);
    await page.getByRole("region", { name: status.headline }).waitFor({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    await sound(page, "Home");
    await shot(page, "13-home");
    // One place says what is waiting, and nothing else on the page says otherwise.
    const home = await page.locator("main").innerText();
    expect(home).not.toMatch(/Nothing is waiting on your decision|Start my first agent tasks|Set up your company/);
    // What needs a look is led by one item from each agent, not five from one.
    for (const label of ["Residential booking", "Add cleaners who are ready for work", "Customer follow-up plan"]) expect(home).toContain(label);
    expect(j.problems).toEqual([]);
    expect(await outbound(j.t, company)).toEqual([]);
  });
});
