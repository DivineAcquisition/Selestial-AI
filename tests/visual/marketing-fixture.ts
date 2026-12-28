/** Made-up records for the Marketing pages (docs/marketing/03-pages.md): no real company, customer, ad or price. */
import { emptyMarks, emptyStages, STAGE_WORDS, type Channel, type Goal, type ServiceKind, type Stages } from "../../convex/lib/marketing/spec";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ok = { ok: true as const };
/** The drawings stand in for the company's photos: the app shows them the way it shows a real one. */
const photo = (room: string, label: string, generated = false) => ({ url: `/art/rooms/${room}.svg`, label, generated, video: false });
const ad = (extra: Record<string, unknown> = {}) => ({ text: "", headline: "", description: "", button: null, keyword: "", dailyCents: null, host: "", picture: null, ...extra });
const off = { status: "not_connected", source: "none", words: "No connection to read it from" };
const active = (now: number) => ({ status: "active", source: "google", checkedAt: now - 2 * HOUR, words: "Running" });

const row = (now: number, id: string, name: string, state: string, extra: Record<string, unknown> = {}) => ({
  id, name, goal: "more_bookings", goalWords: "More booked cleanings", channel: "meta_to_booking", channelWords: "Meta ads to your booking page", state,
  stateWords: { draft: "Draft", in_review: "Waiting for approval", approved: "Approved", launched: "Launched by you", ended: "Ended", archived: "Archived" }[state], platform: off, trackingCode: `sel-${id.slice(-5)}`,
  version: { number: 2, state: state === "in_review" ? "in_review" : state === "draft" ? "draft" : "approved", origin: "agent" }, approved: state !== "draft" && state !== "in_review", launchedAt: state === "launched" ? now - 21 * DAY : null, updatedAt: now - 3 * HOUR, offer: null, ...extra,
});

const rows = (now: number) => [
  row(now, "camp00move", "Move-out cleans", "in_review", { ad: ad({ text: "Moving out? We'll get the place ready to hand back.", headline: "Move-out cleaning from $320", button: "Book now", dailyCents: 1500, picture: photo("move", "Empty flat, Oak St") }), offer: { kind: "fast_quote", kindWords: "No discount: a fast quote or a published price", headline: "Your price in a minute", terms: "Homes up to 4 bedrooms.", expiresOn: null, amountCents: null, percent: null, addOn: null } }),
  row(now, "camp0weekly", "Every-week homes", "approved", { goal: "more_recurring", ad: ad({ text: "Come home to clean, every week.", headline: "10% off your weekly plan", button: "Get quote", dailyCents: 1000, picture: photo("living", "Living room after") }), offer: { kind: "percent_off_recurring", kindWords: "A recurring-plan discount", headline: "10% off your weekly plan", terms: "", expiresOn: "2027-01-31", amountCents: null, percent: 10, addOn: null } }),
  row(now, "camp00deep", "Deep cleans, Evanston", "launched", { channel: "google_search", channelWords: "Google Search ads", platform: active(now), ad: ad({ headline: "Deep Cleaning in Evanston", description: "See your price now. Pick a day online.", keyword: "deep cleaning near me", dailyCents: 1500, host: "harborclean.example" }), offer: { kind: "dollar_off_first", kindWords: "A dollar amount off the first clean", headline: "$25 off your first deep clean", terms: "New customers only.", expiresOn: null, amountCents: 2500, percent: null, addOn: null } }),
  row(now, "camp0window", "Window cleaning", "launched", { ad: ad({ text: "Same window, one hour later.", headline: "Windows you can see through", button: "Learn more", dailyCents: 1000, picture: photo("window", "Lake Ave windows") }) }),
  row(now, "camp0office", "Small offices", "draft", { goal: "commercial_accounts", ad: ad({}), version: { number: 1, state: "draft", origin: "person" } }),
];

const funnel = (spendCents: number, clicks: number, impressions: number, matched: Record<string, number>, judged = true) => ({
  reported: { spendCents, impressions, clicks, platformLeads: 24, days: spendCents ? 21 : 0, sources: spendCents ? ["google"] : [], firstDay: "2026-11-23", lastDay: "2026-12-13" },
  matched: { visits: 140, inquiries: 21, qualified: 14, booked: 9, completed: 7, revenueCents: 194_000, recurring: 2, ...matched },
  costPerBookedCents: matched.booked ? Math.round(spendCents / matched.booked) : null, costPerQualifiedCents: matched.qualified ? Math.round(spendCents / matched.qualified) : null, notes: [],
  readiness: { judged, bookingsJudged: judged, why: judged ? null : "It has run 3 days. Wait for at least 7.", daysRunning: judged ? 21 : 3 },
});
const deep = () => funnel(26_100, 186, 4_120, { booked: 9, qualified: 14 });

const steps = (now: number) => [
  { _id: "s1", kind: "adjust_budget", state: "done", previous: "$10.00 a day", next: "$15.00 a day", createdAt: now - 6 * DAY, reason: "Nine bookings at under $30 each.", metrics: "$261 spent, 9 booked", expected: "More of the same searches", requestedBy: "member", authority: { level: null, approved: true, authorization: true }, result: "Google confirmed it.", actual: null },
  { _id: "s2", kind: "activate", state: "done", previous: "Paused", next: "Running", createdAt: now - 21 * DAY, reason: "The Owner turned it on.", metrics: null, expected: null, requestedBy: "member", authority: { level: null, approved: true, authorization: true }, result: null, actual: null },
];

type Extra = { stages?: Partial<{ [S in keyof Stages]: Partial<Stages[S]> }>; problems?: { stage: string; level: "block" | "warn"; words: string }[]; [key: string]: unknown };
/** One campaign as `marketing.campaign` answers it. */
function campaign(now: number, base: ReturnType<typeof row>, goal: Goal, serviceKind: ServiceKind, channel: Channel, extra: Extra = {}) {
  const stages = emptyStages({ goal, serviceKind, channel });
  for (const [stage, value] of Object.entries(extra.stages ?? {})) Object.assign(stages[stage as keyof Stages], value);
  const problems = extra.problems ?? [];
  const rest: Record<string, unknown> = { ...extra };
  delete rest.stages;
  delete rest.problems;
  const number = 2;
  return {
    campaign: { ...base, launch: null, approvedAt: null, approvedBy: null, endedAt: null, copiedFrom: null, createdAt: now - 30 * DAY },
    current: { id: "ver2", number, state: base.version.state, origin: base.version.origin, stages, marks: Object.fromEntries(Object.entries(emptyMarks(now)).map(([key, mark]) => [key, { ...mark, state: "drafted", by: "agent" }])), revision: 4, note: null, submittedAt: base.state === "in_review" ? now - HOUR : null },
    approved: null, versions: [{ id: "ver2", number: 2, state: base.version.state, origin: "agent", note: "New headline", createdAt: now - 3 * HOUR, createdBy: "Dana", approvedAt: null }, { id: "ver1", number: 1, state: "superseded", origin: "person", note: null, createdAt: now - 9 * DAY, createdBy: "Dana", approvedAt: null }],
    problems, complete: Object.fromEntries(Object.keys(STAGE_WORDS).map((stage) => [stage, !problems.some((p) => p.stage === stage && p.level === "block")])), stageWords: STAGE_WORDS,
    package: null, funnel: null, runs: [], reviews: [], handoffs: [], services: [{ key: "deep", name: "Deep clean", category: "residential", fromCents: 26_000 }, { key: "move", name: "Move-out clean", category: "residential", fromCents: 32_000 }],
    assets: [], ad: (base as unknown as { ad: unknown }).ad, approvedAd: null, serviceAreas: ["60201", "60202", "60091", "60093"], drafterReady: true, canEdit: true, access: { workspace: ok, agent: ok }, ...rest,
  };
}

const pack = (now: number) => ({
  platform: "meta", channel: "meta_to_booking", channelWords: "Meta ads to your booking page", title: "Every-week homes", version: 2, trackingCode: "sel-eekly", url: "https://harborclean.example/book?utm_source=facebook&utm_campaign=sel-eekly",
  sections: [
    { title: "Campaign", fields: [{ label: "Campaign name", value: "Every-week homes, Evanston", copy: true }, { label: "Objective", value: "Leads", copy: false, note: "Choose it when Meta asks for a goal." }, { label: "Daily budget", value: "$10", copy: true }] },
    { title: "Ad", fields: [{ label: "Primary text", value: "Come home to clean, every week.", copy: true }, { label: "Headline", value: "10% off your weekly plan", copy: true }, { label: "Button", value: "Get quote", copy: false }] },
  ],
  checklist: [{ id: "a", label: "The budget is the one you planned", detail: "$10 a day" }, { id: "b", label: "The link is the one with tracking" }],
  guide: ["Open Meta Ads Manager and press Create.", "Choose Leads, then name the campaign.", "Paste the text, the headline and the link.", "Check it on your phone, then publish."],
  capture: { campaign: "Campaign id", adSets: "Ad set ids", ads: "Ad ids" }, files: [{ name: "every-week-homes.txt", type: "text/plain", content: "" }], at: now,
});

const words = { offer: { kind: "percent_off_recurring" as const, percent: 10, headline: "10% off your weekly plan" } };

/** Which campaign each screen opens, by its own name. */
export function marketingCampaign(which: string, now: number) {
  const [move, weekly, deepRow, , office] = rows(now);
  const area = { postalCodes: ["60201", "60202", "60091", "60093"], who: "Renters and landlords near the lake", cities: ["Evanston"] };
  if (which === "draft")
    return campaign(now, office!, "commercial_accounts", "office", "meta_to_booking", {
      stages: { audience: { ...area, who: "" } },
      problems: [{ stage: "offer", level: "block", words: "Choose an offer, or say there is none." }, { stage: "creative", level: "block", words: "Write at least one text for the ad." }, { stage: "channel", level: "block", words: "Set a daily budget you plan to spend." }, { stage: "tracking", level: "warn", words: "Say how fast Sales should answer." }],
    });
  if (which === "review")
    return campaign(now, move!, "more_bookings", "move_in_out", "meta_to_booking", { stages: { goal: { serviceKeys: ["move"] }, audience: area, offer: { kind: "fast_quote", headline: "Your price in a minute", terms: "Homes up to 4 bedrooms." }, channel: { dailyBudgetCents: 1500, destinationUrl: "https://harborclean.example/book" }, creative: { primaryTexts: ["Moving out? We'll get the place ready to hand back.", "Hand back the keys with one less job."], headlines: ["Move-out cleaning from $320"], cta: "BOOK_NOW", assetIds: ["asset3"] }, tracking: { speedToLeadMinutes: 5 } } });
  if (which === "launch")
    return campaign(now, weekly!, "more_recurring", "residential_recurring", "meta_to_booking", { stages: { audience: area, ...words, channel: { dailyBudgetCents: 1000 } }, package: pack(now), approved: { id: "ver2", number: 2, approvedAt: now - DAY, approvedBy: "Dana", same: true } });
  return campaign(now, deepRow!, "more_bookings", "residential_one_time", "google_search", {
    stages: { audience: area, offer: { kind: "dollar_off_first", amountCents: 2500, headline: "$25 off your first deep clean" }, channel: { dailyBudgetCents: 1500 }, creative: { headlines: ["Deep Cleaning in Evanston"], descriptions: ["See your price now. Pick a day online."], keywords: ["deep cleaning near me"] } },
    funnel: deep(), package: { ...pack(now), platform: "google", channel: "google_search", channelWords: "Google Search ads" }, approved: { id: "ver2", number: 2, approvedAt: now - 22 * DAY, approvedBy: "Dana", same: true },
    reviews: [{ id: "rev1", week: "2026-12-07", verdict: "keep", findings: [{ statement: "$261 reported spend over 21 days, 186 clicks.", basis: "reported" }, { statement: "9 bookings matched by the tracking code.", basis: "record" }], recommendation: "9 booked jobs at $29 each, under your $40 target.", metrics: { spendCents: 26_100, impressions: 4_120, clicks: 186, platformLeads: 24, inquiries: 21, qualified: 14, booked: 9, completed: 7, revenueCents: 194_000 }, state: "open", suggestedHandoff: null, handoffSent: false, createdAt: now - 7 * DAY }],
    handoffs: [{ id: "h1", toName: "Sales", request: "21 people asked. How fast were they answered?", status: "done", createdAt: now - 6 * DAY }],
  });
}

const execution = (now: number, state: "active" | "paused" | null, allowed: boolean) => ({
  execution: state ? { state, dailyCents: 1500, pausedBy: null } : null,
  authorization: allowed ? { _id: "auth1", summary: "$10 to $15 a day, at most $450 in a calendar month and $900 in all, from Nov 23, 2026 to Feb 20, 2027. Covers: turn it on; turn it back on; change the daily budget.", terms: { dailyCents: 1500, minDailyCents: 1000, monthlyCents: 45_000, totalCents: 90_000, startsAt: now - 21 * DAY, endsAt: now + 68 * DAY, operations: ["activate", "resume", "adjust_budget"], stopAtCostPerLeadCents: 4000, stopAfterSpendCents: 10_000 }, authorizedAt: now - 21 * DAY } : null,
  history: [], steps: state ? steps(now) : [], numbers: { spendCents: 26_100, reportedLeads: 24, confirmedLeads: 21, confirmedBookings: 9, reported: { costPerLeadCents: 1088 }, confirmed: { costPerLeadCents: 1243, costPerBookingCents: 2900, leadToBooking: 0.43, roas: 7.4 } }, findings: [],
  capacity: { services: 11, freeCleanerHours: 66, crewSize: 2, hoursPerService: 3 },
});

const assets = (now: number) => {
  const one = (n: number, room: string, label: string, extra: Record<string, unknown> = {}) => ({ assetId: `asset${n}`, kind: "image", origin: "original", realWork: true, label, contentType: "image/svg+xml", url: `/art/rooms/${room}.svg`, marketingPermission: { at: now - 9 * DAY, note: "Agreed by email" }, generation: null, sources: [], selectedFor: [], adApproval: { state: "approved", at: now, note: null }, archivedAt: null, createdAt: now - n * DAY, ...extra });
  return [
    one(1, "kitchen", "Kitchen, Elm St"), one(2, "window", "Windows, Lake Ave"), one(3, "move", "Empty flat, Oak St"), one(4, "bath", "Bathroom, Dana Reed", { marketingPermission: null, adApproval: null }),
    one(5, "living", "Weekly plan drawing", { origin: "generated", realWork: false, marketingPermission: null, generation: { model: "image model", provider: "provider", prompt: "A tidy living room, flat style", provenance: "generated", jobId: "job1" } }),
    one(6, "office", "Office, Church St", { adApproval: null }), one(7, "bath", "Bathroom, Main St"), one(8, "kitchen", "Kitchen, Oak St", { adApproval: { state: "not_for_ads", at: now, note: null } }),
  ];
};

const post = (n: number, day: string, room: string, pillar: string, pillarWords: string, state: string, caption: string, extra: Record<string, unknown> = {}) => ({
  id: `post${n}`, day, channel: n % 2 ? "facebook" : "google_business", channelWords: n % 2 ? "Facebook" : "Google Business Profile", format: "photo", pillar, pillarWords, title: caption.split(".")[0]!.slice(0, 40), caption, assets: [], picture: photo(room, "Photo"), needs: [], state, origin: "agent", campaignId: null, revision: 1, approvedAt: null, postedAt: state === "posted" ? 1 : null, postedUrl: null, published: [], scheduledFor: null, problems: [], ...extra,
});
const posts = [
  post(1, "2026-12-02", "kitchen", "proof", "Real results", "posted", "Tuesday's kitchen, all done."),
  post(2, "2026-12-07", "living", "local", "Local", "posted", "Six homes on one street this week."),
  post(3, "2026-12-11", "window", "proof", "Real results", "posted", "Same window, one hour later."),
  post(4, "2026-12-15", "bath", "tips", "Cleaning tips", "draft", "Three minutes a day keeps a shower like this. Here's how."),
  post(5, "2026-12-17", "move", "offer", "Offer", "draft", "Handing back the keys? Move-out cleans from $320."),
  post(6, "2026-12-19", "window", "proof", "Real results", "approved", "Same window, one hour later."),
  post(7, "2026-12-22", "office", "team", "Our team", "draft", "Fully insured and bonded, every visit.", { picture: null, problems: ["“Bonded” isn't a claim you confirmed."] }),
  post(8, "2026-12-26", "living", "faq", "Common questions", "draft", "Do I need to be home? No, most people aren't."),
  post(9, "2026-12-29", "kitchen", "tips", "Cleaning tips", "draft", "The one spot everyone forgets."),
];

export function marketingAnswers(now: number, screen = "") {
  const list = rows(now);
  const empty = screen === "marketing-empty";
  const search = { active: execution(now, "active", true), limit: execution(now, "paused", false) };
  const result = (at: number, f: ReturnType<typeof funnel> | null) => ({ ...list[at]!, funnel: f, launchedAt: now - 21 * DAY, endedAt: null });
  return {
    "marketing:overview": {
      access: { workspace: ok, agent: ok }, drafterReady: true, setup: { done: !empty, claims: 2 },
      counts: empty ? { draft: 0, in_review: 0, approved: 0, launched: 0, ended: 0, archived: 0 } : { draft: 1, in_review: 1, approved: 1, launched: 2, ended: 0, archived: 3 }, campaigns: empty ? [] : list,
      opportunities: empty ? [] : [
        { id: "open_capacity", title: "Room on 5 of the next 10 days", why: "Crews are free. A short campaign for one-time and deep cleans can fill the gaps without overbooking.", evidence: [{ statement: "The booking capacity check found room for a 3-hour visit at 10:00 on 5 of the next 10 days (1 tight, 4 full or closed).", basis: "record" }], start: { goal: "fill_open_dates", serviceKind: "residential_one_time" }, tone: "opportunity" },
        { id: "best_areas", title: "Most of your work is in 60201, 60202, 60091", why: "Advertising where you already work keeps travel short and crews close together.", evidence: [{ statement: "60201: 14 visits; 60202: 9 visits; 60091: 6 visits (completed, last 90 days).", basis: "record" }], start: { goal: "more_bookings", postalCodes: ["60201"] }, tone: "opportunity" },
      ],
      ahead: empty ? null : ["full", "fits", "fits", "full", "fits", "full", "full", "fits", "tight", "fits"].map((room, index) => ({ at: now + (index + 1) * DAY, room })),
      missing: empty ? ["No published services yet. Publish your services so campaigns can name real prices."] : ["No Google reviews yet."],
      reviews: [], runs: empty ? [] : [{ id: "run1", kind: "weekly_review", state: "complete", campaignId: "camp00deep", steps: [], error: null, queuedAt: now - DAY, finishedAt: now - DAY }],
      content: { month: "2026-12", planned: empty ? 0 : 5, approved: empty ? 0 : 1, posted: empty ? 0 : 3 }, playbook: ["Meta instant lead forms", "A dollar amount off the first clean"], canEdit: true,
    },
    "marketingResults:totals": { campaigns: empty ? [] : [{ id: "camp00deep", launchedAt: now - 21 * DAY, spendCents: 26_100, inquiries: 21, booked: 9, completed: 7, revenueCents: 194_000, costPerBookedCents: 2900 }, { id: "camp0window", launchedAt: now - 18 * DAY, spendCents: 15_900, inquiries: 11, booked: 5, completed: 2, revenueCents: 124_000, costPerBookedCents: 3180 }], spendCents: empty ? null : 42_000, booked: empty ? 0 : 14, completed: empty ? 0 : 9, revenueCents: empty ? 0 : 318_000, since: empty ? null : now - 21 * DAY },
    "marketing:campaigns": { campaigns: empty ? [] : list, canEdit: true, access: ok },
    "marketing:campaign": marketingCampaign(screen === "marketing-draft" ? "draft" : screen === "marketing-review" ? "review" : screen === "marketing-launch" ? "launch" : "running", now),
    "marketingExecution:overview": { targets: { facebook: { ok: false, why: "No Facebook Page is connected.", label: "Facebook" }, instagram: { ok: false, why: "No Instagram account is connected.", label: "Instagram" }, google_business: { ok: true, label: "Google Business Profile" } }, steps: [], running: empty ? [] : [{ _id: "camp00deep", name: "Deep cleans, Evanston", state: "active", dailyCents: 1500, pausedBy: null, authorized: true }], spending: !empty, authorizations: empty ? 0 : 1 },
    "marketingExecution:campaign": screen === "marketing-limit" ? search.limit : search.active,
    "marketingSpend:preview": { problem: null, summary: "$10 to $25 a day, at most $600 in a calendar month and $1,000 in all, from Dec 14, 2026 to Feb 20, 2027. Covers: turn it on; turn it back on; change the daily budget." },
    "marketingResults:reported": { platform: "google", channel: "google_search", rows: [], imports: [], canEdit: true },
    "marketingResults:connections": { google: { available: true, connected: true, accounts: [] }, meta: { available: true, status: null, person: null, accounts: [], accountId: null, problem: null, lastReadAt: null, expiresAt: null }, canConnect: true, canRead: true, canImport: true },
    "marketingResults:results": screen === "marketing-sources"
      ? { view: "sources", targets: { costPerBookedCents: 4000, costPerQualifiedCents: null }, campaigns: [], canEdit: true, access: ok, sources: { since: now - 90 * DAY, capped: false, bookingPages: [{ source: "google", medium: "cpc", visits: 140, requested: 24, confirmed: 12 }, { source: "facebook", medium: "paid_social", visits: 64, requested: 9, confirmed: 5 }], inquiries: [{ source: "Google", inquiries: 31, won: 14, lost: 8, open: 9 }, { source: "A friend", inquiries: 22, won: 13, lost: 3, open: 6 }, { source: "Facebook", inquiries: 14, won: 5, lost: 6, open: 3 }, { source: "Website form", inquiries: 9, won: 5, lost: 1, open: 3 }, { source: "Not recorded", inquiries: 6, won: 2, lost: 2, open: 2 }] } }
      : { view: "campaigns", targets: { costPerBookedCents: 4000, costPerQualifiedCents: null }, campaigns: empty ? [] : [result(3, funnel(15_900, 120, 3_400, { inquiries: 11, qualified: 8, booked: 5, completed: 2, revenueCents: 124_000 })), result(2, deep()), { ...result(1, funnel(3_400, 41, 900, { visits: 20, inquiries: 2, qualified: 1, booked: 0, completed: 0, revenueCents: 0, recurring: 0 }, false)), launchedAt: now - 3 * DAY }], sources: null, canEdit: true, access: ok },
    "marketingContent:plan": { month: "2026-12", items: empty ? [] : posts, run: null, months: ["2026-12", "2027-01", "2027-02"], drafterReady: true, canEdit: true, access: ok, agent: ok },
    "creative:library": assets(now), "creative:allowance": { images: { used: 8, reserved: 0, limit: 25 }, videos: { used: 1, reserved: 0, limit: 4 }, imageGeneration: true, videoGeneration: true, canSpend: true },
    "creative:jobs": [{ jobId: "job2", kind: "video_generate", state: "running", model: "video model", promptVersion: 1, prompt: "A bright hallway, slow pan", error: null, outputs: [], canCancel: true }],
    "chatArtifacts:list": { page: [] }, "jobs:list": [], "billingUsage:estimate": { ok: true, credits: 10 },
  };
}
