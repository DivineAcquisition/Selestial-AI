/**
 * Prospector's five views, used for real (docs/prospector/08-five-views.md): a person looks around their area, saves a business, sees a price
 * and agrees to it, tells a bid from a signal, reads a reply and hands it to Sales, and finds their way by link and by keyboard. Every
 * call runs the app's real server functions; Hunter and every website are stand-ins. And with the switch off, nothing is different.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { setProspectorTransportForTests } from "../../convex/lib/prospector/providers/transport";
import { montgomery, wroteBack } from "../prospectorViewsSeed";
import { fixtures, page as site, prospectorTransport, type Fixtures } from "../prospectorFixtures";
import { drainScheduled } from "../harness";
import { begin, shot, sound, type Journey } from "./journey";

const P = "/app/agents/prospector";
const DENTAL = "linden-dental-studio.example";
let j: Journey;
let owner: Awaited<ReturnType<typeof montgomery>>;
let fx: Fixtures;

beforeEach(async () => {
  fx = fixtures({ people: { [DENTAL]: [{ first: "Pat", last: "Lee", email: `pat@${DENTAL}`, position: "Office Manager" }] }, verify: { [`pat@${DENTAL}`]: "valid" } });
  j = await begin();
  for (const [name, value] of Object.entries({ PROSPECTOR_VIEWS: "on", PROSPECTOR_DIRECTORY: "on", PROSPECTOR_BIDS: "on", HUNTER_API_KEY: "hunter-fixture-key", HUNTER_PLATFORM_USE: "approved" })) vi.stubEnv(name, value);
  fx.sites[DENTAL] = { home: site("Linden Dental", "A dental practice.") };
  setProspectorTransportForTests(prospectorTransport(fx));
  owner = await montgomery(j);
  await wroteBack(j, owner);
}, 120_000);
afterEach(async () => {
  setProspectorTransportForTests(null);
  await j.close();
});

const settled = async (page: Page) => {
  await page.locator('[aria-busy="true"]').first().waitFor({ state: "detached", timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(150);
};
const receipts = () => j.t.run(async (ctx) => (await ctx.db.query("prospectorReceipts").collect()).map((row) => [row.task, row.status, row.credits]));

it("opens on local businesses, and every view draws on every size of screen", async () => {
  for (const [name, viewport] of [["desktop", { width: 1440, height: 900 }], ["laptop", { width: 1024, height: 768 }], ["tablet", { width: 768, height: 1024 }], ["phone", { width: 390, height: 844 }], ["small", { width: 320, height: 690 }], ["wide", { width: 1920, height: 1080 }], ["landscape", { width: 844, height: 390 }]] as const) {
    const { page, context } = await j.open("owner-a", { viewport });
    for (const [path, label] of [[P, "discover"], [`${P}/opportunities`, "opportunities"], [`${P}/accounts`, "accounts"], [`${P}/campaigns`, "campaigns"], [`${P}/conversations`, "replies"], [`${P}/sources`, "sources"]] as const) {
      await page.goto(path);
      await page.locator(label === "sources" ? "main h1" : `[data-prospector-view="${label}"]`).first().waitFor({ timeout: 20_000 });
      await settled(page);
      await sound(page, `${label} on a ${name}`);
      await shot(page, `views-${label}-${name}`, false);
    }
    await context.close();
  }
  expect(await receipts()).toEqual([]);
  expect(j.problems).toEqual([]);
}, 170_000);

it("saves for free, shows a price before it finds anyone, and keeps the receipt", async () => {
  const { page } = await j.open("owner-a", { viewport: { width: 1440, height: 900 } });
  await page.goto(P);
  const list = page.getByRole("list", { name: "Businesses" });
  await list.waitFor({ timeout: 20_000 });
  // Nearest first, from the middle of the area, and not a receipt for looking, filtering and searching.
  const miles = (await list.getByText(/ mi$/).allInnerTexts()).map((text) => Number(/([\d.]+) mi$/.exec(text)![1]));
  expect(miles).toEqual([...miles].sort((a, b) => a - b));
  await page.getByRole("button", { name: "Show more" }).click();
  await page.waitForFunction((n) => document.querySelectorAll("[data-list-row]").length > n, miles.length);
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByRole("checkbox", { name: "Dental practices" }).click();
  await page.getByRole("button", { name: "Show businesses" }).click();
  await page.waitForURL(/kinds=dental/);
  await list.getByText("Linden Dental Studio").waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll("[data-list-row]")].every((row) => /Dental practices/.test(row.textContent ?? "")));
  await page.getByRole("searchbox").fill("linden");
  await page.waitForFunction(() => document.querySelectorAll("[data-list-row]").length === 1);
  await list.getByRole("button", { name: /Linden Dental Studio/ }).first().click();
  const panel = page.getByTestId("record-panel");
  await panel.getByText("7712 Alder Lane, Bethesda, MD 20814").waitFor();
  await panel.getByText(/Overture Maps Foundation/).waitFor();
  // The signal is beside its source, and is never called a request.
  await panel.getByRole("link", { name: /Practice announcement/ }).waitFor();
  await shot(page, "views-place-open", false);
  expect(await receipts()).toEqual([]);

  await panel.getByRole("button", { name: "Save to Accounts, free" }).click();
  await panel.getByRole("button", { name: /^Saved: Linden/ }).waitFor();
  await page.waitForURL(/open=/);
  const address = page.url();
  const find = panel.getByRole("button", { name: /Find contact\s*up to 3 credits/ });
  await find.click();
  const ask = page.getByRole("dialog", { name: "Find a contact at Linden Dental Studio" });
  await ask.getByText("You have 1,000 of 1,000 left this month.", { exact: false }).waitFor();
  await shot(page, "views-price", false);
  // Escape puts away the price and nothing under it, and nothing was asked.
  await page.keyboard.press("Escape");
  await ask.waitFor({ state: "detached" });
  expect(await panel.isVisible()).toBe(true);
  expect(fx.calls.filter((call) => call.includes("hunter"))).toEqual([]);
  await find.click();
  await ask.getByRole("button", { name: "Find contact for up to 3 credits" }).dblclick();
  await ask.waitFor({ state: "detached" });
  // A reload in the middle loses nothing: it is the server's work, and the same record.
  await page.reload();
  // The stand-in backend runs what was scheduled when it is asked to.
  await drainScheduled(j.t);
  await panel.getByText(/Found Pat Lee, and the address is verified. 3 credits used./).waitFor({ timeout: 30_000 });
  await panel.getByRole("button", { name: "Write to them, free" }).waitFor();
  await shot(page, "views-found", false);
  expect((await receipts()).sort()).toEqual([["prospector_email_lookup", "charged", 2], ["prospector_email_verification", "charged", 1]]);
  await page.getByTestId("prospector-credits").click();
  const credits = page.getByRole("dialog", { name: "Prospector credits" });
  await credits.getByText("3 used this month. 997 left of the 1,000 it may use.").waitFor();
  await credits.getByText("Contact found").waitFor();
  await shot(page, "views-receipts", false);
  await page.keyboard.press("Escape");

  // The same record from the other views, and from a copied link in a new window.
  await page.goto(`${P}/accounts?view=ready`);
  await page.getByRole("list", { name: "Accounts" }).getByText("Linden Dental Studio").waitFor();
  const other = await j.open("owner-a");
  await other.page.goto(address);
  await other.page.getByText(/Found Pat Lee/).waitFor({ timeout: 20_000 });
  await other.context.close();

  // On to a draft campaign, with nothing sent.
  await page.getByRole("list", { name: "Accounts" }).getByRole("button", { name: /Linden/ }).click();
  await page.getByTestId("record-panel").getByRole("button", { name: "Write to them, free" }).click();
  await page.waitForURL(/\/campaigns\/[a-z0-9]+/);
  await page.goto(`${P}/campaigns`);
  const row = page.getByRole("list", { name: "Campaigns" });
  await row.getByText("1 business chosen").waitFor();
  await row.getByText("Draft", { exact: true }).waitFor();
  expect(await j.t.run(async (ctx) => (await ctx.db.query("prospectorMessages").collect()).filter((message) => message.to !== undefined && message.to.includes(DENTAL)))).toEqual([]);
  expect(j.problems).toEqual([]);
}, 170_000);

it("keeps a bid apart from a signal, follows one, and brings back what was dismissed", async () => {
  const { page } = await j.open("owner-a", { viewport: { width: 1280, height: 860 } });
  await page.goto(`${P}/accounts?view=spotted&q=civic`);
  // The old address leads here, with what it named.
  await page.waitForURL(/\/opportunities\?q=civic/);
  const list = page.getByRole("list", { name: "Opportunities" });
  await list.getByRole("button", { name: /Westfield Civic Center/ }).click();
  const panel = page.getByTestId("record-panel");
  await panel.getByText("TEST-WC-27").waitFor();
  await panel.getByText("Walkthrough").waitFor();
  expect(await panel.getByText("Not stated").count()).toBe(1);
  const notice = panel.getByRole("link", { name: /Open the official notice/ });
  expect(await notice.getAttribute("href")).toBe("https://sam.gov/opp/wc27/view");
  expect(await notice.getAttribute("rel")).toContain("noopener");
  await shot(page, "views-bid-open", false);
  await panel.getByRole("button", { name: "Follow it, free" }).click();
  await panel.getByRole("button", { name: "Following" }).waitFor();
  await page.getByRole("searchbox").fill("");
  await page.getByRole("tab", { name: /Open bids/ }).click();
  await page.waitForFunction(() => document.querySelectorAll("[data-list-row]").length === 2);
  expect(await list.innerText()).not.toMatch(/Linden|Cedar|Annex/);
  await page.getByRole("tab", { name: /Buying signals/ }).click();
  await list.getByRole("button", { name: /Cedar Park Residences/ }).click();
  await panel.getByText("A reason to look, not a request for cleaning").waitFor();
  await panel.getByRole("button", { name: "Dismiss" }).click();
  await list.getByText("Cedar Park Residences").waitFor({ state: "detached" });
  await page.getByRole("combobox", { name: "Which ones" }).click();
  await page.getByRole("option", { name: "Dismissed" }).click();
  await list.getByText("Cedar Park Residences").waitFor();
  await panel.getByRole("button", { name: "Bring it back" }).click();
  await page.getByText("Nothing dismissed").waitFor();
  await page.getByRole("button", { name: "See everything current" }).click();
  await list.getByText("Cedar Park Residences").waitFor();
  expect(await receipts()).toEqual([]);
  expect(j.problems).toEqual([]);
}, 120_000);

it("reads a reply, hands it to Sales once, and says so only when Sales has it", async () => {
  const { page } = await j.open("owner-a", { viewport: { width: 1280, height: 860 } });
  await page.goto(P);
  const strip = page.getByRole("region", { name: "What can’t wait" });
  await strip.getByText("Lark Medical Group wrote back").waitFor({ timeout: 20_000 });
  await strip.getByRole("link", { name: "Read" }).click();
  await page.waitForURL(/conversations\?account=/);
  const panel = page.getByTestId("record-panel");
  await panel.getByText(/What would weekly cleaning for two floors cost/).first().waitFor();
  // Opened, it is read, and it still waits for somebody to decide.
  await page.waitForFunction(() => !document.querySelector("[data-list-row] .sr-only"));
  await panel.getByRole("button", { name: "Hand to Sales" }).click();
  await shot(page, "views-reply", false);
  const confirm = panel.getByRole("button", { name: /Hand (it|them|this)?.*Sales/i }).last();
  await confirm.dblclick();
  await panel.getByText(/Sales has this business now/).waitFor({ timeout: 20_000 });
  const leads = await j.t.run(async (ctx) => (await ctx.db.query("salesOpportunities").collect()).length);
  expect(leads).toBe(1);
  await page.getByRole("tab", { name: /With Sales/ }).click();
  await page.getByRole("list", { name: "Replies" }).getByText("With Sales").waitFor();
  expect(j.problems).toEqual([]);
}, 120_000);

it("works by keyboard, one step back at a time, and on a phone the record takes the screen", async () => {
  const { page, context } = await j.open("owner-a", { viewport: { width: 1280, height: 860 } });
  await page.goto(P);
  const row = page.locator("[data-record]").nth(1);
  await row.waitFor({ timeout: 20_000 });
  const id = await row.getAttribute("data-record");
  await row.focus();
  await page.keyboard.press("Enter");
  const panel = page.getByTestId("record-panel");
  await panel.waitFor();
  await page.waitForFunction(() => document.activeElement?.closest('[data-testid="record-panel"]') !== null);
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  await page.waitForFunction((was) => (document.activeElement as HTMLElement | null)?.dataset.record === was, id);
  // Back closes what opening it opened, and Forward opens it again.
  await row.click();
  await panel.waitFor();
  await page.goBack();
  await panel.waitFor({ state: "detached" });
  await page.goForward();
  await panel.waitFor();
  await context.close();

  const phone = await j.open("owner-a", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await phone.page.goto(P);
  await phone.page.getByRole("button", { name: /Montrose Athletic Club/ }).first().click();
  const sheet = phone.page.getByTestId("record-sheet");
  await sheet.getByText("40 Montrose Crossing, Bethesda, MD 20852").waitFor({ timeout: 20_000 });
  const box = (await sheet.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(389);
  // Everything a thumb presses here is big enough for one.
  const small = await sheet.evaluate((node) => [...node.querySelectorAll("button, a")].filter((each) => each.getClientRects().length && !each.closest("dd, p")).map((each) => [each.textContent?.trim().slice(0, 30), Math.round(each.getBoundingClientRect().height)] as const).filter(([, height]) => height < 40));
  expect(small).toEqual([]);
  await shot(phone.page, "views-place-phone", false);
  await sheet.getByRole("button", { name: "Discover" }).click();
  await sheet.waitFor({ state: "detached" });
  expect(j.problems).toEqual([]);
}, 120_000);

it("is exactly what it was for a company it isn't on for, and every new address still leads somewhere", async () => {
  vi.stubEnv("PROSPECTOR_VIEWS", "");
  const { page } = await j.open("owner-a");
  await page.goto(P);
  await page.locator('[data-agent-home="prospector"]').waitFor({ timeout: 20_000 });
  expect(await page.locator("[data-prospector-view]").count()).toBe(0);
  await page.goto(`${P}/opportunities`);
  await page.waitForURL(/accounts\?view=spotted/);
  await page.getByText("Linden Dental Studio").waitFor();
  await page.goto(`${P}/campaigns`);
  await page.waitForURL(/prospector\?view=operations/);
  await page.goto(`${P}/sources`);
  await page.waitForURL(/prospector\/playbook/);
  await page.goto(`${P}/conversations`);
  await page.getByText(/What would weekly cleaning/).waitFor();
  expect(j.problems).toEqual([]);
}, 120_000);
