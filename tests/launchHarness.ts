/**
 * A cleaning company ready to launch ads, for the scenario tests (convex/marketingLaunches.test.ts) and the browser
 * demonstration (tests/journey/launch.journey.ts). Everything is made through the product's own functions: the
 * service, the published pages, the forms, the queue, the workers and Sales. Only the ad platforms are stood in for
 * (tests/fakeAds.ts). Dates are relative to the clock the test sets. Nothing here is a real company or person.
 */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { SCOPE } from "../convex/lib/google/features";
import { seal } from "../convex/lib/recruiter/secrets";
import { blankSpec } from "../convex/lib/services/spec";
import { fakeAds, type FakeAds } from "./fakeAds";
import { company, dispatchCleaner, finishFileChecks, type T } from "./harness";
import { homeSpec, publish } from "./salesHarness";
import { billing } from "./setupBilling";

export const LAUNCH_ENV: Record<string, string> = {
  MAILBOX_TOKEN_KEY: btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 5))),
  CONVEX_SITE_URL: "https://deployment.convex.site.test",
  APP_ORIGIN: "https://app.selestial.test",
  LINK_ORIGIN: "https://link.selestial.test",
  ACTION_LINK_SECRET: "test-only-secret-for-action-links-0123456789",
  PUBLIC_FORM_SECRET: "test-form-secret",
  GOOGLE_CLIENT_ID: "client.test",
  GOOGLE_CLIENT_SECRET: "google-secret-not-real",
  GOOGLE_ADS_DEVELOPER_TOKEN: "dev-token-not-real",
  META_MARKETING_APP_ID: "1234567890",
  META_MARKETING_APP_SECRET: "meta-secret-not-real",
  META_WEBHOOK_VERIFY_TOKEN: "a-long-verify-value-1",
  AD_LAUNCHES: "on",
  META_ADS_MANAGEMENT: "on",
  META_LEAD_CAPTURE: "on",
};
export const TIMEZONE = "America/New_York";
export const ZIPS = ["21201", "21202", "21209", "21210", "21211", "21212", "21218", "21230", "21231", "21204", "21286"];
/** A one-pixel picture: enough for the file check and the upload. */
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

export type Maple = Awaited<ReturnType<typeof maple>>;
type Options = { subject?: string; name?: string; google?: number; photo?: boolean; plan?: "essentials" | "operate" | "expand"; cleaners?: number; ads?: FakeAds };

export async function maple(t: T, options: Options = {}) {
  const ads = options.ads ?? fakeAds();
  const { as, companyId } = await company(t, options.subject ?? "owner-a", options.name ?? "Maple Cleaning");
  billing.seed(companyId, { plan: options.plan ?? "operate", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId });
  const memberId = await t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company_user", (q) => q.eq("companyId", companyId)).first())!._id);
  await t.run((ctx) => ctx.db.patch(companyId, { timezone: TIMEZONE }));
  const serviceKey = await publish(as, companyId, homeSpec({ name: "Recurring home cleaning" }));
  await publish(as, companyId, { ...blankSpec("commercial"), name: "Office cleaning", summary: "Evening cleaning for offices.", included: [{ id: "tidy", label: "Tidy", section: "Every visit", requiresPhoto: false }], pricing: { method: "per_area", unit: "sq_ft", rateMillicents: 10_000, laborMinutesPer1000: 30, walkthroughAbove: 20_000 } });
  const handle = (options.name ?? "Maple Cleaning").toLowerCase().replace(/[^a-z]+/g, "-");
  const rules = await as.query(api.bookingExperiences.rules, { companyId });
  await as.mutation(api.bookingExperiences.saveRules, { companyId, expectedRevision: rules.revision, handle, profile: { displayName: options.name ?? "Maple Cleaning", phone: "(410) 555-0100", email: "hello@maple.example", website: "maple.example", brandColor: "#1f6feb", accentColor: "#8e5bff" }, scheduling: { mode: "capacity", noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 }, paymentPolicies: [], agreements: [] } as never);
  for (let i = 0; i < (options.cleaners ?? 2); i += 1) await dispatchCleaner(as, companyId, `Cleaner ${i + 1}`);
  // The two pages people land on. Published directly: publishing has its own checks and its own tests (convex/booking.test.ts).
  await as.mutation(api.bookingExperiences.create, { companyId, kind: "residential", name: "Get a home cleaning price" });
  await as.mutation(api.bookingExperiences.create, { companyId, kind: "commercial", name: "Request a walkthrough" });
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("bookingExperiences").withIndex("by_company_updated", (q) => q.eq("companyId", companyId)).collect()) await ctx.db.patch(row._id, { status: "published", publishedVersion: 1, publishedAt: Date.now(), draftDiffers: false });
  });
  await as.mutation(api.marketing.saveSetup, { companyId, goals: ["more_recurring"], serviceKinds: ["residential_recurring"], focusServiceKeys: [serviceKey], postalCodes: ZIPS, cities: ["Baltimore, MD"], channels: ["google_search"], voice: "Plain and friendly.", avoid: [], prefilled: [] });
  if (options.photo !== false) {
    const id = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob([PNG], { type: "image/png" }));
      return ctx.db.insert("mediaAssets", { companyId, kind: "image", origin: "original", storageId, contentType: "image/png", size: PNG.length, label: "Our office lobby", adApproval: { state: "approved", by: memberId, at: Date.now() }, marketingPermission: { by: memberId, at: Date.now(), note: "Our own office" }, createdAt: Date.now() } as never);
    });
    void id;
    await finishFileChecks(t);
  }
  // An established company: its getting-started setup is behind it.
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("companySetups").collect()) if (row.companyId === companyId) await ctx.db.delete(row._id);
  });
  const s = { t, as, companyId, memberId, serviceKey, handle, ads };
  for (let i = 0; i < (options.google ?? 1); i += 1) await connectGoogle(s, i);
  return s;
}

export async function connectGoogle(s: Pick<Maple, "t" | "companyId" | "memberId">, index = 0) {
  const connectionId = await s.t.run(async (ctx) => {
    const held = await ctx.db.query("googleConnections").withIndex("by_company_feature", (q) => q.eq("companyId", s.companyId).eq("feature", "ads")).first();
    return held?._id ?? (await ctx.db.insert("googleConnections", { companyId: s.companyId, googleSub: "sub", email: "o@maple.test", status: "connected", grantedScopes: [SCOPE.ads], connectedBy: s.memberId, connectedAt: Date.now(), feature: "ads" } as never));
  });
  const sealedRefreshToken = (await seal("refresh-not-real", connectionId))!;
  await s.t.run(async (ctx) => {
    if (!(await ctx.db.query("googleCredentials").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).first())) await ctx.db.insert("googleCredentials", { companyId: s.companyId, connectionId, sealedRefreshToken, createdAt: Date.now() });
    await ctx.db.insert("googleResources", { companyId: s.companyId, connectionId, kind: "ads_account", externalId: index ? "2223334444" : "1234567890", label: index ? "Maple Old Ads" : "Maple Ads", access: "verified", addedBy: s.memberId, createdAt: Date.now() });
  });
}

/** Through Meta's own sign-in and back, for each permission the Owner gives: the ad account, then the Page and its form. */
export async function connectMeta(s: Pick<Maple, "t" | "as" | "companyId">, { form = true, proven = false } = {}) {
  for (const [capability, assetId] of [["ads", "700800900"], ["leads", "55500"]] as const) {
    const { url } = await s.as.mutation(api.marketingMetaAccess.startConnect, { companyId: s.companyId, capability });
    const back = await s.t.fetch(`/oauth/meta/callback?state=${new URL(url).searchParams.get("state")}&code=abc`, { method: "GET", redirect: "manual" });
    const token = new URL(back.headers.get("location")!).searchParams.get("pending");
    if (!token) throw new Error(`Meta didn't connect ${capability}: ${back.headers.get("location")}`);
    await s.as.mutation(api.marketingMetaAccess.confirmConnect, { companyId: s.companyId, token, assetId });
    await work(s.t, 2);
  }
  if (!form) return;
  const { forms } = await s.as.query(api.marketingLeadDelivery.forms, { companyId: s.companyId });
  const row = forms.find((f) => f.metaId === "88010")!;
  await s.as.mutation(api.marketingLeadDelivery.saveForm, { companyId: s.companyId, formId: row.id, mapping: row.mapping, kind: "commercial", followUp: "review", consents: [] });
  if (proven) await s.t.run((ctx) => ctx.db.patch(row.id, { provenAt: Date.now() }));
  await work(s.t, 2);
}

/** Lets the real queue and workers run until nothing is waiting: the one-minute Google tick, and everything scheduled now. */
export async function work(t: T, rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await t.mutation(internal.googleWork.tick, {});
    for (let j = 0; j < 12; j += 1) {
      // The browser demonstration runs on the real clock.
      if (vi.isFakeTimers()) vi.advanceTimersByTime(1);
      else await new Promise((resolve) => setTimeout(resolve, 2));
      await t.finishInProgressScheduledFunctions();
    }
  }
}
/** The five-minute sweep, then its work. */
export async function sweep(t: T) {
  await t.mutation(internal.marketingExecution.sweep, {});
  await t.mutation(internal.marketingLeadDelivery.sweep, {});
  await work(t);
}
/** Moves the clock and runs what the clock would. */
export async function later(t: T, ms: number) {
  vi.setSystemTime(Date.now() + ms);
  await sweep(t);
}

export const view = async (s: Maple, launchId: Id<"marketingLaunches">, as = s.as) => (await as.query(api.marketingLaunches.get, { companyId: s.companyId, launchId }))!;
export async function draft(s: Maple, request: string, as = s.as) {
  const launchId = await as.mutation(api.marketingLaunches.start, { companyId: s.companyId, request });
  await work(s.t);
  return launchId;
}
export async function change(s: Maple, launchId: Id<"marketingLaunches">, words: string, as = s.as) {
  const { version } = await view(s, launchId, as);
  return as.mutation(api.marketingLaunches.revise, { companyId: s.companyId, launchId, version, words });
}
export async function editBy(s: Maple, launchId: Id<"marketingLaunches">, edits: never[] | object[]) {
  const { version } = await view(s, launchId);
  const out = await s.as.mutation(api.marketingLaunches.edit, { companyId: s.companyId, launchId, version, edits: edits as never });
  await work(s.t);
  return out;
}
export async function approve(s: Maple, launchId: Id<"marketingLaunches">) {
  const { key } = await view(s, launchId);
  const out = await s.as.mutation(api.marketingLaunches.approve, { companyId: s.companyId, launchId, key });
  await work(s.t);
  return out;
}
export async function authorize(s: Maple, launchId: Id<"marketingLaunches">, run = true) {
  const { key, terms } = await view(s, launchId);
  const out = await s.as.mutation(api.marketingLaunches.authorize, { companyId: s.companyId, launchId, key, summary: terms.summary });
  if (run) await work(s.t);
  return out;
}
export const at = (v: Awaited<ReturnType<typeof view>>, channel: string) => v.channels.find((c) => c.channel === channel)!;
export async function signed(body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(LAUNCH_ENV.META_MARKETING_APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `sha256=${[...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
/** A lead notice as Meta posts it, through the real webhook address. */
export async function postLead(s: Maple, value: Record<string, string>, signature?: string) {
  const body = JSON.stringify({ object: "page", entry: [{ id: "55500", time: 1, changes: [{ field: "leadgen", value: { page_id: "55500", ...value } }] }] });
  const response = await s.t.fetch("/webhooks/meta/leadgen", { method: "POST", headers: { "x-hub-signature-256": signature ?? (await signed(body)), "content-type": "application/json" }, body });
  await work(s.t);
  return response.status;
}
