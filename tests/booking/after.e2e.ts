/**
 * Credit, referrals and what a finished booking shows, in a real browser (docs/booking/00-architecture.md, section 15).
 * Credit is only mentioned as a balance once the code sent to the email on record is typed back; a shared link holds a code
 * and nothing about anybody; and only a confirmed visit can be put in a calendar.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { defaultModifiers } from "../../convex/lib/services/spec";
import { ALPHA, BETA, bookingCompany, choosePolicy, connectStripe, records, saveRules, type BookingCompany } from "../bookingHarness";
import { flatSpec, HALF } from "../offerHarness";
import { address, details, enterZip, forward, range, shot, SITE, time, world, type World } from "./journey";

let w: World;
let alpha: BookingCompany;
let beta: BookingCompany;

const spec = () => flatSpec({ modifiers: { ...defaultModifiers(), promotions: [{ id: "friend", label: "10% off a first clean", discount: { kind: "percent", value: 10 }, startsOn: null, endsOn: null, approved: true }] } });

beforeAll(async () => {
  w = await world();
  vi.stubEnv("EMAIL_PROVIDER", "mock");
  alpha = await bookingCompany(w.t, { ...ALPHA, cleaners: 8, everyDay: true, spec: spec() });
  await connectStripe(alpha, w.stripe, w.settle);
  await choosePolicy(alpha, HALF);
  await saveRules(alpha, { capabilities: { credits: true, referrals: true }, referrals: { rewardCents: 2500, rewardDays: 90, friendPromotionId: "friend" } });
  // The second company switched none of it on.
  beta = await bookingCompany(w.t, { ...BETA, cleaners: 8, everyDay: true, spec: spec() });
});
afterEach(async ({ task }) => {
  if (task.result?.state === "fail") console.log(`What the pages said when "${task.name}" failed:\n${await w.said()}`);
  for (const context of w.browser.contexts()) await context.close();
  expect(w.problems.splice(0)).toEqual([]);
});
afterAll(() => w?.close());

let people = 0;
/** Everybody has a phone and a home of their own: sharing either with somebody is what a self-referral looks like. */
async function toReview(page: Page, c: BookingCompany, name: string, query: string | null = "") {
  people += 1;
  const nth = people;
  if (query !== null) {
    await page.goto(address(c, query));
    await enterZip(page, "02108");
  }
  await page.getByLabel("First name").fill(name);
  await page.getByLabel("Last name").fill("Vale");
  await page.getByLabel("Email").fill(`${name.toLowerCase()}@example.com`);
  await page.getByLabel("Phone number").fill(`+1 (617) 555-01${String(nth + 10)}`);
  await page.getByRole("button", { name: "See my price" }).click();
  await range(page);
  await page.getByRole("button", { name: /^Choose Flat clean/ }).click();
  await page.getByRole("button", { name: "Selected" }).waitFor();
  await time(page);
  await forward(page);
  await details(page, `${nth} Beacon St`);
  await forward(page);
  await page.getByLabel("Price breakdown").first().waitFor();
}
const lastCode = () => w.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).flatMap((row) => ((row.args[0] as { code?: string })?.code ? [(row.args[0] as { code: string }).code] : [])).at(-1)!);
const customer = (email: string) => w.t.run((ctx) => ctx.db.insert("customers", { companyId: alpha.companyId, name: "Known Vale", kind: "home", email, status: "active", source: "manual", createdAt: Date.now(), updatedAt: Date.now() } as never)) as Promise<Id<"customers">>;

describe.each([["360", { width: 360, height: 780 }], ["820", { width: 820, height: 1180 }], ["1440", { width: 1440, height: 900 }]] as const)("at %spx", (label, viewport) => {
  it("credit is used by whoever reads the email on record, and the finished booking shows its money and calendar", async () => {
    const { page } = await w.open({ viewport });
    const name = `Credit${label}`;
    const id = await customer(`${name.toLowerCase()}@example.com`);
    await alpha.as.mutation(api.clientBilling.addCredit, { companyId: alpha.companyId, customerId: id, amountCents: 5000, reason: "Sorry about the oven." });
    await toReview(page, alpha, name);
    expect(await page.locator("body").innerText()).not.toMatch(/\$50\.00/);
    // By keyboard: opened, asked for, typed and used without a mouse.
    await page.getByRole("button", { name: "Have credit with Alpha Cleaning?" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("region", { name: "Have credit with Alpha Cleaning?" }).getByText(/We'll email a code/).waitFor();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const field = page.getByLabel("Code from the email");
    await field.waitFor();
    expect(await page.locator("body").innerText()).not.toMatch(/\$50\.00/);
    await shot(page, `credit-code-${label}`);
    const code = await lastCode();
    await field.fill(code === "000000" ? "000001" : "000000");
    await page.keyboard.press("Enter");
    await page.getByText("That code didn't work.").waitFor();
    await field.fill(code);
    await page.keyboard.press("Enter");
    await page.getByText("$50.00 of it is taken off what you pay").waitFor();
    // $75 now rather than $100, agreed to again, and the price is what it was.
    await page.getByRole("button", { name: /^Accept \$75\.00 due today/ }).click();
    const lines = page.getByLabel("Price breakdown").first();
    await lines.getByText("Left to pay").waitFor();
    expect(await lines.innerText()).toMatch(/Total[\s\S]*\$200\.00[\s\S]*Your credit[\s\S]*−\$50\.00[\s\S]*Left to pay[\s\S]*\$150\.00/);
    await shot(page, `credit-used-${label}`);
    await page.getByRole("button", { name: /^Pay \$75\.00/ }).click();
    await page.getByText("Booking confirmed").waitFor();
    const money = page.getByRole("region", { name: "Payment" });
    await expect.poll(() => money.innerText()).toMatch(/Total[\s\S]*\$200\.00[\s\S]*Your credit[\s\S]*−\$50\.00[\s\S]*Paid[\s\S]*−\$75\.00[\s\S]*Left to pay[\s\S]*\$75\.00/);
    await shot(page, `after-confirmed-${label}`);
    const links = await Promise.all(["Google Calendar", "Outlook"].map((each) => page.getByRole("link", { name: each }).getAttribute("href")));
    for (const link of links) expect(decodeURIComponent(link!)).not.toMatch(/bk_|vale|credit|@|Beacon|key/i);
    const ics = decodeURIComponent((await page.getByRole("link", { name: /\.ics/ }).getAttribute("href"))!);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    const jobs = (await records(w.t, alpha.companyId)).jobs.filter((j) => j.customerId === id);
    expect(ics).toContain(`DTSTART:${new Date(jobs[0]!.startsAt).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")}`);
  });

  it("a shared link says nothing about who shared it, and gives somebody new the approved discount", async () => {
    const { page } = await w.open({ viewport });
    await toReview(page, alpha, `Sharer${label}`);
    await page.getByRole("button", { name: /^Pay \$100\.00/ }).click();
    await page.getByText("Booking confirmed").waitFor();
    const share = page.getByRole("region", { name: "Share" });
    expect(await share.innerText()).toMatch(/gets 10% off a first clean[\s\S]*You get \$25\.00 in credit/);
    await share.getByRole("button", { name: "Get my link" }).click();
    const link = await share.getByLabel("Your link").inputValue();
    expect(link).toMatch(new RegExp(`^${SITE}/b/${alpha.handle}/${alpha.slug}\\?ref=[A-Z0-9]{8}$`));
    await shot(page, `share-${label}`);

    const friend = await w.open({ viewport });
    await toReview(friend.page, alpha, `Friend${label}`, new URL(link).search);
    const lines = friend.page.getByLabel("Price breakdown").first();
    expect(await lines.innerText()).toMatch(/10% off a first clean[\s\S]*−\$20\.00[\s\S]*Total[\s\S]*\$180\.00/);
    await friend.page.getByText(/is on this booking\./).waitFor();
    // Nothing of theirs is on the friend's page.
    expect(await friend.page.content()).not.toContain(`Sharer${label}`);
    // Trying it on themselves takes nothing off.
    const self = await w.open({ viewport });
    await toReview(self.page, alpha, `Sharer${label}`, new URL(link).search);
    expect(await self.page.getByLabel("Price breakdown").first().innerText()).not.toMatch(/10% off/);
    await self.page.getByText(/This code can't be used on this booking/).waitFor();
  });
});

describe("elsewhere", () => {
  it("a company that switched none of it on shows none of it, on its page or embedded in its site", async () => {
    for (const embedded of [false, true]) {
      const { page: first, context } = await w.open({ viewport: { width: 390, height: 844 } });
      let page = first;
      if (embedded) {
        // The box on the company's own site opens the same page, with the ZIP code filled in.
        await first.goto(address(beta, "/embed"));
        await first.getByLabel("Your ZIP code").fill("02108");
        [page] = await Promise.all([context.waitForEvent("page"), first.getByRole("button").click()]);
        await page.getByRole("button", { name: /^(Continue|Check|Get started|See)/ }).first().click();
      }
      await toReview(page, beta, embedded ? "Embedded" : "Plain", embedded ? null : "");
      const words = await page.locator("body").innerText();
      expect(words).not.toMatch(/Have credit|referral code/i);
      await page.getByRole("button", { name: /^Confirm/ }).last().click();
      await page.getByText("Booking confirmed").waitFor();
      expect(await page.getByRole("region", { name: "Share" }).count()).toBe(0);
      expect(await page.getByRole("link", { name: "Google Calendar" }).count()).toBe(1);
      await shot(page, embedded ? "after-embed-390" : "after-plain-390");
    }
  });
});
