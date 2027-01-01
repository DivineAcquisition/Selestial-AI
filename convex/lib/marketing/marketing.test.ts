/**
 * Marketing's pure rules: the claims check, the stage rules and platform limits, the launch package, the
 * funnel's arithmetic (no double counting), the weekly verdict, how a writer's draft is applied, and the content
 * plan's days. No database and no provider.
 */
import { describe, expect, it } from "vitest";

import { applyDraft, writableStages } from "./campaigns";
import { claimProblems } from "./claims";
import { dailyRows, matchedFrom, measure, type MatchedRecords } from "./funnel";
import { csvCell, launchPackage, taggedUrl } from "./launch";
import { weeklyVerdict, weekOf } from "./review";
import { readCapacity } from "./opportunities";
import { plannableMonths, postingDays } from "./runs";
import { emptyMarks, emptyStages, type Claim, type Stages } from "./spec";
import { stageProblems, type RuleContext } from "./stages";

const claim = (kind: Claim["kind"], text: string): Claim => ({ id: kind, kind, text, confirmedBy: "m1" as never, confirmedAt: 0 });
const DAY = 24 * 60 * 60 * 1000;

function ruleContext(patch: Partial<RuleContext> = {}): RuleContext {
  return { serviceAreas: ["78701", "78702"], services: new Map([["std", { name: "Standard clean", fromCents: 12000 }]]), claims: [], assets: new Map(), ...patch };
}

function metaStages(): Stages {
  const stages = emptyStages({ goal: "more_bookings", serviceKind: "residential_one_time", channel: "meta_lead_form" });
  stages.goal.serviceKeys = ["std"];
  stages.audience = { postalCodes: ["78701"], cities: [], who: "Busy households", exclusions: [] };
  stages.offer = { kind: "dollar_off_first", amountCents: 3000, headline: "$30 off your first clean", terms: "New customers only. Ends June 30.", problem: "No time.", promise: "A clean home.", proof: [], callToAction: "Get your quote" };
  stages.channel = { channel: "meta_lead_form", destinationUrl: "", dailyBudgetCents: 2000, notes: "" };
  stages.creative = { primaryTexts: ["Come home to a clean house."], headlines: ["$30 off your first clean"], descriptions: [], cta: "GET_QUOTE", assetIds: ["a1"], leadForm: { intro: "Tell us about your home.", questions: ["How many bedrooms?"], privacyUrl: "https://maple.example.com/privacy", thankYou: "We'll text you a price." }, keywords: [], negativeKeywords: [], callouts: [] };
  stages.tracking = { source: "facebook", medium: "paid_social", salesNote: "They were offered $30 off.", autoTagging: false, pixel: false };
  return stages;
}
const realAsset = new Map([["a1", { generated: false, real: true, permission: true, archived: false, notForAds: false, label: "Kitchen after" }]]);

describe("claims", () => {
  it("lets copy say only what the company confirmed", () => {
    expect(claimProblems("Fully insured and bonded cleaners", []).map((p) => p.kind)).toEqual(["insured", "bonded"]);
    expect(claimProblems("Fully insured and bonded cleaners", [claim("insured", "Fully insured"), claim("bonded", "Bonded")])).toEqual([]);
    expect(claimProblems("Rated 4.9 stars from 200 reviews", []).map((p) => p.kind)).toContain("rating");
    expect(claimProblems("Austin's #1 cleaning company", []).map((p) => p.kind)).toEqual(["other"]);
    expect(claimProblems("10 years of experience", []).map((p) => p.kind)).toEqual(["years"]);
    expect(claimProblems("100% satisfaction guaranteed", []).map((p) => p.kind)).toEqual(["guarantee"]);
    expect(claimProblems("Eco-friendly products", []).map((p) => p.kind)).toEqual(["eco"]);
    expect(claimProblems("A clean home, booked online in minutes.", [])).toEqual([]);
  });

  it("never lets a made-up testimonial or a generated before-and-after through", () => {
    expect(claimProblems('"Best cleaning service we have ever had!" - Sarah', []).map((p) => p.kind)).toContain("quote");
    expect(claimProblems('"Best cleaning service we have ever had!"', [claim("other", '"Best cleaning service we have ever had!" (Google review, Sarah K.)')]).map((p) => p.kind)).not.toContain("quote");
    expect(claimProblems("See our before and after", [], { generatedMedia: true }).map((p) => p.kind)).toEqual(["before_after"]);
    expect(claimProblems("See our before and after", [], { realPhotos: false }).map((p) => p.kind)).toEqual(["before_after"]);
    expect(claimProblems("See our before and after", [], { realPhotos: true })).toEqual([]);
  });
});

describe("stage rules", () => {
  it("accepts a complete Meta lead form campaign with a permitted real photo", () => {
    expect(stageProblems(metaStages(), ruleContext({ assets: realAsset })).filter((p) => p.level === "block")).toEqual([]);
  });

  it("blocks areas outside the service area, offers above the limits, protected traits and a missing privacy link", () => {
    const stages = metaStages();
    stages.audience.postalCodes = ["78701", "90210"];
    stages.audience.who = "Young Christian families";
    stages.offer.amountCents = 9000;
    stages.creative.leadForm!.privacyUrl = "http://insecure.example.com";
    const words = stageProblems(stages, ruleContext({ assets: realAsset, maxDollarOffCents: 5000 })).filter((p) => p.level === "block").map((p) => p.words).join(" | ");
    expect(words).toMatch(/Outside your service area: 90210/);
    expect(words).toMatch(/protected trait/);
    expect(words).toMatch(/more than your limit of \$50/);
    expect(words).toMatch(/privacy policy/);
  });

  it("holds Google Search ads to Google's limits", () => {
    const stages = emptyStages({ goal: "more_bookings", serviceKind: "residential_one_time", channel: "google_search" });
    stages.goal.serviceKeys = ["std"];
    stages.creative.headlines = ["A headline that is far too long for Google Ads", "Two"];
    stages.creative.descriptions = ["One"];
    const words = stageProblems(stages, ruleContext()).filter((p) => p.stage === "creative").map((p) => p.words).join(" | ");
    expect(words).toMatch(/3 to 15 different headlines/);
    expect(words).toMatch(/30 characters or fewer/);
    expect(words).toMatch(/2 to 4 different descriptions/);
    expect(words).toMatch(/keywords/);
  });

  it("refuses generated media for a real-results claim and an asset without permission", () => {
    const stages = metaStages();
    stages.creative.primaryTexts = ["Our before and after speaks for itself."];
    const generated = new Map([["a1", { generated: true, real: false, permission: false, archived: false, notForAds: false, label: "AI kitchen" }]]);
    expect(stageProblems(stages, ruleContext({ assets: generated })).map((p) => p.words).join(" ")).toMatch(/generated images/);
    const unpermitted = new Map([["a1", { generated: false, real: true, permission: false, archived: false, notForAds: false, label: "Job photo" }]]);
    expect(stageProblems(metaStages(), ruleContext({ assets: unpermitted })).map((p) => p.words).join(" ")).toMatch(/marketing permission/);
  });
});

describe("launch package", () => {
  it("tags the destination with the campaign's code and neutralizes spreadsheet formulas", () => {
    expect(taggedUrl("https://maple.example.com/book?ref=x", { source: "google", medium: "cpc", campaign: "sel-abc234" })).toBe("https://maple.example.com/book?ref=x&utm_source=google&utm_medium=cpc&utm_campaign=sel-abc234");
    expect(taggedUrl("http://maple.example.com", { source: "a", medium: "b", campaign: "c" })).toBeNull();
    expect(csvCell("=HYPERLINK(\"x\")")).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell("+1 555")).toBe("'+1 555");
  });

  it("gives Meta every field to copy, a checklist, a guide and what to bring back", () => {
    const pkg = launchPackage({ campaign: { name: "Spring", trackingCode: "sel-abc234", channel: "meta_lead_form" }, version: { number: 2, stages: metaStages(), approvedAt: 0, approvedBy: "Pat" }, company: { name: "Maple", timezone: "America/Chicago" }, services: [{ key: "std", name: "Standard clean" }], assets: [{ id: "a1", label: "Kitchen after", kind: "image", generated: false }] });
    expect(pkg.platform).toBe("meta");
    const fields = pkg.sections.flatMap((s) => s.fields.map((f) => f.value)).join("\n");
    expect(fields).toContain("$30 off your first clean");
    expect(fields).toContain("How many bedrooms?");
    expect(pkg.checklist.length).toBeGreaterThan(3);
    expect(pkg.guide.length).toBeGreaterThan(3);
    expect(pkg.capture.campaign).toBeTruthy();
    expect(pkg.files.map((f) => f.name).some((n) => n.endsWith(".json"))).toBe(true);
  });
});

describe("funnel", () => {
  const records = (patch: Partial<MatchedRecords> = {}): MatchedRecords => ({ touches: [], sessions: new Map(), opportunities: new Map(), bookings: new Map(), jobs: new Map(), ...patch });

  it("takes one row per day, a platform's own over a file's over a person's", () => {
    const rows = dailyRows([
      { source: "manual", day: "2026-12-01", spendCents: 5000, impressions: 0, clicks: 10, platformLeads: 0 },
      { source: "google", day: "2026-12-01", spendCents: 4200, impressions: 900, clicks: 30, platformLeads: 2 },
      { source: "import", day: "2026-12-02", spendCents: 1000, impressions: 100, clicks: 5, platformLeads: 0 },
      { source: "manual", day: "2026-12-02", spendCents: 9999, impressions: 0, clicks: 0, platformLeads: 0 },
    ]);
    expect(rows.map((r) => [r.day, r.source, r.spendCents])).toEqual([
      ["2026-12-01", "google", 4200],
      ["2026-12-02", "import", 1000],
    ]);
  });

  it("counts a job booked through both a booking page and an inquiry once", () => {
    const matched = matchedFrom(
      records({
        touches: [
          { kind: "booking_session", recordId: "s1" },
          { kind: "inquiry", recordId: "o1" },
          { kind: "inquiry", recordId: "o1" },
        ],
        sessions: new Map([["s1", { status: "confirmed", jobId: "j1" }]]),
        opportunities: new Map([["o1", { stage: "won", qualified: true, bookingId: "b1" }]]),
        bookings: new Map([["b1", { status: "confirmed", jobId: "j1" }]]),
        jobs: new Map([["j1", { status: "completed", priceCents: 16000, planId: "p1" }]]),
      }),
    );
    expect(matched).toEqual({ visits: 1, inquiries: 1, qualified: 1, booked: 1, completed: 1, revenueCents: 16000, recurring: 1 });
  });

  it("won't judge too early, and keeps cost per booked job apart from platform leads", () => {
    const now = Date.UTC(2026, 11, 20);
    const early = measure({ rows: [{ source: "meta", day: "2026-12-18", spendCents: 3000, impressions: 1000, clicks: 40, platformLeads: 9 }], records: records(), launchedAt: now - 3 * DAY, now });
    expect(early.readiness).toMatchObject({ judged: false });
    expect(early.readiness.why).toMatch(/Wait for at least 7/);
    const later = measure({ rows: [{ source: "meta", day: "2026-12-01", spendCents: 30000, impressions: 9000, clicks: 300, platformLeads: 20 }], records: records({ touches: [{ kind: "booking_session", recordId: "s1" }], sessions: new Map([["s1", { status: "confirmed", jobId: "j1" }]]), jobs: new Map([["j1", { status: "scheduled", priceCents: 15000 }]]) }), launchedAt: now - 25 * DAY, now });
    expect(later.readiness).toMatchObject({ judged: true, bookingsJudged: true });
    expect(later.costPerBookedCents).toBe(30000);
    // Meta said 20 leads; Selestial matched 1 booking. Neither is added to the other.
    expect(later.reported.platformLeads).toBe(20);
    expect(later.matched.booked).toBe(1);
  });
});

describe("weekly verdict", () => {
  const now = Date.UTC(2026, 11, 20);
  it("says too early, keep, improve or stop from the evidence and the target", () => {
    const early = measure({ rows: [], records: { touches: [], sessions: new Map(), opportunities: new Map(), bookings: new Map(), jobs: new Map() }, launchedAt: now - 2 * DAY, now });
    expect(weeklyVerdict({ measure: early }).verdict).toBe("too_early");
    const silent = measure({ rows: [], records: { touches: [], sessions: new Map(), opportunities: new Map(), bookings: new Map(), jobs: new Map() }, launchedAt: now - 10 * DAY, now });
    expect(weeklyVerdict({ measure: silent }).verdict).toBe("no_data");
    const spentNothing = measure({ rows: [{ source: "google", day: "2026-11-25", spendCents: 40000, impressions: 5000, clicks: 200, platformLeads: 0 }], records: { touches: [], sessions: new Map(), opportunities: new Map(), bookings: new Map(), jobs: new Map() }, launchedAt: now - 25 * DAY, now });
    const stop = weeklyVerdict({ measure: spentNothing });
    expect(stop.verdict).toBe("stop");
    expect(stop.recommendation).toMatch(/Marketing has not changed anything/);
    const booked = measure({ rows: [{ source: "google", day: "2026-11-25", spendCents: 20000, impressions: 5000, clicks: 200, platformLeads: 4 }], records: { touches: [{ kind: "booking_session", recordId: "s1" }, { kind: "booking_session", recordId: "s2" }], sessions: new Map([["s1", { status: "confirmed", jobId: "j1" }], ["s2", { status: "confirmed", jobId: "j2" }]]), opportunities: new Map(), bookings: new Map(), jobs: new Map([["j1", { status: "completed", priceCents: 20000 }], ["j2", { status: "scheduled", priceCents: 20000 }]]) }, launchedAt: now - 25 * DAY, now });
    expect(weeklyVerdict({ measure: booked, targetCostPerBookedCents: 12000 }).verdict).toBe("keep");
    expect(weeklyVerdict({ measure: booked, targetCostPerBookedCents: 5000 }).verdict).toBe("improve");
  });

  it("names the week by its Monday", () => {
    expect(weekOf("2026-12-06")).toBe("2026-11-30");
    expect(weekOf("2026-11-30")).toBe("2026-11-30");
  });
});

describe("applying a draft", () => {
  it("writes only stages a person hasn't written, and cleans what it writes", () => {
    const stages = emptyStages({ goal: "more_bookings", channel: "google_search" });
    stages.audience.who = "Written by a person";
    const marks = emptyMarks(0);
    marks.audience = { state: "edited", by: "person", at: 1 };
    const writable = writableStages(marks);
    expect(writable).not.toContain("audience");
    expect(writable).not.toContain("review");
    const applied = applyDraft(stages, marks, { audienceWho: "Overwritten", offer: { kind: "nonsense", headline: "  A   headline  ", terms: "", problem: "", promise: "Clean", proof: [], callToAction: "Book" }, creative: { primaryTexts: [], headlines: ["One", "Two", "Three"], descriptions: ["D1", "D2"], keywords: ["House Cleaning"], negativeKeywords: [], callouts: [] } }, writable, 5);
    expect(applied.stages.audience.who).toBe("Written by a person");
    expect(applied.stages.offer.headline).toBe("A headline");
    expect(applied.stages.offer.kind).toBeUndefined();
    expect(applied.stages.creative.keywords).toEqual(["house cleaning"]);
    expect(applied.changed).toEqual(expect.arrayContaining(["offer", "creative"]));
    expect(applied.marks.creative).toEqual({ state: "drafted", by: "agent", at: 5 });
  });
});

describe("content plan days", () => {
  it("spreads posts from tomorrow to the month's end, and plans only this month and the next two", () => {
    const days = postingDays("2026-12", 3, "2026-12-05");
    expect(days[0] > "2026-12-05").toBe(true);
    expect(days.length).toBe(Math.round((26 / 7) * 3));
    expect(postingDays("2026-11", 3, "2026-12-05")).toEqual([]);
    expect(plannableMonths(Date.UTC(2026, 11, 5, 12), "America/Chicago")).toEqual(["2026-12", "2027-01", "2027-02"]);
  });
});

describe("the days ahead, as the booking check answers them", () => {
  const day = (state: "fits" | "tight" | "full" | "closed" | "unknown", index: number) => ({ startsAt: index * DAY, state });
  it("counts only the days that could be judged", () => {
    expect(readCapacity((["fits", "tight", "full", "closed", "unknown"] as const).map(day))).toMatchObject({ days: 4, fits: 1, tight: 1, full: 2 });
  });
  it("says nothing when only closed days are known", () => {
    expect(readCapacity((["closed", "unknown", "unknown"] as const).map(day))).toBeNull();
    expect(readCapacity((["closed", "closed"] as const).map(day))).toMatchObject({ days: 2, full: 2 });
  });
});
