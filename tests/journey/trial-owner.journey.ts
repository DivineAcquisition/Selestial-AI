/**
 * A new owner's whole first day (tests/trial-owner/steps.mjs), over the app's server functions with stand-in providers: from no
 * company at all to a visit on the calendar, an offer to a cleaner who applied, and an invoice in the customer's email.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import * as steps from "../trial-owner/steps.mjs";
import { begin, card, companyOf, saveCardOnStripe, shot, sound, type Journey } from "./journey";

const COMPANY = "Harbor Home Cleaning";
const CLIENT = { name: "Dana Whitfield", email: "dana@example.test", phone: "4105550199" };
const CLEANER = { name: "Jordan Sample", email: "jordan@example.test" };
const PHONE = { viewport: { width: 390, height: 844 }, timezoneId: "America/New_York" };

describe("a trial owner's first day", () => {
  let j: Journey;
  beforeEach(async () => {
    j = await begin();
    const env = { FREE_TRIAL: "on", PUBLIC_FORM_SECRET: "test-only-server-secret-0123456789", ACTION_LINK_SECRET: "test-only-secret-for-action-links-0123456789", EMAIL_PROVIDER: "mock", MESSAGING_PROVIDER: "mock", SALES_REPLY_DOMAIN: "reply.selestial.test", EMAIL_FROM: "Selestial <hello@mail.selestial.test>", LINK_ORIGIN: "https://app.launch.test", SITE_ORIGIN: "https://selestial.test", APP_ORIGIN: "https://app.selestial.test" };
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await j.close();
  });
  const seen = async (page: Page, name: string) => {
    await sound(page, name);
    await shot(page, name);
  };

  it("goes from a new company to an invoice sent, with nothing broken on the way", async () => {
    const { page, context } = await j.open("rosa", { timezoneId: "America/New_York" });
    // Stripe's own setup pages for a connected account, stood in for.
    await context.route(/^https:\/\/connect\.stripe\.com\//, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Stripe (stand-in)</title><h1>Tell Stripe about your business (stand-in)</h1>" }));

    await page.goto("/app");
    await steps.createCompany(page, COMPANY);
    const companyId = await companyOf(j, COMPANY);
    card(j, companyId, false);
    await steps.finishSetup(page);
    await seen(page, "trial-1-workspace");
    await steps.startTrial(page, () => saveCardOnStripe(j, page, companyId));
    await seen(page, "trial-2-plan");

    await steps.publishService(page);
    await steps.addClient(page, CLIENT);
    const tomorrow = steps.dayFrom(1);
    await steps.bookVisit(page, { client: CLIENT.name, service: /Standard clean/, day: tomorrow });
    await steps.seeVisit(page, { client: CLIENT.name, day: tomorrow });
    await seen(page, "trial-3-calendar");
    const { page: phone } = await j.open("rosa", PHONE);
    await steps.seeVisit(phone, { client: CLIENT.name, day: tomorrow });
    await seen(phone, "trial-4-calendar-phone");

    await steps.postJob(page, { title: "House Cleaner" });
    const url = new URL(await steps.publishJob(page, { title: "House Cleaner" }));
    expect(url.pathname).toBe("/apply/harbor-home-cleaning/house-cleaner");
    const { page: theirs } = await j.open("nobody", PHONE);
    await steps.applyForJob(theirs, { url: url.pathname, ...CLEANER, seen });
    await steps.openApplicant(page, CLEANER);
    await seen(page, "trial-5-applicant");
    await steps.bookInterview(page, { name: CLEANER.name, ...steps.slotIn(20) });
    await steps.makeOffer(page, { ...CLEANER, reminder: "due" });
    await seen(page, "trial-6-offer");

    await steps.connectStripe(page, async () => {
      await page.waitForURL(/connect\.stripe\.com/);
      for (const id of j.stripe.state.accounts.keys()) j.stripe.activate(id);
      await page.goto("/app/finance/setup?stripe=returned");
    });
    await steps.sendInvoice(page, { client: CLIENT.name });
    await seen(page, "trial-7-invoice");

    // What the backend kept agrees with what the screens said.
    const kept = await j.t.run(async (ctx) => ({
      visits: (await ctx.db.query("jobs").collect()).length,
      interviews: (await ctx.db.query("interviews").collect()).length,
      offers: (await ctx.db.query("hiringOffers").collect()).map((row) => row.status),
      invoices: (await ctx.db.query("invoices").collect()).map((row) => row.number),
    }));
    expect(kept).toEqual({ visits: 1, interviews: 1, offers: ["sent"], invoices: ["INV-1001"] });
    expect(j.bridge.refusals).toEqual([]);
    expect(j.problems).toEqual([]);
  });
});
