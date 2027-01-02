/**
 * A checklist from the Dispatch editor to the cleaner's phone, the office's drawer, Quality's queue and the customer's
 * page, in a real browser over the app's real server functions (docs/field/01-checklists.md). Texts go to the mock
 * provider; every photo is a real upload to convex-test's storage; anything asked of another machine fails the test.
 *
 * JOURNEY_SHOTS keeps the screenshots, at 390 and 1440 wide.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { mockOutbox } from "../../convex/lib/messaging/provider";
import type { Spec } from "../../convex/lib/services/spec";
import { linkFor, PHONES, setup } from "../dispatchHarness";
import { HOUR, JOB_END, JOB_START, TEST_LINK_SECRET } from "../harness";
import { sync } from "../onboardingHarness";
import { homeSpec, publish } from "../salesHarness";
import { billing } from "../setupBilling";
import { begin, shot, sound, type Journey } from "./journey";

const MINUTE = 60_000;
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const DESK = { viewport: { width: 1440, height: 900 } };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const picture = (name: string) => ({ name: `${name}.png`, mimeType: "image/png", buffer: PNG });
type S = Awaited<ReturnType<typeof setup>>;

const SPEC: Spec = homeSpec({
  name: "Standard clean",
  // Kitchen, Bath, Kitchen and one with no room: three cards, never four.
  included: [
    { id: "counters", label: "Wipe counters and backsplash", section: "Kitchen", requiresPhoto: false },
    { id: "mirror", label: "Clean sink, mirror and counters", section: "Bath", requiresPhoto: false },
    { id: "sink", label: "Clean sink and faucet", section: "Kitchen", requiresPhoto: false },
    { id: "balcony", label: "Sweep the balcony", requiresPhoto: false },
  ],
  excluded: ["Inside the oven", "Exterior windows"],
  addOns: [{ id: "oven", label: "Inside the oven", priceCents: 3500, per: "visit", laborMinutes: 30, maxQuantity: 1 }],
});

describe("a visit's checklist, on every screen that shows it", () => {
  let j: Journey;
  let s: S;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  /** Lets sends and their follow-ups run. Timers are real here: only the date is held. */
  const flush = async () => {
    for (let i = 0; i < 5; i += 1) {
      await wait(30);
      await s.t.finishInProgressScheduledFunctions();
    }
  };
  const at = (time: number) => vi.setSystemTime(time);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at(Date.UTC(2027, 2, 1, 12, 0));
    j = await begin();
    vi.stubEnv("AGENT_PLAN_REQUIRED", "off");
    vi.stubEnv("ACTION_LINK_SECRET", TEST_LINK_SECRET);
    vi.stubEnv("MESSAGING_PROVIDER", "mock");
    vi.stubEnv("LINK_ORIGIN", "https://link.test");
    mockOutbox.length = 0;
    s = await setup();
    j.bridge.t = s.t;
    await s.autonomous();
    // A company past its setup, with the plan its office screens need.
    billing.seed(s.companyId, { plan: "operate", grant: 1000, cardOnFile: true });
    await sync(s.t, s.companyId);
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
    });
  }, 60_000);
  afterEach(async () => {
    await j.close();
    vi.useRealTimers();
  });

  /** Books a visit of the service, and takes it to the crew's own accepted links. */
  async function book(serviceId: string, crew: (keyof typeof PHONES)[], more: Record<string, unknown> = {}) {
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceId, quoteInput: { bedrooms: 2, bathrooms: 1 }, startsAt: JOB_START, endsAt: JOB_END, requiredCrew: crew.length, ...more });
    await s.t.mutation(internal.dispatch.cover, { jobId });
    await flush();
    const tokens = {} as Record<keyof typeof PHONES, string>;
    for (const name of crew) {
      tokens[name] = (await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES[name], "offer") })).jobToken!;
      await flush();
    }
    return { jobId, tokens };
  }
  const items = (jobId: Id<"jobs">) => s.t.run(async (ctx) => (await ctx.db.query("checklistItems").collect()).filter((row) => row.jobId === jobId).sort((a, b) => a.order - b.order));
  /** Puts the browser on the visit's day, as the server is. Playwright's own clock reads this process's date, which is held. */
  const day = (page: Page) =>
    page.addInitScript((shift) => {
      const Real = Date;
      const now = () => Real.now() + shift;
      window.Date = new Proxy(Real, { construct: (target, args) => (args.length ? new target(...(args as [])) : new target(now())), apply: () => new Real(now()).toString(), get: (target, key) => (key === "now" ? now : Reflect.get(target, key)) });
    }, Date.now() - Math.round(performance.timeOrigin + performance.now()));
  /** The review rounds Quality has made of a visit: one for each time the whole crew reported. */
  const rounds = async (jobId: Id<"jobs">) => (await s.t.run(async (ctx) => (await ctx.db.query("qualityReviews").collect()).filter((row) => row.jobId === jobId))).map((row) => row.round).sort();
  const open = async (who: string, path: string, size: object) => {
    const { page } = await j.open(who, size);
    await day(page);
    await page.goto(path);
    return page;
  };
  /** No sideways scroll at the narrowest phone, and each control big enough for a thumb. */
  async function narrow(page: Page, name: string) {
    const before = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 720 });
    await sound(page, `${name} at 320`);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[data-testid=checklist] button, [data-testid=checklist] label, [data-testid=submit]")].filter((el) => el.getClientRects().length).map((el) => ({ text: el.innerText, height: el.getBoundingClientRect().height })).filter((row) => row.height < 44),
    );
    expect(small, name).toEqual([]);
    await page.setViewportSize(before);
  }
  const cards = (page: Page) => page.locator("[data-testid=area]").evaluateAll((all) => all.map((card) => [card.querySelector("h2")!.textContent, [...card.querySelectorAll("[data-item]")].map((row) => row.getAttribute("data-item"))]));

  it("goes from the four-task example to one review, the same in the text link, My Work and the office", async () => {
    const service = await publish(s.as, s.companyId, SPEC);
    const { jobId, tokens } = await book(service, ["Lena", "Rosa"], { quoteInput: { bedrooms: 2, bathrooms: 1, addOns: [{ id: "oven", quantity: 1 }] } });
    const checklist = linkFor(PHONES.Lena, "checklist");
    const lena = await open("nobody", `/c/checklist/${checklist}`, PHONE);
    await lena.getByText("The checklist opens when you check in").waitFor();
    await expect.poll(() => lena.locator("[data-testid=area]").count()).toBe(0);
    await shot(lena, "checklist-cleaner-before-check-in-390");

    at(JOB_START + 5 * MINUTE);
    await lena.getByTestId("check-in").click();
    await lena.getByTestId("checklist").waitFor();
    const stored = await items(jobId);
    const [counters, mirror, sink, balcony] = stored.map((row) => row._id as string);
    // Three cards in first-seen order, each row its own record.
    expect(await cards(lena)).toEqual([["Kitchen", [counters, sink]], ["Bath", [mirror]], ["General", [balcony]]]);
    await lena.getByText("Added to this visit").waitFor();
    await sound(lena, "the checklist");
    await narrow(lena, "the checklist");
    await shot(lena, "checklist-cleaner-pending-390");

    // Rosa's own link, open on the same visit, before anyone has answered.
    await s.t.mutation(api.links.checkInJob, { token: tokens.Rosa });
    const rosa = await open("nobody", `/c/job/${tokens.Rosa}`, PHONE);
    await rosa.getByTestId("checklist").waitFor();

    for (const index of [0, 1, 2]) {
      await lena.getByTestId(`done-${index}`).click();
      await lena.getByTestId(`undo-${index}`).waitFor();
    }
    // The row that was answered has the focus, not the top of the page.
    await expect.poll(() => lena.evaluate(() => document.activeElement?.getAttribute("data-item"))).toBe(sink);

    // Both open "Skip" on the balcony. Lena saves first; Rosa's older answer is refused and hers stays.
    await rosa.getByTestId("skip-3").click();
    await rosa.getByTestId("skip-reason").fill("Raining");
    let release = () => undefined as void;
    j.bridge.hold.set("links:setChecklistItem", new Promise<void>((resolve) => (release = resolve)));
    await rosa.getByTestId("confirm-skip").click();
    await expect.poll(() => j.bridge.calls.filter((call) => (call.args as { skipReason?: string }).skipReason === "Raining").length).toBe(1);
    j.bridge.hold.delete("links:setChecklistItem");
    await lena.getByTestId("skip-3").click();
    expect(await lena.getByTestId("confirm-skip").isDisabled()).toBe(true);
    await lena.getByTestId("skip-reason").fill("Balcony door is locked");
    await shot(lena, "checklist-cleaner-skip-390");
    await lena.getByTestId("confirm-skip").click();
    await lena.getByText("Skipped: Balcony door is locked", { exact: true }).waitFor();
    release();
    await rosa.getByText(/Lena already marked “Sweep the balcony” skipped \(“Balcony door is locked”\)/).waitFor();
    await rosa.getByText("Skipped: Balcony door is locked", { exact: true }).waitFor();
    expect((await items(jobId))[3]).toMatchObject({ state: "skipped", skipReason: "Balcony door is locked", byCleanerId: s.cleaners.Lena });

    // The same counts in words, after a reload too, and never "4 of 4 done".
    for (const again of [false, true]) {
      if (again) await lena.reload();
      await lena.getByText("3 done · 1 skipped · 0 left").first().waitFor();
      await lena.getByText("4 of 4 reviewed").first().waitFor();
      expect(await lena.locator("body").innerText()).not.toMatch(/4 of 4 done|all (tasks )?done/i);
    }
    await shot(lena, "checklist-cleaner-reviewed-390");

    // A save that never arrived: the row says so, nothing changed, and the same press works again.
    j.bridge.lose = { name: "links:setChecklistItem", when: "before" };
    await lena.getByTestId("undo-0").click();
    await lena.locator(`[data-item="${counters}"] [role=alert]`).waitFor();
    expect((await items(jobId))[0].state).toBe("done");
    await lena.getByTestId("undo-0").click();
    await lena.getByTestId("done-0").waitFor();
    // One that arrived but whose answer was lost is harmless to press again.
    j.bridge.lose = { name: "links:setChecklistItem", when: "after" };
    await lena.getByTestId("done-0").click();
    await lena.getByTestId("undo-0").waitFor();
    expect((await items(jobId))[0]).toMatchObject({ state: "done", revision: 3 });

    // The office's drawer, in a second session: the same records, order, counts, reasons and times.
    const office = await open("owner-a", `/app/agents/dispatch/live-jobs?view=list&visit=${jobId}`, DESK);
    await office.getByRole("tab", { name: "Progress" }).click({ timeout: 30_000 });
    await office.getByTestId("office-progress").getByText("3 done · 1 skipped · 0 left").waitFor();
    const drawer = await office.locator("[data-testid=office-area]").evaluateAll((all) => all.map((card) => [card.querySelector("h4")!.textContent, [...card.querySelectorAll("[data-item]")].map((row) => row.getAttribute("data-item"))]));
    expect(drawer).toEqual(await cards(lena));
    const times = (page: Page) => page.locator("[data-item]").evaluateAll((rows) => rows.map((row) => /by (Lena|Rosa), (\d+:\d\d\s[AP]M)/.exec(row.textContent!)?.slice(1)));
    expect(await times(office)).toEqual(await times(lena));
    expect(await office.getByText("Reason: Balcony door is locked").count()).toBe(1);
    await shot(office, "checklist-office-drawer-1440", false);
    await office.evaluate(() => document.documentElement.classList.add("dark"));
    await shot(office, "checklist-office-drawer-dark-1440", false);

    // My Work, signed in: the same visit through the other way in.
    const assignment = (await s.job(jobId)).assignments.find((row) => row.cleanerId === s.cleaners.Lena)!;
    await s.t.run(async (ctx) => ctx.db.insert("cleanerAccounts", { companyId: s.companyId, cleanerId: s.cleaners.Lena, userId: "lena", issuer: "https://clerk.selestial.test", email: "lena@example.com", linkedAt: Date.now(), linkedVia: "verified_email" }));
    const work = await open("lena", `/work/${s.companyId}/visit/${assignment._id}`, PHONE);
    await work.getByTestId("checklist").waitFor();
    expect(await cards(work)).toEqual(await cards(lena));
    expect(await times(work)).toEqual(await times(lena));
    await work.getByTestId("undo-2").click();
    await lena.getByTestId("done-2").waitFor();
    await lena.getByTestId("done-2").click();
    await work.getByTestId("undo-2").waitFor();
    await shot(work, "checklist-full-job-390");

    // Lena reports from her checklist link, Rosa from her job. One review, once both have.
    const reviews = async () => (await s.tasks("needs_decision", "quality")).filter((task) => task.handoffTo === "quality");
    await lena.getByTestId("submit").click();
    await lena.getByText("Your part is submitted. Waiting for Rosa").waitFor();
    expect(await reviews()).toHaveLength(0);
    expect(await lena.getByTestId("undo-0").count()).toBe(0);
    await shot(lena, "checklist-cleaner-submitted-390");
    await rosa.getByTestId("submit").click();
    await rosa.getByTestId("state-submitted").getByText("Submitted for review").waitFor();
    expect(await reviews()).toHaveLength(1);
    await expect.poll(() => rounds(jobId)).toEqual([1]);

    // Sent back: the note is on the page, the answers are kept, and reporting again opens one more review, not two.
    at(JOB_START + 90 * MINUTE);
    await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId, decision: "return", note: "Please wipe the counters again" });
    await rosa.getByTestId("report-returned").getByText("Please wipe the counters again").waitFor();
    expect(await reviews()).toHaveLength(0);
    await rosa.getByTestId("undo-0").click();
    await rosa.getByTestId("done-0").click();
    await rosa.getByTestId("undo-0").waitFor();
    await rosa.getByTestId("submit").click();
    await rosa.getByText(/Waiting for Lena/).waitFor();
    await work.getByTestId("submit").click();
    await work.getByTestId("state-submitted").waitFor();
    expect(await reviews()).toHaveLength(1);
    await expect.poll(() => rounds(jobId)).toEqual([1, 2]);
    // Nothing was closed, paid or charged by any of it.
    expect((await s.job(jobId)).job.status).toBe("in_progress");
    await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId, decision: "close" });
    await lena.getByText("This job is closed").waitFor();
    expect(j.problems).toEqual([]);
  });

  it("asks two zones for their own photos and the lead's word, and still takes an incomplete report", async () => {
    const service = await publish(s.as, s.companyId, { ...SPEC, category: "commercial", name: "Office cleaning", included: [{ id: "a", label: "Clean and disinfect fixtures", section: "Restroom", requiresPhoto: true }, { id: "b", label: "Empty trash", section: "Break room", requiresPhoto: false }], addOns: [] });
    // The office opens the published service's own checklist, asks for zones, and saves it as version 2.
    const desk = await open("owner-a", "/app/agents/dispatch/playbook#day-of", DESK);
    await desk.getByRole("button", { name: "Edit checklist" }).click({ timeout: 30_000 });
    expect(await desk.getByLabel("Service", { exact: false }).first().getAttribute("readonly")).not.toBeNull();
    for (const room of ["Restroom", "Break room"]) await desk.getByRole("switch", { name: `The crew lead confirms this area: ${room}` }).click();
    await desk.getByText("See it as the crew’s areas").click();
    await shot(desk, "checklist-editor-1440");
    await desk.getByRole("button", { name: "Save as a new version" }).click();
    await desk.getByText(/2 with their own photos · version 2/).waitFor();
    await desk.getByRole("button", { name: "Preview the areas" }).click();
    await shot(desk, "checklist-template-1440", false);

    const { jobId, tokens } = await book(service, ["Lena", "Rosa"]);
    at(JOB_START + 5 * MINUTE);
    for (const token of [tokens.Lena, tokens.Rosa]) await s.t.mutation(api.links.checkInJob, { token });
    const [restroom, breakroom] = (await s.t.run(async (ctx) => (await ctx.db.query("checklistAreas").collect()).filter((row) => row.jobId === jobId).sort((a, b) => a.order - b.order))).map((row) => row.key);
    const lead = await open("nobody", `/c/job/${tokens.Lena}`, PHONE);
    await lead.getByTestId("checklist").waitFor();
    expect(await lead.getByTestId("done-0").isDisabled()).toBe(true);
    expect(await lead.getByTestId("submit").isDisabled()).toBe(true);
    await narrow(lead, "two zones");

    // The required photo, sent twice from the same file: kept once.
    const itemInput = lead.locator("[data-testid=item-0] input[type=file]");
    await itemInput.setInputFiles(picture("fixtures"));
    await lead.locator("[data-testid=item-0]").getByText("Received", { exact: true }).waitFor();
    expect(await s.t.run(async (ctx) => (await ctx.db.query("evidence").collect()).length)).toBe(1);
    await lead.getByTestId("done-0").click();
    await lead.getByTestId("undo-0").waitFor();
    await lead.getByTestId("done-1").click();
    await lead.getByTestId("undo-1").waitFor();

    await lead.getByTestId(`complete-${restroom}`).click();
    await lead.getByText("Add before and after photos of “Restroom” before you mark it complete.").waitFor();
    // A lost connection half way: the photo says it was not received, and one press sends it again.
    j.bridge.lose = { name: "links:attachPhoto", when: "before" };
    await lead.getByTestId(`before-${restroom}-input`).setInputFiles(picture("restroom-before"));
    await lead.getByRole("button", { name: "Not received. Try again" }).click();
    await lead.getByRole("group", { name: "Before photos of Restroom" }).getByText("1 received").waitFor();
    await lead.getByTestId(`after-${restroom}-input`).setInputFiles(picture("restroom-after"));
    await lead.getByRole("group", { name: "After photos of Restroom" }).getByText("1 received").waitFor();
    // The break room has none of them.
    await lead.getByRole("group", { name: "Before photos of Break room" }).getByText("none yet").waitFor();
    await lead.getByTestId(`complete-${restroom}`).click();
    await lead.getByTestId(`confirm-${restroom}`).getByText(/Complete · Lena/).waitFor();
    await lead.getByTestId(`partial-${breakroom}`).click();
    expect(await lead.getByTestId(`save-area-${breakroom}`).isDisabled()).toBe(true);
    await shot(lead, "checklist-zones-390");
    expect(await lead.getByTestId("before-submit").innerText()).toContain("\"Break room\" isn't confirmed");

    // The office sees the open zone and what proof is missing, apart from any skipped work.
    const office = await open("owner-a", `/app/agents/dispatch/live-jobs?view=list&visit=${jobId}`, DESK);
    await office.getByRole("tab", { name: "Progress" }).click({ timeout: 30_000 });
    await office.getByTestId("areas-unresolved").getByText("Break room").waitFor();
    await office.getByTestId("evidence-missing").getByText("Break room: before and after photos").waitFor();
    await shot(office, "checklist-office-zones-1440", false);

    // Rosa can't confirm a zone. She finishes her own part, and the lead reports what was left.
    const support = await open("nobody", `/c/job/${tokens.Rosa}`, PHONE);
    await support.getByText("The crew lead, Lena, confirms this area.").first().waitFor();
    expect(await support.getByTestId(`complete-${breakroom}`).count()).toBe(0);
    await lead.getByTestId("toggle-incomplete").click();
    expect(await lead.getByTestId("submit").isDisabled()).toBe(true);
    await lead.getByTestId("incomplete-note").fill("The break room was locked for a meeting");
    await lead.getByTestId("submit").click();
    await lead.getByText(/Waiting for Rosa/).waitFor();
    await support.getByTestId("submit").click();
    await support.getByTestId("state-submitted").waitFor();
    const reviews = (await s.tasks("needs_decision", "quality")).filter((task) => task.handoffTo === "quality");
    expect(reviews).toHaveLength(1);
    await expect.poll(() => rounds(jobId)).toEqual([1]);
    const [review] = await s.t.run(async (ctx) => (await ctx.db.query("qualityReviews").collect()).filter((row) => row.jobId === jobId));
    // The open zone and the missing proof are each said as what they are. Neither is called a skip.
    expect(review.flags.map((flag) => flag.code)).toEqual(expect.arrayContaining(["incomplete_reported", "area_unconfirmed"]));
    expect(review.flags.map((flag) => flag.code)).not.toContain("skipped_in_scope");
    expect(review.results.filter((row) => row.outcome === "missing").map((row) => row.detail)).toEqual(["It is missing before and after photos of this area. Photos of other areas don't count for it."]);

    // The checklist text link: no before or after photo, and where they are added.
    const focused = await open("nobody", `/c/checklist/${linkFor(PHONES.Lena, "checklist")}`, PHONE);
    await focused.getByTestId(`area-elsewhere-${restroom}`).waitFor();
    expect(j.problems).toEqual([]);
  });

  it("shows the customer what they booked and nothing else, and closes with the link", async () => {
    const service = await publish(s.as, s.companyId, { ...SPEC, included: [...SPEC.included, { id: "long", label: "Dust every reachable surface, including shelves, picture frames, lamp shades, window sills and the tops of the door frames throughout the whole home", section: "Living areas and bedrooms on both floors, including the landing", requiresPhoto: true }] });
    await s.t.run(async (ctx) => ctx.db.patch(s.place.propertyId, { accessInstructions: "Lockbox 4471", crewNotes: "Client is difficult" }));
    const { jobId } = await book(service, ["Lena"], { quoteInput: { bedrooms: 2, bathrooms: 1, addOns: [{ id: "oven", quantity: 1 }] }, instructions: "Alarm 7788" });
    const token = (await s.as.mutation(api.fieldOps.shareVisitLink, { companyId: s.companyId, jobId })).url.split("/").pop()!;
    const { page: customer } = await j.open("nobody", PHONE);
    await day(customer);
    const heard: string[] = [];
    customer.on("response", (response) => {
      if (response.url().includes("/__journey/queries")) void response.text().then((body) => heard.push(body), () => undefined);
    });
    await customer.goto(`/c/care/${token}`);
    await customer.getByRole("heading", { name: "What’s booked" }).waitFor();
    expect(await customer.locator("[data-testid=scope] section h3").allInnerTexts()).toEqual(["Added to this visit", "Kitchen", "Bath", "General", "Living areas and bedrooms on both floors, including the landing", "Not included"]);
    // The booked extra is added, so it is not "not included" as well.
    expect(await customer.locator("[data-testid=scope]").innerText()).not.toMatch(/Not included[\s\S]*Inside the oven/);
    await customer.waitForTimeout(600);
    expect(heard.length).toBeGreaterThan(0);
    expect(heard.join("\n")).not.toMatch(/4471|7788|difficult|Lena|Rosa|requiresPhoto|skipReason|checklistItems|payCents|instruction|versionId/);
    await customer.setViewportSize({ width: 320, height: 720 });
    await sound(customer, "the customer's page at 320");
    await customer.setViewportSize(PHONE.viewport);
    await shot(customer, "checklist-customer-390");
    const wide = await open("nobody", `/c/care/${token}`, DESK);
    await wide.getByRole("navigation", { name: "Areas booked" }).getByRole("link", { name: /Bath/ }).click();
    await expect.poll(() => wide.evaluate(() => window.location.hash)).toBe("#booked-2");
    await sound(wide, "the customer's page at 1440");
    await shot(wide, "checklist-customer-1440");
    // The rest of the page is as it was: prep, the way in, a request to move it.
    await customer.getByText("Before we arrive").waitFor();
    await customer.getByRole("textbox", { name: /Door code/ }).fill("Garage code 9911");
    await customer.getByTestId("share-access").click();
    await customer.getByTestId("access-sent").waitFor();

    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("retentionLinks").collect()) await ctx.db.patch(row._id, { revokedAt: Date.now() });
    });
    await customer.getByTestId("state-revoked").waitFor();
    expect(await customer.locator("body").innerText()).not.toMatch(/Kitchen|Dana/);
    const forged = await open("nobody", `/c/care/${token.slice(0, -3)}abc`, PHONE);
    await forged.getByTestId("state-invalid").waitFor();
    expect(j.problems).toEqual([]);
  });

  it("closes the cleaner's page when they are taken off, the visit is cancelled or the link runs out", async () => {
    const service = await publish(s.as, s.companyId, SPEC);
    const { jobId, tokens } = await book(service, ["Lena"]);
    at(JOB_START + 5 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: tokens.Lena });
    const page = await open("nobody", `/c/job/${tokens.Lena}`, PHONE);
    await page.getByTestId("skip-0").click();
    await page.getByTestId("skip-reason").fill("Typing when the visit closes");
    const link = await s.t.run(async (ctx) => (await ctx.db.query("actionLinks").collect()).find((row) => row.jobId === jobId && row.purpose === "job")!);
    await s.t.run((ctx) => ctx.db.patch(link._id, { expiresAt: Date.now() - 1 }));
    await page.getByTestId("state-expired").waitFor();
    expect(await page.locator("body").innerText()).not.toMatch(/Kitchen|Elm/);
    await s.t.run((ctx) => ctx.db.patch(link._id, { expiresAt: Date.now() + 5 * HOUR }));
    await page.getByTestId("checklist").waitFor();
    const assignment = (await s.job(jobId)).assignments.find((row) => row.status === "accepted")!;
    await s.t.run((ctx) => ctx.db.patch(assignment._id, { status: "cancelled" }));
    await page.getByTestId("state-ended").waitFor();
    await s.t.run((ctx) => ctx.db.patch(assignment._id, { status: "accepted" }));
    await s.t.run((ctx) => ctx.db.patch(jobId, { status: "cancelled" }));
    await page.getByTestId("state-job_cancelled").waitFor();
    // A visit with no checklist at all: no bar, no success, and a plain line.
    const bare = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "Window wash", scope: "Front windows", priceCents: 9000, startsAt: JOB_START + 4 * HOUR, endsAt: JOB_END + 4 * HOUR });
    await s.t.run((ctx) => ctx.db.patch(assignment._id, { jobId: bare, status: "accepted", jobStartsAt: JOB_START + 4 * HOUR }));
    await s.t.run((ctx) => ctx.db.patch(link._id, { jobId: bare }));
    await page.reload();
    await page.getByText("No checklist was set for this job.").waitFor();
    expect(await page.getByRole("progressbar").count()).toBe(0);
    expect(j.problems).toEqual([]);
  });

  it("keeps the public lists' choices, ticks, copy and reset, with an index of areas on a wide screen", async () => {
    const page = await open("nobody", "/resources/cleaning-checklists", DESK);
    await page.getByRole("heading", { name: "Standard clean checklist" }).waitFor();
    expect(await page.getByRole("radio").evaluateAll((all) => all.map((row) => row.parentElement!.textContent))).toEqual(["Standard", "Deep", "Move-out", "Short-term rental", "Office", "Shop", "Shared areas"]);
    await page.getByRole("radio", { name: "Office" }).check({ force: true });
    await page.getByRole("heading", { name: "Office clean checklist" }).waitFor();
    const list = page.locator("[data-checklist=office]");
    await list.getByRole("checkbox").first().check({ force: true });
    await page.getByRole("status").getByText("1 of 13 done").waitFor();
    await page.getByRole("navigation", { name: "Areas on this list" }).getByRole("link", { name: /Restrooms/ }).click();
    await expect.poll(() => page.evaluate(() => window.location.hash)).toBe("#office-area-2");
    await sound(page, "the public list at 1440");
    await shot(page, "checklist-public-1440", false);
    // A link to one area opens the list it is on.
    await page.reload();
    await page.getByRole("heading", { name: "Office clean checklist" }).waitFor();
    // Nothing was kept, and nothing reached the server.
    await page.getByRole("status").getByText("Tick a task").waitFor();
    expect(j.bridge.calls).toEqual([]);
    const phone = await open("nobody", "/resources/cleaning-checklists", PHONE);
    await phone.getByRole("heading", { name: "Standard clean checklist" }).waitFor();
    await sound(phone, "the public list at 390");
    await phone.setViewportSize({ width: 320, height: 720 });
    await sound(phone, "the public list at 320");
    await phone.setViewportSize(PHONE.viewport);
    await shot(phone, "checklist-public-390");
    expect(j.problems).toEqual([]);
  });
});
