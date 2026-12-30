/**
 * One company's notices from the customer's first click to the day after, in real browsers on a real Convex backend:
 * customers booking on the website at the same time, the Owner and a Manager in the office, a cleaner on a phone. Every text
 * and email is read from the providers' side (./providers.ts), and links are opened from the messages that carried them.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";

import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { details, enterZip, forward, pressable, service, size } from "../../booking/journey";
import { cleanSpec, publishForm, saveCoverage, saveRules } from "../../bookingHarness";
import { dispatchCleaner } from "../../harness";
import { PAY_LATER } from "../../payLater";
import { publish } from "../../salesHarness";
import { DESK, front, PHONE, type Front } from "./front";
import { HOUR, live, MINUTE, sleep, type Live } from "./world";

const BRAND = "Cedar Lane Cleaning";
const LEGAL = "Cedar Lane Holdings LLC";
const SETTINGS = "/app/settings/notifications?for=customers";
/** Its own people and its own address each time, so that a backend left running can be used again. */
const RUN = Date.now().toString(36);
const OWNER = `nstress-${RUN}-owner`;
const MANAGER = `nstress-${RUN}-manager`;
const CREW = ["Lena", "Rosa", "Mia", "Noor", "Ivy", "June", "Kit"].map((name, i) => ({ name, phone: `+1555201${5000 + i}` }));
/** Who books, all at once, on what. Three tick "Text messages (optional)"; two leave it, and are never texted. */
const PEOPLE = [
  { first: "Dana", last: "Whitfield", phone: "+16175550141", size: PHONE, texts: true },
  { first: "Eli", last: "Stone", phone: "+16175550142", size: DESK, texts: false },
  { first: "Rue", last: "Tate", phone: "+16175550143", size: PHONE, texts: true },
  { first: "Sam", last: "Ortiz", phone: "+16175550144", size: DESK, texts: false },
  { first: "Vera", last: "Quill", phone: "+16175550145", size: PHONE, texts: true },
] as const;
const emailOf = (who: { first: string }) => `${who.first.toLowerCase()}@front.test`;

let w: Live;
let f: Front;
let c: Awaited<ReturnType<Live["company"]>>;
let manager: typeof c.as;
let form = "";
const visit = new Map<string, { job: Doc<"jobs">; customer: Doc<"customers"> }>();
/** What one person was handed, by either way, since a moment. */
const got = (who: { first: string; phone: string }, since = 0) => [...w.out.to(who.phone, since), ...w.out.to(emailOf(who), since)];
const words = (rows: { subject: string; body: string }[]) => rows.map((row) => `${row.subject ? `${row.subject}: ` : ""}${row.body}`).join("\n---\n");
const jobOf = async (who: { first: string }) => (await w.rows(c.companyId, "jobs")).find((job) => job._id === visit.get(who.first)!.job._id)!;
/** Until it holds, as a person waits for a page. */
async function eventually<R>(look: () => Promise<R | null | undefined | false>, what: string, ms = 30_000): Promise<R> {
  const until = Date.now() + ms;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (Date.now() > until) throw new Error(`Never happened: ${what}`);
    await sleep(200);
  }
}

beforeAll(async () => {
  w = await live();
  await w.allow([...PEOPLE.flatMap((who) => [who.phone, emailOf(who)]), ...CREW.map((one) => one.phone)]);
  f = await front(w);
  c = await w.company(OWNER, LEGAL, { timezone: "America/New_York" });
  manager = await w.member(c.as, c.companyId, MANAGER, "manager");
  const { as, companyId } = c;
  await publish(as, companyId, cleanSpec());
  for (const one of CREW) {
    const cleanerId = await dispatchCleaner(as, companyId, one.name, { areas: ["02108", "02109"] });
    await as.mutation(api.cleaners.update, { companyId, cleanerId, phone: one.phone });
    await as.mutation(api.availability.setWeek, { companyId, cleanerId, windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 7 * 60, endMinute: 20 * 60 })) });
  }
  await saveRules({ as, companyId }, {
    handle: `cedar-${RUN}`,
    profile: { displayName: BRAND, phone: "(617) 555-0100", email: "hello@cedar-lane.example", brandColor: "#1f5fbf", accentColor: "#1f5fbf" },
    scheduling: { mode: "capacity", noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 },
    paymentPolicies: [PAY_LATER],
  });
  await saveCoverage({ as, companyId }, { serviceAreas: ["02108", "02109"] });
  const experienceId = await as.mutation(api.bookingExperiences.create, { companyId, kind: "residential", name: "Home cleaning" });
  await w.inside("mutation", "textingWords", { companyId, name: BRAND });
  await w.inside("mutation", "payAfter", { companyId, experienceId, policyId: PAY_LATER.id });
  await publishForm({ as, companyId, experienceId });
  form = `/b/cedar-${RUN}/${(await as.query(api.bookingExperiences.get, { companyId, experienceId })).experience.slug}`;
  for (const action of ["dispatch.request_acceptance", "dispatch.send_replacement_offer", "dispatch.run_backup_coverage"]) await as.mutation(api.permissions.set, { companyId, action, level: "execute" });
  await as.mutation(api.permissions.set, { companyId, action: "dispatch.notify_running_late", level: "propose" });
  await w.settled();
});
afterEach(async ({ task }) => {
  if (task.result?.state === "fail") console.log(`What the pages said when "${task.name}" failed:\n${await f.said()}\n\nProblems: ${JSON.stringify(f.problems.slice(0, 10))}`);
  for (const context of f.browser.contexts()) await context.close();
  expect(f.problems.splice(0)).toEqual([]);
});
afterAll(async () => {
  await f?.close();
  await w?.close();
});

const drawer = (page: Page) => page.locator('[data-slot="sheet-popup"]');
async function turnOn(page: Page, name: RegExp, rule: string) {
  await page.getByRole("button", { name }).click();
  const use = drawer(page).getByRole("switch").first();
  // Some are on as soon as automatic notices are; the others are the Owner's to choose.
  if ((await use.getAttribute("aria-checked")) !== "true") {
    await use.click();
    await drawer(page).getByRole("button", { name: "Save", exact: true }).click();
    await eventually(async () => (await w.rows(c.companyId, "noticeSettings"))[0]?.rules[rule]?.enabled, `${rule} is saved`);
  }
  await page.keyboard.press("Escape");
  await drawer(page).waitFor({ state: "detached" });
}

describe("one company's notices, front to end", () => {
  it("the Owner turns them on in Settings, and a Manager sees it", async () => {
    const page = await f.page({ who: OWNER, ...DESK });
    await page.goto(SETTINGS);
    await page.getByRole("heading", { name: "How customers see you" }).waitFor();
    expect(await page.getByRole("radio", { name: "Off" }).getAttribute("aria-checked")).toBe("true");
    for (const [name, rule] of [[/^Day-before reminder/, "reminder_day_before"], [/^On the way/, "on_the_way"], [/^Running late/, "running_late"], [/^Visit finished/, "visit_summary"]] as const) await turnOn(page, name, rule);
    await page.getByRole("radio", { name: "On", exact: true }).click();
    const sure = page.getByRole("dialog").getByRole("button", { name: /^Turn (them )?on/ });
    if (await sure.waitFor({ timeout: 3000 }).then(() => true, () => false)) await sure.click();
    await eventually(async () => (await page.getByRole("radio", { name: "On", exact: true }).getAttribute("aria-checked")) === "true", "the switch is on");
    await f.shot(page, "live-settings-on");
    const other = await f.page({ who: MANAGER, ...PHONE });
    await other.goto(SETTINGS);
    await other.getByRole("button", { name: "Pause them all" }).waitFor();
    expect(await other.getByRole("radio", { name: "Off" }).isDisabled(), "only an Owner switches them").toBe(true);
    const row = (await w.rows(c.companyId, "noticeSettings"))[0]!;
    expect(row.state).toBe("on");
    const shown = await page.locator("main").last().innerText();
    for (const name of ["Day-before reminder", "On the way", "Running late", "Visit finished"]) expect(shown.slice(shown.indexOf(name), shown.indexOf(name) + 60), name).not.toMatch(/\bOff\b/);
  });

  it("five customers book at the same moment, and each is told once, in the company's own name", async () => {
    const since = w.now();
    await Promise.all(PEOPLE.map(async (who) => {
      const page = await f.page(who.size);
      await page.goto(form);
      await enterZip(page, "02108");
      await page.getByLabel("First name").fill(who.first);
      await page.getByLabel("Last name").fill(who.last);
      await page.getByLabel("Email").fill(emailOf(who));
      await page.getByLabel("Phone number").fill(who.phone);
      if (who.texts) await page.getByText("Text messages (optional)").click();
      await page.getByRole("button", { name: "See my price" }).click();
      await size(page);
      await service(page);
      // The third day with room, so that a day-before reminder is still to come.
      const day = page.getByRole("button", { name: /^(January|February|March|April|May|June|July|August|September|October|November|December) \d+$/ }).and(page.locator("button:enabled"));
      await day.nth(2).click();
      await page.getByRole("button", { name: /^(Arrives|Starts)/ }).and(page.locator("button:enabled")).nth(3).click();
      await page.locator('button[aria-pressed="true"][aria-label^="Arrives"]').waitFor();
      await forward(page);
      await details(page);
      await page.getByRole("button", { name: /^(Continue|Save|Review)/ }).first().click();
      // Pressed twice, as people do.
      await (await pressable(page, /^(Book|Confirm|Finish)/)).dblclick();
      await page.getByText("Booking confirmed").waitFor();
      if (who.first === "Dana" || who.first === "Eli") await f.shot(page, `live-booked-${who.first === "Dana" ? "phone" : "desk"}`);
    }));
    await w.settled();
    const [jobs, customers] = [await w.rows(c.companyId, "jobs"), await w.rows(c.companyId, "customers")];
    expect(jobs).toHaveLength(PEOPLE.length);
    for (const who of PEOPLE) {
      const customer = customers.find((row) => row.email === emailOf(who))!;
      visit.set(who.first, { customer, job: jobs.find((row) => row.customerId === customer._id)! });
      const told = got(who, since);
      const emails = told.filter((row) => row.channel === "email");
      expect(emails.map((row) => row.subject), `${who.first}'s emails`).toHaveLength(1);
      expect(told.filter((row) => row.channel === "sms").length, `${who.first}'s texts: ${words(told)}`).toBeLessThanOrEqual(1);
      for (const row of told) {
        expect(`${row.subject} ${row.body}`).toContain(BRAND);
        expect(`${row.from} ${row.subject} ${row.body} ${row.html}`).not.toContain(LEGAL);
        if (row.channel === "sms") expect(row.body).not.toMatch(/Powered by/i);
      }
      expect(emails[0]!.html.match(/Powered by/g), "the badge, once").toHaveLength(1);
      expect(emails[0]!.from).toContain(BRAND);
      expect(words(told)).not.toMatch(/4471|undefined|\{[a-z_]+\}/);
    }
  });

  it("a cleaner is offered the visit by text, takes it on a phone, and opens the job", async () => {
    // Dispatch offers each visit by itself. Lena, or whoever was asked about Dana's, answers from the text.
    for (const who of PEOPLE) {
      const { job } = visit.get(who.first)!;
      const offer = await eventually(async () => (await w.rows(c.companyId, "assignments")).find((row) => row.jobId === job._id && (row.status === "offered" || row.status === "accepted")), `an offer for ${who.first}'s visit`, 60_000);
      const cleaner = (await w.rows(c.companyId, "cleaners")).find((row) => row._id === offer.cleanerId)!;
      const text = await eventually(async () => w.out.to(cleaner.phone!).filter((row) => /\/c\/offer\//.test(row.body)).at(-1), `the offer's text to ${cleaner.name}`);
      const page = await f.page(PHONE);
      await page.goto(f.path(text.body, /^\/c\/offer\//));
      await page.getByTestId("accept").click();
      await page.getByTestId("state-accepted").waitFor();
      if (who.first === "Dana") {
        expect(await page.locator("main").innerText()).not.toContain("Beacon");
        await f.shot(page, "live-offer-accepted");
        await page.getByTestId("open-job").click();
        await page.getByTestId("to-delay").waitFor();
      }
      await page.context().close();
      await w.settled();
    }
  });

  it("the office moves one visit and cancels another on screen; both customers' pages and phones say so, once", async () => {
    const since = w.now();
    const [dana, eli] = [PEOPLE[0], PEOPLE[1]];
    const page = await f.page({ who: OWNER, ...DESK });
    const before = (await jobOf(dana)).startsAt;
    await page.goto(`/app/agents/dispatch/schedule?open=job:${visit.get("Dana")!.job._id}`);
    await page.getByRole("button", { name: "Move the visit" }).click();
    const move = page.getByRole("dialog", { name: "Move the visit" });
    const at = (ms: number) => new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
    const long = (await jobOf(dana)).endsAt - before;
    await move.getByLabel("Starts").fill(at(before + HOUR));
    await move.getByLabel("Ends").fill(at(before + HOUR + long));
    await move.getByText("Tell the client").waitFor();
    await f.shot(page, "live-move-preview");
    await move.getByRole("button", { name: "Move the visit" }).dblclick();
    await move.getByText(/on its way|is waiting/).waitFor();
    await w.settled();
    expect((await jobOf(dana)).startsAt).toBe(before + HOUR);
    const moved = got(dana, since);
    expect(moved.length, words(moved)).toBe(1);
    expect(words(moved)).toContain(BRAND);

    // The cleaner is asked about the new time, and says yes from the text.
    const asked = await eventually(async () => CREW.map((one) => w.out.to(one.phone, since).filter((row) => /\/c\/offer\//.test(row.body)).at(-1)).find(Boolean), "the cleaner is asked about the new time");
    const again = await f.page(PHONE);
    await again.goto(f.path(asked.body, /^\/c\/offer\//));
    await again.getByTestId("accept").click();
    await again.getByTestId("state-accepted").waitFor();
    await w.settled();
    const holder = (await w.rows(c.companyId, "assignments")).filter((row) => row.jobId === visit.get("Dana")!.job._id && row.status === "accepted");
    expect(holder, "one cleaner, for the new time").toHaveLength(1);
    expect(holder[0]!.jobStartsAt).toBe(before + HOUR);

    await page.goto(`/app/agents/dispatch/schedule?open=job:${visit.get("Eli")!.job._id}`);
    await page.getByRole("button", { name: "Cancel the visit" }).click();
    const cancel = page.getByRole("dialog", { name: "Cancel the visit" });
    await cancel.getByLabel(/Why is the visit cancelled/).fill("Eli is away");
    await cancel.getByRole("button", { name: "Cancel the visit" }).dblclick();
    await cancel.getByText(/The visit is cancelled/).waitFor();
    await f.shot(page, "live-cancelled");
    await w.settled();
    const told = got(eli, since);
    expect(told.length, words(told)).toBe(1);
    expect(words(told)).toMatch(/cancel/i);
    const crew = (await w.rows(c.companyId, "messages")).filter((row) => row.jobId === visit.get("Eli")!.job._id && row.cleanerId && row.purpose === "assignment_ended");
    expect(crew.map((row) => row.status)).toEqual(["delivered"]);
  });

  it("STOP from a customer's phone is kept, and what matters still reaches them another way", async () => {
    const rue = PEOPLE[2];
    await w.out.textIn(rue.phone, c.smsNumber, "STOP", 3);
    await w.settled();
    const since = w.now();
    const { job } = visit.get("Rue")!;
    // Two people cancel it at the same moment.
    const tries = await Promise.allSettled([c.as, manager].map((as) => as.mutation(api.jobs.cancel, { companyId: c.companyId, jobId: job._id, reason: "Rue asked", client: "notify" })));
    expect(tries.filter((one) => one.status === "fulfilled").length).toBeGreaterThan(0);
    await w.settled();
    const told = got(rue, since);
    expect(told.map((row) => row.channel), words(told)).toEqual(["email"]);
  });

  it("the day before, everyone still coming is reminded once; a restart in between changes nothing", async () => {
    const start = Math.min(...(await Promise.all([PEOPLE[0], PEOPLE[3], PEOPLE[4]].map(jobOf))).map((job) => job.startsAt));
    const since = w.now();
    await w.until(start - 23 * HOUR + 10 * MINUTE, { kill: true });
    await w.until(start - 20 * HOUR);
    const obligations = await w.rows(c.companyId, "noticeObligations");
    for (const who of [PEOPLE[0], PEOPLE[3], PEOPLE[4]]) {
      const told = got(who, since);
      expect(told.length, `${who.first}: ${words(told)}`).toBe(1);
      expect(obligations.filter((row) => row.rule === "reminder_day_before" && row.jobId === visit.get(who.first)!.job._id).map((row) => row.state)).toEqual(["delivered"]);
    }
    for (const who of [PEOPLE[1], PEOPLE[2]]) expect(got(who, since), `${who.first} has no visit any more`).toEqual([]);
    expect(PEOPLE.filter((who) => !who.texts).flatMap((who) => w.out.to(who.phone)), "nobody who left the box alone is texted").toEqual([]);

    // Sam's own page, from the button in his email, on his phone: the right time, and the name his message came from.
    const sam = PEOPLE[3];
    const letter = got(sam, since)[0]!;
    const his = await f.page(PHONE);
    await his.goto(f.path(`${letter.body} ${letter.html}`, /^\/c\/care\//));
    await his.getByText(/private to you/).waitFor();
    const hour = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).format(new Date((await jobOf(sam)).startsAt));
    const page = (await his.locator("body").innerText()).replace(/\s+/g, " ");
    expect(page).toContain(hour);
    expect(page.toLowerCase()).toContain(BRAND.toLowerCase());
    expect(page.toLowerCase()).not.toContain(LEGAL.toLowerCase());
    await f.shot(his, "live-customer-page");
    // The office moves it while he is looking: his page follows by itself.
    const at = await jobOf(sam);
    const to = { startsAt: at.startsAt + 2 * HOUR, endsAt: at.endsAt + 2 * HOUR };
    const plan = await c.as.query(api.jobs.reschedulePreview, { companyId: c.companyId, jobId: at._id, ...to });
    await c.as.mutation(api.jobs.reschedule, { companyId: c.companyId, jobId: at._id, ...to, version: plan.version, client: "told" });
    const later = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).format(new Date(to.startsAt));
    await eventually(async () => (await his.locator("body").innerText()).replace(/\s+/g, " ").includes(later), `his open page says ${later}`);
  });

  it("the day itself: on the way, late, approved on two devices at once, arrived, finished, summed up", async () => {
    const dana = PEOPLE[0];
    let job = await jobOf(dana);
    const held = (await w.rows(c.companyId, "assignments")).find((row) => row.jobId === job._id && row.status === "accepted")!;
    const cleaner = (await w.rows(c.companyId, "cleaners")).find((row) => row._id === held.cleanerId)!;
    await w.until(job.startsAt - 40 * MINUTE);
    job = await jobOf(dana);
    const since = w.now();
    const revealed = async () => {
      const record = await c.as.query(api.dispatchViews.jobRecord, { companyId: c.companyId, jobId: job._id });
      const link = record.links.find((row) => row.purpose === "job" && row.status === "active")!;
      return new URL((await c.as.mutation(api.dispatchOps.revealActionLink, { companyId: c.companyId, linkId: link.linkId })).url).pathname;
    };
    const theirs = w.out.to(cleaner.phone!).filter((row) => /\/c\/job\//.test(row.body)).at(-1);
    const path = theirs ? f.path(theirs.body, /^\/c\/job\//) : await revealed();
    const page = await f.page(PHONE);
    await page.goto(path);
    await page.getByTestId("way-30").click();
    await page.getByTestId("on-my-way").dblclick();
    await page.getByTestId("on-the-way").waitFor();
    await f.shot(page, "live-on-my-way");
    await w.settled();
    const way = got(dana, since);
    expect(way.length, words(way)).toBe(1);

    // Late, and the company asks to read such a message before it goes: the Owner and a Manager both press.
    await w.until(job.startsAt + (job.arrivalWindowMinutes ?? 0) * MINUTE);
    const late = w.now();
    await page.goto(`${path}/delay`);
    await page.locator('[data-testid^="eta-"]').last().click();
    await page.getByTestId("delay-reason").fill("Stuck behind an accident");
    await page.getByTestId("send-eta").dblclick();
    await page.getByTestId("delay-sent").waitFor();
    await w.settled();
    expect(got(dana, late), "nothing goes before somebody approves it").toEqual([]);
    const live = `/app/agents/dispatch/live-jobs?view=list&visit=${job._id}`;
    const [desk, other] = [await f.page({ who: OWNER, ...DESK }), await f.page({ who: MANAGER, ...PHONE })];
    await Promise.all([desk.goto(live), other.goto(live)]);
    const buttons = [desk, other].map((one) => one.locator("[data-visit-panel]").getByRole("button", { name: "Approve and send" }));
    await Promise.all(buttons.map((button) => button.waitFor()));
    await f.shot(desk, "live-approve-desk");
    await f.shot(other, "live-approve-phone");
    await Promise.all(buttons.map((button) => button.dblclick().catch(() => undefined)));
    await w.settled();
    const lateWords = got(dana, late);
    expect(lateWords.length, words(lateWords)).toBe(1);
    expect(words(lateWords)).not.toMatch(/accident/i);
    await eventually(async () => /Running late, delivered/.test(await desk.locator("[data-visit-panel]").innerText()), "the office sees it arrived");
    await f.shot(desk, "live-told");

    // Arrived: nothing more about being late. Finished, approved, and summed up by email.
    await page.goto(path);
    await page.getByTestId("check-in").click();
    await page.getByTestId("checked-in").waitFor();
    await w.settled();
    const done = w.now();
    await w.until(w.now() + HOUR);
    await page.reload();
    // Every task ticked and every photo asked for added, as the page wants before it lets anyone submit.
    const file = { name: "room.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64") };
    for (const kind of ["before", "after"]) {
      const input = page.getByTestId(`${kind}-input`);
      if (!(await input.count())) continue;
      await input.setInputFiles([file, { ...file, name: "room-2.png" }, { ...file, name: "room-3.png" }]);
      await eventually(async () => /[1-9]\d* added/.test(await page.getByTestId(`${kind}-count`).innerText()), `the ${kind} photos are in`);
    }
    for (let left = await page.locator('button[data-testid^="done-"]:enabled').count(); left > 0; left = await page.locator('button[data-testid^="done-"]:enabled').count()) {
      await page.locator('button[data-testid^="done-"]:enabled').first().click();
      await eventually(async () => (await page.locator('button[data-testid^="done-"]:enabled').count()) < left, "a task is ticked");
    }
    await eventually(async () => page.getByTestId("submit").isEnabled(), "the job can be submitted");
    await page.getByTestId("submit").click();
    await page.getByTestId("state-submitted").first().waitFor();
    await w.settled();
    const closed = await Promise.allSettled([c.as, manager].map((as) => as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: job._id, decision: "close" })));
    expect(closed.some((one) => one.status === "fulfilled"), JSON.stringify(closed.map((one) => (one.status === "rejected" ? String(one.reason).slice(0, 200) : "closed")))).toBe(true);
    await w.settled();
    const summary = got(dana, done);
    expect(summary.map((row) => row.channel), words(summary)).toEqual(["email"]);
    expect(summary[0]!.html.match(/Powered by/g)).toHaveLength(1);
  });

  it("paused, resumed and switched off with reminders waiting: nothing goes that shouldn't, and nothing twice", async () => {
    // Visits at eleven at night, so that a reminder a day before waits for eight in the morning. Texts only.
    const at = w.now();
    const names = ["Harbor and Pine Home Care", "Juniper Street Maids"];
    const phonesOf = (which: number) => Array.from({ length: 6 }, (_, n) => `+1617555${which}${10 + n}0`);
    const [paused, going] = await Promise.all(names.map(async (name, i) => {
      const made = await w.company(`nstress-${RUN}-quiet-${i}`, name, { timezone: "America/New_York" });
      await w.inside("mutation", "choose", { companyId: made.companyId, state: "on", rules: { reminder_day_before: { enabled: true } } });
      return { ...made, who: `nstress-${RUN}-quiet-${i}`, phones: phonesOf(i + 2) };
    }));
    await w.allow([...paused!.phones, ...going!.phones, ...CREW.map((one) => one.phone)]);
    const night = Math.ceil((at + 6 * HOUR) / (24 * HOUR)) * 24 * HOUR + 4 * HOUR; // 11 PM in New York
    const book = async (one: NonNullable<typeof paused>, startsAt: number) =>
      w.inside<{ jobId: Id<"jobs"> }[]>("mutation", "visits", { companyId: one.companyId, place: { region: "MA", postal: "02108" }, rows: one.phones.map((phone, n) => ({ n, name: `Ada ${n}`, phone, email: null, crewPhone: CREW[n]!.phone, startsAt })) });
    const clientTexts = async (one: NonNullable<typeof paused>, jobs: { jobId: Id<"jobs"> }[]) => (await w.rows(one.companyId, "messages")).filter((row) => row.customerId && jobs.some((job) => job.jobId === row.jobId)).map((row) => row.status);
    const reached = (one: NonNullable<typeof paused>, since: number) => one.phones.map((phone) => w.out.to(phone, since).length);
    const none = Array.from({ length: 6 }, () => 0);
    const once = Array.from({ length: 6 }, () => 1);

    // The first night: one company pauses its automatic notices, the other carries on.
    const first = [await book(paused!, night + 24 * HOUR), await book(going!, night + 24 * HOUR)];
    await w.until(night + 20 * MINUTE);
    expect([await clientTexts(paused!, first[0]!), await clientTexts(going!, first[1]!)]).toEqual([once.map(() => "held"), once.map(() => "held")]);
    const page = await f.page({ who: paused!.who, ...PHONE });
    await page.goto(SETTINGS);
    await page.getByRole("button", { name: "Pause them all" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Pause them all" }).click();
    await page.getByRole("button", { name: "Resume" }).waitFor();
    await f.shot(page, "live-paused-phone");
    // A cancellation somebody read and chose to send isn't automatic: it goes in the morning all the same.
    await paused!.as.mutation(api.jobs.cancel, { companyId: paused!.companyId, jobId: first[0]![0]!.jobId, reason: "Asked", client: "notify" });
    await w.until(night + 9.5 * HOUR);
    expect(reached(going!, night), "the other company's reminders, once each").toEqual(once);
    expect(reached(paused!, night), "only the cancellation").toEqual([1, 0, 0, 0, 0, 0]);
    expect(words(w.out.to(paused!.phones[0]!, night))).toMatch(/cancel/i);
    await page.reload();
    await page.getByRole("button", { name: "Resume" }).dblclick();
    await page.getByRole("button", { name: "Pause them all" }).waitFor();
    await w.settled();
    await w.until(night + 11 * HOUR);
    expect(reached(paused!, night), "what still applies goes, once").toEqual(once);

    // The second night: the deployment's own switch is turned off with twelve reminders waiting.
    const later = night + 24 * HOUR;
    const second = [await book(paused!, later + 24 * HOUR), await book(going!, later + 24 * HOUR)];
    await w.until(later + 20 * MINUTE);
    expect([...(await clientTexts(paused!, second[0]!)), ...(await clientTexts(going!, second[1]!))]).toEqual([...once, ...once].map(() => "held"));
    await w.release(false);
    await w.until(later + 9.5 * HOUR);
    expect([reached(paused!, later), reached(going!, later)], "nothing goes while it is off").toEqual([none, none]);
    await w.release(true);
    await w.until(later + 12 * HOUR);
    expect([reached(paused!, later), reached(going!, later)], "and nothing old goes when it is on again").toEqual([none, none]);
  });
});
