/**
 * Launch, against the delivery checklist (lib/launch/checklist.ts). Every check reads the records a customer, an
 * applicant or the Owner would meet: a published version, a submission from a logged-out visitor, an email that came back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import { mockEmailOutbox } from "./lib/email/provider";
import { setPermission } from "./lib/compliance/permissions";
import { mockEmails, mockNotices } from "./lib/messaging/email";
import { queueClientUpdate } from "./lib/workflows/custom/clientMessage";
import { CHECKLIST, ROWS } from "./lib/launch/checklist";
import { addMember, company, dispatchCleaner, drainScheduled, refusal, start, type T } from "../tests/harness";
import { approve, decide, items, launchEnv, outside, pass, ready, reviewedBy, SERVER_KEY, type Owner } from "../tests/goLiveHarness";

vi.mock("./lib/launch/creative/raster", () => import("../tests/fakeRaster"));

let t: T;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-12-28T15:00:00Z"));
  launchEnv();
  outside();
  mockEmailOutbox.length = 0;
  mockNotices.length = 0;
  mockEmails.length = 0;
  t = start();
});
afterEach(async () => {
  vi.useRealTimers();
  await drainScheduled(t);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const attribution = { source: "", medium: "", campaign: "", referrer: "", landing: "/b" };

async function begin(slug: string, visitorKey: string): Promise<string> {
  const started = await t.mutation(api.bookingPublic.start, { secret: SERVER_KEY, handle: "harbor-home-cleaning", slug, postalCode: "21201", attribution, visitorKey });
  if (!started.token) throw new Error(`refused: ${JSON.stringify(started)}`);
  return started.token;
}
const contact = (token: string, email = "dana@example.test") => t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email, phone: "(410) 555-0199", textOk: false });
async function view(token: string) {
  const v = await t.query(api.bookingSessions.view, { token });
  if (v.ended) throw new Error("ended");
  return v;
}

/** An answer to every question on a form, as an applicant might give. */
function fill(fields: { key: string; required: boolean; options?: readonly string[] | null }[], email: string): Record<string, string | number | boolean | string[]> {
  const out: Record<string, string | number | boolean | string[]> = {};
  for (const field of fields) {
    if (!field.required) continue;
    const options = field.options ?? [];
    if (field.key === "email") out[field.key] = email;
    else if (field.key === "fullName") out[field.key] = "Sam Rivera";
    else if (field.key === "phone") out[field.key] = "4105550142";
    else if (["over18", "workAuthorized"].includes(field.key) || /entry|consent|terms|check/i.test(field.key)) out[field.key] = true;
    else if (field.key === "hoursPerWeek" || field.key === "experienceYears") out[field.key] = 20;
    else if (field.key === "availableDays" || field.key.endsWith("_kinds") || field.key === "f.evening_work") out[field.key] = options.slice(0, 1);
    else if (options.length) out[field.key] = options[0];
  }
  return out;
}

/** Delivers Selestial's own check back to the company it was sent for, as the receiving service would. */
async function returnCheck(emails: Map<string, Record<string, unknown>>, id = "check-1") {
  const sent = [...mockEmailOutbox].reverse().find((row) => row.subject.startsWith("Selestial address check"));
  expect(sent, "a check was sent").toBeTruthy();
  await arrive(emails, { id, from: sent!.from ?? "Selestial <notices@selestial.test>", to: sent!.to, subject: sent!.subject, text: "check", headers: { "auto-submitted": "auto-generated" } });
  return sent!;
}
async function arrive(emails: Map<string, Record<string, unknown>>, email: { id: string; from: string; to: string; subject: string; text: string; headers?: Record<string, string>; authentication?: Record<string, string> }) {
  emails.set(email.id, { from: email.from, to: [email.to], cc: [], subject: email.subject, text: email.text, headers: email.headers ?? {}, authentication: email.authentication ?? { spf: "pass", dkim: "pass", dmarc: "pass" }, created_at: new Date().toISOString() });
  await t.mutation(internal.emailInbound.record, { emailId: email.id, from: email.from, to: [email.to], cc: [], subject: email.subject, attachments: [] });
  await pass(t, 10);
}

async function launched(owner: Owner, options: { review?: boolean } = {}) {
  await decide(owner);
  if (options.review !== false) await reviewedBy(owner);
  await approve(owner);
  await pass(t, 180);
}

describe("a new business that cleans homes and businesses", () => {
  it("goes from confirmed answers to every row of the checklist", async () => {
    const emails = new Map<string, Record<string, unknown>>();
    outside({ emails });
    const owner = await ready(t);
    await launched(owner);
    await returnCheck(emails);
    await pass(t, 200);

    const rows = await items(t, owner.companyId);
    const open = [...rows.values()].filter((row) => !["done"].includes(row.state)).map((row) => `${row.key}: ${row.state}: ${row.words}`);
    // Nothing has a data source here, so research waits on Selestial and says so. Everything else is finished or honestly held.
    expect(open.filter((row) => !row.startsWith("prospector:") && !/: held: /.test(row))).toEqual([]);
    expect(rows.get("prospector:research")).toMatchObject({ state: "waiting", blocker: { who: "selestial" } });

    const view = (await owner.as.query(api.launch.status, { companyId: owner.companyId }))!;
    expect(view.rows.map((row) => row.row)).toEqual([...ROWS]);
    for (const row of view.rows) expect(CHECKLIST[row.row].proof.length).toBeGreaterThan(20);
    expect(view.headline.ready).toBe(false);
    expect(view.creative).toEqual({ images: 8, videos: 2 });
    expect(view.support).toMatch(/^harbor-home-cleaning-help-\w+@reply\.selestial\.test$/);
    expect(view.publicLinks.map((row) => [row.open, row.url])).toEqual([
      [true, "https://app.launch.test/b/harbor-home-cleaning/home-cleaning"],
      [true, "https://app.launch.test/b/harbor-home-cleaning/commercial-cleaning"],
      [true, "https://app.launch.test/apply/harbor-home-cleaning/home-cleaner"],
      [true, "https://app.launch.test/apply/harbor-home-cleaning/commercial-cleaner"],
    ]);
  }, 60_000);

  it("takes a booking, a walkthrough request and two applications from people who aren't signed in, and a repeat makes nothing twice", async () => {
    const owner = await ready(t);
    await dispatchCleaner(owner.as, owner.companyId, "Ana Ruiz", { areas: ["21201"] });
    await launched(owner);

    // A home customer books a real time and signs the Maryland terms.
    const book = async (visitorKey: string) => {
      const token = await begin("home-cleaning", visitorKey);
      await contact(token);
      const { size } = await view(token);
      const card = size.area?.kind === "cards" ? size.area.cards[0] : null;
      await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 3, bathrooms: 2, halfBaths: 0, ...(card ? { sizeKey: card.key } : { area: 1800 }) });
      const v = await view(token);
      expect(v.offers.length).toBeGreaterThan(2);
      const service = v.offers.find((row) => row.serviceKey === "standard-clean")!;
      // The price is on the card as soon as the size is known, before anything else is asked.
      expect(service.missing).toEqual([]);
      expect(service.grandTotalCents).toBeGreaterThan(12000);
      expect(v.offers.find((row) => row.serviceKey === "deep-clean")!.grandTotalCents).toBeGreaterThan(service.grandTotalCents!);
      const answers = Object.fromEntries(service.questions.filter((row) => row.required).map((row) => [row.id, "I'll be home"]));
      await t.mutation(api.bookingSessions.selectService, { token, serviceKey: service.serviceKey, addOns: [], answers });
      return token;
    };
    const token = await book("home-1");
    const slot = (await t.query(api.bookingSessions.slots, { token, date: "2027-01-12" }))!.find((row) => row.available)!;
    expect(await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt })).toMatchObject({ ok: true });
    const quoted = await view(token);
    // Before the address, which terms isn't known yet. The page is told there are some, or it would go past them.
    expect(quoted.agreement).toMatchObject({ required: true, accepted: false, markdown: null });
    await t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: quoted.quote!.inputHash, grandTotalCents: quoted.quote!.grandTotalCents! });
    await t.mutation(api.bookingSessions.setDetails, { token, address: { line1: "12 Elm St", city: "Baltimore", region: "MD", postalCode: "21201" }, answers: Object.fromEntries(quoted.questions.filter((row) => row.required).map((row) => [row.id, row.options[0] ?? "I'll be home"])) });
    const shown = await view(token);
    expect(shown.agreement?.markdown).toContain("Maryland");
    expect(await t.mutation(api.bookingPublic.sign, { secret: SERVER_KEY, token, signerName: "Dana Whitfield", contentHash: shown.agreement!.hash!, visitorKey: "home-1", userAgent: "test" })).toMatchObject({ ok: true });
    expect(await t.mutation(api.bookingSessions.confirm, { token })).toEqual({ ok: true, blockers: [] });
    await t.mutation(api.bookingSessions.confirm, { token }).catch(() => undefined);

    // An office asks for a walkthrough.
    const office = await begin("commercial-cleaning", "office-1");
    await contact(office, "facilities@example.test");
    const first = await view(office);
    await t.mutation(api.bookingSessions.selectService, { token: office, serviceKey: first.offers[0].serviceKey, addOns: [], answers: {} });
    await t.mutation(api.bookingSessions.setDetails, { token: office, address: { line1: "500 Light St", city: "Baltimore", region: "MD", postalCode: "21201" }, answers: { business_name: "Harbor Dental", contact_role: "Office manager", clean_frequency: "Weekly", facility_type: "Office", operating_hours: "8 to 6 weekdays" } });
    await t.mutation(api.bookingSessions.sendRequest, { token: office });
    await t.mutation(api.bookingSessions.sendRequest, { token: office }).catch(() => undefined);

    // One person applies for each role, each on its own form. Starting again with the same address sends them to their email.
    const applied: string[][] = [];
    for (const [slug, email] of [["home-cleaner", "ana@example.test"], ["commercial-cleaner", "ben@example.test"]] as const) {
      const started = (await t.mutation(api.applyPublic.start, { secret: SERVER_KEY, handle: "harbor-home-cleaning", slug, name: "Sam Rivera", email, website: "", visitorKey: slug })) as { token: string };
      const page = await t.query(api.applicantPages.application, { token: started.token });
      applied.push(page.form!.fields.map((field) => field.key));
      await t.mutation(api.applicantPages.submit, { token: started.token, answers: fill(page.form!.fields, email), attested: true });
      expect(await t.mutation(api.applyPublic.start, { secret: SERVER_KEY, handle: "harbor-home-cleaning", slug, name: "Sam Rivera", email, website: "", visitorKey: slug })).toHaveProperty("checkEmail");
    }
    expect(applied[0]).toContain("f.home_routes");
    expect(applied[0]).not.toContain("f.site_kinds");
    expect(applied[1]).toContain("f.site_kinds");
    expect(applied[1]).not.toContain("f.home_routes");
    await pass(t, 30);

    const kept = await t.run(async (ctx) => ({
      jobs: await ctx.db.query("jobs").collect(), signed: await ctx.db.query("bookingAcceptances").collect(), requests: (await ctx.db.query("tasks").collect()).filter((row) => row.key?.startsWith("booking-request:")),
      applications: await ctx.db.query("applications").collect(), needs: await ctx.db.query("hiringNeeds").collect(),
    }));
    expect(kept.jobs).toHaveLength(1);
    expect(kept.signed).toHaveLength(1);
    expect(kept.requests).toHaveLength(1);
    expect(kept.applications).toHaveLength(2);
    expect(new Set(kept.applications.map((row) => row.needId)).size).toBe(2);
    expect(kept.applications.every((row) => row.submittedAt !== undefined)).toBe(true);

    // The template is revised and approved again afterwards. What was signed keeps the words that were signed.
    const template = await t.run((ctx) => ctx.db.get(kept.signed[0].templateId));
    const read = await owner.as.query(api.agreementTemplates.get, { companyId: owner.companyId, templateId: template!._id });
    const saved = (await owner.as.mutation(api.agreementTemplates.save, { companyId: owner.companyId, templateId: template!._id, baseVersion: read.currentVersion, clauses: read.shown.clauses.map((row, i) => (i ? row : { ...row, body: `${row.body} We write to you before any change.` })), extra: read.shown.extra, note: "Clearer" } as never)) as { version?: number } | number;
    await owner.as.mutation(api.agreementTemplates.approve, { companyId: owner.companyId, templateId: template!._id, version: typeof saved === "number" ? saved : (saved.version ?? read.currentVersion + 1) });
    expect((await t.run((ctx) => ctx.db.get(template!._id)))!.approvedVersion).toBe(read.currentVersion + 1);
    expect(await t.run((ctx) => ctx.db.query("bookingAcceptances").collect())).toEqual(kept.signed);

    // Taking the launch back closes the pages and keeps every one of those records.
    await owner.as.mutation(api.launch.undo, { companyId: owner.companyId, confirm: true });
    expect(await t.query(api.bookingPublic.page, { handle: "harbor-home-cleaning", slug: "home-cleaning" })).toBeNull();
    expect((await t.query(api.applyPublic.role, { handle: "harbor-home-cleaning", slug: "home-cleaner" }))?.role).toBeNull();
    const after = await t.run(async (ctx) => ({ jobs: await ctx.db.query("jobs").collect(), signed: await ctx.db.query("bookingAcceptances").collect(), applications: await ctx.db.query("applications").collect(), live: (await ctx.db.query("customWorkflows").collect()).filter((row) => row.state === "live") }));
    expect([after.jobs.length, after.applications.length, after.live.length]).toEqual([1, 2, 0]);
    expect(after.signed).toEqual(kept.signed);
  }, 60_000);
});

describe("terms, by state", () => {
  it("takes estimate requests until a qualified person has read a state's terms, then books on them", async () => {
    const owner = await ready(t);
    await launched(owner, { review: false });
    let rows = await items(t, owner.companyId);
    const homes = [...rows.values()].filter((row) => row.kind === "agreement");
    expect(homes.length).toBeGreaterThan(1);
    for (const row of homes) expect(row).toMatchObject({ state: "in_review", live: { published: false } });
    // Not one word is called compliant, and nothing binding is offered.
    const page = await t.query(api.bookingPublic.page, { handle: "harbor-home-cleaning", slug: "home-cleaning" });
    expect(page?.definition.behavior.mode).toBe("estimate_request");

    await reviewedBy(owner);
    await pass(t, 60);
    rows = await items(t, owner.companyId);
    for (const row of rows.values()) if (row.kind === "agreement") expect(row.state, `${row.key}: ${row.words}`).toBe("done");
    expect((await t.query(api.bookingPublic.page, { handle: "harbor-home-cleaning", slug: "home-cleaning" }))?.definition.behavior.mode).toBe("instant");
    expect(await t.run((ctx) => ctx.db.query("bookingExperiences").collect())).toHaveLength(2);
  }, 60_000);

  it("covers two states apart, and says plainly when a state has no sources yet", async () => {
    const owner = await ready(t, { categories: ["residential"] });
    await decide(owner, (d) => { d.states = ["MD", "TX", "WY"]; });
    await reviewedBy(owner, (row) => row.state === "MD");
    await approve(owner);
    await pass(t, 120);
    const rows = await items(t, owner.companyId);
    const stateOf = (code: string) => [...rows.values()].filter((row) => row.kind === "agreement" && row.key.endsWith(`:${code}`));
    for (const row of stateOf("MD")) expect(row.state).toBe("done");
    for (const row of stateOf("TX")) expect(row.state).toBe("in_review");
    for (const row of stateOf("WY")) expect(row.state).toBe("in_review");
    const review = await owner.as.query(api.launch.review, { companyId: owner.companyId });
    expect(review.agreements.find((row) => row.state === "TX")!.sources.some((source) => source.authority.includes("Texas"))).toBe(true);
    expect(review.agreements.find((row) => row.state === "WY")!.words).toMatch(/Wyoming/);
    expect(JSON.stringify(review.agreements)).not.toMatch(/legally compliant|fully compliant/i);
    // Booking a time waits until every state a customer can live in is covered.
    expect((await t.query(api.bookingPublic.page, { handle: "harbor-home-cleaning", slug: "home-cleaning" }))?.definition.behavior.mode).toBe("estimate_request");
  }, 60_000);

  it("refuses a review of words that changed, or without a named person, and never fills in a missing answer", async () => {
    const owner = await ready(t, { categories: ["residential"] });
    await decide(owner, (d) => { delete d.policies.concernWindowHours; delete d.policies.correctiveRemedy; });
    const { agreements } = await owner.as.query(api.launch.terms, { companyId: owner.companyId });
    const base = { companyId: owner.companyId, state: "MD", docType: agreements[0].docType, status: "reviewed" as const, reviewedOn: "2026-12-01", qualified: true as const };
    expect(await refusal(owner.as.mutation(api.launch.recordReview, { ...base, textHash: "something else", reviewer: "Dana Whitfield, attorney" }))).toContain("changed since that review");
    expect(await refusal(owner.as.mutation(api.launch.recordReview, { ...base, textHash: agreements[0].textHash, reviewer: "me" }))).toContain("Name the person");
    const manager = await addMember(t, owner.as, owner.companyId, "mgr", "manager");
    expect(await refusal(manager.mutation(api.launch.recordReview, { ...base, textHash: agreements[0].textHash, reviewer: "Dana Whitfield, attorney" }))).toBeTruthy();
    await reviewedBy(owner);
    await approve(owner);
    await pass(t, 90);
    const row = [...(await items(t, owner.companyId)).values()].find((item) => item.kind === "agreement")!;
    expect(row.state).toBe("needs_you");
    expect(row.words).not.toMatch(/\{\{/);
    expect(await t.run(async (ctx) => (await ctx.db.query("agreementTemplates").collect()).filter((x) => x.status === "approved"))).toHaveLength(0);
  }, 60_000);
});

describe("email", () => {
  it("writes to the Owner once about standards, and about the support address only after a check came back", async () => {
    const emails = new Map<string, Record<string, unknown>>();
    outside({ emails });
    const owner = await ready(t);
    await launched(owner);
    const about = (subject: string) => mockNotices.filter((row) => row.subject === subject);
    expect(about("Your cleaning standards are ready for review")).toHaveLength(1);
    expect(about("Your customer support email is live")).toHaveLength(0);
    // Before the check returns, no screen shows an address to give out.
    expect((await owner.as.query(api.launch.status, { companyId: owner.companyId }))!.support).toBeNull();

    const check = await returnCheck(emails);
    await pass(t, 90);
    const address = (await owner.as.query(api.launch.status, { companyId: owner.companyId }))!.support!;
    expect(address).toBe(check.to);
    const live = about("Your customer support email is live");
    expect(live).toHaveLength(1);
    expect(live[0].text).toContain(`Use ${address} for customer questions, changes and service concerns.`);
    // Selestial's own check is nobody's customer request.
    expect(await t.run((ctx) => ctx.db.query("careRequests").collect())).toHaveLength(0);

    // Approving again changes nothing, so neither email goes twice.
    await approve(owner);
    await pass(t, 180);
    expect(about("Your cleaning standards are ready for review")).toHaveLength(1);
    expect(about("Your customer support email is live")).toHaveLength(1);

    // "Test support" sends one new check. The address stays shown meanwhile, and nobody is emailed about it again.
    const checks = () => mockEmailOutbox.filter((row) => row.subject.startsWith("Selestial address check")).length;
    const sent = checks();
    await owner.as.mutation(api.launch.retry, { companyId: owner.companyId, key: "care:address" });
    await pass(t, 20);
    expect(checks()).toBe(sent + 1);
    expect((await owner.as.query(api.launch.status, { companyId: owner.companyId }))!.support).toBe(address);
    await returnCheck(emails, "check-2");
    await pass(t, 20);
    expect((await items(t, owner.companyId)).get("care:address")!.state).toBe("done");
    expect(about("Your customer support email is live")).toHaveLength(1);

    // Someone nobody knows writes first: a person's to answer, in Care's queue, with no request made up about a client.
    await arrive(emails, { id: "new-1", from: "Pat Lee <pat@example.test>", to: address, subject: "Do you clean condos?", text: "Hello, do you clean condos in Canton?" });
    expect(await t.run((ctx) => ctx.db.query("careRequests").collect())).toHaveLength(0);
    expect((await t.run((ctx) => ctx.db.query("tasks").collect())).filter((row) => row.key?.startsWith("care.support_email:"))).toMatchObject([{ agent: "customer-care", title: "pat@example.test wrote to your support address" }]);

    // A customer writes to it. It reaches this company's Care, and no other company can open it.
    await owner.as.mutation(api.customers.create, { companyId: owner.companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.test" });
    // One that only claims to be from them is not theirs.
    await arrive(emails, { id: "fake-1", from: "dana@example.test", to: address, subject: "Cancel everything", text: "Cancel all my visits.", authentication: { spf: "fail", dkim: "fail", dmarc: "fail" } });
    expect(await t.run((ctx) => ctx.db.query("careRequests").collect())).toHaveLength(0);
    await arrive(emails, { id: "ask-1", from: "Dana Whitfield <dana@example.test>", to: address, subject: "Can you move my Tuesday visit?", text: "Hi, could you move my visit from Tuesday to Thursday this week? Thank you, Dana" });
    const requests = await t.run((ctx) => ctx.db.query("careRequests").collect());
    expect(requests).toHaveLength(1);
    expect(requests[0].companyId).toBe(owner.companyId);
    const list = await owner.as.query(api.clientCare.list, { companyId: owner.companyId });
    expect(JSON.stringify(list)).toContain(requests[0]._id);
    const other = await company(t, "owner-b", "Another Cleaning");
    expect(await refusal(other.as.query(api.clientCare.detail, { companyId: other.companyId, requestId: requests[0]._id } as never))).toBe("Not found.");
    // A person answers from the Inbox, and it goes to her.
    const threads = await owner.as.query(api.managedEmail.threads, { companyId: owner.companyId });
    const thread = threads.find((row) => row.counterpart === "dana@example.test" && row.owner !== "review") ?? threads.find((row) => row.counterpart === "dana@example.test")!;
    await owner.as.mutation(api.managedEmail.takeOver, { companyId: owner.companyId, threadId: thread.id });
    await owner.as.mutation(api.managedEmail.reply, { companyId: owner.companyId, threadId: thread.id, body: "Thursday works. See you then.", clientKey: "reply-0001" });
    await pass(t, 15);
    expect(await t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.body.includes("Thursday works")).map((row) => [row.to ?? null, row.status, row.problem ?? null]))).toEqual([["dana@example.test", "delivered", null]]);
    // The same email twice is one request. An address nobody has is nobody's.
    await t.mutation(internal.emailInbound.record, { emailId: "ask-1", from: "dana@example.test", to: [address], cc: [], subject: "Can you move my Tuesday visit?", attachments: [] });
    await arrive(emails, { id: "ask-2", from: "eve@example.test", to: "another-cleaning-help-zzzz@reply.selestial.test", subject: "Hello", text: "Is anyone there?" });
    await pass(t, 30);
    expect(await t.run((ctx) => ctx.db.query("careRequests").collect())).toHaveLength(1);
  }, 60_000);

  it("doesn't announce an address when the check never comes back, and says who fixes it", async () => {
    const owner = await ready(t, { categories: ["residential"] });
    await launched(owner);
    for (let i = 0; i < 5; i += 1) { await pass(t, 16 * 60, 240); await t.mutation(internal.launch.sweep, {}); await pass(t, 20); }
    const rows = await items(t, owner.companyId);
    expect(rows.get("care:address")).toMatchObject({ state: "waiting", blocker: { who: "selestial" } });
    expect(rows.get("notice:care")!.state).toBe("waiting");
    expect(mockEmailOutbox.filter((row) => row.subject.startsWith("Selestial address check"))).toHaveLength(3);
    expect(mockNotices.some((row) => row.subject === "Your customer support email is live")).toBe(false);
  }, 60_000);
});

describe("holding up", () => {
  it("survives a repeat, a restart, a page that fails and a changed plan without making anything twice", async () => {
    let pages = 503;
    outside({ pages: () => pages });
    const owner = await ready(t);
    await decide(owner);
    await reviewedBy(owner);
    const review = await owner.as.query(api.launch.review, { companyId: owner.companyId });
    // Two tabs approve at once.
    const both = await Promise.allSettled([owner.as.mutation(api.launch.approve, { companyId: owner.companyId, hash: review.hash }), owner.as.mutation(api.launch.approve, { companyId: owner.companyId, hash: review.hash })]);
    expect(both.filter((row) => row.status === "fulfilled").length).toBeGreaterThan(0);
    await pass(t, 1500, 20);
    let rows = await items(t, owner.companyId);
    // Far more pieces than setup's cap of eight, and none was dropped.
    expect(rows.size).toBe(review.pieces);
    expect(rows.size).toBeGreaterThan(40);
    // Published, but it doesn't open: said plainly, with who fixes it, and never called live.
    expect(rows.get("form:residential")).toMatchObject({ state: "waiting", blocker: { who: "selestial" } });
    expect(rows.get("creative:image-1")!.state).toBe("done");
    // The page opens again, and only that piece is retried.
    pages = 200;
    await owner.as.mutation(api.launch.retry, { companyId: owner.companyId, key: "form:residential" });
    await pass(t, 60);
    rows = await items(t, owner.companyId);
    expect(rows.get("form:residential"), rows.get("form:residential")!.words).toMatchObject({ state: "done" });

    // A worker that vanished mid-step: its lease runs out and the sweep starts it again.
    await t.run(async (ctx) => { const row = rows.get("dispatch:rules")!; await ctx.db.patch(row._id, { state: "queued", leaseUntil: Date.now() - 1, nextRunAt: Date.now() - 1 }); await ctx.db.patch(row.launchId, { status: "running" }); });
    await t.mutation(internal.launch.sweep, {});
    await pass(t, 30);
    expect((await items(t, owner.companyId)).get("dispatch:rules")!.state).toBe("done");

    const counts = await t.run(async (ctx) => ({ services: (await ctx.db.query("services").collect()).length, forms: (await ctx.db.query("bookingExperiences").collect()).length, needs: (await ctx.db.query("hiringNeeds").collect()).length, workflows: (await ctx.db.query("customWorkflows").collect()).length, creatives: (await ctx.db.query("launchCreatives").collect()).length, assets: (await ctx.db.query("mediaAssets").collect()).length }));
    expect(counts).toMatchObject({ services: review.services.length, forms: 2, needs: 2, creatives: 10, assets: 10 });
    await approve(owner);
    await pass(t, 120);
    expect(await t.run(async (ctx) => ({ services: (await ctx.db.query("services").collect()).length, forms: (await ctx.db.query("bookingExperiences").collect()).length, needs: (await ctx.db.query("hiringNeeds").collect()).length, workflows: (await ctx.db.query("customWorkflows").collect()).length, creatives: (await ctx.db.query("launchCreatives").collect()).length, assets: (await ctx.db.query("mediaAssets").collect()).length }))).toEqual(counts);
  }, 90_000);

  it("publishes only what the Owner allowed and saw", async () => {
    const owner = await ready(t);
    await decide(owner, (d) => { d.authorize = { ...d.authorize, workflows: false, hiring: false, emails: false }; });
    const review = await owner.as.query(api.launch.review, { companyId: owner.companyId });
    // Saved again after the screen opened: the old screen can't approve it.
    await decide(owner, (d) => { d.authorize = { ...d.authorize, workflows: false, hiring: false, emails: false }; d.workload = { residentialVisitsPerWeek: 3 }; });
    expect(await refusal(owner.as.mutation(api.launch.approve, { companyId: owner.companyId, hash: review.hash }))).toContain("Something changed");
    const manager = await addMember(t, owner.as, owner.companyId, "mgr", "manager");
    expect(await refusal(manager.mutation(api.launch.approve, { companyId: owner.companyId, hash: review.hash }))).toBeTruthy();
    await approve(owner);
    await pass(t, 180);
    const rows = await items(t, owner.companyId);
    for (const row of rows.values()) if (["workflow", "apply", "notice_quality"].includes(row.kind)) expect(row.state, row.key).toBe("needs_you");
    expect(await t.run(async (ctx) => (await ctx.db.query("customWorkflows").collect()).filter((x) => x.state === "live").length)).toBe(0);
    expect(await t.run(async (ctx) => (await ctx.db.query("hiringNeeds").collect()).filter((x) => x.publicApply).length)).toBe(0);
    expect(mockNotices.some((row) => row.subject === "Your cleaning standards are ready for review")).toBe(false);
  }, 60_000);

  it("on a smaller plan does what the plan includes and says what it doesn't", async () => {
    const owner = await ready(t, { plan: "essentials" });
    await launched(owner);
    const rows = await items(t, owner.companyId);
    const held = [...rows.values()].filter((row) => row.state === "not_on_plan").map((row) => row.kind);
    expect(held).toContain("workflow");
    expect(held).toContain("creative");
    for (const row of rows.values()) expect(["failed", "queued"], `${row.key}: ${row.words}`).not.toContain(row.state);
    const { headline } = (await owner.as.query(api.launch.status, { companyId: owner.companyId }))!;
    expect(headline.notOnPlan).toBe(held.length);
  }, 60_000);

  it("leaves an existing company's own services, pages, roles and paused work alone", async () => {
    const owner = await ready(t);
    await launched(owner);
    const before = await t.run(async (ctx) => {
      const page = (await ctx.db.query("bookingExperiences").collect()).find((row) => row.kind === "residential")!;
      const flow = (await ctx.db.query("customWorkflows").collect()).find((row) => row.state === "live")!;
      return { page, flow };
    });
    // The Owner takes a page down and pauses a workflow by hand, then compares again.
    await owner.as.mutation(api.bookingExperiences.unpublish, { companyId: owner.companyId, experienceId: before.page._id });
    await t.run(async (ctx) => ctx.db.patch(before.flow._id, { state: "paused" }));
    const review = await owner.as.query(api.launch.review, { companyId: owner.companyId });
    expect(review.takenDown.map((row) => row.key)).toContain("form:residential");
    await approve(owner);
    await pass(t, 120);
    let rows = await items(t, owner.companyId);
    expect(rows.get("form:residential")).toMatchObject({ state: "needs_you" });
    expect(await t.run(async (ctx) => (await ctx.db.get(before.flow._id))!.state)).toBe("paused");
    expect(await t.run(async (ctx) => (await ctx.db.get(before.page._id))!.status)).toBe("unpublished");
    // Only their explicit choice brings one back.
    await decide(owner, (d) => { d.restore = ["form:residential"]; });
    await approve(owner);
    await pass(t, 120);
    rows = await items(t, owner.companyId);
    expect(rows.get("form:residential")!.state).toBe("done");
    expect(await t.run(async (ctx) => (await ctx.db.get(before.flow._id))!.state)).toBe("paused");
  }, 90_000);
});

describe("around a launch", () => {
  it("waits for a plan, then goes on from the same choices", async () => {
    const owner = await ready(t);
    await decide(owner);
    // Checkout was left half way: the company has no plan yet.
    const plan = await t.run(async (ctx) => { const row = (await ctx.db.get(owner.companyId))!; await ctx.db.patch(owner.companyId, { plan: undefined }); return { plan: row.plan }; });
    vi.stubEnv("AGENT_PLAN_REQUIRED", "on");
    await approve(owner);
    await pass(t, 200);
    expect([...(await items(t, owner.companyId)).values()].some((row) => row.live?.published && row.links.some((link) => link.public))).toBe(false);
    // Nothing public opens, and nothing claims to have.
    expect(await t.query(api.bookingPublic.page, { handle: "harbor-home-cleaning", slug: "home-cleaning" })).toBeNull();
    expect((await owner.as.query(api.launch.status, { companyId: owner.companyId }))!.headline.ready).toBe(false);
    await t.run((ctx) => ctx.db.patch(owner.companyId, plan));
    expect((await owner.as.query(api.launch.review, { companyId: owner.companyId })).decisions.goal).toBe("recurring");
    await approve(owner);
    await pass(t, 200);
    expect((await items(t, owner.companyId)).get("form:residential")!.state).toBe("done");
  }, 60_000);

  it("is one launch for a company with branches, and nobody limited to a branch can see or start it", async () => {
    const owner = await ready(t);
    // No plan includes branches yet, so they are put on record directly.
    const north = await t.run(async (ctx) => { const by = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", owner.companyId)).first())!._id; const row = { companyId: owner.companyId, status: "active" as const, createdBy: by, createdAt: 1, updatedAt: 1 }; await ctx.db.insert("branches", { ...row, name: "Harbor", nameKey: "harbor", main: true }); return ctx.db.insert("branches", { ...row, name: "North", nameKey: "north", main: false }); });
    await launched(owner);
    expect(await t.run(async (ctx) => (await ctx.db.query("launches").collect()).length)).toBe(1);
    expect(await t.run(async (ctx) => (await ctx.db.query("bookingExperiences").collect()).length)).toBe(2);
    const manager = await addMember(t, owner.as, owner.companyId, "mgr", "manager");
    const memberId = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.role === "manager")!._id);
    expect(await manager.query(api.launch.status, { companyId: owner.companyId })).not.toBeNull();
    await t.run((ctx) => ctx.db.patch(memberId, { scope: { branchIds: [north], propertyIds: [] } }));
    expect(await manager.query(api.launch.status, { companyId: owner.companyId }).catch(() => null)).toBeNull();
    // A public request belongs to the main branch until a person places it.
    const token = await begin("commercial-cleaning", "office-2");
    expect(token).toBeTruthy();
  }, 60_000);

  it("puts edited words into a running sequence as its next revision, and never over a change made in Workflow Builder", async () => {
    const owner = await ready(t, { categories: ["residential"] });
    await launched(owner);
    const read = async () => (await owner.as.query(api.launch.programs, { companyId: owner.companyId })).programs.find((row) => row.key === "win_back")!;
    const flow = async () => t.run(async (ctx) => (await ctx.db.query("customWorkflows").collect()).find((row) => row.templateKey === "launch_win_back")!);
    const save = async (body: string) => { const row = await read(); await owner.as.mutation(api.launch.saveProgram, { companyId: owner.companyId, key: "win_back", revision: row.revision, timing: row.timing, messages: row.messages.map((m, i) => (i ? m : { ...m, body })) }); await owner.as.mutation(api.launch.retry, { companyId: owner.companyId, key: "program:win_back" }); await pass(t, 20); };
    expect((await read()).running).toBe(true);
    const first = await flow();
    await save("Hi {first_name}, it's {company}. We'd be glad to clean for you again. Reply here and we'll find a time.");
    const second = await flow();
    expect(JSON.stringify(second.draft)).toContain("glad to clean for you again");
    expect(second.liveRevision ?? 0).toBeGreaterThan(first.liveRevision ?? 0);
    expect(await refusal(save("Hi {first_name}, come back for 20% off your next clean with us."))).toBeTruthy();
    // Someone changes the workflow itself. Their version stands.
    await t.run((ctx) => ctx.db.patch(second._id, { draftKey: "changed-by-hand" }));
    await save("Hi {first_name}, it's {company}. This is a third version of these words, for next time.");
    expect(JSON.stringify((await flow()).draft)).not.toContain("third version");
    expect((await items(t, owner.companyId)).get("program:win_back")!.state).toBe("needs_you");
  }, 60_000);

  it("sends an invitation back only to someone who said yes to marketing, with the address and a way to stop", async () => {
    const owner = await ready(t, { categories: ["residential"] });
    await launched(owner);
    const customerId = await owner.as.mutation(api.customers.create, { companyId: owner.companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.test" });
    const write = (key: string, marketing: boolean) => t.run(async (ctx) => {
      const flow = (await ctx.db.query("customWorkflows").collect()).find((row) => row.templateKey === "launch_win_back")!;
      const runId = await ctx.db.insert("customWorkflowRuns", { companyId: owner.companyId, workflowId: flow._id, revision: 1, record: { kind: "client", id: customerId, label: "Dana" }, recordId: customerId, key, claims: [], status: "active", agent: "retention", state: { at: "write", phase: "acting", arrivedAt: 0, since: 0, moves: 1, visits: {}, messages: 0 }, words: "", epoch: 0, startedAt: Date.now(), updatedAt: Date.now() } as never);
      return queueClientUpdate(ctx as never, { company: (await ctx.db.get(owner.companyId))!, customer: (await ctx.db.get(customerId))!, agent: "retention", channel: "email", subject: "Would you like us back?", body: "Hi Dana. Reply here and we'll find a time.", dedupeKey: key, workflowRunId: runId, marketing });
    });
    const allow = (category: "operational" | "marketing") => t.run((ctx) => setPermission(ctx as never, { companyId: owner.companyId, recipient: { kind: "customer", id: customerId }, channel: "email", category, status: "granted", source: "web_form", recordedBy: { kind: "recipient" }, at: Date.now(), actor: { kind: "system" } }));
    // A yes to email about their visits isn't a yes to being invited back.
    await allow("operational");
    expect(await write("a", true)).toMatchObject({ status: "not_sent", purpose: "return_offer", problem: expect.stringContaining("marketing") });
    await allow("marketing");
    expect(await write("b", true)).toMatchObject({ status: "not_sent", problem: expect.stringContaining("mailing address") });
    await t.run(async (ctx) => { const row = (await ctx.db.query("bookingSettings").first())!; await ctx.db.patch(row._id, { profile: { ...row.profile, mailingAddress: "100 Light St, Baltimore, MD 21202" } }); });
    const going = await write("c", true);
    expect(going).toMatchObject({ status: "queued" });
    // This run was made by hand, and the runner's own last check is tested with the runner. What is sent is the point here.
    await t.run((ctx) => ctx.db.patch(going._id, { workflowRunId: undefined }));
    await pass(t, 10);
    expect((await t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.dedupeKey === "c").map((row) => [row.status, row.problem ?? null])).toEqual([["delivered", null]]);
    const mail = mockEmails.find((row) => row.subject === "Would you like us back?")!;
    expect(mail.html ?? mail.text).toContain("100 Light St");
    expect(mail.html ?? mail.text).toMatch(/unsubscribe/i);
    // Once they say no, nothing more goes.
    await t.run((ctx) => setPermission(ctx as never, { companyId: owner.companyId, recipient: { kind: "customer", id: customerId }, channel: "email", category: "marketing", status: "withdrawn", source: "email_reply", recordedBy: { kind: "recipient" }, at: Date.now(), actor: { kind: "system" } }));
    expect(await write("d", true)).toMatchObject({ status: "not_sent" });
  }, 60_000);

  it("tells Chat only what the launch page would", async () => {
    const { LAUNCH_TOOLS } = await import("./lib/chat/launchTools");
    const owner = await ready(t, { categories: ["residential"] });
    const ask = () => t.run(async (ctx) => { const company = (await ctx.db.get(owner.companyId))!; const member = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", owner.companyId)).first())!; return LAUNCH_TOOLS[0].run({ ...ctx, company, companyId: company._id, member, role: "owner" } as never, {} as never); });
    expect(await ask()).toMatchObject({ data: { launched: false } });
    await launched(owner);
    const said = JSON.stringify(await ask());
    expect(said).toContain("https://app.launch.test/b/harbor-home-cleaning/home-cleaning");
    // The address hasn't come back from its check, so it isn't given out.
    expect(said).toContain('"supportAddress":null');
  }, 60_000);
});
