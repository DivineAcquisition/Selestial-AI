/** Sets one company on the development deployment up for the card hold pilot, with a Stripe TEST account. Run by hand, one part at a time. */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Page } from "@playwright/test";
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { Definition } from "../../convex/lib/booking/definition";
import { contact, enterZip, forward, size } from "../booking/journey";
import { HOLD, QUARTER } from "../protectionHarness";
import { append, intent, OWNER, owner, publish, read, ready, rules, RUN, stripe, until, words, type Shop } from "./development";
import { takesCards, type TestAccount } from "./provider";


const companyId = process.env.PILOT_COMPANY as Id<"companies">;
const PLACE = { city: "Baltimore", region: "MD", postalCode: "21201" };
const said = (e: unknown): never => { throw new Error(words(e)); };

describe.runIf(ready && Boolean(companyId))("the pilot", () => {
  it("member: a made-up second Owner, so the company's history says who did what", async () => {
    const there = await read<boolean>(`return !!(await ctx.db.query("members").withIndex("by_company_user", q => q.eq("companyId", "${companyId}").eq("userId", "${OWNER}")).first());`);
    if (!there) await append("members", [{ companyId, userId: OWNER, userIssuer: "https://holds-test.example", email: `${OWNER}@example.com`, name: "Pilot setup (made up)", role: "owner", status: "active", createdAt: Date.now() }]);
    expect((await owner().query(api.companies.mine, {})).length).toBeGreaterThan(0);
  });

  it("rules: a booking address, today's 25%, the rest held 48 hours ahead, and the ZIP codes its cleaners work in", async () => {
    await rules({ companyId }, {
      handle: "test-cleaning", profile: { displayName: "Test Cleaning", phone: "(410) 555-0100", email: "hello@test-cleaning.example", brandColor: "#1f5fbf", accentColor: "#1f5fbf" },
      scheduling: { mode: "capacity", noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 }, paymentPolicies: [{ ...QUARTER, hold: HOLD }],
    }).catch(said);
    const now = await owner().query(api.coverage.view, { companyId });
    await owner().mutation(api.coverage.save, { companyId, expectedRevision: now.revision, serviceAreas: ["21201", "21202", "21209", "21211", "21212", "21218", "21224", "21230", "21231"], excludedAreas: [], radii: [] }).catch(said);
    const experienceId = await read<Id<"bookingExperiences">>(`return (await ctx.db.query("bookingExperiences").withIndex("by_company_updated", q => q.eq("companyId", "${companyId}")).collect()).find(e => e.kind === "residential")._id;`);
    const got = await owner().query(api.bookingExperiences.get, { companyId, experienceId });
    const definition = structuredClone(got.draft) as Definition;
    definition.behavior.mode = "instant";
    definition.behavior.paymentPolicyId = QUARTER.id;
    await owner().mutation(api.bookingExperiences.saveDraft, { companyId, experienceId, expectedRevision: got.experience.draftRevision, definition }).catch(said);
    console.log("form:", JSON.stringify({ mode: definition.behavior.mode, timing: definition.behavior.detailsTiming, offered: definition.services.offered.map((o: { serviceKey: string }) => o.serviceKey), slug: got.experience.slug }));
    writeFileSync(process.env.HOLDS_STATE!, JSON.stringify({ ...JSON.parse(readFileSync(process.env.HOLDS_STATE!, "utf8")), stripe: { companyId, experienceId, serviceKey: definition.services.offered[0]!.serviceKey, handle: "test-cleaning", slug: got.experience.slug, cleaners: [] } satisfies Shop }));
  });

  it("on: takes cards through the Stripe TEST account, the form is published and holds are on", async () => {
    const state = JSON.parse(readFileSync(process.env.HOLDS_STATE!, "utf8")) as { stripe: Shop };
    const c = state.stripe;
    const accounts = (await (await fetch("https://api.stripe.com/v1/accounts?limit=50", { headers: { Authorization: "Bearer sk_test_added_by_the_proxy" } })).json()) as { data: TestAccount[] };
    const account = accounts.data.find(takesCards)!.id;
    const there = await read<boolean>(`return !!(await ctx.db.query("stripeAccounts").withIndex("by_company", q => q.eq("companyId", "${companyId}")).first());`);
    const now = Date.now();
    if (!there) {
      const me = await read<string>(`return (await ctx.db.query("members").withIndex("by_company_user", q => q.eq("companyId", "${companyId}").eq("userId", "${OWNER}")).first())._id;`);
      await append("stripeAccounts", [{ companyId, accountId: account, livemode: false, status: "active", chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: 0, createAttempt: 1, connectedBy: me, createdAt: now, updatedAt: now }]);
    }
    await owner().mutation(api.financeStripe.refreshAccount, { companyId });
    await until("Stripe's word on the account", () => read<boolean>(`const r = await ctx.db.query("stripeAccounts").withIndex("by_company", q => q.eq("companyId", "${companyId}")).first(); return !!r?.checkedAt && r.status === "active" && r.livemode === false;`));
    // Only what its Services page sells: a service that is still a draft can't be booked.
    const got = await owner().query(api.bookingExperiences.get, { companyId, experienceId: c.experienceId });
    const sold = new Set((await owner().query(api.services.catalog, { companyId })).services.filter((s: { status: string }) => s.status === "active").map((s: { key: string }) => s.key));
    const definition = structuredClone(got.draft) as Definition;
    definition.services.offered = definition.services.offered.filter((o: { serviceKey: string }) => sold.has(o.serviceKey));
    await owner().mutation(api.bookingExperiences.saveDraft, { companyId, experienceId: c.experienceId, expectedRevision: got.experience.draftRevision, definition }).catch(said);
    await publish(c).catch(said);
    await rules({ companyId }, { capabilities: { holds: true } }).catch(said);
    const now_ = await owner().query(api.bookingExperiences.rules, { companyId });
    console.log("pilot:", JSON.stringify({ holds: now_.holds, offered: definition.services.offered.map((o: { serviceKey: string }) => o.serviceKey), page: `https://sandbox.selestial.io/b/${c.handle}/${c.slug}` }));
    expect(now_.holds).toMatchObject({ ready: true });
    writeFileSync(process.env.HOLDS_STATE!, JSON.stringify({ ...state, account }));
  });

  it("page: $75 of a $300 deep clean paid on the page, $225 held, and the office lets it go", async () => {
    const { account } = JSON.parse(readFileSync(process.env.HOLDS_STATE!, "utf8")) as { account: string };
    const { chromium } = createRequire(path.join(process.cwd(), "package.json"))("playwright") as typeof import("playwright");
    const browser = await chromium.launch({ executablePath: process.env.PILOT_CHROMIUM || undefined, args: process.env.HTTPS_PROXY ? [`--proxy-server=${process.env.HTTPS_PROXY}`, "--proxy-bypass-list=127.0.0.1;localhost"] : [] });
    const page = await (await browser.newContext({ baseURL: process.env.PILOT_SITE ?? "https://sandbox.selestial.io", viewport: { width: 390, height: 900 } })).newPage();
    page.setDefaultTimeout(20_000);
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    const keep = async (name: string) => { if (process.env.HOLDS_SHOTS) await page.screenshot({ path: `${process.env.HOLDS_SHOTS}/page-${name}.png`, fullPage: true }); };
    const email = `${RUN}@example.com`;
    try {
      await page.goto("/b/test-cleaning/residential-booking");
      await enterZip(page, PLACE.postalCode);
      await contact(page, ["Dana", "Pilot"]);
      await page.getByLabel("Email").waitFor({ state: "detached" });
      await size(page);
      await page.getByRole("button", { name: "Choose Deep clean" }).click();
      await page.getByRole("button", { name: /^(January|February|March|April|May|June|July|August|September|October|November|December) \d+$/ }).and(page.locator("button:enabled")).first().click();
      await page.getByRole("button", { name: /^(Arrives|Starts)/ }).and(page.locator("button:enabled")).first().click();
      await page.locator('button[aria-pressed="true"][aria-label^="Arrives"]').waitFor();
      await keep("time");
      await forward(page);
      await page.locator("#bk-line1").fill("12 Example St");
      await page.getByLabel("City").fill(PLACE.city);
      await page.getByLabel("State").fill(PLACE.region);
      await keep("details");
      await page.locator("#bk-q-pets").click();
      await page.getByRole("option", { name: "No pets" }).click();
      await page.locator("#bk-q-access").fill("Somebody will be home");
      await forward(page);
      const box = page.getByRole("region", { name: "Card hold before your visit" }).getByRole("checkbox");
      await box.waitFor();
      expect(await box.isChecked()).toBe(false);
      await box.click();
      await page.waitForTimeout(3500);
      const form = page.frameLocator('iframe[title="Secure payment input frame"]').first();
      await form.locator('input[name="number"]').pressSequentially("4242424242424242", { delay: 15 });
      await form.locator('input[name="expiry"]').pressSequentially("1232", { delay: 15 });
      await form.locator('input[name="cvc"]').pressSequentially("123", { delay: 15 });
      const zip = form.locator('input[name="postalCode"]');
      if (await zip.count()) await zip.pressSequentially("21201", { delay: 15 });
      await keep("pay");
      if (process.env.HTTPS_PROXY) await passOn(page, account);
      await page.getByRole("button", { name: "Pay $75.00" }).click();
      const pressed = Date.now();
      await page.getByText("Booking confirmed").waitFor({ timeout: 90_000 });
      console.log(`pilot page: confirmed ${Date.now() - pressed} ms after Pay`);
      await page.waitForTimeout(1500);
      await keep("confirmed");
    } catch (e) {
      await keep("failed");
      throw new Error(`${words(e)}\n${(await page.locator("body").innerText().catch(() => "")).slice(0, 1800)}`);
    } finally {
      await browser.close();
    }
    const b = await until("the hold", () => read<{ holdId: Id<"paymentHolds">; jobId: Id<"jobs">; intentId: string; totals: { totalCents: number; paidCents: number; balanceCents: number } } | null>(`
      const s = (await ctx.db.query("bookingSessions").withIndex("by_company_created", q => q.eq("companyId", "${companyId}")).order("desc").take(20)).find(x => x.contact?.email === "${email}" || x.contact?.lastName === "Pilot" && x.status === "confirmed");
      const h = s?.invoiceId ? (await ctx.db.query("paymentHolds").withIndex("by_company_state", q => q.eq("companyId", "${companyId}").eq("state", "authorized")).collect()).find(h => h.invoiceId === s.invoiceId) : null;
      return h ? { holdId: h._id, jobId: h.jobId, intentId: h.intentId, totals: (await ctx.db.get(h.invoiceId)).totals } : null;`), 60_000, 1000);
    console.log("pilot hold:", JSON.stringify(b.totals));
    expect(b.totals).toMatchObject({ totalCents: 30000, paidCents: 7500, balanceCents: 22500 });
    expect(await intent(account, b.intentId)).toMatchObject({ status: "requires_capture", livemode: false, amount_capturable: 22500, amount_received: 0 });
    await owner().mutation(api.paymentHolds.release, { companyId, holdId: b.holdId, reason: "The pilot's own check.", askByLink: false }).catch(said);
    await until("the hold to end", async () => (await intent(account, b.intentId)).status === "canceled", 60_000, 1000);
    // The visit goes too: nobody is to turn up for a made-up customer. Its $75 stays on record as paid with a test card.
    await owner().mutation(api.jobs.cancel, { companyId, jobId: b.jobId, reason: "The pilot's own check." }).catch(said);
    expect(problems).toEqual([]);
  });
});

/**
 * Where a proxy adds the secret key to every request (this repository's cloud sessions), Stripe takes its own form's last request for
 * a server's and refuses it. It is sent on as a server would: the same payment, one of Stripe's test cards.
 */
async function passOn(page: Page, account: string) {
  await page.route(/api\.stripe\.com\/v1\/payment_intents\/pi_\w+\/confirm/, async (route) => {
    const asked = new URLSearchParams(route.request().postData() ?? "");
    const answer = await stripe<Record<string, unknown>>("POST", `/v1/payment_intents/${/pi_\w+/.exec(route.request().url())![0]}/confirm`, account, { payment_method: "pm_card_visa", return_url: asked.get("return_url") ?? "https://sandbox.selestial.io/" });
    await route.fulfill({ status: answer.error ? 402 : 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://js.stripe.com", "access-control-allow-credentials": "true" }, body: JSON.stringify(answer) });
  });
}
