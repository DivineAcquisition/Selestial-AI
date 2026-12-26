/** A company with Recruiter only: from its website to an application people can open, one question at a time. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { setWebsiteFetchForTests } from "../../convex/setupWebsite";
import { answer, newOwner, setupRow, sync } from "../onboardingHarness";
import { billing } from "../setupBilling";
import { begin, shot, sound, type Journey } from "./journey";
import type { Page } from "playwright";

const PAGES: Record<string, string> = {
  "https://www.mapleandpine.com/": `<title>Maple & Pine Cleaning</title><h1>House cleaning in Austin, TX</h1><p>Call <a href="tel:+15125550100">(512) 555-0100</a></p><a href="/services">Services</a><a href="/contact">Contact</a>`,
  "https://www.mapleandpine.com/services": `<title>Services</title><h2>Deep Cleaning</h2><h2>Standard Home Cleaning</h2><a href="/services/move-out">Move-out</a>`,
  "https://www.mapleandpine.com/services/move-out": `<title>Move-out cleaning</title><h1>Move-out cleaning for homes</h1>`,
  "https://www.mapleandpine.com/contact": `<title>Contact</title><p>Maple & Pine, 12 Oak St, Austin, TX 78701</p>`,
};
/** The company's website, stood in for: what DNS says, and its four pages. */
function website() {
  setWebsiteFetchForTests(async (url) => {
    const at = new URL(url);
    if (at.hostname === "cloudflare-dns.com") return Response.json({ Status: 0, Answer: at.searchParams.get("type") === "A" ? [{ type: 1, data: "93.184.216.34" }] : [] });
    const html = PAGES[url];
    return html ? new Response(`<html><body>${html}</body></html>`, { headers: { "content-type": "text/html" } }) : new Response("", { status: 404 });
  });
}

describe("a company with Recruiter only", () => {
  let j: Journey;
  beforeEach(async () => {
    j = await begin();
  });
  afterEach(async () => {
    setWebsiteFetchForTests(null);
    await j.close();
  });
  async function recruiterOnly() {
    const owner = await newOwner(j.t, { plan: null, stripe: j.stripe, name: "Maple & Pine Cleaning" });
    await owner.as.mutation(api.recruiterOffer.enter, { companyId: owner.companyId });
    billing.seed(owner.companyId, { plan: "recruiter", grant: 300 });
    await sync(j.t, owner.companyId);
    return owner;
  }
  const asks = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name }).waitFor({ timeout: 15_000 });
  const go = (page: Page, name = "Continue") => page.getByRole("button", { name, exact: true }).click();

  it("on a phone: its website is read, one question to a screen, and a link that opens", async () => {
    website();
    const owner = await recruiterOnly();
    const { page } = await j.open("owner-a", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    // Wherever they open the app, they are taken to Recruiter's setup, not the company-wide one.
    await page.goto("/app");
    await asks(page, /What’s your website\?/);
    await page.getByRole("textbox", { name: "Your website" }).fill("mapleandpine.com");
    await go(page, "Read it");
    await page.getByText(/Read all 4 pages/).waitFor({ timeout: 20_000 });
    await sound(page, "the website");
    await shot(page, "r1-website", false);
    await go(page, "That’s right");
    await asks(page, /Where do you hire\?/);
    expect(await page.getByLabel(/^City/).inputValue()).toBe("Austin");
    expect(await page.getByLabel(/^State/).inputValue()).toBe("TX");
    await sound(page, "the place");
    await shot(page, "r2-place", false);
    await go(page);

    await asks(page, /Who do you need\?/);
    expect(await page.getByRole("button", { name: "Continue" }).isDisabled()).toBe(true);
    await page.getByRole("radio", { name: "Homes" }).click();
    await shot(page, "r3-kind", false);
    await go(page);
    await asks(page, /How many people\?/);
    await page.getByRole("button", { name: "One more" }).click();
    await page.getByRole("button", { name: "One more" }).click();
    await sound(page, "how many");
    await shot(page, "r4-people", false);
    await go(page);
    await asks(page, /How will you work together\?/);
    await page.getByRole("radio", { name: /Employee/ }).click();
    await shot(page, "r5-terms", false);
    await go(page);

    // Left half way, and opened again: the first question still open, with nothing prepared yet.
    await asks(page, /When do you need them\?/);
    await page.goto("/app/recruiter-start");
    await asks(page, /When do you need them\?/);
    expect(await j.t.run(async (ctx) => (await ctx.db.query("agreements").collect()).length)).toBe(0);
    // The browser's own Back button is a way back too, with the answer still there.
    await page.getByRole("button", { name: "Back" }).click();
    await asks(page, /How will you work together\?/);
    expect(await page.getByRole("radio", { name: /Employee/ }).getAttribute("aria-checked")).toBe("true");
    await page.goBack();
    await asks(page, /When do you need them\?/);
    await page.getByRole("button", { name: "Weekdays" }).click();
    await page.getByRole("checkbox", { name: "Saturday" }).click();
    await page.getByLabel(/Hours/).fill("8am to 4pm");
    await sound(page, "the days");
    await shot(page, "r6-days", false);
    await go(page);
    await asks(page, /What will they do\?/);
    await page.getByText("Suggested by Recruiter").waitFor();
    await sound(page, "the duties");
    await shot(page, "r7-duties", false);
    await go(page);
    await asks(page, /What will you pay\?/);
    await page.getByLabel("Hourly rate, dollars").fill("22.50");
    await sound(page, "the pay");
    await shot(page, "r8-pay", false);
    await go(page);

    await asks(page, /Do applicants email you\?/);
    await sound(page, "the inbox");
    await shot(page, "r9-inbox", false);
    await go(page, "Not now");
    await asks(page, /Pick your link\./);
    expect(await page.getByRole("textbox", { name: "Your application link" }).inputValue()).toBe("maple-pine-cleaning");
    await shot(page, "r10-link", false);
    await go(page);
    await asks(page, /Ready to open\?/);
    await page.getByText(/\d+ questions/).waitFor({ timeout: 20_000 });
    await sound(page, "the review");
    await shot(page, "r11-review", false);
    const need = (await j.t.run((ctx) => ctx.db.query("hiringNeeds").collect()))[0];
    expect(need).toMatchObject({ status: "draft", title: "Residential Cleaner", openings: 3, engagement: "employee", requiredAvailability: "Monday, Tuesday, Wednesday, Thursday, Friday, Saturday, 8am to 4pm", compensation: { pay: { kind: "hourly", hourlyCents: 2250 } } });

    // One answer changed from here comes straight back here.
    await page.getByText("Your answers").click();
    await page.getByRole("button", { name: "Change: Pay" }).click();
    await asks(page, /What will you pay\?/);
    await page.getByLabel("Hourly rate, dollars").fill("24");
    await go(page, "Save");
    await asks(page, /Ready to open\?/);

    // A tap opens nothing. Held, it does.
    await page.getByRole("button", { name: "Hold to open" }).click();
    await page.waitForTimeout(400);
    expect((await j.t.run((ctx) => ctx.db.query("hiringNeeds").collect()))[0].status).toBe("draft");
    await page.waitForFunction(() => !(document.querySelector('button[title="Press and hold"]') as HTMLButtonElement | null)?.disabled);
    const box = (await page.getByRole("button", { name: "Hold to open" }).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(1300);
    await page.mouse.up();
    await asks(page, /Your application is live\./);
    await sound(page, "the finished screen");
    await shot(page, "r12-live", false);
    await page.getByText("maple-pine-cleaning/residential-cleaner").first().waitFor();
    expect((await j.t.run((ctx) => ctx.db.query("hiringNeeds").collect()))[0]).toMatchObject({ status: "open", compensation: { pay: { hourlyCents: 2400 } } });
    // Nobody but the company's own members was written to.
    expect((await j.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.companyId === owner.companyId && row.purpose !== "member_notice")).toHaveLength(0);
    expect(j.problems).toEqual([]);
  });

  it("with no website, pay left for later and its own words: nothing is made up", async () => {
    await recruiterOnly();
    const { page } = await j.open("owner-a");
    await page.goto("/app/recruiter-start");
    await asks(page, /What’s your website\?/);
    await page.getByRole("checkbox", { name: "I don’t have a website" }).click();
    await page.getByText("No problem. We’ll ask you a few things instead.").waitFor();
    await go(page);
    await asks(page, /Where do you hire\?/);
    await page.getByLabel(/^City/).fill("Tulsa");
    await page.getByLabel(/^State/).fill("ok");
    await go(page);
    await asks(page, /Who do you need\?/);
    await page.getByRole("radio", { name: "Another role" }).click();
    await page.getByLabel(/What’s the role called\?/).fill("Window cleaner");
    await go(page);
    await asks(page, /How many people\?/);
    await go(page);
    await asks(page, /How will you work together\?/);
    await page.getByRole("radio", { name: /Independent contractor/ }).click();
    await shot(page, "r20-terms-wide", false);
    await go(page);
    await asks(page, /When do you need them\?/);
    await page.getByRole("button", { name: "Say it in your own words" }).click();
    await page.getByLabel(/In your own words/).fill("Mornings, whenever it is dry");
    await go(page);
    await asks(page, /What will they do\?/);
    // There is no suggestion for a role Recruiter doesn't know, so the box is empty and waits.
    expect(await page.getByRole("textbox", { name: "What will they do?" }).inputValue()).toBe("");
    expect(await page.getByRole("button", { name: "Continue" }).isDisabled()).toBe(true);
    await page.getByRole("textbox", { name: "What will they do?" }).fill("Clean windows inside and out.");
    await go(page);
    await asks(page, /What will you pay\?/);
    await shot(page, "r21-pay-wide", false);
    await go(page, "Decide later");
    await asks(page, /Do applicants email you\?/);
    const need = (await j.t.run((ctx) => ctx.db.query("hiringNeeds").collect()))[0];
    expect(need).toMatchObject({ title: "Window cleaner", openings: 1, location: "Tulsa, OK", engagement: "contractor", requiredAvailability: "Mornings, whenever it is dry" });
    expect(need.compensation).toBeUndefined();
    await go(page, "Not now");
    await go(page);
    await asks(page, /Ready to open\?/);
    await page.getByText(/\d+ questions/).waitFor({ timeout: 20_000 });
    await shot(page, "r22-review-wide", false);
    // The keyboard can hold it too.
    await page.getByRole("button", { name: "Hold to open" }).focus();
    await page.keyboard.down("Enter");
    await page.waitForTimeout(1300);
    await page.keyboard.up("Enter");
    await asks(page, /Your application is live\./);
    await shot(page, "r23-live-wide", false);
    expect(j.problems).toEqual([]);
  });

  it("in the company setup, asks five things, holds each one until Continue even after a reload, and takes the amount with how it's paid", async () => {
    const owner = await newOwner(j.t, { plan: "operate", stripe: j.stripe, name: "Harbor Clean Co." });
    await answer(owner, "recruiter", [], { answers: { "hiring.now": "now", "hiring.role": "residential_cleaner", "hiring.openings": "2" }, step: "context" });
    const { page } = await j.open("owner-a", { viewport: { width: 390, height: 844 } });
    await page.goto("/app/setup?step=context");
    await asks(page, /How will people in this role work with you\?/);
    await page.getByText("Employee", { exact: true }).click();
    await page.waitForTimeout(600);
    await asks(page, /How will people in this role work with you\?/);
    await go(page);
    await asks(page, /How is this role paid\?/);
    await page.getByText("By the hour").click();
    await page.getByRole("textbox", { name: "How much?" }).fill("22.50");
    await sound(page, "how it is paid");
    await go(page);
    // Nothing else is Recruiter's to ask: the days, how often they're paid and where applicants come from wait for the draft.
    await asks(page, /Here’s what they’ll make\./);
    expect((await setupRow(j.t, owner.companyId)).answers).toMatchObject({ "hiring.payBasis": "hourly", "hiring.payAmount": "22.50" });
    expect(j.problems).toEqual([]);
  });
});
