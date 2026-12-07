/**
 * Platform review (P2-111): the claims check compares numbers, as the Owner decided. A claim in copy that states a
 * number (years in business, a star rating, a count of reviews, a percentage, a #1-style rank) is covered only by a
 * confirmed claim of the same kind that states the same number. Wording without a number stays covered by its kind.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, drainScheduled, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import { claimProblems } from "./lib/marketing/claims";
import type { Claim } from "./lib/marketing/spec";

const claim = (kind: Claim["kind"], text: string): Claim => ({ id: `${kind}:${text}`, kind, text, confirmedBy: "m1" as never, confirmedAt: 0 });
const phrases = (text: string, claims: Claim[]) => claimProblems(text, claims).map((p) => `${p.kind}: ${p.phrase}`);

describe("numbers in a claim must match the confirmed claim", () => {
  // P2-111. Before the repair: any confirmed claim of the kind covered any number, so a confirmed "10 years in
  // business" let "30 years" through.
  it("covers years in business only for the number confirmed", () => {
    const confirmed = [claim("years", "10 years in business")];
    expect(phrases("10 years of careful cleaning", confirmed)).toEqual([]);
    expect(phrases("Over 10 years cleaning Austin homes", confirmed)).toEqual([]);
    expect(phrases("10+ years in Austin", confirmed)).toEqual([]);
    expect(phrases("30 years of careful cleaning", confirmed)).toEqual(["years: 30 years"]);
    expect(phrases("Cleaning Austin since 2015", [claim("years", "Cleaning Austin since 2012")])).toEqual(["years: since 2015"]);
    expect(phrases("Cleaning Austin since 2012", [claim("years", "Cleaning Austin since 2012")])).toEqual([]);
  });

  // P2-111. Before the repair: a confirmed rating covered any star rating or review count, and only the first phrase
  // was named.
  it("covers a star rating and a count of reviews only for the numbers confirmed", () => {
    const confirmed = [claim("rating", "4.8 stars from 1,200 Google reviews")];
    expect(phrases("Rated 4.8 stars by our customers", confirmed)).toEqual([]);
    expect(phrases("Rated 5 stars by our customers", confirmed)).toEqual(["rating: 5 stars"]);
    expect(phrases("Over 1200 reviews", confirmed)).toEqual([]);
    expect(phrases("1,200+ reviews and counting", confirmed)).toEqual([]);
    expect(phrases("1,500 reviews and counting", confirmed)).toEqual(["rating: 1,500 reviews"]);
    // With the kind confirmed, every number that differs is named, not only the first.
    expect(phrases("5 stars from 300 reviews", confirmed)).toEqual(["rating: 5 stars", "rating: 300 reviews"]);
    // With nothing of the kind confirmed, one phrase stands for the kind, as before.
    expect(phrases("5 stars from 300 reviews", [])).toEqual(["rating: 5 stars"]);
  });

  // P2-111. Before the repair: a guarantee confirmed without a figure covered "100% satisfaction".
  it("covers a percentage only when the confirmed claim states it", () => {
    expect(phrases("100% satisfaction guaranteed", [claim("guarantee", "Satisfaction guaranteed")])).toEqual(["guarantee: 100% satisf"]);
    expect(phrases("100% satisfaction guaranteed", [claim("guarantee", "100% satisfaction guarantee: we re-clean for free")])).toEqual([]);
  });

  // P2-111. Before the repair: ranks were compared as text, so a confirmed "#1" was found inside "#10".
  it("compares a rank's number as a value, not as text", () => {
    expect(phrases("Austin's #1 house cleaners", [claim("other", "Voted #1 cleaners in Austin, 2024")])).toEqual([]);
    // "#10" contains "#1" as text, but it is another number.
    expect(phrases("Austin's #1 house cleaners", [claim("other", "Ranked #10 cleaners in Texas")])).toEqual(["other: #1"]);
  });

  // P2-111. Before the repair: this already held; it guards the number rule from reaching wording with no number.
  it("keeps wording without a number covered by its kind", () => {
    expect(phrases("Fully insured and bonded", [claim("insured", "Insured for $2,000,000"), claim("bonded", "Bonded")])).toEqual([]);
    expect(phrases("Decades of experience, five-star service", [claim("years", "10 years in business"), claim("rating", "4.8 stars on Google")])).toEqual([]);
    expect(phrases("Rated highly by neighbors", [claim("rating", "4.8 stars on Google")])).toEqual([]);
  });
});

// ── Through approval ─────────────────────────────────────────────────────────────────────────────────

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 3)));
const ENV = { MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test", MARKETING_MODEL: "mock" };

let t: T;
beforeEach(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  t = start();
});
afterEach(async () => {
  await drainScheduled(t);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function setup() {
  const owner = await company(t, "owner-n", "Birch Cleaning");
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  await t.run(async (ctx) => {
    const row = (await ctx.db.get(owner.companyId))!;
    await ctx.db.patch(owner.companyId, { businessSettings: { ...(row.businessSettings ?? {}), serviceAreas: ["78701", "78702"] } });
  });
  const serviceKey = await publish(owner.as, owner.companyId, homeSpec());
  return { ...owner, serviceKey };
}

/** A Google Search campaign with every stage filled in, ready to approve. */
async function filledCampaign(s: Awaited<ReturnType<typeof setup>>, headlines: string[]) {
  const campaignId = await s.as.mutation(api.marketing.createCampaign, { companyId: s.companyId, goal: "more_bookings", serviceKind: "residential_one_time", channel: "google_search" });
  const save = async (edit: Record<string, unknown>) => {
    const view = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId });
    return s.as.mutation(api.marketing.saveStage, { companyId: s.companyId, campaignId, versionId: view.current!.id, revision: view.current!.revision, edit: edit as never });
  };
  await save({ stage: "goal", value: { goal: "more_bookings", serviceKind: "residential_one_time", serviceKeys: [s.serviceKey], why: "Fill weekday openings." } });
  await save({ stage: "audience", value: { postalCodes: ["78701", "78702"], cities: [], who: "Busy households who want a reliable deep clean.", exclusions: [] } });
  await save({ stage: "offer", value: { kind: "fast_quote", headline: "Your price in minutes", terms: "", problem: "No time to clean.", promise: "A spotless home, booked online.", proof: [], callToAction: "Get your price" } });
  await save({ stage: "channel", value: { channel: "google_search", destinationUrl: "https://birch.example.com/book", dailyBudgetCents: 2500, notes: "" } });
  await save({ stage: "creative", value: { primaryTexts: [], headlines, descriptions: ["See your price and book a time that suits you.", "Kitchens, bathrooms and floors, done right."], assetIds: [], keywords: ["house cleaning austin", "deep cleaning service"], negativeKeywords: ["jobs"], keywordMatch: "phrase", callouts: [] } });
  await save({ stage: "tracking", value: { source: "google", medium: "cpc", salesNote: "They saw a fast online price. Answer within 10 minutes.", autoTagging: true, pixel: false } });
  const view = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId });
  return { campaignId, versionId: view.current!.id, revision: view.current!.revision };
}

describe("approving a campaign whose copy states a number", () => {
  // P2-111. Before the repair: approval accepted "30 years" against a confirmed "10 years in business".
  it("refuses a number of years the Owner didn't confirm, and approves the one they did", async () => {
    const s = await setup();
    await s.as.mutation(api.marketing.confirmClaim, { companyId: s.companyId, kind: "years", text: "10 years in business" });

    const wrong = await filledCampaign(s, ["30 years of spotless homes", "Book a deep clean online", "Local, careful cleaners"]);
    expect(await refusal(s.as.mutation(api.marketing.approve, { companyId: s.companyId, ...wrong }))).toMatch(/30 years/);

    const right = await filledCampaign(s, ["Over 10 years in Austin", "Book a deep clean online", "Local, careful cleaners"]);
    await s.as.mutation(api.marketing.approve, { companyId: s.companyId, ...right });
    expect((await t.run((ctx) => ctx.db.get(right.campaignId)))!.approvedVersionId).toBe(right.versionId);
  });
});
