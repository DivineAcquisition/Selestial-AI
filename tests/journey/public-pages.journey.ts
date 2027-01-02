/** The four links a launch hands out, opened and finished by people who aren't signed in, on a phone and a computer. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { decide, items, outside, ready, approve, SERVER_KEY } from "../goLiveHarness";
import { dispatchCleaner } from "../harness";
import { cardPaymentsReady, publishedPayLater } from "../payLater";
import { fillPublicForm } from "../trial-owner/public-form.mjs";
import { begin, shot, sound, type Journey } from "./journey";

describe("the pages a launch opens", () => {
  let j: Journey;
  beforeEach(async () => {
    j = await begin();
    vi.stubEnv("ACTION_LINK_SECRET", "test-only-secret-for-action-links-0123456789");
    vi.stubEnv("LINK_ORIGIN", "https://app.launch.test");
    vi.stubEnv("PUBLIC_FORM_SECRET", SERVER_KEY);
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
    vi.stubEnv("STRIPE_PUBLISHABLE_KEY", "pk_test_fake");
    outside();
    const owner = await ready(j.t, { subject: "owner-a" });
    await dispatchCleaner(owner.as, owner.companyId, "Ana Ruiz", { areas: ["21201"] });
    await cardPaymentsReady(j.t, owner.companyId);
    await decide(owner, (d) => { d.authorize = { ...d.authorize, media: false, workflows: false, research: false, support: false, emails: false }; });
    await approve(owner);
    const until = Date.now() + 50_000;
    const open = async () => { const rows = await items(j.t, owner.companyId); return ["form:residential", "form:commercial", "apply:residential", "apply:commercial"].map((key) => `${key} ${rows.get(key)?.state}`); };
    while ((await open()).some((row) => !row.endsWith("done")) && Date.now() < until) await new Promise((done) => setTimeout(done, 200));
    expect((await open()).filter((row) => !row.endsWith("done"))).toEqual([]);
    // These journeys are about the pages. Paying has its own (tests/booking), so this Owner lets customers pay after the visit.
    await publishedPayLater(j.t, owner.companyId);
  }, 90_000);
  afterEach(async () => {
    vi.unstubAllGlobals();
    await j.close();
  });
  const seen = async (page: Page, name: string) => { await page.waitForTimeout(400); await sound(page, name); await shot(page, name); };

  /** Fills in what a page asks, the way a person would, and goes on. Stops when `done` is on screen. */

  it("take a booking, a walkthrough request and two applications", async () => {
    const ANSWERS = { "zip|postal": "21201", "first": "Dana", "last": "Whitfield", "full name": "Dana Whitfield", "email": "dana@example.test", "phone number": "4105550199", "apartment": "", "^city|city \\*|city or area": "Baltimore", "state \\*|region": "MD", "street": "500 Light St", "business name": "Harbor Dental", "square feet": "4000", "space open": "8 to 6 weekdays", "hours you want": "20", "years": "3" };
    const phone = { viewport: { width: 390, height: 844 } };
    const walk = async (path: string, name: string, done: RegExp, options = {}) => { const { page } = await j.open("nobody", options); await page.goto(path); await fillPublicForm(page, name, done, ANSWERS, seen); await seen(page, `${name}-done`); return page; };
    const words = async (page: Page) => page.evaluate(() => document.body.innerText);
    // Side by side, as visitors come: two on a phone, two on a computer.
    const [office, homeCleaner, home, commercialCleaner] = await Promise.all([
      walk("/b/harbor-home-cleaning/commercial-cleaning", "94-walkthrough", /request (is )?(sent|received)|we have your request|we('ve| have) got/i, phone),
      walk("/apply/harbor-home-cleaning/home-cleaner", "95-apply-home", /application (is |was )?(sent|received|submitted|in)|thank you/i, phone),
      walk("/b/harbor-home-cleaning/home-cleaning", "96-booking", /your clean is booked/i),
      walk("/apply/harbor-home-cleaning/commercial-cleaner", "97-apply-office", /application (is |was )?(sent|received|submitted|in)|thank you/i),
    ]);
    for (const page of [office, homeCleaner, home, commercialCleaner]) expect(await words(page)).not.toMatch(/counsel|undefined|NaN|\[object/);
    const kept = await j.t.run(async (ctx) => ({
      jobs: (await ctx.db.query("jobs").collect()).length, signed: (await ctx.db.query("bookingAcceptances").collect()).map((row) => row.signerName), requests: (await ctx.db.query("tasks").collect()).filter((row) => row.key?.startsWith("booking-request:")).length,
      applied: (await ctx.db.query("applications").collect()).filter((row) => row.submittedAt).length, roles: new Set((await ctx.db.query("applications").collect()).map((row) => row.needId)).size,
    }));
    expect(kept).toEqual({ jobs: 1, signed: ["Dana Whitfield"], requests: 1, applied: 2, roles: 2 });
    expect(j.problems).toEqual([]);
  });
});
