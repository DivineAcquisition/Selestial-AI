/**
 * Launching ads in a real browser (docs/marketing/07-launch.md, "Sandbox demonstration"): the product's own screens over
 * its own server functions, queue and workers. Google Ads and Meta are the stand-ins in tests/fakeAds.ts, which keep
 * state. SIMULATED: no request leaves the machine, no ad is made and nothing is spent.
 *
 *   JOURNEY_SHOTS=./launch-shots npx vitest run --config tests/journey/vitest.config.ts tests/journey/launch.journey.ts
 *
 * What a run measured (presses, time, questions) is printed, and written beside the screenshots.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember } from "../harness";
import { connectMeta, draft, LAUNCH_ENV, maple, postLead, sweep, work, type Maple } from "../launchHarness";
import { begin, shot, SHOTS, sound, type Journey } from "./journey";

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } as const;
const ASK = "I have room for four more recurring residential clients in Baltimore. I want to spend about $30 a day for two weeks starting today. Can you set everything up?";
const both = "Get me recurring home cleaning clients in Baltimore on Google and Facebook, $30 a day for two weeks starting today";
const measured: Record<string, unknown>[] = [];

describe("launching ads, with simulated ad platforms", () => {
  let j: Journey;
  let s: Maple;
  beforeEach(async () => {
    j = await begin();
    for (const [name, value] of Object.entries(LAUNCH_ENV)) vi.stubEnv(name, value);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await j.close();
    if (SHOTS && measured.length) writeFileSync(path.join(SHOTS, "measured.json"), JSON.stringify(measured, null, 2));
  });
  async function ready(options: Parameters<typeof maple>[1] = {}) {
    s = await maple(j.t, options);
    // Everything else keeps going to the guard, which refuses it.
    const rest = globalThis.fetch;
    vi.stubGlobal("fetch", ((input: RequestInfo | URL, init?: RequestInit) => (/^https:\/\/(oauth2\.googleapis|googleads\.googleapis|graph\.facebook)\.com\//.test(String(input instanceof Request ? input.url : input)) ? s.ads.fetch(input, init) : rest(input, init))) as typeof fetch);
    return s;
  }
  /** A person's browser. The company's photo is a one-pixel file on the server, so a real picture is shown in its place. */
  const person = async (who: string, options: Parameters<Journey["open"]>[1] = {}) => {
    const opened = await j.open(who, options);
    await opened.context.route(/\/api\/storage\//, (route) => route.fulfill({ path: "public/art/rooms/office.svg", contentType: "image/svg+xml" }));
    return opened;
  };
  const h1 = async (page: Page, name: string | RegExp) => {
    try {
      await page.getByRole("heading", { level: 1, name }).waitFor({ timeout: 15_000 });
    } catch {
      // What the page said instead, so a failure explains itself.
      throw new Error(`"${name}" never came up at ${page.url()}. The page says:\n${(await page.locator("main").last().innerText().catch(() => "nothing")).slice(0, 1200)}\n${JSON.stringify([...j.problems, ...j.bridge.refusals.slice(-3)]).slice(0, 1200)}`);
    }
  };
  const hold = async (page: Page, name: string | RegExp) => {
    const button = page.getByRole("button", { name });
    await button.scrollIntoViewIfNeeded();
    await button.focus();
    await page.keyboard.down("Enter");
    await page.waitForTimeout(1_800);
    await page.keyboard.up("Enter");
  };
  const on = () => [...s.ads.google.campaigns.values()].filter((c) => c.status === "ENABLED").length + s.ads.madeOf("campaigns").filter((c) => c.fields.status === "ACTIVE").length;

  it("from one sentence to live and stopped, on a computer", async () => {
    await ready();
    const { page } = await person("owner-a");
    await page.goto("/app/agents/marketing");
    await page.getByRole("link", { name: /Launch ads/ }).first().waitFor({ timeout: 15_000 });
    await sound(page, "Marketing home");
    await shot(page, "01-marketing-home");
    const began = Date.now();
    let presses = 0;
    const press = async (name: string | RegExp) => {
      presses += 1;
      await page.getByRole("button", { name }).click();
    };
    presses += 1;
    await page.getByRole("link", { name: /Launch ads/ }).first().click();
    await h1(page, "What work do you want more of?");
    await sound(page, "the ask");
    await shot(page, "02-ask");
    await page.getByLabel("Say it your way").fill(ASK);
    await press("Plan my ads");
    await h1(page, "Here's what I understood.");
    await page.getByText("$420 planned, about $30 a day").waitFor();
    await page.getByText(/A goal, not a promise/).first().waitFor();
    expect(await page.locator("[data-question]").count()).toBe(0);
    await sound(page, "what was understood");
    await shot(page, "03-understood");
    await press("Show me the ads");
    await h1(page, "Here's the campaign I'd run.");
    await page.locator('[data-preview="google_search"]').waitFor();
    measured.push({ run: "desktop, one sentence to a reviewable ad", machineMs: Date.now() - began, presses, questionsAsked: 0, typedCharacters: ASK.length, setupFailures: 0 });
    await sound(page, "the plan");
    await shot(page, "04-plan");

    // A change in words touches only what it says, is shown, and can be undone.
    await page.getByLabel("What to change").fill("Only target Towson");
    await page.getByRole("button", { name: "Change", exact: true }).click();
    await page.getByText("What changed").waitFor();
    await page.getByText(/Towson/).first().waitFor();
    await sound(page, "a change");
    await shot(page, "05-changed");
    await page.getByRole("button", { name: "Undo" }).click();
    await page.getByText("People searching for this, in 11 ZIP codes you serve").waitFor();
    await work(j.t);

    await page.getByRole("button", { name: "Review and launch", exact: true }).last().click();
    await h1(page, "Read it, then decide.");
    expect(await page.locator("[data-terms]").innerText()).toMatch(/\$420/);
    await sound(page, "the review");
    await shot(page, "06-review");
    expect(s.ads.writes()).toEqual([]);
    await page.getByRole("button", { name: "Approve ads and prepare" }).click();
    await h1(page, "Getting it ready, paused.");
    await work(j.t);
    await h1(page, "Ready when you are.");
    expect(on()).toBe(0);
    await sound(page, "prepared");
    await shot(page, "07-prepared-paused");
    await hold(page, /Hold to authorize/);
    await page.locator('[data-live="google_search"]').waitFor({ timeout: 15_000 });
    await work(j.t);
    expect(on()).toBe(1);
    await sweep(j.t);
    await sound(page, "after launch");
    await shot(page, "08-live-in-review");

    // Google approves the ad and shows it to people: only now does the page say so.
    const [campaign] = [...s.ads.google.campaigns.values()];
    const id = campaign.resource.split("/").pop()!;
    Object.assign(campaign, { approval: "APPROVED", review: "REVIEWED", primary: "ELIGIBLE" });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    s.ads.google.daily.push({ campaign: id, day: today, micros: 14_200_000, impressions: 310, clicks: 12, conversions: 1 });
    // Twenty-one minutes later on the server, when Marketing next looks.
    const now = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => now() + 21 * 60_000);
    await sweep(j.t);
    await h1(page, "Your ads are showing.");
    await sound(page, "showing");
    await shot(page, "09-showing");
    await page.getByRole("button", { name: "Stop advertising" }).click();
    await page.getByRole("button", { name: "Yes, stop advertising" }).click();
    await h1(page, "Stopping. Not confirmed yet.");
    await work(j.t);
    await sweep(j.t);
    await h1(page, "Advertising stopped.");
    await page.getByText("The permission to spend has ended.").waitFor();
    expect(on()).toBe(0);
    await sound(page, "stopped");
    await shot(page, "10-stopped");
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await shot(page, "10-stopped-dark");
    await page.goto(`${new URL(page.url()).pathname}?step=plan`);
    await page.locator('[data-preview="google_search"]').waitFor();
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await shot(page, "04-plan-dark");
    expect(j.problems).toEqual([]);
  });

  it("open in two tabs: approved once, on once, and both say the same through pause, start again and stop", async () => {
    await ready();
    const id = await draft(s, ASK);
    const { page: a, context } = await person("owner-a");
    const b = await context.newPage();
    const review = `/app/agents/marketing/launch/${id}?step=review`;
    const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true }).first().click();
    const both = async (name: string | RegExp) => {
      await h1(a, name);
      await h1(b, name);
    };
    await a.goto(review);
    await b.goto(review);
    await both("Read it, then decide.");
    // Pressed in both at once, unless the second has already heard and taken the button away: one campaign.
    const approve = (page: Page) => page.getByRole("button", { name: "Approve ads and prepare" }).click({ timeout: 2_000 });
    expect((await Promise.allSettled([approve(a), approve(b)])).some((r) => r.status === "fulfilled")).toBe(true);
    await work(j.t);
    await both("Ready when you are.");
    expect(s.ads.google.campaigns.size).toBe(1);

    // Turned on in one: the other's review page no longer says it is paused, or offers to allow it again.
    await hold(a, /Hold to authorize/);
    await work(j.t);
    await both("Turning on.");
    expect(on()).toBe(1);
    expect(await b.getByRole("button", { name: /Hold to authorize/ }).count()).toBe(0);
    await b.getByText("The spending is allowed", { exact: true }).waitFor();
    // Nobody has looked yet, so no time is given for having seen it.
    expect(await a.getByText(/Last seen/).count()).toBe(0);
    await sound(b, "the review of ads that are on");
    await shot(b, "review-while-on");

    // One is asking whether to stop when the other pauses. Started again, that question isn't still there.
    await press(a, "Stop advertising");
    await press(b, "See, pause or stop them");
    await press(b, "Pause");
    await work(j.t);
    await both("Paused.");
    expect(on()).toBe(0);
    await press(b, "Review and start again");
    await hold(b, /Hold to authorize/);
    await work(j.t);
    await both("Turning on.");
    expect(on()).toBe(1);
    expect(await a.getByRole("button", { name: "Yes, stop advertising" }).count()).toBe(0);

    await press(a, "Stop advertising");
    await press(a, "Yes, stop advertising");
    await work(j.t);
    await both("Advertising stopped.");
    expect(on()).toBe(0);
    expect(j.problems).toEqual([]);
  });

  it("on a phone: a manager plans both places, the Owner launches, and one place failing pauses the other", async () => {
    await ready();
    await connectMeta(s);
    await work(j.t);
    await addMember(j.t, s.as, s.companyId, "manager-m", "manager");
    const { page: manager } = await person("manager-m", PHONE);
    await manager.goto("/app/agents/marketing/launch");
    await h1(manager, "What work do you want more of?");
    await sound(manager, "the ask on a phone");
    await shot(manager, "p1-ask", false);
    await manager.getByLabel("Say it your way").fill(both);
    await manager.getByRole("button", { name: "Plan my ads" }).click();
    await h1(manager, "Here's what I understood.");
    await sound(manager, "understood on a phone");
    await shot(manager, "p2-understood");
    await manager.getByRole("button", { name: "Show me the ads" }).click();
    await manager.locator('[data-preview^="meta"]').waitFor();
    await sound(manager, "the plan on a phone");
    await shot(manager, "p3-plan");
    await manager.getByRole("button", { name: "Review and launch", exact: true }).last().click();
    await h1(manager, "Read it, then decide.");
    // A Manager can read everything and allow nothing.
    expect(await manager.getByRole("button", { name: /Approve ads|Hold to authorize/ }).count()).toBe(0);
    await sound(manager, "a manager's review");
    await manager.getByRole("button", { name: "Send to the Owner" }).click();
    await manager.getByRole("button", { name: "Sent to the Owner" }).waitFor();
    await shot(manager, "p4-sent-to-owner");
    const address = new URL(manager.url()).pathname;

    const { page } = await person("owner-a", PHONE);
    await page.goto(`${address}?step=review`);
    await h1(page, "Read it, then decide.");
    await page.getByRole("button", { name: "Approve ads and prepare" }).click();
    await work(j.t);
    await h1(page, "Ready when you are.");
    expect(on()).toBe(0);
    await sound(page, "prepared on a phone");
    await shot(page, "p5-prepared");
    // Meta refuses to turn on. Google must not carry on alone without the Owner saying so.
    s.ads.fail(/^POST \/\d+ ACTIVE/, "refuse", 10, "The ad account can't run ads right now.");
    await hold(page, /Hold to authorize/);
    await page.locator('[data-live="google_search"]').waitFor({ timeout: 15_000 });
    for (let i = 0; i < 4; i += 1) {
      await work(j.t);
      await sweep(j.t);
    }
    await h1(page, "This needs you.");
    expect(on()).toBe(0);
    await page.getByRole("button", { name: /Google Search only/ }).waitFor();
    await sound(page, "one place failed");
    await shot(page, "p6-one-place-failed");
    expect(j.problems).toEqual([]);
  });

  it("a Meta instant form: the lead arrives once however many times Meta sends it", async () => {
    await ready();
    await connectMeta(s);
    await work(j.t);
    const { page } = await person("owner-a");
    await page.goto("/app/agents/marketing/launch");
    await h1(page, "What work do you want more of?");
    await page.getByLabel("Say it your way").fill("I want more commercial walkthroughs from Facebook with an instant form, $25 a day for 10 days starting today");
    await page.getByRole("button", { name: "Plan my ads" }).click();
    await h1(page, "Here's what I understood.");
    await page.getByRole("button", { name: "Show me the ads" }).click();
    await page.locator('[data-preview="meta_lead_form"]').waitFor();
    await sound(page, "an instant form ad");
    await page.getByRole("button", { name: "Review and launch", exact: true }).last().click();
    // Which form is asked, never guessed when there is more than one; here the only published one is offered.
    await page.locator('[data-channel="meta_lead_form"]').waitFor();
    if (await page.getByRole("combobox", { name: /Instant form/ }).textContent().then((text) => !/Walkthrough request/.test(text ?? ""))) {
      await page.getByRole("combobox", { name: /Instant form/ }).click();
      await page.getByRole("option", { name: "Walkthrough request" }).click();
    }
    // Forms, and proving one works, live in Lead forms: the check says so and links there.
    expect(await page.locator("a", { hasText: "Send a test lead" }).getAttribute("href")).toBe("/app/agents/marketing/results?view=forms");
    const testLead = "440077";
    s.ads.meta.leads.set(testLead, { id: testLead, created_time: new Date().toISOString(), form_id: "88010", field_data: [{ name: "full_name", values: ["<test lead: dummy data for full_name>"] }] });
    expect(await postLead(s, { leadgen_id: testLead, form_id: "88010" })).toBe(200);
    await page.getByText("A lead from this form has arrived.").waitFor();
    // A test never becomes a person to contact.
    expect(await j.t.run(async (ctx) => (await ctx.db.query("salesOpportunities").collect()).length)).toBe(0);
    await sound(page, "the lead path");
    await shot(page, "11-instant-form");
    await page.getByRole("button", { name: "Approve ads and prepare" }).click();
    await work(j.t);
    await h1(page, "Ready when you are.");
    await hold(page, /Hold to authorize/);
    await page.locator('[data-live="meta_lead_form"]').waitFor({ timeout: 15_000 });
    await work(j.t);
    expect(on()).toBe(1);
    const adId = s.ads.madeOf("ads")[0].id;
    s.ads.meta.leads.set("990001", { id: "990001", created_time: new Date().toISOString(), form_id: "88010", ad_id: adId, field_data: [{ name: "full_name", values: ["Robin Vale"] }, { name: "email", values: ["robin@vale.test"] }, { name: "phone_number", values: ["+14105550177"] }] });
    for (let i = 0; i < 2; i += 1) expect(await postLead(s, { leadgen_id: "990001", form_id: "88010", ad_id: adId })).toBe(200);
    expect(await j.t.run(async (ctx) => (await ctx.db.query("salesOpportunities").collect()).length)).toBe(1);
    await page.locator("dt", { hasText: /^Asked$/ }).locator("xpath=following-sibling::dd").filter({ hasText: /^1$/ }).waitFor();
    await sound(page, "a lead in the results");
    await shot(page, "12-lead-arrived");
    expect(j.problems).toEqual([]);
  });

  it("a budget changed in Google Ads: it won't start, and Check again clears it once it is put back", async () => {
    await ready();
    const { page } = await person("owner-a");
    await page.goto("/app/agents/marketing/launch");
    await page.getByLabel("Say it your way").fill(ASK);
    await page.getByRole("button", { name: "Plan my ads" }).click();
    await h1(page, "Here's what I understood.");
    await page.getByRole("button", { name: "Show me the ads" }).click();
    await h1(page, "Here's the campaign I'd run.");
    await work(j.t);
    await page.getByRole("button", { name: "Review and launch", exact: true }).last().click();
    await page.getByRole("button", { name: "Approve ads and prepare" }).click();
    await work(j.t);
    await h1(page, "Ready when you are.");
    const [campaign] = [...s.ads.google.campaigns.values()];
    const approved = campaign.budget.amountMicros;
    campaign.budget.amountMicros = "90000000";
    await hold(page, /Hold to authorize/);
    await page.getByRole("heading", { name: "It couldn't start" }).waitFor({ timeout: 15_000 }).catch(async () => {
      await work(j.t);
      await page.getByRole("heading", { name: "It couldn't start" }).waitFor({ timeout: 15_000 });
    });
    expect(on()).toBe(0);
    await page.getByRole("button", { name: /^Review it again/ }).click();
    await page.getByText(/Google Ads has \$90 a day/).first().waitFor();
    const again = page.getByRole("button", { name: "Check again" });
    await sound(page, "changed in Google Ads");
    await shot(page, "11-changed-in-google");
    await again.click();
    await page.getByText("Asking Google Ads. This can take a minute or two.").waitFor();
    await work(j.t);
    await page.getByText("Checked again. It's still different.").waitFor();
    campaign.budget.amountMicros = approved;
    // Past the few seconds in which two presses count as one.
    await page.waitForTimeout(5_500);
    await again.click();
    await page.getByText("Asking Google Ads. This can take a minute or two.").waitFor();
    await work(j.t);
    await h1(page, "Ready when you are.");
    expect(await again.count()).toBe(0);
    await sound(page, "put back");
    await hold(page, /Hold to authorize/);
    await page.locator('[data-live="google_search"]').waitFor({ timeout: 15_000 });
    await work(j.t);
    expect(on()).toBe(1);
    expect(s.ads.google.campaigns.size).toBe(1);
    expect(j.problems).toEqual([]);
  });

  it("an unclear amount is one question with two answers, and Meta not being open doesn't stop Google", async () => {
    vi.stubEnv("META_ADS_MANAGEMENT", "off");
    await ready();
    const { page } = await person("owner-a", PHONE);
    await page.goto("/app/agents/marketing/launch");
    await h1(page, "What work do you want more of?");
    await page.getByLabel("Say it your way").fill("I want recurring house cleaning clients in Baltimore for $300, two weeks");
    await page.getByRole("button", { name: "Plan my ads" }).click();
    await h1(page, "One thing to settle.");
    expect(await page.locator("[data-question]").count()).toBe(1);
    expect(await page.getByRole("button", { name: "Show me the ads" }).isDisabled()).toBe(true);
    await sound(page, "one question");
    await shot(page, "p7-one-question");
    await page.locator("[data-question] button").first().click();
    await h1(page, "Here's what I understood.");
    await page.getByRole("button", { name: "Show me the ads" }).click();
    await h1(page, "Here's the campaign I'd run.");
    expect(j.problems).toEqual([]);
  });
});
