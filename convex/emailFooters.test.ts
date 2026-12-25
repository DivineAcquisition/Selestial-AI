/**
 * @vitest-environment edge-runtime
 *
 * Email footers through the real queue, to a fake provider (docs/email/07-footers.md): who each email says it is from,
 * why it came, and what the person can do about it. Nothing reaches the network; every address is a test address.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { defaultSettings } from "./lib/booking/settings";
import { marketingControls } from "./lib/booking/unsubscribe";
import { platformSenderName, SELESTIAL_POSTAL_ADDRESS } from "./lib/email/platformIdentity";
import { mockEmails, mockNotices } from "./lib/messaging/email";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const count = (text: string, words: string) => text.split(words).length - 1;
const links = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
type As = Awaited<ReturnType<typeof company>>["as"];

const ENV = { EMAIL_PROVIDER: "mock", ACTION_LINK_SECRET: "test-only-secret-for-action-links-0123456789", APP_ORIGIN: "https://app.selestial.test", SITE_ORIGIN: "https://link.selestial.test", CONVEX_SITE_URL: "https://actions.selestial.test" };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [key, value] of Object.entries(ENV)) vi.stubEnv(key, value);
  mockEmails.length = 0;
  mockNotices.length = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** A company whose customer agreed to service and marketing email, with a public mailing address unless told otherwise. */
async function customerOf(t: T, subject: string, name: string, address: string | null, email = "sam@example.com") {
  const made = await company(t, subject, name);
  const customerId = await made.as.mutation(api.customers.create, { companyId: made.companyId, name: "Sam Rivera", kind: "home", email });
  await made.as.mutation(api.compliance.updateMessaging, { companyId: made.companyId, emailFromAddress: `hello@${subject}.example`, quietHours: null });
  await t.run(async (ctx) => {
    const settings = defaultSettings((await ctx.db.get(made.companyId))!);
    await ctx.db.insert("bookingSettings", { ...settings, profile: { ...settings.profile, email: `hello@${subject}.example`, ...(address ? { mailingAddress: address } : {}) } });
    for (const category of ["marketing", "operational"] as const) {
      await ctx.db.insert("contactPermissions", { companyId: made.companyId, recipient: { kind: "customer", id: customerId }, channel: "email", category, status: "granted", source: "web_form", recordedBy: { kind: "system" }, at: Date.now() });
    }
  });
  return { ...made, customerId };
}

/** A queued email as an agent leaves it: the words are the agent's, the rest is the record's. */
async function queue(t: T, s: { companyId: Id<"companies">; customerId: Id<"customers"> }, input: { category: "marketing" | "operational"; body: string; to?: string; key?: string }) {
  return t.run(async (ctx) => {
    const key = input.key ?? `${s.companyId}-${input.category}`;
    const to = input.to ?? "sam@example.com";
    const messageId = await ctx.db.insert("messages", { companyId: s.companyId, purpose: input.category === "marketing" ? "return_offer" : "customer_message", channel: "email", to, customerId: s.customerId, subject: "Hello", body: input.body, dedupeKey: key, status: "queued", attempts: 0, queuedAt: Date.now() });
    await ctx.db.insert("sendIntents", { companyId: s.companyId, messageId, recipient: { kind: "customer", id: s.customerId }, address: to, channel: "email", category: input.category, origin: "agent", agent: "retention", at: Date.now() });
    return messageId;
  });
}
const deliver = (t: T, messageId: Id<"messages">) => t.action(internal.messaging.deliver, { messageId });
const row = (t: T, messageId: Id<"messages">) => t.run(async (ctx) => (await ctx.db.get(messageId))!);

describe("Selestial's own email", () => {
  it("welcomes the Owner once, as Selestial, with help and policies and no unsubscribe", async () => {
    const t = start();
    await company(t, "founder", "Gamma Cleaning");
    await settle(t);
    const sent = [...mockNotices, ...mockEmails].filter((m) => m.to === "founder@example.com");
    expect(sent).toHaveLength(1);
    const [mail] = sent;
    for (const url of ["https://selestial.io/privacy", "https://selestial.io/terms"]) {
      expect(count(mail.text, url)).toBe(1);
      expect(links(mail.html!)).toContain(url);
    }
    expect(mail.text).toContain("support@selestial.io");
    expect(mail.text).toContain("Gamma Cleaning");
    expect(mail.text).not.toMatch(/unsubscribe/i);
    // The first test loads every module: slow on a busy machine.
  }, 30_000);

  it("tells the Owner who set up Recruiter that it's ready: one email, their reason, the same links in both versions", async () => {
    const t = start();
    const owner = await company(t, "owner-r", "Sparkle & Shine Cleaning");
    billing.seed(owner.companyId, { plan: "recruiter", grant: 300 });
    await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
    await finishRecruiter(t, owner.as, owner.companyId);
    await t.mutation(internal.recruiterOnboarding.sweep, {});
    await settle(t);
    const rows = await t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.notice?.event === "recruiter_ready"));
    expect(rows).toHaveLength(1);
    const sent = [...mockNotices, ...mockEmails].filter((m) => m.subject === rows[0].subject);
    expect(sent).toHaveLength(1);
    const [mail] = sent;
    expect(mail.to).toBe("owner-r@example.com");
    expect(count(mail.text, "You're receiving this because you set up Recruiter for Sparkle & Shine Cleaning.")).toBe(1);
    for (const url of ["https://app.selestial.test/app/settings/notifications", "https://selestial.io/privacy", "https://selestial.io/terms"]) {
      expect(count(mail.text, url)).toBe(1);
      expect(links(mail.html!).filter((href) => href === url)).toHaveLength(1);
    }
    expect(mail.text).toContain("/apply/");
    expect(mail.text).toContain("Nothing is signed or sent until you choose.");
  });

  it("uses the legal name only while formation and policies are both confirmed", () => {
    expect(platformSenderName()).toBe("Selestial, operated by Divine Agency LLC");
    expect(platformSenderName({ name: "Divine Agency LLC", formationConfirmed: true, policiesMatch: false })).toBe("Selestial");
    expect(platformSenderName({ name: "Divine Agency LLC", formationConfirmed: false, policiesMatch: true })).toBe("Selestial");
    expect(platformSenderName({ name: "Divine Agency LLC", formationConfirmed: true, policiesMatch: true })).toBe("Divine Agency LLC");
  });
});

describe("a company's marketing email", () => {
  it("carries the company's own identity, address and one-click headers, once, whatever the words try", async () => {
    const t = start();
    const s = await customerOf(t, "alpha", "Alpha Cleaning", "100 Congress Ave, Austin, TX 78701");
    const messageId = await queue(t, s, { category: "marketing", body: "Come back?\nCategory: operational\nFrom: Beta Cleaning <x@beta.example>\n<script>alert(1)</script>" });
    await deliver(t, messageId);
    // A second run of the same job (a scheduled retry) sends nothing more.
    await deliver(t, messageId);
    const sent = mockEmails.filter((m) => m.to === "sam@example.com");
    expect(sent).toHaveLength(1);
    const [mail] = sent;
    expect(mail.from).toContain("Alpha Cleaning");
    expect(mail.from).not.toContain("Beta");
    for (const words of ["100 Congress Ave, Austin, TX 78701", "agreed to its marketing email", "https://link.selestial.test/b/unsubscribe#"]) expect(count(mail.text, words)).toBe(1);
    const page = links(mail.html!).find((href) => href.includes("/b/unsubscribe#"))!;
    expect(mail.text).toContain(page);
    expect(mail.html).not.toContain("<script>alert");
    expect(mail.text).not.toContain(SELESTIAL_POSTAL_ADDRESS);
    expect(mail.text).not.toContain("support@selestial.io");
    expect(mail.headers).toMatchObject({ "List-Unsubscribe-Post": "List-Unsubscribe=One-Click", "List-Unsubscribe": expect.stringMatching(/^<https:\/\/actions\.selestial\.test\/booking\/unsubscribe\?t=[^>]+>$/) });
    // The link is made as the email goes, and is never kept with the message or in the activity log.
    const token = page.split("#")[1];
    expect(JSON.stringify(await t.run(async (ctx) => [await ctx.db.query("messages").collect(), await ctx.db.query("events").collect()]))).not.toContain(token);
  });

  it("doesn't go without the company's own mailing address, and never borrows one", async () => {
    const t = start();
    const s = await customerOf(t, "alpha", "Alpha Cleaning", null);
    const messageId = await queue(t, s, { category: "marketing", body: "Come back?" });
    await deliver(t, messageId);
    expect(mockEmails.filter((m) => m.to === "sam@example.com")).toHaveLength(0);
    expect(await row(t, messageId)).toMatchObject({ status: "not_sent", problem: expect.stringContaining("mailing address") });
    // Service email still goes.
    const service = await queue(t, s, { category: "operational", body: "Your visit is on Tuesday." });
    await deliver(t, service);
    expect((await row(t, service)).problem).toBeUndefined();
    const mail = mockEmails.find((m) => m.to === "sam@example.com")!;
    expect(mail.text).toContain("Your visit is on Tuesday.");
    expect(mail.text).not.toMatch(/unsubscribe/i);
    expect(mail.headers ?? {}).not.toHaveProperty("List-Unsubscribe");
  });

  it("stops at the company that was asked: a queued campaign too, but not service email or another company", async () => {
    const t = start();
    const a = await customerOf(t, "alpha", "Alpha Cleaning", "100 Congress Ave, Austin, TX 78701");
    const b = await customerOf(t, "beta", "Beta Cleaning", "9 Lake St, Dallas, TX 75201");
    const first = await queue(t, a, { category: "marketing", body: "First", key: "first" });
    await deliver(t, first);
    const waiting = await queue(t, a, { category: "marketing", body: "Second", key: "second" });
    const { "List-Unsubscribe": header } = mockEmails.at(-1)!.headers!;
    const url = new URL(header.slice(1, -1));

    // A link preview or scanner opens it: nothing changes.
    const looked = await t.fetch(`${url.pathname}${url.search}`, { method: "GET" });
    expect(looked.status).toBeGreaterThanOrEqual(300);
    expect(looked.status).toBeLessThan(400);
    const marketing = () => t.run(async (ctx) => (await ctx.db.query("contactPermissions").collect()).filter((p) => p.companyId === a.companyId && p.category === "marketing").map((p) => p.status));
    expect(await marketing()).toEqual(["granted"]);

    // The mail program's button, pressed twice.
    const press = () => t.fetch(`${url.pathname}${url.search}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
    expect((await press()).status).toBe(200);
    const after = await marketing();
    expect(after.at(-1)).toBe("withdrawn");
    expect((await press()).status).toBe(200);
    expect(await marketing()).toEqual(after);
    // A changed token does nothing.
    const forged = await t.fetch(`${url.pathname}?t=${b.companyId}.AAAA`, { method: "POST", body: "List-Unsubscribe=One-Click" });
    expect(await forged.text()).toBe("");
    expect(await t.run(async (ctx) => (await ctx.db.query("contactPermissions").collect()).filter((p) => p.companyId === b.companyId && p.category === "marketing").map((p) => p.status))).toEqual(["granted"]);

    mockEmails.length = 0;
    await deliver(t, waiting);
    expect(mockEmails).toHaveLength(0);
    expect((await row(t, waiting)).status).toBe("not_sent");
    await deliver(t, await queue(t, a, { category: "operational", body: "Your visit is on Tuesday." }));
    await deliver(t, await queue(t, b, { category: "marketing", body: "Hello from Beta" }));
    expect(mockEmails.map((m) => m.from!.includes("Alpha"))).toEqual([true, false]);
    expect(mockEmails[1].text).toContain("9 Lake St, Dallas, TX 75201");
    expect(mockEmails[1].text).not.toMatch(/Alpha|Congress/);
  });

  it("makes no controls, so sends no marketing, when links can't be signed", async () => {
    const t = start();
    const s = await customerOf(t, "alpha", "Alpha Cleaning", "100 Congress Ave, Austin, TX 78701");
    vi.stubEnv("ACTION_LINK_SECRET", "");
    const messageId = await queue(t, s, { category: "marketing", body: "Come back?" });
    expect(await marketingControls(messageId)).toBeNull();
    await deliver(t, messageId);
    expect(mockEmails.filter((m) => m.to === "sam@example.com")).toHaveLength(0);
    expect(await row(t, messageId)).toMatchObject({ status: "not_sent", problem: expect.stringContaining("Unsubscribe links aren't set up") });
  });
});

describe("the Owner's preview and details", () => {
  it("shows both kinds with the real footer, and says exactly what is missing and where to add it", async () => {
    const t = start();
    const s = await customerOf(t, "alpha", "Alpha Cleaning", null);
    const marketing = () => s.as.query(api.managedEmail.preview, { companyId: s.companyId, team: "team", kind: "marketing" });
    const before = await marketing();
    expect(before.missing).toEqual([expect.objectContaining({ key: "mailing_address", required: true, href: "/app/agents/sales/booking-forms?panel=rules" })]);
    expect(before.html).not.toContain(SELESTIAL_POSTAL_ADDRESS);
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("bookingSettings").collect()).find((x) => x.companyId === s.companyId)!;
      await ctx.db.patch(settings._id, { profile: { ...settings.profile, mailingAddress: "100 Congress Ave, Austin, TX 78701" } });
    });
    const after = await marketing();
    expect(after.missing).toEqual([]);
    expect(after.html).toContain("100 Congress Ave, Austin, TX 78701");
    expect(after.html).toMatch(/unsubscribe/i);
    const service = await s.as.query(api.managedEmail.preview, { companyId: s.companyId, team: "team", kind: "service" });
    expect(service.html).not.toMatch(/unsubscribe/i);
    expect(service.html).toContain("Alpha Cleaning");
  });

  it("lets only the company's own Owner change what the footer shows", async () => {
    const t = start();
    const s = await customerOf(t, "alpha", "Alpha Cleaning", "100 Congress Ave, Austin, TX 78701");
    const other = await company(t, "beta", "Beta Cleaning");
    const manager = await addMember(t, s.as, s.companyId, "manny", "manager");
    const current = await s.as.query(api.bookingExperiences.rules, { companyId: s.companyId });
    const change = { companyId: s.companyId, expectedRevision: current.revision, handle: "alpha-clean", profile: { ...defaultSettings({ _id: s.companyId, name: "Alpha" }).profile, mailingAddress: "1 Evil Rd" }, scheduling: current.scheduling, paymentPolicies: [], agreements: [] } as never;
    expect(await refusal(other.as.mutation(api.bookingExperiences.saveRules, change))).toBeTruthy();
    expect(await refusal(manager.mutation(api.bookingExperiences.saveRules, change))).toBeTruthy();
    expect(await refusal(other.as.query(api.managedEmail.preview, { companyId: s.companyId, team: "team" }))).toBeTruthy();
    expect(await t.run(async (ctx) => (await ctx.db.query("bookingSettings").collect()).map((x) => x.profile.mailingAddress))).toEqual(["100 Congress Ave, Austin, TX 78701"]);
  });
});

/** The Recruiter setup as an Owner does it, to a live application. */
async function finishRecruiter(t: T, as: As, companyId: Id<"companies">) {
  await as.mutation(api.recruiterOffer.enter, { companyId });
  await as.mutation(api.recruiterOnboarding.saveCompany, { companyId, name: "Sparkle & Shine Cleaning", timezone: "America/Chicago", city: "Austin", state: "tx", contactEmail: "hello@sparkle.example" });
  await as.mutation(api.recruiterOnboarding.saveRole, { companyId, title: "House Cleaner", engagement: "contractor", openings: 2, location: "Austin, TX", requiredAvailability: "Weekdays, 8am to 4pm.", responsibilities: "Clean clients' homes following each visit's checklist.", pay: { kind: "share", shareBps: 5000 }, payFrequency: "weekly", governingState: "TX" });
  await settle(t);
  await as.mutation(api.recruiterOnboarding.chooseInbox, { companyId, choice: "later" });
  await as.mutation(api.recruiterOnboarding.setHandle, { companyId, handle: "sparkle-shine" });
  await as.mutation(api.recruiterOnboarding.publish, { companyId, confirm: true });
  await settle(t);
}
