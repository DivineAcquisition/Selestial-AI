/**
 * Dispatch › Live Jobs with a visit open over the day, in a real browser over the app's real server functions
 * (docs/field/00-architecture.md, "The open visit"). The town on the map is made up (mocks/town-map.ts); the pins, the
 * choosers, the panel, the phone's sheet and every action are the app's own. Texts go to the mock provider.
 *
 * JOURNEY_SHOTS keeps the screenshots, at 1440, 1280, 820 and 390 wide.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";

import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { mockOutbox } from "../../convex/lib/messaging/provider";
import { addressKey } from "../../convex/lib/field/geo";
import { linkFor, PHONES, setup } from "../dispatchHarness";
import { addMember, company, HOUR, JOB_START, TEST_LINK_SECRET } from "../harness";
import { sync } from "../onboardingHarness";
import { billing } from "../setupBilling";
import { begin, shot, sound, type Journey } from "./journey";

const MINUTE = 60_000;
const DESK = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const at = (minutes: number) => JOB_START + minutes * MINUTE;
const LIVE = "/app/agents/dispatch/live-jobs";
const MAP = '[aria-label^="Map of the day"]';
type S = Awaited<ReturnType<typeof setup>>;
type Visits = Record<"okafor" | "brandt" | "halcyon" | "turnover" | "common" | "lin" | "tomorrow", Id<"jobs">>;

describe("a visit open over the day it belongs to", () => {
  let j: Journey;
  let s: S;
  let v: Visits;
  const crew = {} as Record<string, Id<"assignments">>;
  let tokens = {} as Record<"Lena" | "Rosa", string>;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const flush = async () => {
    for (let i = 0; i < 4; i += 1) {
      await wait(20);
      await s.t.finishInProgressScheduledFunctions();
    }
  };

  /** Tuesday at 10:12. One of two cleaners is at Maren Okafor's; the other says 10:25. */
  async function day() {
    const home = async (name: string, line1: string, point: [number, number] | null) => {
      const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name, kind: "home" });
      const propertyId = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId, kind: "home", address: { line1, city: "Fernhollow", region: "TX", postalCode: "75999" } });
      if (point) await s.t.run(async (ctx) => ctx.db.patch(propertyId, { geo: { lat: point[0], lng: point[1], source: "census", forAddress: addressKey((await ctx.db.get(propertyId))!.address), at: Date.now() }, ...(name === "Maren Okafor" ? { accessInstructions: "Lockbox 4417 on the side door", parking: "Driveway, left side" } : {}) }));
      return { customerId, propertyId };
    };
    const book = (place: { customerId: Id<"customers">; propertyId: Id<"properties"> }, serviceType: string, from: number, minutes: number, more: Partial<Doc<"jobs">> = {}) =>
      s.t.run((ctx) => ctx.db.insert("jobs", { companyId: s.companyId, ...place, serviceType, scope: "As booked", requiredSkills: [], startsAt: at(from), endsAt: at(from + minutes), arrivalWindowMinutes: 30, status: "scheduled", createdAt: Date.now(), ...more }));
    const on = async (jobId: Id<"jobs">, name: "Lena" | "Rosa" | "Mia", over: Partial<Doc<"assignments">> = {}) => {
      const id = await s.t.run((ctx) => ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: s.cleaners[name], status: "accepted", scope: "As booked", payCents: 9600, offeredAt: at(-1200), respondBy: at(-1100), respondedAt: at(-1180), ...over }));
      crew[`${name}:${jobId}`] = id;
      return id;
    };
    // Maren Okafor's visit goes the way a real one does: offered and accepted the day before, reminded at 8:00, one
    // cleaner late, the other checked in and working. So what Activity says is what those functions recorded.
    await s.autonomous();
    for (const cleanerId of Object.values(s.cleaners)) await s.t.run((ctx) => ctx.db.patch(cleanerId, { serviceAreas: ["75999"] }));
    const okafor = await book(await home("Maren Okafor", "418 Juniper Ave", [30.0068, -97.0132]), "Deep clean", 0, 180, { requiredCrew: 2, priceCents: 24_000, preferredCleanerIds: [s.cleaners.Lena, s.cleaners.Rosa], instructions: "Start upstairs. The cat's room stays closed.", placeDetails: { bedrooms: 4, bathrooms: 2, squareFeet: 2380, pets: "One cat, stays upstairs" } });
    const rooms: [string, string[]][] = [["Kitchen", ["Counters and backsplash", "Inside the microwave", "Cabinet fronts", "Inside the oven"]], ["Bathrooms", ["Shower glass and tile", "Behind the toilet", "Mirrors and fixtures", "Floors, edges first"]], ["Bedrooms and living", ["Baseboards", "Under the beds", "Ceiling fans", "Lock the side door"]]];
    await s.as.mutation(api.dispatchOps.setChecklist, { companyId: s.companyId, jobId: okafor, items: rooms.flatMap(([section, labels]) => labels.map((label) => ({ section, label }))) });
    await s.t.mutation(internal.dispatch.cover, { jobId: okafor });
    await flush();
    const token = {} as Record<"Lena" | "Rosa", string>;
    for (const who of ["Lena", "Rosa"] as const) {
      token[who] = (await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES[who], "offer") })).jobToken!;
      await flush();
    }
    vi.setSystemTime(at(-120));
    await s.t.mutation(internal.dispatchOps.monitor, {});
    await flush();
    vi.setSystemTime(at(-11));
    await s.t.mutation(api.links.reportDelayJob, { token: token.Rosa, etaMinutes: 36, reason: "Flat tire, back on the road" });
    vi.setSystemTime(at(-2));
    await s.t.mutation(api.links.checkInJob, { token: token.Lena, lat: 30.0068, lng: -97.0132 });
    const items = await s.t.run(async (ctx) => (await ctx.db.query("checklistItems").collect()).filter((row) => row.jobId === okafor).sort((a, b) => a.order - b.order));
    for (const [n, item] of items.slice(0, 3).entries()) {
      vi.setSystemTime(at(4 + n * 3));
      await s.t.mutation(api.links.setChecklistItem, { token: token.Lena, itemId: item._id, state: "done" });
    }
    for (const row of await s.t.run(async (ctx) => (await ctx.db.query("assignments").collect()).filter((one) => one.jobId === okafor && one.status === "accepted"))) crew[`${row.cleanerId === s.cleaners.Lena ? "Lena" : "Rosa"}:${okafor}`] = row._id;
    tokens = token;
    await flush();
    const halcyon = await book(await home("Halcyon Dental", "55 Lantern Sq", [29.9945, -97.0268]), "Office clean", -90, 180, { status: "in_progress" });
    const mia = await on(halcyon, "Mia", { checkIn: { at: at(-93) } } as never);
    await s.t.run((ctx) => ctx.db.insert("jobReports", { companyId: s.companyId, jobId: halcyon, assignmentId: mia, cleanerId: s.cleaners.Mia, kind: "condition", category: "no_access", urgency: "soon", canContinue: true, owner: "dispatch", text: "The back exam room is locked and nobody on site has the key.", status: "awaiting_decision", createdAt: at(3) } as never));
    const brandt = await book(await home("Theo Brandt", "902 Cooper Mill Rd", [30.0195, -97.0405]), "Move-out clean", 180, 240, { requiredCrew: 2, instructions: "Keys are with the concierge." });
    await on(brandt, "Mia", { role: "lead" });
    await on(brandt, "Rosa", { status: "offered", offeredAt: at(-5), respondBy: at(40), respondedAt: undefined });
    const birch = await home("Birchline Rentals", "77 Harbor Bend", [30.0009, -96.9788]);
    const turnover = await book(birch, "Unit turnover", 60, 120);
    const common = await book(birch, "Common areas", 240, 90);
    const lin = await book(await home("Odette Lin", "6 Tamarack Ct", null), "Standard clean", 300, 120);
    const tomorrow = await book(await home("Priya Raman", "17 Quillback Ln", [30.0142, -96.9912]), "Standard clean", 24 * 60, 120);
    for (const jobId of [turnover, common, lin, tomorrow]) await on(jobId, "Lena", { role: "lead" });
    return { okafor, brandt, halcyon, turnover, common, lin, tomorrow };
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at(-1300));
    j = await begin();
    vi.stubEnv("AGENT_PLAN_REQUIRED", "off");
    vi.stubEnv("ACTION_LINK_SECRET", TEST_LINK_SECRET);
    vi.stubEnv("MESSAGING_PROVIDER", "mock");
    vi.stubEnv("LINK_ORIGIN", "https://link.test");
    mockOutbox.length = 0;
    s = await setup(["Lena", "Rosa", "Mia"]);
    j.bridge.t = s.t;
    billing.seed(s.companyId, { plan: "operate", grant: 1000, cardOnFile: true });
    await sync(s.t, s.companyId);
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
    });
    v = await day();
    vi.setSystemTime(at(12));
  }, 60_000);
  afterEach(async () => {
    await j.close();
    vi.useRealTimers();
  });

  /** A page on the visit's own day. The browser reads the held date; time inside it still runs. */
  async function open(search = "", { who = "owner-a", map = true, ...size }: { who?: string; map?: boolean } & BrowserContextOptions = {}) {
    const { page } = await j.open(who, { ...DESK, ...size });
    await page.addInitScript((shift) => {
      const Real = Date;
      const now = () => Real.now() + shift;
      window.Date = new Proxy(Real, { construct: (target, args) => (args.length ? new target(...(args as [])) : new target(now())), apply: () => new Real(now()).toString(), get: (target, key) => (key === "now" ? now : Reflect.get(target, key)) });
    }, Date.now() - Math.round(performance.timeOrigin + performance.now()));
    if (map) await page.addInitScript(() => void ((window as unknown as { __mapsKey: string }).__mapsKey = "made-up-town"));
    await page.goto(`${LIVE}${search}`);
    // By what it is, not by role: with a visit open the page behind it is hidden from assistive technology, as it should be.
    await page.locator("h1", { hasText: "Live Jobs" }).waitFor({ timeout: 30_000 });
    return page;
  }
  const panel = (page: Page) => page.locator("[data-visit-panel]");
  const name = (page: Page) => panel(page).getByRole("heading", { level: 2 }).first();
  const showing = async (page: Page, customer: string) => {
    await expect.poll(() => name(page).textContent({ timeout: 500 }).catch(() => null)).toBe(customer);
    await panel(page).locator('[data-visit-state="ready"]').waitFor();
  };
  const pin = (page: Page, words: string) => page.locator(`button[data-pins][aria-label*="${words}"]`);
  const card = (page: Page, jobId: string) => page.locator(`[data-visit="${jobId}"]`);
  const camera = (page: Page) => page.evaluate(() => { const t = (window as unknown as { __town: { center: { lat: number; lng: number }; zoom: number } }).__town; return { lat: +t.center.lat.toFixed(6), lng: +t.center.lng.toFixed(6), zoom: t.zoom }; });
  const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key);
  const focused = (page: Page) => page.evaluate(() => { const at = document.activeElement as HTMLElement | null; return at?.dataset.visit ?? at?.dataset.pins ?? at?.getAttribute("aria-label") ?? at?.textContent?.trim().slice(0, 60) ?? null; });

  it("opens the same visit from a pin, a shared address, a card, the board, the list and a link, and gives the page back as it was", async () => {
    const page = await open("?from=home&service=all");
    await pin(page, "Maren Okafor").waitFor();
    expect(await panel(page).count(), "nothing opens by itself").toBe(0);
    await shot(page, "live-jobs-closed-1440", false);
    // The map is the page's largest thing. With a visit open it gives up its list, not its place: the visit stands beside it.
    const town = page.locator(MAP);
    const size = (await town.boundingBox())!;
    expect(size.width).toBeGreaterThan(800);
    expect(size.height).toBeGreaterThan(780);
    // Where a person leaves the map is where they find it again.
    await page.getByRole("button", { name: "Zoom in" }).click();
    await wait(150);
    const before = await camera(page);
    await pin(page, "Maren Okafor").click();
    await showing(page, "Maren Okafor");
    const first = await panel(page).innerText();
    for (const words of ["Deep clean, 10:00 AM to 1:00 PM", "418 Juniper Ave · arrive 10:00 AM to 10:30 AM", "Crew arriving", "1 of 2 on site", "3 of 12 tasks", "Next action · Dispatch · 10:40 AM", "Text Rosa if they haven’t checked in", "Rosa is running late. Their ETA is 10:25 AM, before the arrival window ends at 10:30 AM.", "Text Rosa", "2 of 2 accepted", "Expected 10:25 AM", "Checked in 9:58 AM"]) expect(first, words).toContain(words);
    expect(param(page, "visit")).toBe(v.okafor);
    expect(param(page, "from"), "what else is in the address stays").toBe("home");
    await shot(page, "live-jobs-from-a-pin-1440", false);
    expect(await focused(page), "the keyboard goes to the visit").toBe("Maren Okafor");
    const during = (await town.boundingBox())!;
    expect(during.height, "the map keeps its height").toBe(size.height);
    expect(during.width, "and is still the larger of the two").toBeGreaterThan((await panel(page).boundingBox())!.width);
    expect(during.x + during.width, "with nothing over it").toBeLessThan((await panel(page).boundingBox())!.x);
    expect(await page.getByRole("dialog").count(), "the rest of the page is still in use").toBe(0);
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    await expect.poll(() => camera(page)).toEqual(before);
    expect(new URL(page.url()).search).toBe("?from=home&service=all");
    await expect.poll(() => focused(page), { message: "and back to the pin" }).toContain(v.okafor);
    // So does Back, which opening one added a step for.
    await pin(page, "Maren Okafor").click();
    await showing(page, "Maren Okafor");
    await page.goBack();
    await panel(page).waitFor({ state: "detached" });
    expect(new URL(page.url()).search).toBe("?from=home&service=all");

    // A pin the panel would cover is brought out from under it, only as far as it takes, and the map goes back afterwards.
    await pin(page, "2 visits at one property").click();
    const chooser = page.getByRole("dialog", { name: "Visits at this property" });
    await chooser.getByRole("button", { name: /Common areas/ }).click();
    await showing(page, "Birchline Rentals");
    expect(await panel(page).innerText()).toContain("Common areas, 2:00 PM to 3:30 PM");
    await page.waitForTimeout(300);
    const [side, mark] = [(await panel(page).boundingBox())!, (await pin(page, "2 visits at one property").boundingBox())!];
    expect(mark.x > size.x && mark.x + mark.width < side.x, "the open visit's pin shows beside its panel").toBe(true);
    await page.keyboard.press("Escape");
    await expect.poll(() => camera(page)).toEqual(before);
    // Escape puts the chooser away and leaves the keyboard on its pin.
    await panel(page).waitFor({ state: "detached" });
    await pin(page, "2 visits at one property").click();
    await chooser.waitFor();
    await page.keyboard.press("Escape");
    await chooser.waitFor({ state: "detached" });
    await expect.poll(() => focused(page)).toContain(v.common);

    // With one open, another pin is a press away, without closing anything.
    await page.getByRole("button", { name: "Fit visits" }).click();
    await pin(page, "Maren Okafor").click();
    await showing(page, "Maren Okafor");
    await pin(page, "Halcyon Dental").click();
    await showing(page, "Halcyon Dental");
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });

    // The same facts from the map's list, the board, the list and a link, each with one panel.
    const facts = async () => (await panel(page).innerText()).replace(/^\d+ of \d+$/m, "").replace(/\s+/g, " ");
    await card(page, v.okafor).click();
    await showing(page, "Maren Okafor");
    const said = await facts();
    for (const view of ["Board", "List"]) {
      await page.keyboard.press("Escape");
      await panel(page).waitFor({ state: "detached" });
      await page.getByRole("radio", { name: view, exact: true }).click();
      await card(page, v.okafor).click();
      await showing(page, "Maren Okafor");
      expect(await facts(), view).toBe(said);
      expect(await panel(page).count()).toBe(1);
      expect(param(page, "view")).toBe(view.toLowerCase());
      await sound(page, `${view} with a visit open`);
      if (view === "Board") await shot(page, "live-jobs-board-1440", false);
    }
    await page.reload();
    await showing(page, "Maren Okafor");
    expect(await facts(), "the same link opens the same visit").toBe(said);
    expect(await page.getByRole("radio", { name: "List", exact: true }).getAttribute("aria-checked")).toBe("true");
    // Not on the map, so found in the list.
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    await card(page, v.lin).click();
    await showing(page, "Odette Lin");
    // Leaving and coming back finds the visit still open.
    await page.goto("/app/agents/dispatch/dispatch-board");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.goBack();
    await showing(page, "Odette Lin");
    expect(j.problems).toEqual([]);
  });

  it("never shows one visit's record under another's name, however slowly they arrive or quickly they are chosen", async () => {
    const page = await open("?view=list");
    await card(page, v.okafor).click();
    await showing(page, "Maren Okafor");
    await expect.poll(() => panel(page).innerText()).toContain("Lockbox 4417");
    await panel(page).getByRole("button", { name: "Get the customer’s visit link" }).click();
    await panel(page).getByLabel("The customer's visit link").waitFor();
    await panel(page).getByRole("button", { name: /Rosa/ }).first().click();
    // The next visit's answer is slow. Its own first screen comes from the day's list; nothing of the last is under it.
    let slow = true;
    await page.route("**/__journey/queries", async (route) => {
      if (slow && route.request().postData()?.includes(v.brandt)) await wait(1500);
      await route.continue().catch(() => undefined);
    });
    const step = (which: "Previous visit" | "Next visit") => panel(page).getByRole("button", { name: which });
    await step("Previous visit").click();
    await expect.poll(() => name(page).textContent()).toBe("Theo Brandt");
    expect(await panel(page).locator('[data-visit-state="loading"]').count()).toBe(1);
    const early = await panel(page).innerText();
    expect(early).toContain("Move-out clean, 1:00 PM to 5:00 PM");
    expect(early).toContain("Rosa has the offer and until 10:40 AM to answer.");
    expect(early).not.toMatch(/Lockbox|4417|cat's room|visit link|Flat tire|Okafor|Text Rosa/);
    expect(await panel(page).getByLabel("The customer's visit link").count()).toBe(0);
    await showing(page, "Theo Brandt");
    expect(await panel(page).innerText()).toContain("Keys are with the concierge.");
    // Back and forth faster than anything can answer: the last one chosen is the one shown, in full and alone.
    for (const which of ["Next visit", "Previous visit", "Previous visit", "Next visit", "Next visit"] as const) await step(which).click({ noWaitAfter: true });
    await showing(page, "Maren Okafor");
    slow = false;
    expect(await panel(page).innerText()).not.toMatch(/concierge|exam room|Brandt/);
    expect(await panel(page).getByLabel("The customer's visit link").count(), "a link shown once is not shown again").toBe(0);
    expect(param(page, "visit")).toBe(v.okafor);
    expect(j.problems).toEqual([]);
  });

  it("follows the day as it happens without moving the person: arrivals, an issue, another visit starting, the work submitted", async () => {
    const page = await open(`?view=list&visit=${v.okafor}`);
    await showing(page, "Maren Okafor");
    await panel(page).getByRole("tab", { name: "Progress" }).click();
    const scroller = page.locator("[data-visit-scroll]");
    await scroller.evaluate((element) => element.scrollTo(0, 520));
    const reading = () => panel(page).getByText("Mirrors and fixtures").evaluate((element) => Math.round(element.getBoundingClientRect().top));
    const held = panel(page).getByRole("button", { name: "Next visit" });
    await held.focus();
    const place = await reading();
    // Rosa checks in, and a different visit starts.
    vi.setSystemTime(at(24));
    await s.t.mutation(api.links.checkInJob, { token: tokens.Rosa });
    await s.t.run((ctx) => ctx.db.patch(v.turnover, { status: "in_progress" }));
    await expect.poll(() => panel(page).innerText()).toContain("2 of 2 on site");
    expect(await name(page).textContent(), "another visit starting opens nothing").toBe("Maren Okafor");
    expect(await focused(page), "and takes the keyboard nowhere").toBe("Next visit");
    expect(await panel(page).getByRole("tab", { name: "Progress" }).getAttribute("aria-selected")).toBe("true");
    expect(Math.abs((await reading()) - place), "what was being read stays where it was").toBeLessThanOrEqual(1);
    // Activity has it in order, with what is still expected below.
    await panel(page).getByRole("tab", { name: "Activity" }).click();
    const line = panel(page).getByRole("region", { name: "Timeline" });
    await line.getByText("Rosa checked in").waitFor();
    const read = (await line.innerText()).replace(/\s+/g, " ");
    for (const said of [/\d+ earlier, before the day of the visit/, /8:00 AM Text to Lena: Job reminder Delivered/, /9:49 AM Rosa is running late/, /9:58 AM Lena checked in/, /10:10 AM Lena updated the checklist 3 times since 10:04 AM/, /10:24 AM Rosa checked in/]) expect(read, String(said)).toMatch(said);
    expect(read, "each thing once, in plain words").not.toMatch(/by link|recorded that|for Maren Okafor|http|\[their link\]/);
    expect(await line.innerText()).toMatch(/Rosa checked in[\s\S]*Now[\s\S]*None of this has happened yet[\s\S]*The crew finishes and submits the visit[\s\S]*Quality reviews the work/);
    expect(await line.innerText()).not.toContain("Rosa arrives");
    await shot(page, "live-jobs-activity-1440", false);
    // An issue arrives and leads, with its own way in.
    await s.t.run((ctx) => ctx.db.insert("jobReports", { companyId: s.companyId, jobId: v.okafor, assignmentId: crew[`Lena:${v.okafor}`]!, cleanerId: s.cleaners.Lena, kind: "condition", category: "condition_differs", urgency: "urgent", canContinue: true, owner: "customer-care", text: "A tile by the tub was already cracked.", status: "awaiting_decision", createdAt: at(24) } as never));
    await panel(page).getByRole("button", { name: "Answer the issue" }).click();
    await expect.poll(() => focused(page)).toContain("Acknowledge");
    expect(await panel(page).getByRole("tab", { name: "Progress" }).getAttribute("aria-selected")).toBe("true");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await panel(page).innerText()).includes("Crew needs an answer")).toBe(false);
    // Submitted: said as that, not as completed.
    await s.t.run(async (ctx) => {
      for (const who of ["Lena", "Rosa"]) await ctx.db.patch(crew[`${who}:${v.okafor}`]!, { completion: { submittedAt: at(24), incomplete: false } });
      await ctx.db.patch(v.okafor, { completionReportedAt: at(24) });
    });
    await expect.poll(() => panel(page).innerText()).toContain("2 of 2 submitted");
    expect(await panel(page).innerText()).not.toMatch(/\bCompleted\b/);
    expect(j.problems).toEqual([]);
  });

  it("moves through the list as it is filtered, says when a visit has left it, and closes with its day", async () => {
    const page = await open("?view=list");
    await card(page, v.okafor).waitFor();
    const order = await page.locator("[data-visit]").evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.visit));
    await card(page, order[0]!).click();
    const step = (which: "Previous visit" | "Next visit") => panel(page).getByRole("button", { name: which });
    expect(await step("Previous visit").getAttribute("aria-disabled")).toBe("true");
    for (let i = 1; i < order.length; i += 1) {
      await step("Next visit").click();
      await expect.poll(() => param(page, "visit")).toBe(order[i]);
      expect(await card(page, order[i]!).getAttribute("aria-pressed")).toBe("true");
    }
    expect(await step("Next visit").getAttribute("aria-disabled")).toBe("true");
    // Working through what needs attention: answering the first leaves the list, and Next goes to the one that took its place.
    await page.goto(`${LIVE}?attention=1`);
    await card(page, v.halcyon).click();
    await showing(page, "Halcyon Dental");
    expect(await panel(page).innerText()).toContain("1 of 2");
    await s.as.mutation(api.dispatchOps.decideReport, { companyId: s.companyId, reportId: (await s.t.run((ctx) => ctx.db.query("jobReports").collect()))[0]!._id, decision: "acknowledged" });
    await panel(page).getByText("Outside current filters.").waitFor();
    await showing(page, "Halcyon Dental");
    await step("Next visit").click();
    await showing(page, "Theo Brandt");
    // Back to seeing it in the list.
    await page.goto(`${LIVE}?view=list&attention=1&visit=${v.okafor}`);
    await panel(page).getByRole("button", { name: "Clear filters" }).click();
    await card(page, v.okafor).waitFor();
    await expect.poll(() => param(page, "attention")).toBeNull();
    expect(param(page, "visit")).toBe(v.okafor);
    expect(await panel(page).getByText("Outside current filters.").count()).toBe(0);
    // The day is changed on the page, so the visit is closed first, and stays closed.
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Next day" }).click();
    await expect.poll(() => param(page, "day")).toBe("2027-03-03");
    expect(param(page, "visit")).toBeNull();
    // A link to a visit on another day opens it, says which day, and leads there with it still open.
    await page.goto(`${LIVE}?view=list&visit=${v.tomorrow}`);
    await showing(page, "Priya Raman");
    await panel(page).getByText("This visit is on Wed, Mar 3.").waitFor();
    await panel(page).getByRole("button", { name: "Show that day" }).click();
    await card(page, v.tomorrow).waitFor();
    expect(param(page, "visit")).toBe(v.tomorrow);
    expect(param(page, "day")).toBe("2027-03-03");
    expect(j.problems).toEqual([]);
  });

  it("keeps each person to what they may see and do, and a visit that isn't theirs says nothing about itself", async () => {
    await addMember(s.t, s.as, s.companyId, "office-1", "office");
    const office = await open(`?view=list&visit=${v.okafor}`, { who: "office-1" });
    await showing(office, "Maren Okafor");
    for (const tab of ["Visit", "Progress", "Quality", "Activity"]) {
      await panel(office).getByRole("tab", { name: tab }).click();
      expect(await panel(office).innerText(), tab).not.toMatch(/Lockbox|4417|cat's room|\+1 ?555|Time records|Payment|Cleaner pay|\$\d/);
    }
    for (const action of [/^Text /, /visit link/, /Record an ETA/, /no-show/]) expect(await panel(office).getByRole("button", { name: action }).count(), String(action)).toBe(0);
    await panel(office).getByRole("button", { name: /Rosa/ }).first().click();
    expect(await panel(office).innerText()).toContain("An Owner or Manager can text or call them.");
    expect(await office.content()).not.toMatch(/4417|15550102020/);
    await office.close();

    // Another company's visit, and an address that names none: the same neutral words, with the day still beside it.
    const { as: other, companyId: theirs } = await company(s.t, "owner-b", "Bravo Cleaning");
    const customerId = await other.mutation(api.customers.create, { companyId: theirs, name: "Secret Customer", kind: "home" });
    const propertyId = await other.mutation(api.properties.create, { companyId: theirs, customerId, kind: "home", address: { line1: "1 Hidden Way", city: "Austin", region: "TX", postalCode: "78701" } });
    const hidden = await s.t.run((ctx) => ctx.db.insert("jobs", { companyId: theirs, customerId, propertyId, serviceType: "standard", scope: "x", requiredSkills: [], startsAt: JOB_START, endsAt: JOB_START + HOUR, status: "scheduled", createdAt: Date.now() }));
    const page = await open(`?view=list&visit=${encodeURIComponent(hidden)}`);
    for (const id of [hidden as string, "nothing here"]) {
      await page.goto(`${LIVE}?view=list&visit=${encodeURIComponent(id)}`);
      await panel(page).getByRole("heading", { name: "This visit isn’t available" }).waitFor();
      expect(await page.content()).not.toMatch(/Secret Customer|Hidden Way/);
      await card(page, v.okafor).waitFor();
    }
    // Closing works from here too, and choosing another starts clean.
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    await card(page, v.okafor).click();
    await showing(page, "Maren Okafor");
    // Access taken away while a visit is open takes what was on the screen with it.
    await s.t.run((ctx) => ctx.db.patch(v.okafor, { companyId: theirs }));
    await panel(page).getByRole("heading", { name: "This visit isn’t available" }).waitFor();
    expect(await panel(page).innerText()).not.toMatch(/Okafor|4417|Juniper/);
    await panel(page).getByRole("button", { name: "Close the visit" }).click();
    await panel(page).waitFor({ state: "detached" });
    expect(j.problems.filter((line) => !/isn't available|not found|not_found|Error/i.test(line))).toEqual([]);
    j.problems.length = 0;
  });

  it("sends one text for two presses, says so when it couldn't, and keeps what a person typed", async () => {
    const page = await open(`?view=list&visit=${v.okafor}`);
    await showing(page, "Maren Okafor");
    for (const link of await s.t.run(async (ctx) => (await ctx.db.query("actionLinks").collect()).filter((row) => row.assignmentId === crew[`Rosa:${v.okafor}`] && !row.revokedAt))) await s.as.mutation(api.dispatchOps.revokeActionLink, { companyId: s.companyId, linkId: link._id, reason: "Lost phone" });
    const asked = () => j.bridge.calls.filter((call) => call.name === "dispatchOps:askCleaner").length;
    expect(j.bridge.calls.map((call) => call.name).filter((call) => /^(dispatch|fieldOps|fieldTime|quality|jobs|assignments|links)/i.test(call)), "opening a visit changes nothing").toEqual([]);
    await panel(page).getByRole("button", { name: "Text Rosa" }).click();
    await expect.poll(() => focused(page)).toBe("Send the text");
    expect(asked()).toBe(0);
    await page.keyboard.press("Escape");
    await expect.poll(() => focused(page)).toBe("Text Rosa");
    await panel(page).getByRole("button", { name: "Text Rosa" }).click();
    // Refused on the way: said in words, still there to press again.
    j.bridge.lose = { name: "dispatchOps:askCleaner", when: "before" };
    await panel(page).getByRole("button", { name: "Send the text" }).click();
    await panel(page).getByRole("alert").waitFor();
    // One that can't leave says why, and the same button works once that is put right.
    await panel(page).getByRole("button", { name: "Send the text" }).click();
    await panel(page).getByText(/The text did not go: /).waitFor();
    await s.as.mutation(api.dispatchOps.reissueLink, { companyId: s.companyId, assignmentId: crew[`Rosa:${v.okafor}`]! });
    let release = () => {};
    j.bridge.hold.set("dispatchOps:askCleaner", new Promise((resolve) => (release = () => resolve())));
    await panel(page).getByRole("button", { name: "Send the text" }).dblclick();
    await wait(200);
    release();
    j.bridge.hold.delete("dispatchOps:askCleaner");
    await panel(page).getByText("Text queued, asking them to check in").waitFor();
    expect(asked(), "one lost, one that could not go, and one sent").toBe(3);
    await flush();
    expect(mockOutbox.filter((row) => /don't have a check-in/.test(row.body))).toHaveLength(1);

    // A note half written is asked about before the visit it is about goes, whichever way it would.
    await panel(page).getByRole("button", { name: /Rosa.*Expected/ }).click();
    await panel(page).getByRole("button", { name: "They said they can’t come" }).click();
    await panel(page).getByLabel("Note").fill("Called me, the car is");
    const ask = panel(page).getByRole("group", { name: "What you typed here isn’t saved." });
    const ways = [() => panel(page).getByRole("button", { name: "Next visit" }).click(), () => page.keyboard.press("Escape"), () => panel(page).getByRole("button", { name: "Close the visit" }).click(), () => card(page, v.brandt).click()];
    for (const leave of ways) {
      await leave();
      await ask.waitFor();
      expect(await name(page).textContent()).toBe("Maren Okafor");
      // Escape on the question keeps it too, and either way the keyboard is back in the note.
      if (leave === ways[0]) await page.keyboard.press("Escape");
      else await panel(page).getByRole("button", { name: "Keep editing" }).click();
      await ask.waitFor({ state: "detached" });
      expect(await panel(page).getByLabel("Note").inputValue()).toBe("Called me, the car is");
      expect(await focused(page)).toBe("Note");
    }
    // Looking at another section keeps it.
    await panel(page).getByRole("tab", { name: "Activity" }).click();
    expect(await panel(page).getByLabel("Note").inputValue()).toBe("Called me, the car is");
    await panel(page).getByRole("button", { name: "Previous visit" }).click();
    await panel(page).getByRole("button", { name: "Discard it" }).click();
    await showing(page, "Theo Brandt");
    expect(j.bridge.calls.some((call) => call.name === "dispatchOps:recordCannotAttend")).toBe(false);
    // Nothing typed, nothing asked: Escape puts the form away, then the visit.
    await panel(page).getByRole("button", { name: /Mia/ }).first().click();
    await panel(page).getByRole("button", { name: "They said they can’t come" }).click();
    await page.keyboard.press("Escape");
    expect(await panel(page).getByLabel("Note").count()).toBe(0);
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    expect(j.problems).toEqual([]);
  });

  it("works by keyboard alone, and without a map", async () => {
    const page = await open("", { map: false });
    await page.getByText("The map isn't available right now").waitFor();
    // The keyboard goes to the visit it opens, stays in it, and comes back to the same card.
    await card(page, v.brandt).focus();
    await page.keyboard.press("Enter");
    await showing(page, "Theo Brandt");
    await expect.poll(() => focused(page)).toBe("Theo Brandt");
    await page.keyboard.press("Tab");
    expect(await focused(page)).toBe("See the offer");
    for (let i = 0; i < 12 && (await focused(page)) !== "Visit"; i += 1) await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowRight");
    expect(await focused(page)).toBe("Progress");
    await page.keyboard.press("End");
    expect(await focused(page)).toBe("Activity");
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    await expect.poll(() => focused(page)).toBe(v.brandt);
    // Previous and Next keep the keyboard on themselves, at the ends too.
    await page.keyboard.press("Enter");
    await showing(page, "Theo Brandt");
    await panel(page).getByRole("button", { name: "Next visit" }).focus();
    for (let i = 0; i < 8; i += 1) await page.keyboard.press("Enter");
    expect(await focused(page)).toBe("Next visit");
    const last = param(page, "visit")!;
    await page.keyboard.press("Escape");
    await expect.poll(() => focused(page), { message: "back at the visit it ended on" }).toBe(last);
    // Beside the page it is a named region and not a dialog: the keyboard can leave it for the list and come back.
    await page.keyboard.press("Enter");
    await panel(page).waitFor();
    expect(await page.getByRole("dialog").count()).toBe(0);
    expect(await page.getByRole("complementary", { name: "Visit", exact: true }).locator("[data-visit-panel]").count()).toBe(1);
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    // Where there is no room beside, it is a dialog named for the visit, and the only one.
    await page.setViewportSize({ width: 1024, height: 768 });
    await card(page, v.brandt).focus();
    await page.keyboard.press("Enter");
    await showing(page, "Theo Brandt");
    expect(await page.getByRole("dialog").count()).toBe(1);
    expect(await panel(page).getAttribute("aria-labelledby")).toBe(await name(page).getAttribute("id"));
    for (let i = 0; i < 24; i += 1) {
      await page.keyboard.press("Tab");
      // Past either end it is on the dialog's own edge for one frame, which a busy machine can take its time over, and then back. Never on the page behind.
      const where = () => page.evaluate(() => (document.activeElement?.closest('[role="dialog"]') ? "in the visit" : document.activeElement?.hasAttribute("data-base-ui-focus-guard") ? "at its edge" : `on ${document.activeElement?.tagName}`));
      expect(["in the visit", "at its edge"], "the keyboard stays in the visit").toContain(await where());
      await expect.poll(where, { message: "the keyboard comes back into the visit", timeout: 5_000 }).toBe("in the visit");
    }
    expect(j.problems).toEqual([]);
  });

  it("is one sheet on a phone, for the list and the visit in turn, and fits a laptop, a tablet and a phone", async () => {
    const page = await open("", PHONE);
    const dialogs = () => page.locator('[role="dialog"][data-open]').count();
    await page.getByRole("button", { name: /^List \(/ }).click();
    await page.getByRole("dialog").getByText("Address needs attention").waitFor();
    await page.getByRole("dialog").locator(`[data-visit="${v.okafor}"]`).tap();
    await showing(page, "Maren Okafor");
    expect(await dialogs(), "never two").toBe(1);
    await page.waitForTimeout(350);
    await sound(page, "a visit on a phone");
    await shot(page, "live-jobs-open-390", false);
    const close = panel(page).getByRole("button", { name: "Close the visit" });
    const box = (await close.boundingBox())!;
    expect(box.width >= 44 && box.height >= 44 && box.x + box.width <= 390 && box.y >= 0).toBe(true);
    // Every control in the sheet is whole at this width.
    for (const tab of ["Visit", "Progress", "Quality", "Activity"]) {
      await panel(page).getByRole("tab", { name: tab }).tap();
      expect(await panel(page).evaluate((root) => [...root.querySelectorAll("button, a, input")].filter((one) => one.getClientRects().length && one.getBoundingClientRect().right > innerWidth + 1).map((one) => one.textContent)), tab).toEqual([]);
      if (tab === "Activity") await shot(page, "live-jobs-activity-390", false);
    }
    // Closing gives the list back at the same card, and closing that gives the map.
    await close.tap();
    await expect.poll(() => focused(page)).toBe(v.okafor);
    expect(await dialogs()).toBe(1);
    await page.keyboard.press("Escape");
    await expect.poll(dialogs).toBe(0);
    // From a pin there is no list to go back to.
    await pin(page, "Halcyon Dental").tap();
    await showing(page, "Halcyon Dental");
    await expect.poll(() => focused(page)).toBe("Halcyon Dental");
    for (let i = 0; i < 30; i += 1) {
      await page.keyboard.press("Tab");
      await page.waitForTimeout(40);
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))), "the keyboard stays in the sheet").toBe(true);
    }
    // The full record takes the sheet's place and gives it back, with what was typed still there.
    await panel(page).getByRole("tab", { name: "Progress" }).tap();
    await panel(page).getByRole("button", { name: "Open the full visit" }).tap();
    await expect.poll(() => param(page, "open")).toBe(`job:${v.halcyon}`);
    await expect.poll(async () => (await dialogs()) <= 1 && !(await name(page).isVisible())).toBe(true);
    await page.goBack();
    await showing(page, "Halcyon Dental");
    await expect.poll(() => name(page).isVisible()).toBe(true);
    expect(await panel(page).getByRole("tab", { name: "Progress" }).getAttribute("aria-selected")).toBe("true");
    // With the record's own sheet really over the page (one that names no record, so it says so): still one at a time.
    expect(j.problems).toEqual([]);
    await page.evaluate(() => window.history.pushState(null, "", `${location.pathname}${location.search}&open=job:nosuchrecord1`));
    const record = page.getByRole("dialog").filter({ hasText: /This record (cannot be opened|couldn’t load)/ });
    await record.waitFor();
    await expect.poll(dialogs).toBe(1);
    expect(await name(page).isVisible()).toBe(false);
    await expect.poll(() => record.evaluate((element) => element.contains(document.activeElement)), { message: "the keyboard is in the record" }).toBe(true);
    await page.keyboard.press("Escape");
    await record.waitFor({ state: "detached" });
    await showing(page, "Halcyon Dental");
    await expect.poll(dialogs).toBe(1);
    expect(param(page, "visit"), "closing the record closes only the record").toBe(v.halcyon);
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest("[data-visit-panel]")))).toBe(true);
    j.problems.length = 0;
    await page.keyboard.press("Escape");
    await expect.poll(dialogs).toBe(0);
    await expect.poll(() => focused(page)).toBe(v.halcyon);
    await page.close();

    for (const [label, width, height] of [["desktop", 1440, 900], ["laptop", 1280, 800], ["tablet", 820, 1180], ["small desktop", 1024, 768]] as const) {
      const wide = await open(`?visit=${v.okafor}`, { viewport: { width, height } });
      await showing(wide, "Maren Okafor");
      await wide.waitForTimeout(400);
      await sound(wide, label);
      const [side, town, mark] = [(await panel(wide).boundingBox())!, (await wide.locator(MAP).boundingBox())!, (await pin(wide, "Maren Okafor").boundingBox())!];
      if (width >= 1280) {
        expect(await wide.getByRole("dialog").count(), `${label}: beside the page`).toBe(0);
        expect(town.x + town.width, `${label}: nothing is over the map`).toBeLessThan(side.x);
        expect(town.width, `${label}: the map is the larger`).toBeGreaterThan(side.width);
        expect(side.y + side.height, `${label}: all of the visit is on the screen`).toBeLessThanOrEqual(height);
        expect(side.height, `${label}: and it has the height that is left`).toBeGreaterThan(height - 260);
      } else {
        expect([side.width, side.height, side.x + side.width], `${label}: the whole height, flush with the edge`).toEqual([480, height, width]);
        expect(town.x + town.width, `${label}: the map runs on under the visit`).toBeGreaterThan(side.x + 200);
        expect(town.width, `${label}: the map is large`).toBeGreaterThan(660);
      }
      expect(mark.x > town.x && mark.x + mark.width < side.x, `${label}: the visit's pin shows`).toBe(true);
      await shot(wide, `live-jobs-open-${width}`, false);
      await wide.close();
    }
    const dark = await open(`?visit=${v.brandt}`, { reducedMotion: "reduce" });
    await dark.evaluate(() => document.documentElement.classList.add("dark"));
    await showing(dark, "Theo Brandt");
    expect(await panel(dark).evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
    await shot(dark, "live-jobs-dark-1440", false);
    expect(j.problems).toEqual([]);
  });
});
