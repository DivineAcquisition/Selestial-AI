/**
 * Screening and the hiring path as people use them: the Owner sets a role up and approves it on a computer, applicants
 * answer on a phone, and each sees what the other did. The real pages over the real functions; email goes to memory.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { mockEmails } from "../../convex/lib/messaging/email";
import { mockOutbox } from "../../convex/lib/messaging/provider";
import { newOwner } from "../onboardingHarness";
import { buildSearch, clarifyToken, FITS, hiringCompany, offerToken, screened, seed, selfServeOnboarding } from "../screeningHarness";
import { begin, shot, sound, type Journey } from "./journey";

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const ENV = { RECRUITER_SCREENING: "on", RECRUITER_AUTO_HIRING: "on", PUBLIC_FORM_SECRET: "test-only-server-secret-0123456789", ACTION_LINK_SECRET: "test-only-secret-for-action-links-0123456789", EMAIL_PROVIDER: "mock", MESSAGING_PROVIDER: "mock", TAX_ID_KEY: btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => (i * 7 + 3) % 256))) };

describe("a role screened by rules the Owner approved", () => {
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

  async function role(agreement: "kept aside" | "required" = "kept aside") {
    const owner = await newOwner(j.t, { plan: "operate", stripe: j.stripe, name: "Alpha Cleaning" });
    await j.t.run(async (ctx) => {
      for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
      // Any hour of the day, so a journey run at night still sends.
      await ctx.db.patch(owner.companyId, { recruiter: { sendDays: [] } });
    });
    const s = await hiringCompany(j.t, { owner, name: "Alpha Cleaning" });
    if (agreement === "kept aside") await selfServeOnboarding(s);
    return s;
  }
  /** Pressed and held, as a person does: a tap does nothing. */
  const hold = async (page: Page, name: string) => {
    const button = page.getByRole("button", { name });
    await button.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => !(document.querySelector('button[title="Press and hold"]') as HTMLButtonElement | null)?.disabled);
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(1300);
    await page.mouse.up();
  };
  const settled = async () => { for (let index = 0; index < 6; index += 1) { await j.t.finishInProgressScheduledFunctions(); await new Promise((resolve) => setTimeout(resolve, 60)); } };
  /** Waits for something the server does a moment later. */
  async function until<T>(read: () => Promise<T | null | undefined | false>, what: string): Promise<T> {
    for (let index = 0; index < 100; index += 1) {
      const got = await read();
      if (got) return got;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`never happened: ${what}`);
  }

  /** Fills the public application on a phone, question by question, whatever order it asks them in. */
  async function applyOnPhone(page: Page, person: { name: string; email: string; hours: Record<string, [string, string]>; jobs?: string }) {
    await page.goto("/apply/alpha/turnover-cleaner");
    await page.getByTestId("start-name").fill(person.name);
    await page.getByTestId("start-email").fill(person.email);
    await page.getByTestId("start").click();
    await page.waitForURL(/\/c\/apply\//, { timeout: 20_000 });
    for (let step = 0; step < 40; step += 1) {
      await page.locator("[data-testid=next],[data-testid=submit]").first().waitFor({ timeout: 15_000 });
      if (await page.getByTestId("submit").count()) break;
      await fillStep(page, person);
      const words = (await page.getByTestId("step").textContent().catch(() => null)) ?? String(step);
      await page.getByTestId("next").click();
      await page.waitForFunction((was) => document.querySelector("[data-testid=submit]") !== null || document.querySelector("[data-testid=step]")?.textContent !== was, words, { timeout: 15_000 });
    }
    return page.url();
  }
  async function fillStep(page: Page, person: { name: string; email: string; hours: Record<string, [string, string]>; jobs?: string }) {
    const put = async (key: string, value: string) => { const input = page.getByTestId(`field-${key}`); if (await input.count()) await input.first().fill(value); };
    await put("fullName", person.name);
    await put("email", person.email);
    await put("phone", "5125550199");
    await put("city", "Austin");
    await put("experienceYears", "3");
    await put("hoursPerWeek", "20");
    if (person.jobs) await put("jobsPerWeek", person.jobs);
    for (const day of Object.keys(person.hours)) {
      const chip = page.getByTestId(`field-availableDays-${day}`);
      if (await chip.count()) await chip.first().click();
      const box = page.getByTestId(`field-availableHours-${day}`);
      if (!(await box.count())) continue;
      await box.first().click();
      await page.getByTestId(`field-availableHours-${day}-from`).fill(person.hours[day][0]);
      await page.getByTestId(`field-availableHours-${day}-to`).fill(person.hours[day][1]);
    }
    for (const [key, option] of [["serviceAreas", "EAST"], ["f.turnover_tasks", "Short-term rental or hotel turnovers"], ["f.same_day", "yes"], ["f.turnover_training", "yes"]] as const) {
      const choice = page.getByTestId(`field-${key}-${option}`);
      if (await choice.count()) await choice.first().click();
    }
  }

  it("set up on a computer, applied to on a phone, asked about what's missing, found, called and held", async () => {
    const s = await role();
    const { page } = await j.open("owner-a");
    await page.goto("/app/agents/recruiter/playbook#roles");
    await page.getByRole("link", { name: "Open Turnover Cleaner" }).click();
    await page.getByTestId("role-page").getByRole("link", { name: /Say what it requires/ }).click();
    // The company's switch, then the role's own rules.
    await page.getByRole("switch").first().click();
    await page.getByRole("radio", { name: /Short-term rental turnovers/ }).click();
    for (const day of ["Saturday", "Sunday"]) await page.getByRole("checkbox", { name: day }).click();
    await page.getByText("Both days", { exact: true }).click();
    await page.getByLabel("Starts", { exact: true }).fill("10:00");
    await page.getByLabel("Ends", { exact: true }).fill("15:00");
    await sound(page, "starting a role's screening");
    await shot(page, "s1-start");
    await page.getByRole("button", { name: "Make the draft" }).click();
    await page.getByTestId("rule-shift").waitFor();
    expect(await page.getByTestId("rule-shift").innerText()).toMatch(/Works\s+Saturday and Sunday\s*,\s*10 AM to 3 PM/);
    expect(await page.getByText("100 of 100 points").count()).toBe(1);
    // An unsaved change can't be approved, and points that don't add up are said beside the points.
    await page.getByRole("button", { name: "Edit: Trained to work from a turnover checklist" }).click();
    await page.getByRole("dialog").getByRole("textbox", { name: "Points" }).fill("5");
    await sound(page, "one rule, open at the side");
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    await page.getByText("95 of 100 points").waitFor();
    expect(await page.getByRole("button", { name: "Hold to approve" }).count()).toBe(0);
    await page.getByRole("button", { name: "Undo my changes" }).click();
    await page.getByText("100 of 100 points").waitFor();
    await page.getByRole("button", { name: "Try it on someone" }).click();
    await page.getByTestId("example-unmet").getByText("Requirement mismatch").waitFor();
    await page.keyboard.press("Escape");
    await sound(page, "a role's draft screening");
    await shot(page, "s2-draft");
    // A tap approves nothing. Held, it does.
    await page.getByRole("button", { name: "Hold to approve" }).click();
    await page.waitForTimeout(400);
    expect(await page.getByText("In use, version 1").count()).toBe(0);
    await hold(page, "Hold to approve");
    await page.getByText("In use, version 1").waitFor();

    // On a phone: what the role requires is said first, and every answer is typed by the applicant.
    const phone = await j.open("visitor", PHONE);
    await applyOnPhone(phone.page, { name: "Dana Reyes", email: "dana@example.test", hours: { Saturday: ["09:00", "16:00"], Sunday: ["09:00", "16:00"] } });
    await sound(phone.page, "the application's last step on a phone");
    // Every answer is inside its card: a long one goes under its question instead of off the side of the phone.
    const cut = await phone.page.locator('[data-testid^="review-"]').evaluateAll((rows) => rows.filter((row) => row.getBoundingClientRect().right > row.closest("section, [class*=rounded-2xl]")!.getBoundingClientRect().right - 8).map((row) => row.getAttribute("data-testid")));
    expect(cut).toEqual([]);
    expect(await phone.page.getByTestId("review-phone").innerText()).toMatch(/^\(\d{3}\) \d{3}-\d{4}$/);
    await shot(phone.page, "s3-apply-review-390");
    await phone.page.getByTestId("attest").click();
    await phone.page.getByTestId("submit").click();
    await phone.page.getByTestId("state-submitted").waitFor({ timeout: 15_000 });
    await settled();

    // Someone who can't work Sundays, sent in through the same functions.
    await s.apply("sat@example.test", { availableHours: ["Saturday 09:00-16:00"] }, { name: "Sam Only-Saturday" });
    await settled();
    await page.goto("/app/agents/recruiter/applicants");
    const rows = page.getByTestId("found-row");
    await rows.filter({ hasText: "Dana Reyes" }).waitFor({ timeout: 20_000 });
    expect(await rows.filter({ hasText: "Dana Reyes" }).innerText()).toMatch(/80% to 100%/);
    expect(await rows.filter({ hasText: "Sam Only-Saturday" }).innerText()).toMatch(/Not met/);
    await shot(page, "s4-list");
    // Both days, 10 to 3, at least three jobs: Dana never said how many jobs, so she is neither in nor out.
    await page.getByRole("button", { name: /^Filters/ }).click();
    const filters = page.getByTestId("applicant-filters");
    await filters.waitFor();
    for (const day of ["Sat", "Sun"]) await page.getByRole("checkbox", { name: day }).click();
    await page.getByLabel("From", { exact: true }).fill("10:00");
    await page.getByLabel("To", { exact: true }).fill("15:00");
    await sound(page, "the filters");
    await filters.getByRole("textbox", { name: "Jobs a week, at least" }).fill("3");
    await page.getByRole("button", { name: "Show 0", exact: true }).click();
    await filters.waitFor({ state: "detached" });
    await page.getByTestId("unresolved-count").waitFor();
    await page.getByTestId("match-count").filter({ hasText: /^0 of 2 applicants/ }).waitFor();
    expect(page.url()).toContain("days=Saturday%2CSunday");
    await sound(page, "a filtered list");
    await shot(page, "s5-filtered");
    // The same address is the same list.
    await page.reload();
    await page.getByTestId("unresolved-count").click();
    await page.getByRole("dialog").getByRole("button", { name: /Dana Reyes/ }).click();
    // She opens beside the list, which keeps its filters, with what she needs next. Her own page is one press further.
    const beside = page.getByTestId("record-panel");
    await beside.getByTestId("your-turn").getByRole("button", { name: "Ask Dana" }).waitFor();
    expect(page.url()).toContain("days=Saturday%2CSunday");
    await sound(page, "an applicant beside the list");
    await shot(page, "s5-beside", false);
    await beside.getByRole("link", { name: "Open the full application" }).click();

    await page.getByTestId("role-match").getByText("80 to 100%").waitFor();
    await page.getByTestId("must-have").getByText("3 of 3").waitFor();
    await page.getByTestId("your-turn").getByRole("button", { name: "Ask Dana" }).click();
    await until(async () => mockEmails.some((row) => row.to === "dana@example.test" && row.text.includes("/c/clarify/")), "the question");
    await phone.page.goto(`/c/clarify/${clarifyToken("dana@example.test")}`);
    await phone.page.getByTestId("field-jobsPerWeek").fill("4");
    await sound(phone.page, "a follow-up question on a phone");
    await shot(phone.page, "s6-clarify-390");
    await phone.page.getByTestId("send-answers").click();
    await phone.page.getByTestId("state-answered").waitFor();
    // The Owner's open page changes by itself.
    await page.getByTestId("role-match").getByText("100%", { exact: true }).waitFor({ timeout: 15_000 });
    await sound(page, "one applicant");
    await shot(page, "s7-record");

    // The call: everything is answered, so only the situations are left. Notes save themselves.
    await page.getByRole("button", { name: "Call with a guide" }).click();
    await page.getByTestId("open-call").click();
    await page.getByTestId("scenario-damage").getByRole("textbox").fill("I'd stop, sweep it up and call the office straight away.");
    await page.getByTestId("scenario-damage").getByText("Stops and makes the area safe").click();
    await page.getByTestId("scenario-damage").getByText("Covers it", { exact: true }).click();
    await until(async () => (await j.t.run((ctx) => ctx.db.query("phoneScreens").first()))?.scenarios.some((row) => row.reading === "covers_it" && row.actions.length === 1), "the notes to save");
    // Closed half way and opened again: the notes are there.
    await page.reload();
    await page.getByRole("button", { name: "Call with a guide" }).click();
    expect(await page.getByTestId("scenario-damage").getByRole("textbox").inputValue()).toContain("sweep it up");
    await page.getByRole("radio", { name: "Hold until a day" }).click();
    await page.getByTestId("hold-reason").fill("Lease starts in May");
    await page.getByLabel("What's missing").fill("Start date");
    await shot(page, "s8-call", false);
    await page.getByTestId("finish-call").click();
    await page.getByTestId("your-turn").getByText("On hold", { exact: true }).waitFor();
    expect(await page.getByTestId("your-turn").innerText()).toMatch(/Lease starts in May[\s\S]*Waiting for: Start date/);
    await sound(page, "an applicant on hold");
    expect(j.problems).toEqual([]);
  });

  it("skips the interview only after both permissions, then an applicant goes from a phone to active with no click at the company", async () => {
    const s = await role("required");
    await screened(s);
    const { page } = await j.open("owner-a");
    await page.goto(`/app/agents/recruiter/playbook?role=${s.needId}#roles`);
    await page.getByRole("link", { name: /Sign its agreement ahead/ }).click();
    // The agreement every new worker signs: read once, signed ahead once.
    const card = page.getByTestId("role-agreement");
    await card.getByRole("button", { name: "Read and sign ahead" }).click();
    await card.getByLabel("How often is pay issued?").fill("Weekly");
    await card.getByLabel("What equipment or uniforms are issued?").fill("Checklist binder");
    await card.getByLabel("Within how many days must equipment be returned?").fill("7");
    for (const [label, answer] of [["Which state's law should govern, usually where the work is done?", "TX"], ["Does the worker choose which jobs to accept and when?", "Yes"], ["Does the worker use their own tools and supplies?", "No"]] as const) {
      await card.getByRole("combobox", { name: label }).click();
      await page.getByRole("option", { name: answer, exact: true }).click();
      // A list fades as it closes, and the next question offers the same answers: without this, "No" can be found in the old one.
      await page.getByRole("listbox").waitFor({ state: "hidden" });
    }
    await card.getByText("governed by the law of TX").waitFor();
    const signing = page.getByTestId("sign-ahead");
    await card.getByLabel("Type your full name").fill("Olive Owner");
    expect(await signing.isDisabled()).toBe(true);
    await page.getByTestId("agree-ahead").click();
    await sound(page, "signing an agreement ahead");
    await shot(page, "a1-sign-ahead");
    await signing.click();
    await card.getByText(/adds owner-a.s signature for the company/).waitFor();
    await page.goto(`/app/agents/recruiter/playbook?role=${s.needId}&section=path#roles`);
    await page.getByRole("switch").first().click();
    await page.getByTestId("way-skip_interview_auto").click();
    await page.getByRole("button", { name: /^What you expect/ }).click();
    await page.getByRole("dialog").getByRole("textbox").fill("Saturday and Sunday turnovers, 10am to 3pm.");
    await page.keyboard.press("Escape");
    await page.getByText("What you’re approving, in full").waitFor();
    await page.getByText("On: signed ahead by owner-a").waitFor();
    const approve = page.getByRole("button", { name: "Hold to approve" });
    const [offers, activate] = [page.getByRole("switch", { name: "Send the offer for me" }), page.getByRole("switch", { name: "Make them active for me" })];
    // Neither is ever on by itself, and one without the other approves nothing.
    expect(await offers.getAttribute("aria-checked")).toBe("false");
    expect(await activate.getAttribute("aria-checked")).toBe("false");
    expect(await approve.isDisabled()).toBe(true);
    await offers.click();
    expect(await approve.isDisabled()).toBe(true);
    await activate.click();
    await sound(page, "approving a hiring path");
    await shot(page, "p1-approve");
    // Changing the terms after turning them on turns both off again.
    await page.getByRole("button", { name: /^When they start/ }).click();
    await page.getByRole("dialog").getByRole("textbox").fill("After onboarding is complete, in May.");
    await page.keyboard.press("Escape");
    expect(await approve.isDisabled()).toBe(true);
    await page.getByText("After onboarding is complete, in May.", { exact: true }).waitFor();
    await offers.click();
    await activate.click();
    await approve.click();
    await page.waitForTimeout(400);
    expect(await page.getByTestId("path-standing").count()).toBe(0);
    await hold(page, "Hold to approve");
    await page.getByTestId("path-standing").waitFor();
    await shot(page, "p2-on");

    const phone = await j.open("visitor", PHONE);
    await applyOnPhone(phone.page, { name: "Dana Reyes", email: "dana@example.test", hours: { Saturday: ["09:00", "16:00"], Sunday: ["09:00", "16:00"] }, jobs: "2" });
    expect(await phone.page.getByTestId("reading-notice").innerText()).toContain("may be sent to you automatically");
    await phone.page.getByTestId("attest").click();
    await phone.page.getByTestId("submit").click();
    await phone.page.getByTestId("state-submitted").waitFor({ timeout: 15_000 });
    await until(async () => mockEmails.some((row) => row.to === "dana@example.test" && row.text.includes("/c/hiring-offer/")), "the offer");
    await phone.page.goto(`/c/hiring-offer/${offerToken("dana@example.test")}`);
    await phone.page.getByText("After onboarding is complete, in May.").waitFor();
    await sound(phone.page, "the offer on a phone");
    await shot(phone.page, "p3-offer-390");
    await phone.page.getByRole("button", { name: /^Accept/ }).click();
    await phone.page.getByTestId("confirm-accept").click();
    const href = await phone.page.getByTestId("continue-onboarding").getAttribute("href");
    const token = href!.split("/c/portal/")[1];
    await page.getByRole("link", { name: /Onboarding 1/ }).waitFor({ timeout: 15_000 });

    // Their agreement is waiting on their page. They read it and sign it themselves; the Owner's signature follows theirs.
    await phone.page.goto(`/c/portal/${token}`);
    await phone.page.getByText("signed ahead. Their signature is added after yours").waitFor({ timeout: 15_000 });
    expect((await j.t.run((ctx) => ctx.db.query("agreementSigningLinks").collect())).some((row) => row.signature)).toBe(false);
    await phone.page.getByTestId("sign-name").fill("Dana Reyes");
    await phone.page.getByRole("checkbox", { name: /I have read this agreement/ }).click();
    await sound(phone.page, "signing on a phone");
    await shot(phone.page, "a2-worker-signs-390");
    await phone.page.getByTestId("sign").click();
    await until(async () => (await j.t.run((ctx) => ctx.db.query("agreements").first()))?.workflow === "signed", "both signatures");

    // Their onboarding steps, through the functions their page calls (tests of the page itself: cleanerOnboardingGuided).
    await j.t.mutation(api.cleanerOnboarding.sendPhoneCode, { token, phone: "(512) 555-0177" });
    const code = await until(async () => /(\d{6})/.exec(mockOutbox.filter((row) => row.to === "+15125550177").at(-1)?.body ?? "")?.[1], "the code");
    await j.t.mutation(api.cleanerOnboarding.verifyPhone, { token, code });
    await j.t.mutation(api.portal.setAvailability, { token, windows: [{ weekday: 6, startMinute: 540, endMinute: 960 }, { weekday: 0, startMinute: 540, endMinute: 960 }] });
    const portal = (await j.t.query(api.cleanerOnboarding.view, { token, asOf: Date.now() }))!;
    for (const guide of portal.guides) await j.t.mutation(api.cleanerOnboarding.acknowledgeGuide, { token, key: guide.key, hash: guide.hash!, agreed: true });
    await until(async () => (await j.t.run((ctx) => ctx.db.query("cleaners").first()))?.status === "ready", "activation");
    await page.getByRole("link", { name: /Active 1/ }).click();
    await page.getByTestId("found-row").filter({ hasText: "Dana Reyes" }).waitFor({ timeout: 15_000 });
    await shot(page, "p4-activated");
    // Turned off from the role: the next person who fits everything waits for the Owner.
    await page.goto(`/app/agents/recruiter/playbook?role=${s.needId}&section=path#roles`);
    await page.getByTestId("pause-path").click();
    await page.getByText("Paused by owner-a").waitFor();
    const next = await s.apply("next@example.test", {}, { name: "Nia Cole" });
    await until(async () => (await j.t.run((ctx) => ctx.db.query("hiringRoutes").withIndex("by_application", (q) => q.eq("applicationId", next.applicationId as Id<"applications">)).first()))?.state === "exception", "the next one to wait");
    expect(mockEmails.filter((row) => row.to === "next@example.test" && row.text.includes("/c/hiring-offer/"))).toEqual([]);
    await page.goto(`/app/agents/recruiter/applicants?open=${next.applicationId}`);
    await page.getByTestId("route-card").getByText("The role's hiring path is paused.").waitFor();
    expect(j.problems).toEqual([]);
  });

  it("holds up at hundreds of applicants, on a phone, with a list kept, shared, linked to and acted on", async () => {
    const s = await role();
    await screened(s);
    await seed(s, 260, (index) => ({ answers: { ...FITS, email: `p${index}@seed.test`, jobsPerWeek: 1 + (index % 5), ...(index % 2 ? { availableHours: ["Saturday 09:00-16:00"] } : {}) }, name: `Person ${String(index).padStart(3, "0")}` }));
    await j.t.run(async (ctx) => { for (const row of await ctx.db.query("applicationSearchState").collect()) await ctx.db.delete(row._id); });
    const { page } = await j.open("owner-a", PHONE);
    await page.goto("/app/agents/recruiter/applicants");
    // The first visit prepares the list by itself.
    await until(async () => (await j.t.run((ctx) => ctx.db.query("applicationSearchState").first()))?.status === "ready", "the list to be prepared");
    await page.getByTestId("match-count").filter({ hasText: /^260 applicants/ }).waitFor({ timeout: 30_000 });
    await sound(page, "the list on a phone");
    await shot(page, "l1-list-390", false);
    for (let index = 0; index < 2; index += 1) await page.getByTestId("show-more").click();
    await page.getByTestId("found-row").nth(60).waitFor();
    await page.getByRole("button", { name: "More for applicants" }).click();
    await page.getByRole("menuitem", { name: "Choose several" }).click();
    const names = await page.getByRole("checkbox", { name: /^Choose Person/ }).evaluateAll((boxes) => boxes.map((box) => box.getAttribute("aria-label")));
    expect(names.length).toBeGreaterThan(60);
    expect(new Set(names).size).toBe(names.length);
    // The oldest of all, past every old cut-off, is one search away.
    await page.getByLabel("Search applicants by name or role").fill("person 000");
    await page.getByTestId("match-count").filter({ hasText: /^1 of 260 applicants/ }).waitFor();
    expect(page.url()).not.toContain("person");
    await page.getByLabel("Search applicants by name or role").fill("");
    await page.goto(`/app/agents/recruiter/applicants?role=${s.needId}&days=Saturday%2CSunday&daymatch=all&hours=600-900&jobs=3&min=80&sort=score&nonsense=1`);
    const wanted = Array.from({ length: 260 }, (_, index) => index).filter((index) => index % 2 === 0 && 1 + (index % 5) >= 3).length;
    await page.getByTestId("match-count").filter({ hasText: `${wanted} of 260 applicants` }).waitFor();
    await page.getByRole("button", { name: "Save this view" }).click();
    await page.getByLabel("Name this list").fill("Weekend, 3 a week");
    await page.getByText("Share with the team").click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByTestId("record-views").getByRole("button", { name: /Weekend, 3 a week/ }).waitFor();
    await sound(page, "a kept list on a phone");
    await page.getByRole("button", { name: "More for applicants" }).click();
    await page.getByRole("menuitem", { name: "Choose several" }).click();
    await page.getByRole("checkbox", { name: /^Choose Person/ }).nth(0).click();
    await page.getByRole("checkbox", { name: /^Choose Person/ }).nth(1).click();
    await page.getByTestId("bulk-bar").getByRole("button", { name: "Put on hold" }).click();
    await page.getByLabel(/^Reason/).fill("Second round next week");
    // One of them changes while the Owner is deciding.
    const picked = await j.t.run(async (ctx) => (await ctx.db.query("applicationSearch").withIndex("by_company_need_score", (q) => q.eq("companyId", s.companyId).eq("needId", s.needId).eq("rubricVersion", 1)).order("desc").take(400)).filter((row) => row.score >= 80 && row.days.includes("Sunday") && (row.jobsPerWeek ?? 0) >= 3).slice(0, 1)[0].applicationId);
    await shot(page, "l2-bulk-390", false);
    await s.as.mutation(api.applications.takeOver, { companyId: s.companyId, applicationId: picked });
    await page.getByRole("dialog").getByText(/changed after you looked/).waitFor();
    await page.getByTestId("bulk-confirm").click();
    await page.getByText(/done for 1\. 1 left out/).waitFor();
    // The board shows the same people and the full counts.
    await page.goto("/app/agents/recruiter/applicants?layout=board");
    await page.getByTestId("column-screen").getByText("260").waitFor({ timeout: 20_000 });
    await sound(page, "the board on a phone");
    await buildSearch(s);
    await j.t.mutation(internal.applicantSearch.sweep, {});
    expect(j.problems).toEqual([]);
  });
});
