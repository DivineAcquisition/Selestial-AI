/**
 * Harborview Cleaning's Meta set-up for the browser harness and the screen tests, made up here. The numbers are the acceptance
 * example ($300 spent, 20 asked, 5 booked, 3 new customers, $900 collected): they live in fixtures only and never in the product.
 */
import type { FunctionReturnType } from "convex/server";

import type { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

type Overview = FunctionReturnType<typeof api.marketingMetaAccess.overview>;
type Capability = Overview["capabilities"][number];
type Forms = FunctionReturnType<typeof api.marketingLeadDelivery.forms>;
type Deliveries = FunctionReturnType<typeof api.marketingLeadDelivery.deliveries>;
type List = FunctionReturnType<typeof api.marketingAdCampaigns.list>;
type Detail = FunctionReturnType<typeof api.marketingAdCampaigns.detail>;
type Feedback = FunctionReturnType<typeof api.marketingConversions.status>;
type Connections = FunctionReturnType<typeof api.marketingResults.connections>;

type Preview = FunctionReturnType<typeof api.marketingMetaAds.preview>;

/** What the Owner reads before Selestial makes a campaign, on a deployment that offers it. */
export function metaPreview(): Preview {
  return {
    offered: true,
    simulated: false,
    isOwner: true,
    forms: [],
    problem: null,
    key: "preview-key",
    view: { account: "Harborview Ads", accountId: "900000000004821", currency: "USD", page: "Harborview Cleaning", campaign: "Free up Saturday · sel-homes7", objective: "Visits to your page", audience: "3 ZIP codes: 21224, 21230, 21231. Adults living or recently there. No other targeting.", dailyCents: 2000, startsOn: "2026-12-20", endsOn: "2027-01-20", message: "Free up your Saturday. We clean; you rest.", headline: "$25 off your first clean", description: "", button: "BOOK_NOW", destination: "https://app.selestial.io/b/harborview/home?utm_campaign=sel-homes7", pictureUrl: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Crect width='10' height='10' fill='%23c9b8ff'/%3E%3C/svg%3E", limits: ["Made paused. Nothing runs or spends until you turn it on, which is a separate step.", "Turning it on needs your ad-spend authorization: a daily limit, a monthly limit, a total and an end date."] },
  };
}

/** new: nothing connected. forms: the Page is connected and its form isn't mapped. working: all of it. lost: Meta ended the access. off: the deployment offers none of it. */
export type MetaScene = "new" | "forms" | "working" | "lost" | "off";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const HOME = "camp00home" as Id<"marketingCampaigns">;
const OFFICE = "camp0walks" as Id<"marketingCampaigns">;
const RESULTS = "/app/agents/marketing/results";
const BOX = "By ticking this box I agree to get texts from Harborview Cleaning about my request at the number I gave. Reply STOP to stop.";

const cap = (key: Capability["key"], title: string, purpose: string, over: Partial<Capability>): Capability => ({ key, title, purpose, state: "configured", words: "Not connected", asset: null, checkedAt: null, dataAt: null, blocker: null, next: { label: "", action: "none" }, person: null, simulated: false, scopes: key === "attribution" ? [] : ["ads_read"], ...over });

export function metaOverview(now: number, scene: MetaScene): Overview {
  const working = scene === "working" || scene === "lost";
  const connected = working || scene === "forms";
  const unavailable = { state: "unavailable" as const, words: "Not available yet" };
  return {
    canConnect: true,
    canManage: true,
    addressesReady: scene !== "off",
    capabilities: [
      cap("reporting", "Ad results", "Spend, clicks and status from your ad account. Selestial only reads.", connected ? { state: "active", words: "Working", asset: { name: "Harborview Ads", id: "…4821" }, checkedAt: now - 40 * MIN, dataAt: now - 40 * MIN, person: "Avery Stone", next: { label: "Open campaigns", action: "open", href: `${RESULTS}?view=campaigns-meta` } } : scene === "off" ? { ...unavailable, blocker: "Selestial's Meta app isn't set up on this deployment. Enter results by hand or import a file." } : { next: { label: "Connect an ad account", action: "connect" } }),
      cap("leads", "Instant Form leads", "People who fill in your form on Facebook or Instagram, straight into Sales.", scene === "lost" ? { state: "revoked", words: "Access lost", asset: { name: "Harborview Cleaning", id: "…7730" }, checkedAt: now - 3 * DAY, dataAt: now - 3 * DAY, blocker: "Meta no longer accepts Selestial's access to this Page. The Owner reconnects it. Leads wait in Meta for 90 days.", next: { label: "Reconnect", action: "reconnect" }, person: "Avery Stone" } : scene === "working" ? { state: "delayed", words: "Delayed", asset: { name: "Harborview Cleaning", id: "…7730" }, checkedAt: now - 5 * MIN, dataAt: now - 12 * MIN, blocker: "1 lead needs you.", next: { label: "See what's stuck", action: "choose_forms" }, person: "Avery Stone" } : scene === "forms" ? { state: "connected", words: "Finish setting up", asset: { name: "Harborview Cleaning", id: "…7730" }, checkedAt: now - 2 * MIN, blocker: "No form is chosen yet, so leads wait.", next: { label: "Choose forms", action: "choose_forms" }, person: "Avery Stone" } : scene === "off" ? { ...unavailable, blocker: "Automatic lead delivery isn't switched on yet. Import the leads file from Meta until it is.", next: { label: "Import a leads file", action: "open", href: `${RESULTS}?view=connections#import` } } : { next: { label: "Connect a Page", action: "connect" } }),
      cap("attribution", "Website bookings", "Bookings and walkthrough requests from an ad that goes to your Selestial page.", working ? { state: "active", words: "Working", asset: { name: "/b/harborview/office", id: null }, dataAt: now - 3 * 60 * MIN, next: { label: "Get the tracked link", action: "open", href: `${RESULTS}?view=campaigns-meta` } } : { state: "connected", words: "Finish setting up", asset: { name: "/b/harborview/office", id: null }, blocker: "No campaign that goes to your booking page is followed yet.", next: { label: "Choose a campaign", action: "open", href: `${RESULTS}?view=campaigns-meta` } }),
      cap("conversions", "Tell Meta what worked", "Optional. Sends which leads qualified, booked and paid to your own Meta dataset, so your ads can learn.", scene === "off" ? { ...unavailable, blocker: "Conversion feedback isn't switched on yet." } : working ? { state: "connected", words: "Finish setting up", asset: { name: "Harborview dataset", id: "…0915" }, blocker: "Tested. Nothing is sent until you turn it on.", next: { label: "Manage", action: "open", href: `${RESULTS}?view=feedback` } } : { next: { label: "Choose a dataset", action: "connect" } }),
      cap("ads", "Run campaigns for you", "Optional. Creates a campaign you approved, paused. Spending needs a separate yes from the Owner.", { ...unavailable, blocker: "Selestial doesn't run Meta campaigns yet. Set them up yourself from the campaign's launch package.", next: { label: "Open launch packages", action: "open", href: "/app/agents/marketing/campaigns" } }),
      cap("organic", "Posts on your Page", "Posts you approved, on your Facebook Page and Instagram. No ads, no spending.", { next: { label: "Connect in Creative Studio", action: "open", href: "/app/agents/marketing/content-creative?view=publishing" } }),
    ],
  };
}

export function metaConnections(now: number, scene: MetaScene): Connections {
  const on = scene !== "new" && scene !== "off";
  return { google: { available: true, connected: false, accounts: [] }, meta: { available: scene !== "off", status: on ? "connected" : null, person: on ? "Avery Stone" : null, accounts: on ? [{ id: "900000000004821", name: "Harborview Ads" }] : [], accountId: on ? "900000000004821" : null, problem: null, lastReadAt: on ? now - 40 * MIN : null, expiresAt: on ? now + 50 * DAY : null }, canConnect: true, canRead: true, canImport: true };
}

const questions = [
  { key: "full_name", label: "Full name", type: "FULL_NAME" },
  { key: "phone_number", label: "Phone number", type: "PHONE" },
  { key: "email", label: "Email", type: "EMAIL" },
  { key: "how_often", label: "How often would you like us to come?", type: "CUSTOM" },
  { key: "home_size", label: "About how big is your home?", type: "CUSTOM" },
];
const mapping: Forms["forms"][number]["mapping"] = [{ key: "full_name", field: "full_name" }, { key: "phone_number", field: "phone" }, { key: "email", field: "email" }, { key: "how_often", field: "frequency" }, { key: "home_size", field: "property_size" }];

export function metaForms(now: number, scene: MetaScene): Forms {
  const connected = scene === "forms" || scene === "working";
  const mapped = scene === "working";
  const form = (over: Partial<Forms["forms"][number]>): Forms["forms"][number] => ({ id: "form1" as Id<"marketingLeadForms">, metaId: "900000000000301", name: "Recurring home cleaning, fall", metaStatus: "ACTIVE", state: mapped ? "active" : "unassigned", questions, checkboxes: [{ key: "text_ok", wording: BOX }], mapping, kind: mapped ? "residential" : null, ownerMemberId: null, followUp: mapped ? "sales" : "review", consents: mapped ? [{ checkboxKey: "text_ok", channel: "sms", wording: BOX }] : [], provenAt: mapped ? now - DAY : null, lastLeadAt: mapped ? now - 12 * MIN : null, ...over });
  return {
    connected,
    page: connected ? "Harborview Cleaning" : null,
    person: connected ? "Avery Stone" : null,
    simulated: false,
    notices: connected ? { state: "on", checkedAt: now - 5 * MIN, problem: null } : null,
    readAt: now - 5 * MIN,
    problem: null,
    canEdit: true,
    canBringHistory: true,
    salesReady: true,
    members: [{ id: "member1" as Id<"members">, name: "Avery Stone" }, { id: "member2" as Id<"members">, name: "Jordan Lee" }],
    forms: connected ? [form({}), ...(mapped ? [form({ id: "form2" as Id<"marketingLeadForms">, metaId: "900000000000302", name: "Spring offer, old", metaStatus: "ARCHIVED", state: "paused", kind: null, followUp: "review", consents: [], lastLeadAt: null })] : [])] : [],
  };
}

export function metaDeliveries(now: number, scene: MetaScene): Deliveries {
  const row = (n: number, over: Partial<Deliveries["rows"][number]>): Deliveries["rows"][number] => ({ id: `del${n}` as Id<"marketingLeadDeliveries">, leadId: `90000000000100${n}`, form: "Recurring home cleaning, fall", state: "done", how: "webhook", problem: null, review: [], attempts: 1, nextAt: null, submittedAt: now - n * 60 * MIN, receivedAt: now - n * 60 * MIN, doneAt: now - n * 60 * MIN, platform: "fb", origin: "ad", campaign: { id: HOME, name: "Baltimore recurring homes" }, opportunity: { id: `opportunity000${n}` as Id<"salesOpportunities">, name: ["Dana Whitfield", "Sam Ortiz", "Lee Park"][n % 3] }, canRetry: false, ...over });
  if (scene !== "working") return { rows: [], stuck: 0, canRetry: true };
  return { rows: [row(1, { state: "failed", problem: "Meta says this lead can't be read. It may have been deleted.", opportunity: null, doneAt: null, canRetry: true }), row(2, {}), row(3, { review: ["No box on the form gave permission to text or email, so a person replies."] }), row(4, { state: "test", opportunity: null, campaign: null, origin: "unknown" })], stuck: 1, canRetry: true };
}

export function metaCampaigns(now: number, scene: MetaScene): List {
  const connected = scene !== "new" && scene !== "off";
  const followed = scene === "working" || scene === "lost" || scene === "forms";
  const c = (externalId: string, name: string, spendCents: number, linkClicks: number, over: Partial<List["campaigns"][number]>): List["campaigns"][number] => ({ externalId, name, objective: "OUTCOME_LEADS", status: "active", statusWords: "Running", startedAt: now - 30 * DAY, ignored: false, reported: { spendCents, impressions: linkClicks * 60, linkClicks, platformLeads: 0, days: 28 }, campaignId: null, followed: false, managed: false, suggested: "meta_lead_form", ...over });
  return {
    connected,
    status: connected ? "connected" : null,
    account: connected ? { id: "900000000004821", name: "Harborview Ads", currency: "USD", timezone: "America/New_York" } : null,
    since: "2026-11-15",
    readAt: connected ? now - 40 * MIN : null,
    reading: false,
    problem: null,
    reported: connected ? { spendCents: 61_250, impressions: 40_000, linkClicks: 690, platformLeads: 24, days: 28 } : null,
    campaigns: connected ? [c("900000000000201", "Baltimore recurring homes", 30_000, 410, followed ? { followed: true, campaignId: HOME } : {}), c("900000000000202", "Office walkthroughs, Instagram", 18_000, 190, { suggested: "meta_to_booking", ...(followed ? { followed: true, campaignId: OFFICE } : {}) }), c("900000000000203", "Hiring cleaners", 13_250, 90, { suggested: "meta_to_booking", status: "paused", statusWords: "Paused" })] : [],
    canEdit: true,
  };
}

export function metaCampaign(now: number): Detail {
  const person = (n: number, name: string, over: Partial<Detail["people"][number]>): Detail["people"][number] => ({ id: `person${n}`, kind: "inquiry", name, at: now - n * DAY, qualified: false, requested: false, walkthrough: false, bookings: [], responseMinutes: 9, collectedCents: 0, refundedCents: 0, payments: 0, firstTime: false, opportunityId: `opportunity000${n}` as Id<"salesOpportunities">, ...over });
  const booked = (key: string, status: "confirmed" | "completed" | "cancelled") => [{ key, status } as Detail["people"][number]["bookings"][number]];
  return {
    campaign: { id: HOME, name: "Baltimore recurring homes", metaName: "Baltimore recurring homes", channel: "meta_to_booking", channelWords: "Meta ads to your booking page", state: "launched", external: true, managed: false, externalId: "900000000000201", platform: { status: "active", source: "meta", checkedAt: now - 40 * MIN, detail: "", words: "Running" }, launchedAt: now - 30 * DAY, alias: null },
    link: { url: "https://app.selestial.io/b/harborview/home?utm_source=facebook&utm_medium=paid_social&utm_campaign=sel-homes7", parameters: "utm_source=facebook&utm_medium=paid_social&utm_campaign=sel-homes7&utm_id={{campaign.id}}" },
    reported: { spendCents: 30_000, impressions: 24_600, linkClicks: 410, platformLeads: 19, currency: "USD", days: 28, firstDay: "2026-11-16", lastDay: "2026-12-13", sources: ["meta"], readAt: now - 40 * MIN, mixed: false, attribution: ["7d_click, 1d_view"] },
    outcomes: { inquiries: 20, asked: 20, askedAndBooked: 5, visits: 0, qualified: 11, requested: 0, walkthroughs: 0, booked: 5, cancelled: 1, completed: 4, newCustomers: 3, payingCustomers: 3, collectedCents: 90_000, refundedCents: 5_000, responseMinutes: 9, unanswered: 2 },
    figures: [
      { name: "cplCents", value: 1500, why: null, means: "Spend ÷ people who asked for work through this campaign, in your own records." },
      { name: "bookingRate", value: 0.25, why: null, means: "People who asked and have a confirmed cleaning that wasn't cancelled ÷ people who asked." },
      { name: "costPerBookingCents", value: 6000, why: null, means: "Spend ÷ confirmed cleanings, not cancelled." },
      { name: "cacCents", value: 10_000, why: null, means: "Spend ÷ customers whose first payment ever was for this campaign's work." },
      { name: "roas", value: 3, why: null, means: "Money collected on this campaign's work, less refunds ÷ spend." },
      { name: "ctr", value: 410 / 24_600, why: null, means: "Link clicks ÷ impressions, both as Meta counted them." },
      { name: "cpcCents", value: 73, why: null, means: "Spend ÷ link clicks." },
      { name: "qualifiedRate", value: 0.55, why: null, means: "Inquiries that reached a quote ÷ inquiries." },
    ],
    signals: [{ key: "waiting_leads", says: "1 lead hasn't reached Sales.", do: "See what stopped them and try again.", href: `${RESULTS}?view=forms` }],
    people: [person(1, "Dana Whitfield", { qualified: true, bookings: booked("b1", "completed"), collectedCents: 32_000, payments: 1, firstTime: true }), person(2, "Sam Ortiz", { qualified: true, bookings: booked("b2", "completed"), collectedCents: 28_000, refundedCents: 5_000, payments: 1, firstTime: true }), person(3, "Lee Park", { qualified: true, bookings: booked("b3", "completed"), collectedCents: 30_000, payments: 1, firstTime: true }), person(4, "Morgan Bell", { qualified: true, bookings: booked("b4", "confirmed") }), person(5, "Chris Avery", { qualified: true, bookings: booked("b5", "cancelled") }), person(6, "Robin Hale", { responseMinutes: null })],
    capped: false,
    adSets: [{ id: "900000000000211", name: "Canton and Federal Hill", adSetId: null, spendCents: 30_000, impressions: 24_600, linkClicks: 410, platformLeads: 19, days: 28 }],
    ads: [{ id: "900000000000221", name: "Free up Saturday", adSetId: "900000000000211", spendCents: 30_000, impressions: 24_600, linkClicks: 410, platformLeads: 19, days: 28 }],
    returned: 1,
    canEdit: true,
  };
}

export function metaFeedback(now: number, on: boolean): Feedback {
  return {
    connected: true,
    status: "connected",
    dataset: { id: "900000000000915", name: "Harborview dataset" },
    testedAt: now - DAY,
    sending: { on, stages: on ? ["qualified", "scheduled", "paid"] : [] },
    problem: null,
    delivers: true,
    agreement: "Selestial will send Meta the lead ID and what happened for people who filled in your Meta forms.",
    stages: [{ id: "qualified", label: "Qualified", when: "when the lead reaches a quote" }, { id: "scheduled", label: "Scheduled", when: "when a cleaning is confirmed on the calendar" }, { id: "paid", label: "Paid", when: "when their first payment arrives, with its amount" }],
    canChange: true,
    events: on ? [{ id: "event1" as Id<"marketingConversionEvents">, stage: "paid", state: "sent", occurredAt: now - 2 * DAY, valueCents: 32_000, problem: null }, { id: "event2" as Id<"marketingConversionEvents">, stage: "qualified", state: "rejected", occurredAt: now - 3 * DAY, valueCents: null, problem: "Meta refused the event." }] : [],
  };
}

export function metaAnswers(now: number, scene: MetaScene): Record<string, unknown> {
  return {
    "marketingMetaAccess:overview": metaOverview(now, scene),
    "marketingResults:connections": metaConnections(now, scene),
    "marketingLeadDelivery:forms": metaForms(now, scene),
    "marketingLeadDelivery:deliveries": metaDeliveries(now, scene),
    "marketingAdCampaigns:list": metaCampaigns(now, scene),
    "marketingAdCampaigns:detail": metaCampaign(now),
    "marketingConversions:status": metaFeedback(now, scene === "working"),
    "marketingMetaAccess:pending": { capability: "leads", asset: "page", person: "Avery Stone", assets: [{ id: "900000000007730", name: "Harborview Cleaning", detail: "Instagram @harborviewcleans", usable: true }, { id: "900000000007731", name: "Avery's bakery", usable: false, why: "You need the Ads task on this Page. A Page admin can give it to you." }] },
    "marketingMeta:pending": { person: "Avery Stone", accounts: [{ id: "900000000004821", name: "Harborview Ads" }, { id: "900000000004822", name: "Old account" }] },
    "sandboxMeta:state": null,
    "marketingMetaAds:preview": metaPreview(),
    "marketingMetaAds:operations": null,
    "marketingExecution:campaign": { execution: null, authorization: null, history: [], steps: [], numbers: {}, findings: [], capacity: null },
  };
}
