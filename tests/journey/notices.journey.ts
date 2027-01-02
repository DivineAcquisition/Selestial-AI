/**
 * What customers, cleaners and the office are told, in a real browser over the app's real server functions
 * (docs/notifications): Settings › Notifications, a visit cancelled and moved, a plan paused, and Live Jobs with a crew
 * that only partly knows. Every person, home and message is made up. Texts and email go to the mock provider.
 *
 *   JOURNEY_SHOTS=/abs/dir npx vitest run --config tests/journey/vitest.config.ts tests/journey/notices.journey.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { mockEmails } from "../../convex/lib/messaging/email";
import { mockOutbox } from "../../convex/lib/messaging/provider";
import { templateOf } from "../../convex/lib/workflows/custom/templates";
import type { Definition } from "../../convex/lib/workflows/custom/types";
import { addMember, dispatchJob, HOUR, JOB_START, TEST_LINK_SECRET } from "../harness";
import { chooseNotices, CLIENT_PHONE, MINUTE, textsTo } from "../noticesHarness";
import { linkFor, PHONES, setup } from "../dispatchHarness";
import { sync } from "../onboardingHarness";
import { homeSpec, publish } from "../salesHarness";
import { billing } from "../setupBilling";
import { studio } from "../workflowHarness";
import { begin, shot, sound, type Journey } from "./journey";

const DESK = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const BRAND = "Cedar Lane Cleaning";
const SETTINGS = "/app/settings/notifications";

describe("what customers, contractors and the office are told", () => {
  let j: Journey;
  let s: Awaited<ReturnType<typeof setup>>;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const flush = async () => {
    for (let i = 0; i < 4; i += 1) {
      await wait(20);
      await s.t.finishInProgressScheduledFunctions();
    }
  };

  /** A visit Lena took through her own texted link. */
  async function taken() {
    await s.autonomous();
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await flush();
    const { jobToken } = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
    await flush();
    return { jobId, jobToken: jobToken! };
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // The day before, 8 AM in Chicago.
    vi.setSystemTime(JOB_START - 26 * HOUR);
    j = await begin();
    vi.stubEnv("AGENT_PLAN_REQUIRED", "off");
    vi.stubEnv("ACTION_LINK_SECRET", TEST_LINK_SECRET);
    vi.stubEnv("MESSAGING_PROVIDER", "mock");
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    vi.stubEnv("LINK_ORIGIN", "https://link.test");
    vi.stubEnv("VISIT_NOTICES", "on");
    mockOutbox.length = 0;
    mockEmails.length = 0;
    // The dispatch harness runs its queue on fake timers; here only the date is held, so its short waits really pass.
    s = await setup(["Lena", "Rosa"]);
    j.bridge.t = s.t;
    billing.seed(s.companyId, { plan: "operate", grant: 1000, cardOnFile: true });
    await sync(s.t, s.companyId);
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
      await ctx.db.patch(s.companyId, { name: BRAND });
      await ctx.db.patch(s.place.customerId, { name: "Maya Ellison", phone: CLIENT_PHONE, email: "maya@example.com" });
    });
    for (const channel of ["sms", "email"] as const) await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: s.place.customerId }, channel, category: "operational", status: "granted", source: "web_form", evidence: "Agreed on the booking form." });
  }, 60_000);
  afterEach(async () => {
    await j.close();
    vi.useRealTimers();
  });

  /** A page on the visit's own day. The browser reads the held date; time inside it still runs. */
  async function open(path: string, { who = "owner-a", ...size }: { who?: string } & BrowserContextOptions = {}) {
    const { page } = await j.open(who, { ...DESK, ...size });
    await page.addInitScript((shift) => {
      const Real = Date;
      const now = () => Real.now() + shift;
      window.Date = new Proxy(Real, { construct: (target, args) => (args.length ? new target(...(args as [])) : new target(now())), apply: () => new Real(now()).toString(), get: (target, key) => (key === "now" ? now : Reflect.get(target, key)) });
    }, Date.now() - Math.round(performance.timeOrigin + performance.now()));
    await page.goto(path);
    return page;
  }
  /** One of the preview's views. The radio itself is drawn by its label. */
  const view = (page: Page, name: string) => drawer(page).locator("label", { hasText: new RegExp(`^${name}$`) }).click();
  const drawer = (page: Page) => page.locator('[data-slot="sheet-popup"]');

  it("Settings: each audience's notices, one opened, worded, captured, published and taken back", async () => {
    const page = await open(SETTINGS);
    await page.getByRole("tab", { name: "My notifications" }).waitFor();
    // The first page this file opens, on a machine running other browsers too.
    await page.getByRole("heading", { name: "Email me about" }).waitFor({ timeout: 20_000 });
    await page.getByRole("tab", { name: "Customers" }).click();
    await page.getByRole("heading", { name: "How customers see you" }).waitFor();
    expect(new URL(page.url()).searchParams.get("for")).toBe("customers");
    const body = () => page.locator("main").last().innerText();
    expect(await body()).toContain(BRAND);
    // Nothing runs until the Owner says so.
    expect(await page.getByRole("radio", { name: "Off" }).getAttribute("aria-checked")).toBe("true");
    await sound(page, "customers");
    await shot(page, "settings-customers-off-1440");
    await page.getByRole("radio", { name: "Preview" }).click();
    await expect.poll(body).toContain("Previewing");

    await page.getByRole("button", { name: /Day-before reminder/ }).click();
    await drawer(page).getByRole("heading", { name: "Day-before reminder" }).waitFor();
    await drawer(page).getByRole("switch").click();
    await drawer(page).getByRole("button", { name: "Save", exact: true }).click();
    await drawer(page).getByText("Saved.").waitFor().catch(() => undefined);
    await expect.poll(async () => (await s.t.run((ctx) => ctx.db.query("noticeSettings").first()))?.rules.reminder_day_before?.enabled).toBe(true);

    const words = drawer(page).getByLabel("Text message");
    await words.fill("Hi {first_name}, {company} is coming {when}. Buy now at www.example.com");
    await expect.poll(() => drawer(page).innerText()).toContain("Leave web addresses out");
    expect(await drawer(page).getByRole("button", { name: "Save as a draft" }).isDisabled()).toBe(true);
    await words.fill("Hi {first_name}, {company} is coming {when}. Anything we should know? {link}");
    await expect.poll(() => drawer(page).innerText()).toContain("Hi Maya, Cedar Lane Cleaning is coming Thursday, January 14, between 9 and 11 AM. Anything we should know? [their private link]");
    await drawer(page).getByRole("button", { name: "Save as a draft" }).click();
    await drawer(page).getByRole("button", { name: "Publish version 1" }).waitFor();
    await shot(page, "settings-drawer-text-1440", false);
    await view(page, "Email");
    const letter = drawer(page).frameLocator('iframe[title="Email preview"]');
    await letter.getByText("Powered by Selestial").first().waitFor();
    expect(await letter.getByRole("link", { name: "Manage visit" }).count()).toBeGreaterThan(0);
    await drawer(page).locator('iframe[title="Email preview"]').scrollIntoViewIfNeeded();
    await shot(page, "settings-drawer-email-1440", false);
    await view(page, "Phone");
    await letter.getByText("Powered by Selestial").first().waitFor();
    await shot(page, "settings-drawer-email-phone-1440", false);
    await view(page, "Plain text");
    await expect.poll(() => drawer(page).locator("pre").innerText()).toMatch(/Powered by Selestial/);
    await drawer(page).getByRole("button", { name: "Capture a test" }).click();
    await drawer(page).getByText("Captured, not sent").waitFor();
    expect(await drawer(page).innerText()).toContain("is the same as the preview above");
    expect(mockEmails.length + textsTo().length, "a captured test reaches nobody").toBe(0);
    await drawer(page).getByRole("button", { name: "Publish version 1" }).click();
    await drawer(page).getByText("In use: your version 1").waitFor();
    await page.keyboard.press("Escape");
    await drawer(page).waitFor({ state: "detached" });
    expect(await body()).toContain("Your words, version 1");

    for (const [tab, title] of [["Contractors", "Contractors"], ["Office", "Office"]] as const) {
      await page.getByRole("tab", { name: tab }).click();
      await page.getByRole("heading", { name: title, exact: true }).waitFor();
      await sound(page, tab);
      await shot(page, `settings-${tab.toLowerCase()}-1440`);
    }
    expect(j.problems).toEqual([]);
  });

  it("Settings on a phone, for a Manager, and for Office, who only has their own", async () => {
    await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    await addMember(s.t, s.as, s.companyId, "office-a", "office");
    await chooseNotices(s.t, s.companyId, { reminder_day_before: { enabled: true }, on_the_way: { enabled: true } });
    const phone = await open(`${SETTINGS}?for=customers`, { who: "manager-a", ...PHONE });
    await phone.getByRole("heading", { name: "How customers see you" }).waitFor();
    expect(await phone.getByRole("radio", { name: "Off" }).isDisabled()).toBe(true);
    await phone.getByRole("button", { name: "Pause them all" }).waitFor();
    await sound(phone, "customers on a phone");
    await shot(phone, "settings-customers-390");
    await phone.getByRole("button", { name: /Running late/ }).click();
    await drawer(phone).getByText("Change it in Dispatch's permissions").waitFor();
    await sound(phone, "the drawer on a phone");
    await shot(phone, "settings-drawer-390", false);

    const office = await open(`${SETTINGS}?for=customers`, { who: "office-a" });
    await office.getByRole("heading", { name: "Email me about" }).waitFor();
    expect(await office.getByRole("tab", { name: "Customers" }).count()).toBe(0);
    expect(await office.getByRole("heading", { name: "How customers see you" }).count()).toBe(0);
    expect(j.problems).toEqual([]);
  });

  it("Settings warns about a second business name beside the switch, before it is on, on a desk and a phone", async () => {
    await s.as.mutation(api.compliance.updateMessaging, { companyId: s.companyId, senderName: "Cedar Lane Holdings" });
    await s.t.run(async (ctx) => {
      const owner = (await ctx.db.query("members").first())!;
      const brand = { displayName: "Cedar Lane Holdings", companyName: "Cedar Lane Holdings LLC", phone: "+15125550100", street: "1 Main St", city: "Austin", state: "TX", postalCode: "78701", email: "owner@example.com", website: "https://example.com", vertical: "PROFESSIONAL" };
      await ctx.db.insert("textingRequests", { companyId: s.companyId, status: "active", phoneNumber: "+15125550100", brand, consentWording: "Reply STOP to opt out.", requestedBy: owner._id, requestedAt: 1 } as never);
      const row = (await ctx.db.query("noticeSettings").first())!;
      if (row) await ctx.db.patch(row._id, { state: "off" });
    });
    for (const [size, options] of [["1440", DESK], ["390", PHONE]] as const) {
      const page = await open(`${SETTINGS}?for=customers`, options);
      const note = page.getByRole("note", { name: "Your texts are registered under another name" });
      await note.waitFor();
      const [above, on] = [await note.boundingBox(), await page.getByRole("radio", { name: /^On/ }).boundingBox()];
      expect(above!.y + above!.height, "read before the switch is reached").toBeLessThan(on!.y);
      expect(await note.getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href")))).toEqual(["/app/help", "/app/settings/messaging#messaging", "/app/agents/sales/booking-forms?panel=rules"]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "fits the screen").toBe(true);
      await shot(page, `settings-two-names-${size}`, false);
    }
  });

  it("Settings says what blocks a notice, and who already does it, before it is turned on", async () => {
    const w = studio(s as never);
    await w.enable();
    await w.live("Our own reminders", (templateOf("remind_visit") as { definition: Definition }).definition);
    await chooseNotices(s.t, s.companyId, { on_the_way: { enabled: true } });
    // Texting is no longer connected.
    vi.stubEnv("MESSAGING_PROVIDER", "");
    const page = await open(`${SETTINGS}?for=customers`);
    const row = page.getByRole("button", { name: /^On the way/ });
    await expect.poll(() => row.innerText()).toContain("Can't send");
    expect(await row.innerText()).toContain("Texting isn't connected.");
    await row.scrollIntoViewIfNeeded();
    await shot(page, "settings-blocked-1440");
    await page.getByRole("button", { name: /Day-before reminder/ }).click();
    await drawer(page).getByText(/“Our own reminders” already messages clients/).first().waitFor();
    await drawer(page).getByRole("switch").click();
    const save = drawer(page).getByRole("button", { name: "Save", exact: true });
    expect(await save.isDisabled(), "not before the overlap is answered").toBe(true);
    await drawer(page).getByRole("checkbox", { name: /Leave those visits to the workflow/ }).click();
    expect(await save.isDisabled()).toBe(false);
    await shot(page, "settings-overlap-1440", false);
    expect(j.problems).toEqual([]);
  });

  it("cancelling a visit shows who is told what first, and what became of it after", async () => {
    const a = await taken();
    await flush();
    const page = await open(`/app/agents/dispatch/schedule?open=job:${a.jobId}`);
    await page.getByRole("button", { name: "Cancel the visit" }).click();
    const dialog = page.getByRole("dialog", { name: "Cancel the visit" });
    await dialog.getByText(/Lena gets one text saying not to travel/).waitFor();
    expect(await dialog.innerText()).toContain("Hi Maya, Cedar Lane Cleaning here. Your standard visit on Tuesday, March 2, at 10 AM is cancelled, so nobody will come then. Reply here with any questions.");
    await shot(page, "cancel-visit-1440", false);
    await dialog.getByRole("button", { name: "Cancel the visit" }).click();
    expect(await dialog.innerText()).toContain("Say why the visit is cancelled");
    await dialog.getByLabel(/Why is the visit cancelled/).fill("Maya is away");
    await dialog.getByRole("button", { name: "Cancel the visit" }).click();
    await dialog.getByText(/The visit is cancelled/).waitFor();
    expect(await dialog.innerText()).toContain("A message to Maya Ellison is on its way. The visit shows when it arrives.");
    await shot(page, "cancel-visit-done-1440", false);
    await flush();
    expect(textsTo()).toHaveLength(1);
    expect(j.problems).toEqual([]);
  });

  it("pausing a plan previews one message for all its visits, on a desk and a phone", async () => {
    await publish(s.as, s.companyId, homeSpec());
    const serviceId = await s.t.run(async (ctx) => (await ctx.db.query("services").first())!._id);
    await s.as.mutation(api.servicePlans.create, { companyId: s.companyId, customerId: s.place.customerId, propertyId: s.place.propertyId, serviceId, kind: "recurring", quoteInput: { bedrooms: 3, bathrooms: 2 }, cadence: "every_7_days", startsOn: "2027-03-02", startTime: "10:00", arrivalWindowMinutes: 60, start: true });
    await flush();
    for (const [size, name] of [[DESK, "1440"], [PHONE, "390"]] as const) {
      const page = await open(`/app/clients/${s.place.customerId}/services?view=plans`, size);
      await page.getByRole("button", { name: "Pause it" }).click().catch(async (error) => { await shot(page, "debug-plans", true); throw error; });
      const dialog = page.getByRole("dialog", { name: "Pause the plan" });
      await dialog.getByText("The text they would get").waitFor();
      expect(await dialog.innerText()).toMatch(/Your service is paused from Tuesday, March 2\. These visits won't happen: Mar 2, Mar 9, Mar 16/);
      await sound(page, `pausing at ${name}`);
      await shot(page, `recurring-change-preview-${name}`, false);
    }
    expect(j.problems).toEqual([]);
  });

  it("Live Jobs: a late cleaner, a crew that only partly knows, and a client told once", async () => {
    await chooseNotices(s.t, s.companyId, { running_late: { enabled: true }, reminder_day_before: { enabled: true } });
    await s.allow("dispatch.notify_running_late", "propose");
    const a = await taken();
    await s.t.run(async (ctx) => {
      const job = (await ctx.db.get(a.jobId))!;
      await ctx.db.patch(a.jobId, { arrivalWindowMinutes: 30, requiredCrew: 2 });
      // Rosa's own texts don't arrive: she never confirmed the new time.
      const id = await ctx.db.insert("assignments", { companyId: s.companyId, jobId: job._id, cleanerId: s.cleaners.Rosa, status: "accepted", scope: "Standard clean", payCents: 9000, respondBy: Date.now(), offeredAt: Date.now(), respondedAt: Date.now(), role: "support", jobStartsAt: job.startsAt });
      await ctx.db.insert("messages", { companyId: s.companyId, purpose: "reminder", channel: "sms", cleanerId: s.cleaners.Rosa, jobId: job._id, assignmentId: id as Id<"assignments">, body: "Cedar Lane Cleaning: a reminder about your job.", dedupeKey: "rosa-reminder", status: "failed", problem: "The carrier says this number cannot receive texts.", attempts: 1, queuedAt: Date.now() });
    });
    vi.setSystemTime(JOB_START - 24 * HOUR);
    await s.t.mutation(internal.notices.remind, { jobId: a.jobId });
    await flush();
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.t.mutation(api.links.reportDelayJob, { token: a.jobToken, etaMinutes: 75, reason: "Traffic" });
    await flush();
    const sent = textsTo().length;
    expect(sent).toBe(1);

    const page = await open(`/app/agents/dispatch/live-jobs?view=list&visit=${a.jobId}`);
    const panel = page.locator("[data-visit-panel]");
    await panel.getByRole("heading", { name: "What the client knows" }).waitFor();
    await expect.poll(() => panel.innerText()).toContain("Running late: the words are waiting for approval.");
    const first = await panel.innerText();
    for (const words of ["Day-before reminder, delivered", "An Owner or Manager, by 10:10 AM", "Our updated arrival estimate is 11:20 AM. Does that still work for you? Reply here if you need another time."]) expect(first, words).toContain(words);
    await panel.getByRole("heading", { name: "What the client knows" }).scrollIntoViewIfNeeded();
    await shot(page, "live-jobs-approve-1440", false);
    await panel.getByRole("button", { name: /Who was told what/ }).click();
    expect(await panel.innerText()).toContain("The carrier says this number cannot receive texts.");
    await panel.getByText("The carrier says this number cannot receive texts.").first().scrollIntoViewIfNeeded();
    await shot(page, "live-jobs-partial-crew-1440", false);

    // The same visit on a phone, open before anyone acts.
    const phone = await open(`/app/agents/dispatch/live-jobs?view=list&visit=${a.jobId}`, PHONE);
    const sheet = phone.locator("[data-visit-panel]");
    await sheet.getByRole("button", { name: "Approve and send" }).waitFor();
    await sheet.getByRole("heading", { name: "What the client knows" }).scrollIntoViewIfNeeded();
    await sound(phone, "Live Jobs on a phone");
    await shot(phone, "live-jobs-approve-390", false);

    // Pressed twice, and again on the phone: it goes once.
    const approve = panel.getByRole("button", { name: "Approve and send" });
    await approve.dblclick();
    await expect.poll(async () => { await flush(); return textsTo().length; }).toBe(sent + 1);
    await expect.poll(() => sheet.getByRole("button", { name: "Approve and send" }).count()).toBe(0);
    await expect.poll(() => panel.innerText()).toMatch(/Last confirmed\s+Running late, delivered/);
    expect(textsTo()).toHaveLength(sent + 1);
    await shot(page, "live-jobs-told-1440", false);
    expect(j.problems).toEqual([]);
  });

  it("Live Jobs: a client who can't be reached is somebody's to-do until they are told", async () => {
    await chooseNotices(s.t, s.companyId, {});
    const a = await taken();
    await s.t.run((ctx) => ctx.db.patch(s.place.customerId, { phone: undefined, email: undefined }));
    const to = { startsAt: JOB_START + 2 * HOUR, endsAt: JOB_START + 4 * HOUR };
    const plan = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId: a.jobId, ...to });
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: a.jobId, ...to, version: plan.version, client: "notify" });
    await flush();
    vi.setSystemTime(JOB_START - 2 * HOUR);
    const page = await open(`/app/agents/dispatch/live-jobs?view=list&visit=${a.jobId}`);
    const panel = page.locator("[data-visit-panel]");
    await panel.getByRole("button", { name: "Mark as told", exact: true }).waitFor();
    expect(await panel.innerText()).toContain("Whoever works Customer Care’s to-dos");
    await panel.getByRole("heading", { name: "What the client knows" }).scrollIntoViewIfNeeded();
    await shot(page, "live-jobs-blocked-1440", false);
    await panel.getByRole("button", { name: "Mark as told", exact: true }).click();
    await panel.getByLabel(/How did you tell Maya/).fill("Called, spoke to her");
    await panel.getByRole("button", { name: "They have been told" }).click();
    await expect.poll(() => panel.innerText()).toMatch(/Last confirmed\s+Visit moved, told by/);
    expect(await panel.getByRole("button", { name: "Mark as told", exact: true }).count()).toBe(0);
    expect(j.problems).toEqual([]);
  });
});
