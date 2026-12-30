/**
 * @vitest-environment edge-runtime
 *
 * Email branding (docs/email/08-branding.md) through the real outbox: who may change it, that one company never reaches
 * another's, what an uploaded logo has to be, that a company with none sends exactly what it sent before, that a retry
 * looks like the first try, and that nothing chosen can take a line out of the footer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, finishFileChecks, refusal, staffWith, start, TEST_LINK_SECRET, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { defaultSettings } from "./lib/booking/settings";
import { colorProblem, DEFAULT_CHOICES, readableColor, withBranding, type BrandingChoices } from "./lib/email/branding";
import { companyLetter, type CompanyBrand } from "./lib/email/templates/company";
import { describeEvents } from "./lib/eventWords";
import { activityTitle } from "../src/lib/app/activity";
import { mockEmails } from "./lib/messaging/email";

const NOW = Date.UTC(2026, 11, 29, 17, 0);
const ADDRESS = "1 Market St, San Francisco, CA 94105";
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("EMAIL_PROVIDER", "mock");
  vi.stubEnv("ACTION_LINK_SECRET", TEST_LINK_SECRET);
  vi.stubEnv("APP_ORIGIN", "https://app.selestial.test");
  vi.stubEnv("LINK_ORIGIN", "https://link.selestial.test");
  vi.stubEnv("SALES_REPLY_DOMAIN", "reply.selestial.test");
  mockEmails.length = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** A company with a customer who agreed to email, a public mailing address and a brand color. */
async function made(t: T, subject = "owner-a", name = "Alpha Cleaning", email = "sam@example.com") {
  const c = await company(t, subject, name);
  const customerId = await c.as.mutation(api.customers.create, { companyId: c.companyId, name: "Sam Rivera", kind: "home", email });
  await c.as.mutation(api.compliance.updateMessaging, { companyId: c.companyId, emailFromAddress: `hello@${subject}.example`, quietHours: null });
  await t.run(async (ctx) => {
    const settings = defaultSettings((await ctx.db.get(c.companyId))!);
    await ctx.db.insert("bookingSettings", { ...settings, profile: { ...settings.profile, displayName: name, brandColor: "#0B5D3B", mailingAddress: ADDRESS } });
    for (const category of ["marketing", "operational"] as const) await ctx.db.insert("contactPermissions", { companyId: c.companyId, recipient: { kind: "customer", id: customerId }, channel: "email", category, status: "granted", source: "web_form", recordedBy: { kind: "system" }, at: Date.now() });
  });
  return { ...c, customerId, email, t };
}
type Made = Awaited<ReturnType<typeof made>>;

let serial = 0;
/** A queued email to the customer, as an agent leaves it. */
async function queue(s: Made, input: { purpose?: "customer_message" | "invoice_sent" | "return_offer"; body?: string } = {}) {
  serial += 1;
  const to = s.email;
  const { purpose = "invoice_sent", body = "Hi Sam,\n\nHere is your invoice.\n\nhttps://pay.example/1\n\nMore at https://alpha.example/help." } = input;
  return s.t.run(async (ctx) => {
    const messageId = await ctx.db.insert("messages", { companyId: s.companyId, purpose, channel: "email", to, customerId: s.customerId, subject: "Hello", body, dedupeKey: `branding-${serial}`, status: "queued", attempts: 0, queuedAt: Date.now() });
    await ctx.db.insert("sendIntents", { companyId: s.companyId, messageId, recipient: { kind: "customer", id: s.customerId }, address: to, channel: "email", category: purpose === "return_offer" ? "marketing" : "operational", origin: "agent", agent: "retention", at: Date.now() });
    return messageId;
  });
}
const deliver = (t: T, messageId: Id<"messages">) => t.action(internal.messaging.deliver, { messageId });
const save = (s: Made, choices: Partial<BrandingChoices> & { logo?: Id<"_storage"> }, baseRevision = 0) => s.as.mutation(api.emailBranding.save, { companyId: s.companyId, baseRevision, choices: { ...DEFAULT_CHOICES, ...choices } });
const get = (s: Made) => s.as.query(api.emailBranding.get, { companyId: s.companyId });
const store = (t: T, type = "image/png", bytes: Uint8Array = PNG) => t.run(async (ctx) => ctx.storage.store(new Blob([bytes as BlobPart], { type })));

describe("saving", () => {
  it("starts empty, saves, reopens, records what changed in words, and refuses a page opened before a newer save", async () => {
    const s = await made(start());
    expect(await get(s)).toMatchObject({ canEdit: true, revision: 0, saved: null, brands: { customer: { accent: "#0B5D3B", address: ADDRESS } } });
    expect(await save(s, { accent: " #1f3a93 ", layout: "banner" })).toEqual({ revision: 1 });
    expect(await get(s)).toMatchObject({ revision: 1, saved: { accent: "#1F3A93", layout: "banner", logoSource: "company" }, savedBy: "owner-a" });
    expect(await refusal(save(s, { header: "dark" }, 0))).toMatch(/Someone else changed/);
    // Saving the same thing again writes nothing.
    expect(await save(s, { accent: "#1F3A93", layout: "banner" }, 1)).toEqual({ revision: 1 });
    const events = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => row.type === "company.email_branding_changed"));
    expect(events.map((row) => row.data)).toEqual([{ revision: 1, changed: "logo, colors, header, layout, logo position" }]);
    const { events: shown } = await s.t.run(async (ctx) => ({ events: await describeEvents(ctx, (await ctx.db.get(s.companyId))!, events, Date.now()) }));
    expect(shown[0]).toMatchObject({ described: true, text: "changed how the company's email looks" });
    expect(activityTitle("company.email_branding_changed").title).toBe("Email branding changed");
  });

  it("is the Owner's to change, a Manager's to read, and nobody else's", async () => {
    const s = await made(start());
    const manager = await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    const office = await addMember(s.t, s.as, s.companyId, "office-a", "office");
    expect(await manager.query(api.emailBranding.get, { companyId: s.companyId })).toMatchObject({ canEdit: false });
    const args = { companyId: s.companyId, baseRevision: 0, choices: { ...DEFAULT_CHOICES } };
    expect(await refusal(manager.mutation(api.emailBranding.save, args))).toBe("Not allowed.");
    expect(await refusal(manager.mutation(api.emailBranding.uploadUrl, { companyId: s.companyId }))).toBe("Not allowed.");
    expect(await refusal(manager.mutation(api.emailBranding.checkLogo, { companyId: s.companyId, storageId: await store(s.t) }))).toBe("Not allowed.");
    expect(await refusal(office.query(api.emailBranding.get, { companyId: s.companyId }))).toBe("Not allowed.");
    // Someone from another company reaches none of it.
    const other = await made(s.t, "owner-b", "Bravo Cleaning");
    await save(s, { accent: "#1F3A93" });
    expect(await refusal(other.as.query(api.emailBranding.get, { companyId: s.companyId }))).toBeTruthy();
    expect(await refusal(other.as.mutation(api.emailBranding.save, { ...args, baseRevision: 1 }))).toBeTruthy();
    expect(await get(other)).toMatchObject({ saved: null, revision: 0 });
  });

  it("refuses colors nobody could read, anything that isn't a color, and a chosen logo that isn't there", async () => {
    const s = await made(start());
    expect(await refusal(save(s, { accent: "#FFFF66" }))).toMatch(/too light/);
    expect(await refusal(save(s, { button: "red" }))).toMatch(/must be a color/);
    expect(await refusal(save(s, { accent: '#000000;}"><script>' }))).toMatch(/must be a color/);
    expect(await refusal(save(s, { logoSource: "custom" }))).toMatch(/Upload a logo/);
    expect(await s.t.run((ctx) => ctx.db.query("emailBranding").collect())).toEqual([]);
    // Readable on the email's tinted page as well as on its white card.
    for (const hex of ["#6838EF", "#0B5D3B", "#1F3A93"]) expect(readableColor(hex), hex).toBe(true);
    expect(colorProblem("#767676", "The accent color")).toMatch(/too light/);
  });
});

describe("the logo", () => {
  it("is held until its check is done, then used, and only ever this company's own picture", async () => {
    const s = await made(start());
    const other = await made(s.t, "owner-b", "Bravo Cleaning");
    const logo = await store(s.t);
    await s.as.mutation(api.emailBranding.checkLogo, { companyId: s.companyId, storageId: logo });
    expect(await s.as.query(api.emailBranding.logo, { companyId: s.companyId, storageId: logo })).toMatchObject({ gate: "checking", url: null });
    expect(await refusal(save(s, { logoSource: "custom", logo }))).toMatch(/still checking/);
    await finishFileChecks(s.t);
    const ready = await s.as.query(api.emailBranding.logo, { companyId: s.companyId, storageId: logo });
    expect(ready).toMatchObject({ gate: "ready" });
    await save(s, { logoSource: "custom", logo });
    const messageId = await queue(s);
    await deliver(s.t, messageId);
    expect(mockEmails.at(-1)!.html).toContain(`<img src="${ready.url!.replace(/&/g, "&amp;")}" height="40" alt="Alpha Cleaning"`);

    // Bravo can't look at it, register it or save it.
    expect(await refusal(other.as.query(api.emailBranding.logo, { companyId: other.companyId, storageId: logo }))).toBe("Not found.");
    expect(await refusal(other.as.mutation(api.emailBranding.checkLogo, { companyId: other.companyId, storageId: logo }))).toMatch(/wasn't found/);
    expect(await refusal(save(other, { logoSource: "custom", logo }))).toMatch(/wasn't found/);
  });

  it("is a PNG, JPEG or WebP under 2 MB, and what it says it is", async () => {
    const s = await made(start());
    const check = async (id: Id<"_storage">) => refusal(s.as.mutation(api.emailBranding.checkLogo, { companyId: s.companyId, storageId: id }));
    expect(await check(await store(s.t, "image/svg+xml", new TextEncoder().encode("<svg onload=alert(1)>")))).toMatch(/PNG, JPEG or WebP/);
    expect(await check(await store(s.t, "image/gif"))).toMatch(/PNG, JPEG or WebP/);
    expect(await check(await store(s.t, "image/png", new Uint8Array(2 * 1024 * 1024 + 1)))).toMatch(/under 2 MB/);
    // Called a PNG, but a page inside: the check refuses it, and it can't be saved.
    const fake = await store(s.t, "image/png", new TextEncoder().encode("<html><script>alert(1)</script></html>"));
    await s.as.mutation(api.emailBranding.checkLogo, { companyId: s.companyId, storageId: fake });
    await finishFileChecks(s.t);
    expect(await refusal(save(s, { logoSource: "custom", logo: fake }))).toMatch(/couldn't use that logo/);
  });
});

describe("deleting the company", () => {
  it("takes every save and every uploaded logo with it, and leaves another company's alone", async () => {
    const s = await made(start());
    const other = await made(s.t, "owner-b", "Bravo Cleaning");
    const branded = async (one: Made, revision: number) => {
      const logo = await store(s.t);
      await one.as.mutation(api.emailBranding.checkLogo, { companyId: one.companyId, storageId: logo });
      await finishFileChecks(s.t);
      await save(one, { logoSource: "custom", logo }, revision);
      return logo;
    };
    // The first logo was replaced: it stays for the email already sent with it, until the company goes.
    const [first, second, theirs] = [await branded(s, 0), await branded(s, 1), await branded(other, 0)];
    const { reference } = await s.as.mutation(api.dataRights.requestCompanyDeletion, { companyId: s.companyId });
    const requestId = await s.t.run(async (ctx) => (await ctx.db.query("trustRequests").withIndex("by_reference", (q) => q.eq("reference", reference)).unique())!._id);
    const staff = { subject: "user_destroyer", email: "destroyer@selestial.example", name: "Dee Stroyer", emailVerified: true, fva: [1, 1] };
    await staffWith(s.t, staff, ["records.destroy"]);
    await s.t.withIdentity(staff).mutation(api.companyDeletion.start, { requestId, confirmName: "Alpha Cleaning" });
    await settle(s.t);
    const left = await s.t.run(async (ctx) => ({ files: await Promise.all([first, second, theirs].map(async (id) => (await ctx.db.system.get(id)) !== null)), rows: (await ctx.db.query("emailBranding").collect()).map((row) => row.companyId) }));
    expect(left).toEqual({ files: [false, false, true], rows: [other.companyId] });
  });
});

describe("email that goes out", () => {
  it("is exactly what it was for a company that set nothing, and after going back to the standard look", async () => {
    const s = await made(start());
    const first = await queue(s);
    await deliver(s.t, first);
    const before = mockEmails.at(-1)!;
    expect((await s.t.run((ctx) => ctx.db.get(first)))!.brandingId).toBeUndefined();
    expect(await s.t.run((ctx) => ctx.db.query("emailBranding").collect())).toEqual([]);

    await save(s, { accent: "#1F3A93", layout: "letter", header: "dark" });
    await deliver(s.t, await queue(s));
    expect(mockEmails.at(-1)!.html).not.toBe(before.html);
    await save(s, {}, 1);
    await deliver(s.t, await queue(s));
    expect(mockEmails.at(-1)).toMatchObject({ html: before.html, text: before.text, from: before.from });
  });

  it("wears the look, the words and the sender unchanged, with the address and the way to stop still there in every layout", async () => {
    const s = await made(start());
    await deliver(s.t, await queue(s, { purpose: "return_offer" }));
    const plain = mockEmails.at(-1)!;
    let revision = 0;
    for (const layout of ["classic", "banner", "letter"] as const)
      for (const header of ["light", "dark"] as const) {
        ({ revision } = await save(s, { layout, header, logoAlign: "center", logoSource: "none", accent: "#1F3A93", button: "#7A1F5C" }, revision));
        await deliver(s.t, await queue(s, { purpose: "return_offer" }));
        const sent = mockEmails.at(-1)!;
        const mail = { ...sent, html: sent.html! };
        const name = `${layout} ${header}`;
        expect(mail.from, name).toBe(plain.from);
        for (const words of [ADDRESS, "Unsubscribe", "agreed to its marketing email", "Powered by Selestial"]) {
          expect(mail.html, name).toContain(words);
          expect(mail.text, name).toContain(words);
        }
        expect(mail.html, name).toContain("background-color:#7A1F5C");
        expect(mail.html, name).toContain("color:#1F3A93;text-decoration:underline");
        // One header, the company's name, and no button or color of the old look left.
        expect(mail.html.split("Alpha Cleaning</span>").length - 1, name).toBe(1);
        expect(mail.html, name).not.toContain("#0B5D3B");
      }
  });

  it("looks the same on a retry as on the first try, whatever is saved in between", async () => {
    // The mock service fails twice for these addresses, then takes the email.
    const s = await made(start(), "owner-a", "Alpha Cleaning", "flaky-sam@example.com");
    const attempts = () => mockEmails.filter((row) => row.to === s.email).map((row) => row.html);
    // First try with no branding: the retries have none either.
    await deliver(s.t, await queue(s));
    await save(s, { accent: "#1F3A93" });
    await settle(s.t);
    expect(attempts()).toHaveLength(3);
    expect(new Set(attempts()).size).toBe(1);
    expect(attempts()[0]).not.toContain("#1F3A93");

    mockEmails.length = 0;
    const branded = await queue(s);
    await deliver(s.t, branded);
    await save(s, { accent: "#7A1F5C", layout: "letter" }, 1);
    await settle(s.t);
    expect(attempts()).toHaveLength(3);
    expect(new Set(attempts()).size).toBe(1);
    expect(attempts()[2]).toContain("#1F3A93");
    expect((await s.t.run(async (ctx) => ctx.db.get((await ctx.db.get(branded))!.brandingId!)))!.revision).toBe(1);
  });

  it("one company's branding never shows on another's email", async () => {
    const s = await made(start());
    const other = await made(s.t, "owner-b", "Bravo Cleaning");
    await save(s, { accent: "#1F3A93", layout: "banner" });
    await deliver(s.t, await queue(other));
    expect(mockEmails.at(-1)!.html).not.toMatch(/#1F3A93|sx-band"/);
    // Even a message pointed at another company's save goes without it.
    const id = await queue(other);
    await s.t.run(async (ctx) => ctx.db.patch(id, { brandingId: (await ctx.db.query("emailBranding").first())!._id }));
    await deliver(s.t, id);
    expect(mockEmails.at(-1)!.html).not.toMatch(/#1F3A93|sx-band"/);
  });

  it("shows in the Business email preview and in the Owner's own free test, which goes nowhere else", async () => {
    const s = await made(start());
    await save(s, { accent: "#1F3A93", button: "#7A1F5C", layout: "banner", header: "dark" });
    expect((await s.as.query(api.managedEmail.preview, { companyId: s.companyId, team: "team" })).html).toContain("sx-band");
    expect((await get(s)).test).toEqual({ ok: true });
    const sent = await s.as.mutation(api.managedEmail.sendTest, { companyId: s.companyId, clientKey: "branding-test-1", show: "branding" });
    expect(sent).toMatchObject({ to: "owner-a@example.com", problem: null });
    await settle(s.t);
    const mail = mockEmails.filter((row) => row.subject === "[Test] Your email branding");
    expect(mail).toHaveLength(1);
    expect(mail[0].to).toBe("owner-a@example.com");
    expect(mail[0].html).toContain('href="https://app.selestial.test/app/settings/email-branding"');
    expect(mail[0].html).toContain("background-color:#7A1F5C");
    expect(await s.t.run(async (ctx) => (await ctx.db.query("messagingCharges").collect()).length)).toBe(0);
  });

  it("samples say why, and use the button, that the real email of that kind has", async () => {
    const s = await made(start());
    const { samples } = await get(s);
    expect(samples.map((row) => [row.id, row.action, row.attribution, row.unsubscribeUrl !== null])).toEqual([
      ["booking", "Manage booking", "powered", false],
      ["proposal", "Review the proposal", "powered", false],
      ["invoice", "View invoice", "powered", false],
      ["return_offer", "See the offer", "powered", true],
      ["application", null, "via", false],
    ]);
    for (const row of samples) expect(row.reason, row.id).toMatch(/^You're getting this because .*Alpha Cleaning/);
  });
});

describe("the renderer", () => {
  const letter = { text: "Hi.\n\nhttps://example.com/a\n\nSee https://example.com/b", reason: "Why you got this.", action: "Open", unsubscribeUrl: "https://example.com/stop" };
  const brand: CompanyBrand = { name: `<b>Smith & "Sons"</b>`, accent: "#0B5D3B", address: ADDRESS, logoUrl: "https://files.example/logo.png" };
  const all = (["classic", "banner", "letter"] as const).flatMap((layout) => (["light", "dark"] as const).flatMap((header) => (["left", "center"] as const).flatMap((logoAlign) => (["company", "custom", "none"] as const).map((logoSource) => ({ layout, header, logoAlign, logoSource })))));

  it("escapes the company's name in every look, and shows it when pictures are off", () => {
    for (const choices of all) {
      const { html } = companyLetter({ brand: withBranding(brand, choices, "https://files.example/other.png"), ...letter });
      expect(html).not.toContain("<b>Smith");
      if (choices.logoSource === "none") expect(html).toContain("&lt;b&gt;Smith &amp; &quot;Sons&quot;&lt;/b&gt;</span>");
      else expect(html).toContain('alt="&lt;b&gt;Smith &amp; &quot;Sons&quot;&lt;/b&gt;"');
      for (const words of ["Why you got this.", ADDRESS, "https://example.com/stop"]) expect(html).toContain(words);
      expect(html.match(/<table/g)!.length).toBe(html.match(/<\/table>/g)!.length);
    }
  });

  it("changes only the look: the plain text is the same whatever is chosen", () => {
    const plain = companyLetter({ brand, ...letter }).text;
    for (const choices of all) expect(companyLetter({ brand: withBranding(brand, { ...choices, accent: "#1F3A93" }, null), ...letter }).text).toBe(plain);
    expect(companyLetter({ brand: withBranding(brand, DEFAULT_CHOICES, null), ...letter })).toEqual(companyLetter({ brand, ...letter }));
  });

  it("never puts an address that isn't a web address in the logo", () => {
    const { html } = companyLetter({ brand: withBranding({ ...brand, logoUrl: null }, { ...DEFAULT_CHOICES, logoSource: "custom" }, 'javascript:alert(1)"'), ...letter });
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<img");
  });
});
