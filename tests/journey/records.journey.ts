/**
 * Lists of records and the one open beside them (docs/ux/layout-system.md), as a person works them: a cleaner is found for a
 * visit from Live Jobs and the Calendar says so; a visit is booked from a client beside the directory, for that client at that
 * address; an interview is set from an applicant beside the list. Real pages over the real functions. What is given up, refused,
 * lost on the way, pressed twice, changed by somebody else or not allowed is pressed too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { mockEmails } from "../../convex/lib/messaging/email";
import { mockOutbox } from "../../convex/lib/messaging/provider";
import { linkFor, PHONES, setup } from "../dispatchHarness";
import { addMember, dispatchJob, HOUR, JOB_START, TEST_LINK_SECRET } from "../harness";
import { newOwner, sync } from "../onboardingHarness";
import { buildSearch, hiringCompany, screened } from "../screeningHarness";
import { billing } from "../setupBilling";
import { begin, shot, sound, type Journey } from "./journey";

const DESK = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const beside = (page: Page) => page.getByTestId("record-panel");
const first = { timeout: 30_000 };
const row = (page: Page, id: string) => page.locator(`[data-record="${id}"]`);
const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key);
const focused = (page: Page) => page.evaluate(() => { const at = document.activeElement as HTMLElement | null; return at?.dataset.record ?? at?.getAttribute("aria-label") ?? at?.textContent?.trim().slice(0, 60) ?? null; });

describe("a visit and a client, each worked from beside their list", () => {
  let j: Journey;
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(JOB_START - 20 * HOUR);
    j = await begin();
    vi.stubEnv("AGENT_PLAN_REQUIRED", "off");
    vi.stubEnv("ACTION_LINK_SECRET", TEST_LINK_SECRET);
    vi.stubEnv("MESSAGING_PROVIDER", "mock");
    vi.stubEnv("LINK_ORIGIN", "https://link.test");
    mockOutbox.length = 0;
    s = await setup(["Lena", "Rosa"]);
    j.bridge.t = s.t;
    billing.seed(s.companyId, { plan: "operate", grant: 1000, cardOnFile: true });
    await sync(s.t, s.companyId);
    await s.t.run(async (ctx) => {
      for (const one of await ctx.db.query("companySetups").collect()) await ctx.db.delete(one._id);
    });
  }, 60_000);
  afterEach(async () => {
    await j.close();
    vi.useRealTimers();
  });
  const flush = async () => {
    for (let i = 0; i < 4; i += 1) {
      await wait(20);
      await s.t.finishInProgressScheduledFunctions();
    }
  };
  /** The browser reads the held date; time inside it still runs. */
  async function open(address: string, { who = "owner-a", ...size }: { who?: string } & BrowserContextOptions = {}) {
    const { page } = await j.open(who, { ...DESK, ...size });
    await page.addInitScript((shift) => {
      const Real = Date;
      const now = () => Real.now() + shift;
      window.Date = new Proxy(Real, { construct: (target, args) => (args.length ? new target(...(args as [])) : new target(now())), apply: () => new Real(now()).toString(), get: (target, key) => (key === "now" ? now : Reflect.get(target, key)) }) as DateConstructor;
    }, Date.now() - Math.round(performance.timeOrigin + performance.now()));
    await page.goto(address);
    await page.locator("h1").first().waitFor({ timeout: 30_000 });
    return page;
  }

  it("finds a cleaner for a visit from Live Jobs: offered, then confirmed only when they say yes, on the list and the Calendar alike", async () => {
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await flush();
    const page = await open("/app/agents/dispatch/live-jobs?view=list&day=2027-03-02");
    await row(page, jobId).waitFor(first);
    expect(await row(page, jobId).innerText()).toMatch(/Not confirmed/);
    expect(await beside(page).count(), "nothing opens by itself").toBe(0);
    await row(page, jobId).click();
    await beside(page).locator('[data-visit-state="ready"]').waitFor();
    await sound(page, "a visit beside the list");
    await beside(page).getByRole("button", { name: "Open the full visit" }).first().click();
    const record = page.getByRole("dialog").filter({ hasText: "Needs coverage" });
    await record.waitFor();
    // Who may do it is the server's answer, each with a press of their own, and there is one where a person types the pay.
    await record.getByRole("button", { name: /^Offer to Lena/ }).waitFor();
    await record.getByRole("button", { name: "Offer to someone else, with pay I enter" }).click();
    // Given up: nothing is offered.
    const offers = () => j.bridge.calls.filter((call) => call.name === "assignments:offer").length;
    await record.getByRole("combobox", { name: /Cleaner/ }).click();
    await page.getByRole("option", { name: /Lena/ }).click();
    expect(offers()).toBe(0);
    await record.getByLabel("Their pay for this visit").fill("96");
    // Lost on the way: said, with what was chosen still there.
    j.bridge.lose = { name: "assignments:offer", when: "before" };
    await record.getByRole("button", { name: "Send the offer" }).click();
    await record.getByRole("alert").waitFor();
    expect(await record.getByLabel("Their pay for this visit").inputValue()).toMatch(/^96/);
    // Pressed twice, sent once.
    const before = offers();
    let release = () => {};
    j.bridge.hold.set("assignments:offer", new Promise((resolve) => (release = () => resolve())));
    await record.getByRole("button", { name: "Send the offer" }).dblclick();
    await wait(200);
    release();
    j.bridge.hold.delete("assignments:offer");
    await expect.poll(async () => (await s.job(jobId)).assignments.filter((one) => one.status === "offered").length).toBe(1);
    expect(offers() - before).toBe(1);
    // An offer is not a yes. Nothing says confirmed yet.
    await page.keyboard.press("Escape");
    await record.waitFor({ state: "detached" });
    expect(await row(page, jobId).innerText()).toMatch(/Not confirmed[\s\S]*|[\s\S]*Not confirmed/);
    await flush();
    await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
    await flush();
    await expect.poll(() => row(page, jobId).innerText()).toMatch(/Lena[\s\S]*Confirmed/);
    expect(await row(page, jobId).innerText()).not.toMatch(/Not confirmed/);
    expect(param(page, "visit"), "the visit is still the one open").toBe(jobId);
    await shot(page, "records-visit-confirmed", false);
    await page.goto("/app/calendar?view=day&date=2027-03-02");
    await page.getByRole("button", { name: /Dana Whitfield.*Crew: Lena(?! \(offered\))/ }).first().waitFor();
    expect(j.problems).toEqual([]);
  });

  it("books a visit for the client who is open, at their address, once, and nothing when it is given up", async () => {
    const other = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Marisol Vega", kind: "home" });
    const place = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId: other, kind: "home", address: { line1: "77 Oak Hollow Dr", city: "Austin", region: "TX", postalCode: "78701" } });
    const page = await open("/app/clients");
    await row(page, other).waitFor(first);
    await row(page, s.place.customerId).waitFor();
    // Opened by keyboard: the panel has the keyboard, Escape gives it back to the row, and the address is as it was.
    await row(page, other).focus();
    await page.keyboard.press("Enter");
    await beside(page).getByRole("heading", { name: "Marisol Vega" }).waitFor();
    await expect.poll(() => focused(page)).toBe("Client");
    await page.keyboard.press("Escape");
    await beside(page).waitFor({ state: "detached" });
    await expect.poll(() => focused(page)).toBe(other);
    expect(param(page, "open")).toBeNull();
    // From one to another, then Back: the panel closes and the list is still here.
    await row(page, s.place.customerId).click();
    await beside(page).getByRole("heading", { name: "Dana Whitfield" }).waitFor();
    await row(page, other).click();
    await beside(page).getByRole("heading", { name: "Marisol Vega" }).waitFor();
    expect(await beside(page).getByRole("heading", { name: "Dana Whitfield" }).count()).toBe(0);
    await page.goBack();
    await expect.poll(() => new URL(page.url()).pathname).toBe("/app/clients");
    await row(page, other).click();
    await beside(page).getByRole("heading", { name: "Marisol Vega" }).waitFor();
    await sound(page, "a client beside the list");

    const jobs = () => s.t.run(async (ctx) => (await ctx.db.query("jobs").collect()).filter((job) => job.customerId === other));
    const book = beside(page).getByRole("button", { name: "Book a visit", exact: true });
    await book.click();
    const form = page.getByRole("dialog", { name: "Book a visit" });
    const filled = () => form.locator('input[role="combobox"]').evaluateAll((all) => all.slice(0, 2).map((one) => (one as HTMLInputElement).value));
    await expect.poll(filled).toEqual(["Marisol Vega", "77 Oak Hollow Dr, Austin"]);
    // Escape is the form's own: the client behind it stays open, and nothing was booked.
    await form.getByLabel("Service name").focus();
    await page.keyboard.press("Escape");
    await form.waitFor({ state: "detached" });
    await beside(page).getByRole("heading", { name: "Marisol Vega" }).waitFor();
    expect(await jobs()).toEqual([]);

    await book.click();
    await form.getByLabel("Service name").fill("Standard clean");
    await form.getByLabel(/^Scope/).fill("3 bed, 2 bath");
    await form.getByLabel(/^Day/).first().fill("2027-03-04");
    await form.getByLabel(/^Starts/).fill("09:00");
    await form.getByLabel(/^Ends/).fill("11:00");
    let release = () => {};
    j.bridge.hold.set("jobs:create", new Promise((resolve) => (release = () => resolve())));
    await form.locator('button[type="submit"]').dblclick();
    await wait(200);
    release();
    j.bridge.hold.delete("jobs:create");
    await form.waitFor({ state: "detached" });
    const made = await jobs();
    expect(made.map((job) => [job.customerId, job.propertyId, new Date(job.startsAt).toISOString()])).toEqual([[other, place, "2027-03-04T15:00:00.000Z"]]);
    await expect.poll(() => row(page, other).innerText()).toMatch(/Thu|Mar 4|cleaner/);
    await shot(page, "records-client-booked", false);

    // On a phone the same client takes the screen, with the way back at the top.
    const phone = await open("/app/clients", PHONE);
    await row(phone, other).tap();
    const sheet = phone.getByTestId("record-sheet");
    await sheet.getByRole("heading", { name: "Marisol Vega" }).waitFor();
    await phone.waitForTimeout(350);
    await sound(phone, "a client on a phone");
    expect(await phone.locator('[role="dialog"][data-open]').count()).toBe(1);
    await sheet.getByRole("button", { name: "Clients" }).tap();
    await sheet.waitFor({ state: "detached" });
    await expect.poll(() => focused(phone)).toBe(other);
    await row(phone, other).tap();
    await sheet.waitFor();
    await phone.goBack();
    await sheet.waitFor({ state: "detached" });
    expect(new URL(phone.url()).pathname).toBe("/app/clients");
    expect(j.problems).toEqual([]);
  });

  it("says a client who was removed meanwhile can't be opened, and leaves the list working", async () => {
    const gone = "k57a2b3c4d5e6f7g8h9j0k1m2n3p4q5r";
    const page = await open(`/app/clients?open=${gone}`);
    await beside(page).getByText(/cannot be opened|isn’t available|can’t be found|couldn’t load/).waitFor(first);
    await row(page, s.place.customerId).click();
    await beside(page).getByRole("heading", { name: "Dana Whitfield" }).waitFor();
    await addMember(s.t, s.as, s.companyId, "office-1", "office");
    const office = await open("/app/clients", { who: "office-1" });
    await row(office, s.place.customerId).waitFor(first);
    await row(office, s.place.customerId).click();
    await beside(office).getByRole("heading", { name: "Dana Whitfield" }).waitFor();
    await beside(office).getByRole("button", { name: "More actions" }).click();
    await office.getByRole("menuitem", { name: "Edit their details" }).waitFor();
    expect(await office.getByRole("menuitem", { name: "Put them away" }).count(), "an office role can't put a client away").toBe(0);
  });
});

describe("an applicant worked from beside the list", () => {
  const ENV = { RECRUITER_SCREENING: "on", PUBLIC_FORM_SECRET: "test-only-server-secret-0123456789", ACTION_LINK_SECRET: TEST_LINK_SECRET, EMAIL_PROVIDER: "mock", MESSAGING_PROVIDER: "mock" };
  let j: Journey;
  const kept: Record<string, string | undefined> = {};
  beforeEach(async () => {
    for (const [name, value] of Object.entries(ENV)) { kept[name] = process.env[name]; process.env[name] = value; }
    mockEmails.length = 0;
    mockOutbox.length = 0;
    j = await begin();
  });
  afterEach(async () => {
    await j.close();
    for (const name of Object.keys(ENV)) { if (kept[name] === undefined) delete process.env[name]; else process.env[name] = kept[name]; }
  });

  it("goes from deciding to interview them to a booked time, keeps what was half written, and is a person's to do", async () => {
    const owner = await newOwner(j.t, { plan: "operate", stripe: j.stripe, name: "Harbor Clean Co." });
    await j.t.run(async (ctx) => {
      for (const one of await ctx.db.query("companySetups").collect()) await ctx.db.delete(one._id);
      await ctx.db.patch(owner.companyId, { recruiter: { sendDays: [] } });
    });
    const s = await hiringCompany(j.t, { owner, name: "Harbor Clean Co.", openings: 3 });
    await screened(s);
    const ids = {} as Record<"marcus" | "dana", Id<"applications">>;
    for (const [key, name] of [["marcus", "Marcus Bell"], ["dana", "Dana Reyes"]] as const) ids[key] = (await s.apply(`${key}@example.test`, {}, { name })).applicationId as Id<"applications">;
    await s.settle();
    await buildSearch(s);

    const { page } = await j.open("owner-a", DESK);
    await page.goto("/app/agents/recruiter/applicants");
    await row(page, ids.marcus).waitFor(first);
    await row(page, ids.marcus).click();
    const turn = beside(page).getByTestId("your-turn");
    await turn.waitFor();
    await beside(page).getByRole("heading", { name: "Marcus Bell", exact: true }).waitFor();
    expect(param(page, "peek")).toBe(ids.marcus);
    expect(page.url(), "a name never goes in the address").not.toMatch(/marcus/i);
    await sound(page, "an applicant beside the list");

    // Half a reason is asked about, whichever way it would go, and is still there after.
    await turn.getByRole("button", { name: "Not a fit" }).click();
    const words = turn.getByRole("textbox").first();
    await words.fill("Lives too far from");
    const ask = beside(page).getByRole("group", { name: "What you typed here isn’t saved." });
    for (const leave of [() => row(page, ids.dana).click(), () => page.keyboard.press("Escape"), () => beside(page).getByRole("button", { name: "Close the applicant" }).click()]) {
      await leave();
      await ask.waitFor();
      await ask.getByRole("button", { name: "Keep editing" }).click();
      await ask.waitFor({ state: "detached" });
      expect(await words.inputValue()).toBe("Lives too far from");
      expect(param(page, "peek")).toBe(ids.marcus);
      await words.focus();
    }
    await row(page, ids.dana).click();
    await ask.getByRole("button", { name: "Discard it" }).click();
    await beside(page).getByRole("heading", { name: "Dana Reyes", exact: true }).waitFor();
    expect((await j.t.run((ctx) => ctx.db.get(ids.marcus)))!.stage, "nothing was decided").not.toBe("closed");

    // Deciding to interview her, then the time.
    await turn.getByRole("button", { name: "Interview", exact: true }).click();
    await turn.getByRole("button", { name: /Book the interview|Set a time yourself/ }).waitFor();
    const interviews = () => j.t.run(async (ctx) => (await ctx.db.query("interviews").collect()).filter((one) => one.applicationId === ids.dana));
    expect((await interviews()).map((one) => one.status)).not.toContain("confirmed");
    await turn.getByRole("button", { name: /Book the interview|Set a time yourself/ }).click();
    const form = page.getByRole("dialog", { name: "Book an interview" });
    await form.getByLabel(/^Day/).waitFor();
    await form.getByRole("button", { name: "Cancel" }).click();
    await form.waitFor({ state: "detached" });
    expect((await interviews()).map((one) => one.status), "given up").not.toContain("confirmed");
    await turn.getByRole("button", { name: /Book the interview|Set a time yourself/ }).click();
    await form.getByRole("combobox", { name: /Interviewer/ }).click();
    await page.getByRole("option").first().click();
    const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    await form.getByLabel(/^Day/).fill(day);
    await form.getByLabel(/^Starts/).fill("10:00");
    await form.getByLabel(/^Ends/).fill("10:30");
    j.bridge.lose = { name: "interviews:schedule", when: "before" };
    await form.getByRole("button", { name: "Book the interview" }).click();
    await form.getByRole("alert").waitFor();
    expect(await form.getByLabel(/^Day/).inputValue()).toBe(day);
    await form.getByRole("button", { name: "Book the interview" }).dblclick();
    await form.waitFor({ state: "detached" });
    const booked = (await interviews()).filter((one) => one.status === "confirmed");
    expect(booked).toHaveLength(1);
    expect(new Date(booked[0]!.startsAt!).toISOString().slice(0, 10)).toBe(day);
    expect((await j.t.run((ctx) => ctx.db.get(ids.dana)))!.stage).toBe("interview");
    await expect.poll(() => row(page, ids.dana).innerText()).toContain("Interview");
    await beside(page).getByText(/^Interview /).first().waitFor();
    await shot(page, "records-interview-booked", false);

    // Her own page is one press away, and Back returns to her beside the list.
    await beside(page).getByRole("link", { name: "Open the full application" }).click();
    await expect.poll(() => param(page, "open")).toBe(ids.dana);
    await page.goBack();
    await beside(page).getByRole("heading", { name: "Dana Reyes", exact: true }).waitFor();

    // Somebody else closes the other one while she is on the screen: her panel stays, and his says so when it is opened.
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: ids.marcus, decision: "reject", rejectReason: "not_selected", reason: "Found someone closer" });
    await row(page, ids.marcus).waitFor({ state: "detached" });
    expect(param(page, "peek")).toBe(ids.dana);
    await page.goto(`/app/agents/recruiter/applicants?peek=${ids.marcus}`);
    await turn.getByText("Closed", { exact: true }).waitFor();
    expect(await turn.getByRole("button", { name: "Interview", exact: true }).count()).toBe(0);
    expect(j.problems.filter((line) => !/interviews:schedule|500/.test(line))).toEqual([]);
  });
});
