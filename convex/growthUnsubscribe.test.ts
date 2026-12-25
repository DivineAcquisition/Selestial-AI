/**
 * @vitest-environment edge-runtime
 *
 * Every Growth email says who sent it, gives Selestial's postal address and a working way to stop (CAN-SPAM), and
 * carries the one-click Unsubscribe header. The link and the header stop Growth email to that address for good.
 * Mock providers and example.com addresses only: nothing reaches a real person.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { person, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockEmails } from "./lib/messaging/email";
import { SELESTIAL_POSTAL_ADDRESS, growthEmail, growthReason } from "./lib/growth/unsubscribe";

// Thursday 3 December 2026, 11:00 in Chicago: inside the default sending window.
const NOW = Date.UTC(2026, 11, 3, 17);
const SECRET = "test-only-secret-for-action-links-0123456789";
const FORM_SECRET = "test-only-public-form-secret";
const ADMIN = { subject: "growth-admin", email: "admin@selestial.test", name: "Ada Admin" };
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function admin(t: T) {
  await t.run((ctx) => ctx.db.insert("staff", { userId: ADMIN.subject, email: ADMIN.email, name: ADMIN.name, role: "admin", status: "active", addedAt: Date.now(), addedBy: "console", capabilities: [] }));
  return t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
}

async function emailed(t: T) {
  const as = await admin(t);
  const { prospectId } = await as.mutation(api.growth.create, { name: "Lena Ortiz", email: "lena@example.com", source: "direct_outreach" });
  const messageId = await as.mutation(api.growthInbox.send, { prospectId, channel: "email", subject: "Your setup plan", body: "Hi Lena,\n\nHere's the setup plan we talked about." });
  await settle(t);
  return { as, prospectId: prospectId as Id<"prospects">, messageId };
}

const tokenIn = (text: string) => /\/g\/unsubscribe#([A-Za-z0-9_.-]+)/.exec(text)?.[1] ?? null;

describe("growth email opt-out", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.EMAIL_PROVIDER = "mock";
    process.env.ACTION_LINK_SECRET = SECRET;
    process.env.PUBLIC_FORM_SECRET = FORM_SECRET;
    process.env.APP_ORIGIN = "https://app.selestial.test";
    process.env.CONVEX_SITE_URL = "https://deployment.convex.site";
    mockEmails.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["EMAIL_PROVIDER", "ACTION_LINK_SECRET", "PUBLIC_FORM_SECRET", "APP_ORIGIN", "CONVEX_SITE_URL"]) delete process.env[name];
  });

  it("ends every Growth email with the sender, Selestial's postal address and how to stop, with the one-click header", async () => {
    const t = start();
    const { messageId } = await emailed(t);
    const mail = mockEmails.at(-1)!;
    expect(mail.text).toContain("Here's the setup plan we talked about.");
    expect(mail.text).toContain(`Selestial, operated by Divine Agency LLC · ${SELESTIAL_POSTAL_ADDRESS}`);
    expect(mail.text).toMatch(/reply "unsubscribe" or open https:\/\/\S+\/g\/unsubscribe#/);
    expect(mail.html).toContain("7404 Executive Place, Suite 400 #1014, Lanham, MD 20706");
    expect(mail.html).toMatch(/<a href="https:\/\/\S+\/g\/unsubscribe#[^"]+"[^>]*>unsubscribe here<\/a>/);
    expect(mail.headers?.["List-Unsubscribe"]).toMatch(/^<https:\/\/deployment\.convex\.site\/growth\/unsubscribe\?t=/);
    expect(mail.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    // The conversation keeps what the person wrote, not the footer.
    expect((await t.run((ctx) => ctx.db.get(messageId)))!.body).toBe("Hi Lena,\n\nHere's the setup plan we talked about.");
  });

  it("doesn't go at all when no working unsubscribe link can be made", async () => {
    delete process.env.ACTION_LINK_SECRET;
    const t = start();
    const { messageId } = await emailed(t);
    expect(mockEmails).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.get(messageId))).toMatchObject({ status: "blocked", problem: expect.stringContaining("Unsubscribe links aren't set up") });
  });

  it("says why it came from the record alone, and never that a business it found signed up", () => {
    const at = NOW;
    const reason = (channel?: "website" | "booking" | "meta" | "referral" | "direct_outreach" | "import" | "facebook_group" | "loom" | "other") => growthReason(channel ? { firstSource: { channel, at } } : {});
    expect(reason("website")).toContain("contacted Selestial through our website");
    expect(reason("booking")).toContain("booked a call");
    for (const channel of ["direct_outreach", "import", "facebook_group", "loom", "other", undefined] as const) {
      expect(reason(channel)).toBe("Selestial is writing to you about its software for cleaning companies.");
    }
    expect(reason("referral")).not.toMatch(/you (signed up|asked|contacted|agreed)/i);
    const mail = growthEmail("Hi <b>", { reason: reason("import"), pageUrl: "https://selestial.test/g/unsubscribe#a.b" });
    for (const words of [reason("import"), "support@selestial.io", "https://selestial.io/privacy", "https://selestial.io/terms", "https://selestial.test/g/unsubscribe#a.b", SELESTIAL_POSTAL_ADDRESS]) {
      expect(mail.text).toContain(words);
      expect(mail.html).toContain(words);
    }
    expect(mail.html).toContain("Hi &lt;b&gt;");
  });

  it("stops Growth email to that address from the page, once, and shows nothing about the person", async () => {
    const t = start();
    const { as, prospectId } = await emailed(t);
    const token = tokenIn(mockEmails.at(-1)!.text)!;
    expect(await t.query(api.growthUnsubscribe.info, { token })).toEqual({ off: false });
    // A changed token, or a made-up one, opens nothing.
    expect(await t.query(api.growthUnsubscribe.info, { token: `${token}x` })).toBeNull();
    expect(await t.query(api.growthUnsubscribe.info, { token: "abc.def" })).toBeNull();
    expect(await t.mutation(api.growthUnsubscribe.unsubscribe, { secret: FORM_SECRET, token: `${token}x` })).toMatchObject({ ok: false });

    expect(await t.mutation(api.growthUnsubscribe.unsubscribe, { secret: FORM_SECRET, token })).toEqual({ ok: true });
    expect(await t.mutation(api.growthUnsubscribe.unsubscribe, { secret: FORM_SECRET, token })).toEqual({ ok: true });
    expect(await t.query(api.growthUnsubscribe.info, { token })).toEqual({ off: true });
    await t.run(async (ctx) => {
      const suppressed = await ctx.db.query("growthSuppressions").collect();
      expect(suppressed).toHaveLength(1);
      expect(suppressed[0]).toMatchObject({ address: "lena@example.com", channel: "email", prospectId });
      const consent = await ctx.db.query("growthConsentEvents").collect();
      expect(consent.filter((row) => row.source === "unsubscribe_link")).toHaveLength(1);
    });
    // No Growth email reaches them again, not even one a person writes.
    const before = mockEmails.length;
    const again = await as.mutation(api.growthInbox.send, { prospectId, channel: "email", subject: "One more thing", body: "Following up." }).catch((error: Error) => error);
    await settle(t);
    expect(mockEmails.length).toBe(before);
    if (!(again instanceof Error)) expect((await t.run((ctx) => ctx.db.get(again)))!.status).not.toMatch(/sent|delivered/);
  });

  it("stops it from the mail program's own Unsubscribe button too", async () => {
    const t = start();
    const { prospectId } = await emailed(t);
    const token = tokenIn(mockEmails.at(-1)!.text)!;
    await t.mutation(internal.growthUnsubscribe.oneClick, { token });
    expect(await t.query(api.growthUnsubscribe.info, { token })).toEqual({ off: true });
    const prospect = (await t.run((ctx) => ctx.db.get(prospectId)))!;
    expect(JSON.stringify(prospect)).toMatch(/revoked/);
  });

  it("refuses the page's button without the site's secret", async () => {
    const t = start();
    await emailed(t);
    const token = tokenIn(mockEmails.at(-1)!.text)!;
    await expect(t.mutation(api.growthUnsubscribe.unsubscribe, { secret: "wrong", token })).rejects.toThrow();
    expect(await t.query(api.growthUnsubscribe.info, { token })).toEqual({ off: false });
  });
});
