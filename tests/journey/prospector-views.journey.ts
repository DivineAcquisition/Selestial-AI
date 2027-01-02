/**
 * Prospector's five views, used for real (docs/prospector/08-five-views.md): a person looks around their area, saves a business, sees a price
 * and agrees to it, tells a bid from a signal, reads a reply and hands it to Sales, and finds their way by link and by keyboard. Every
 * call runs the app's real server functions; Hunter and every website are stand-ins. And with the switch off, nothing is different.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { setProspectorTransportForTests } from "../../convex/lib/prospector/providers/transport";
import { montgomery, wroteBack } from "../prospectorViewsSeed";
import { fixtures, page as site, prospectorTransport, type Fixtures } from "../prospectorFixtures";
import { addMember, drainScheduled } from "../harness";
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
const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
/** What a person using a screen reader, or who can't tell colors apart, would run into: WCAG 2.1 A and AA, by axe. */
async function scan(page: Page, where: string) {
  await page.evaluate(AXE);
  const faults = await page.evaluate(async () => {
    const { axe } = window as unknown as { axe: { run: (context: unknown, options: unknown) => Promise<{ violations: { id: string; nodes: { html: string; any: { message: string }[] }[] }[] }> } };
    const dialog = document.querySelector('[role="dialog"][data-open], [data-testid="record-sheet"]');
    const found = await axe.run({ include: [["main"], ...(dialog ? [['[role="dialog"]']] : [])] }, { resultTypes: ["violations"], runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] });
    return found.violations.map((one) => `${one.id}: ${one.nodes.slice(0, 3).map((node) => `${node.html.slice(0, 160)} (${node.any[0]?.message ?? ""})`).join(" / ")}`);
  });
  expect(faults, where).toEqual([]);
}
const receipts = () => j.t.run(async (ctx) => (await ctx.db.query("prospectorReceipts").collect()).map((row) => [row.task, row.status, row.credits]));

it("opens on local businesses, and every view draws on every size of screen", async () => {
  for (const [name, viewport] of [["desktop", { width: 1440, height: 900 }], ["laptop", { width: 1024, height: 768 }], ["tablet", { width: 768, height: 1024 }], ["phone", { width: 390, height: 844 }], ["small", { width: 320, height: 690 }], ["narrow", { width: 360, height: 740 }], ["notebook", { width: 1280, height: 720 }], ["wide", { width: 1920, height: 1080 }], ["landscape", { width: 844, height: 390 }]] as const) {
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
}, 240_000);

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
  await ask.getByText("1,000 of 1,000 credits are left this month.", { exact: false }).waitFor();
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
  // What they wrote and the one thing to do about it are together at the top, and the press says what it does before it does it.
  await panel.getByRole("region", { name: "Next step" }).getByText(/What would weekly cleaning/).waitFor();
  expect(await panel.getByRole("button", { name: /Read their reply/ }).count()).toBe(0);
  await panel.getByRole("button", { name: "Hand to Sales", exact: true }).click();
  await panel.getByRole("group", { name: "Confirm" }).getByText(/Prospector stops writing here/).waitFor();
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
  await shot(page, "views-off-desktop", false);
  const phone = await j.open("owner-a", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await phone.page.goto(P);
  await phone.page.locator('[data-agent-home="prospector"]').waitFor({ timeout: 20_000 });
  await shot(phone.page, "views-off-phone", false);
  await phone.context.close();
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

it("reads well to a screen reader and to eyes that need contrast, by day and by night, with a record, a price or a dialog open", async () => {
  for (const colorScheme of ["light", "dark"] as const) {
    const { page, context } = await j.open("owner-a", { viewport: { width: 1280, height: 860 }, colorScheme, reducedMotion: "reduce" });
    for (const [path, label] of [[P, "discover"], [`${P}/opportunities`, "opportunities"], [`${P}/accounts`, "accounts"], [`${P}/campaigns`, "campaigns"], [`${P}/conversations`, "replies"], [`${P}/sources`, "sources"]] as const) {
      await page.goto(path);
      await page.locator(label === "sources" ? "main h1" : `[data-prospector-view="${label}"]`).first().waitFor({ timeout: 20_000 });
      await settled(page);
      await scan(page, `${label}, ${colorScheme}`);
    }
    await page.goto(P);
    await page.getByRole("button", { name: /Linden Dental Studio/ }).first().click();
    const panel = page.getByTestId("record-panel");
    await panel.getByText(/7712 Alder Lane/).first().waitFor();
    await scan(page, `a business, ${colorScheme}`);
    const save = panel.getByRole("button", { name: "Save to Accounts, free" });
    if (await save.count()) await save.click();
    await panel.getByRole("button", { name: /Find contact\s*up to/ }).click();
    await page.getByRole("dialog", { name: /Find a contact/ }).waitFor();
    await scan(page, `a price, ${colorScheme}`);
    await shot(page, `views-price-${colorScheme}`, false);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Filters" }).click();
    await page.getByRole("dialog").last().waitFor();
    await scan(page, `the filters, ${colorScheme}`);
    await context.close();
  }
  expect(j.problems).toEqual([]);
}, 200_000);

it("opens every address Prospector had before, with what it named", async () => {
  const { page } = await j.open("owner-a", { viewport: { width: 1280, height: 860 } });
  const lark = await j.t.run(async (ctx) => (await ctx.db.query("prospectorOrganizations").collect())[0]!._id);
  const places: [from: string, to: RegExp, seen: RegExp][] = [
    [P, /\/prospector$/, /Find your next client/],
    [`${P}?view=operations`, /view=operations/, /Prospector/],
    [`${P}?view=activity`, /view=activity/, /Receipts|Nothing has used credits yet/],
    [`${P}/accounts`, /\/accounts$/, /Lark Medical Group/],
    [`${P}/accounts?account=${lark}`, new RegExp(`account=${lark}|open=`), /Hand to Sales|Dana Cole/],
    [`${P}/accounts?view=working`, /view=working/, /Accounts/],
    [`${P}/accounts?view=sales`, /view=sales/, /None with Sales yet/],
    [`${P}/accounts?view=set_aside`, /view=set_aside/, /None set aside/],
    [`${P}/accounts?view=spotted`, /\/opportunities$/, /Westfield Civic Center/],
    [`${P}/accounts?view=call`, /view=call/, /call/i],
    [`${P}/accounts?view=visit`, /view=visit/, /visit/i],
    [`${P}/conversations`, /\/conversations$/, /Lark Medical Group/],
    [`${P}/conversations?account=${lark}`, new RegExp(lark), /What would weekly cleaning/],
    [`${P}/playbook`, /\/playbook$/, /Prospector/],
    [`${P}/playbook?part=hours`, /part=hours/, /hours/i],
    [`${P}/guide`, /\/guide$/, /campaign/i],
    // What isn't there, or isn't this company's, says so and leads back.
    [`${P}?open=00000000000000099999directoryPlaces`, /prospector/, /This isn’t here/],
    // What was never an address of ours opens the list and nothing beside it.
    [`${P}?open=nothing-like-this`, /prospector/, /Find your next client/],
  ];
  for (const [from, to, seen] of places) {
    await page.goto(from);
    await page.waitForURL(to, { timeout: 15_000 });
    await page.getByText(seen).filter({ visible: true }).first().waitFor({ timeout: 15_000 }).catch(async () => {
      throw new Error(`${from} opened ${page.url()} without ${seen}: ${(await page.locator("main").innerText()).slice(0, 600)}`);
    });
    await sound(page, from);
  }
  // More holds the five secondary places and nothing else, and each has a way back.
  await page.goto(P);
  await page.getByRole("button", { name: /^More/ }).click();
  const items = (await page.getByRole("menuitem").allInnerTexts()).map((text) => text.trim().split("\n")[0]);
  expect(items).toEqual(["Watches", "Sources & coverage", "Activity & receipts", "Playbook", "Help"]);
  expect(await receipts()).toEqual([]);
  expect(j.problems).toEqual([]);
}, 200_000);

it("offers each person only what they may do", async () => {
  await addMember(j.t, owner.as, owner.companyId, "office-views", "office");
  await addMember(j.t, owner.as, owner.companyId, "manager-views", "manager");
  const open = async (person: string) => {
    const { page, context } = await j.open(person, { viewport: { width: 1280, height: 860 } });
    await page.goto(P);
    await page.getByRole("button", { name: /Linden Dental Studio/ }).first().click({ timeout: 20_000 });
    const panel = page.getByTestId("record-panel");
    await panel.getByText("7712 Alder Lane, Bethesda, MD 20814").waitFor();
    return { page, panel, context };
  };
  // Office staff read everything here, and save, pay and hand over nothing.
  const office = await open("office-views");
  expect(await office.panel.getByRole("button", { name: /Save|Find contact|Set aside/ }).count()).toBe(0);
  await office.page.goto(`${P}/conversations`);
  await office.page.getByRole("list", { name: "Replies" }).getByRole("button", { name: /Lark Medical Group/ }).click();
  await office.panel.getByText(/What would weekly cleaning/).first().waitFor();
  expect(await office.panel.getByRole("button", { name: /Hand to Sales/ }).count()).toBe(0);
  await office.context.close();
  // A manager saves. The first paid step is the Owner's, and the manager is told why.
  const manager = await open("manager-views");
  await manager.panel.getByRole("button", { name: "Save to Accounts, free" }).click();
  await manager.panel.getByText(/The Owner makes Prospector’s first paid lookup|The Owner makes Prospector's first paid lookup/).waitFor();
  expect(await manager.panel.getByRole("button", { name: /Find contact/ }).count()).toBe(0);
  await manager.context.close();
  expect(await receipts()).toEqual([]);
  expect(j.problems).toEqual([]);
}, 120_000);

it("with Prospector's own credits on, shows one price, where the credits are from and what became of them", async () => {
  vi.stubEnv("PROSPECTOR_WALLET", owner.companyId);
  const { page } = await j.open("owner-a", { viewport: { width: 1280, height: 860 } });
  await page.goto(P);
  await page.getByRole("button", { name: /Linden Dental Studio/ }).first().click({ timeout: 20_000 });
  const panel = page.getByTestId("record-panel");
  await panel.getByRole("button", { name: "Save to Accounts, free" }).click();
  await panel.getByRole("button", { name: /Find contact\s*up to 12 credits/ }).click();
  const ask = page.getByRole("dialog", { name: /Find a contact/ });
  await ask.getByText("500 Prospector credits left. If nobody is found, or their address is no good, nothing is charged.", { exact: false }).waitFor();
  await ask.getByRole("button", { name: "Find contact for up to 12 credits" }).click();
  await ask.waitFor({ state: "detached" });
  for (let i = 0; i < 4; i += 1) await drainScheduled(j.t);
  await panel.getByText(/Found Pat Lee, and the address is verified. 12 credits used./).waitFor({ timeout: 30_000 });
  await page.getByTestId("prospector-credits").click();
  const credits = page.getByRole("dialog", { name: "Prospector credits" });
  await credits.getByText("488 left.").waitFor();
  await credits.getByText("With your plan").waitFor();
  await credits.getByText("Contact found and checked").waitFor();
  expect(await credits.getByText("Address checked").count()).toBe(0);
  await scan(page, "the credits");
  await sound(page, "the credits");
  await shot(page, "views-wallet", false);
  expect(await credits.getByRole("button", { name: /buy|top up/i }).count()).toBe(0);
  expect(j.problems).toEqual([]);
}, 120_000);
