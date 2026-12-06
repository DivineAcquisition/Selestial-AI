/**
 * Marketing: from Juniper's business context to an approved campaign package that the Owner launches by hand
 * (docs/presenter/scenarios-recruiter-marketing.md). The scenario opens a new Google Search campaign from the
 * company's own records (Marketing's Playbook, its published services and service area) and asks Marketing to
 * draft it; Marketing writes the audience, offer, ads and the note for Sales; the Owner (the presenter) reviews it
 * and approves the version, which builds the launch package; the Owner launches it in Google Ads themselves and
 * records the launch with the campaign id. Selestial never reaches an ad platform: approval launches nothing, and
 * the launch is a person's statement.
 *
 * The seed fills in Marketing's Playbook (goals, voice, budget, the website, one confirmed claim) through the
 * Playbook's own doors, and one earlier campaign the Owner approved and launched a month before, with example
 * results typed in by hand. Its name, launch note and results are labelled as demo data.
 *
 * On the demo every model is a prepared response (lib/presenter/identity.ts modelChoice): Marketing's writer is the
 * mock one, which answers only what it is given. `preparedCampaignDraft` is that answer for the demo, labelled as
 * prepared in the version's note. It lives in lib/presenter/marketingDraft.ts and is handed to the writer by lib/marketing/drafter.ts on the presenter demo.
 */
import { api } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { COMPANY } from "../dataset";
import type { Kit, Scenario } from "../kit";
import { GUARANTEE } from "../marketingDraft";

export { PREPARED_DRAFT_NOTE, preparedCampaignDraft } from "../marketingDraft";

export const SCENARIO_CAMPAIGN = "Weekday deep cleans · Central Austin";
const EARLIER_CAMPAIGN = "Recurring home cleaning · Google Search (demo data)";
const WEBSITE = "https://juniper-cleaning.example.com";
const CENTRAL = ["78701", "78702", "78703", "78704", "78705"];

// ── Reading where the scenario stands ──────────────────────────────────────────────────────────────

async function campaignOf(kit: Kit) {
  const raw = kit.refs.campaignId;
  if (!raw) throw new Error("Start the scenario first.");
  return kit.ctx.runQuery(api.marketing.campaign, { companyId: kit.companyId, campaignId: raw as Id<"marketingCampaigns"> });
}

/** The company's day, YYYY-MM-DD, for a time. */
function dayOn(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}

/** Marketing's Playbook, as the Owner confirms it: Juniper's goals, area, voice, budget and website. */
async function ensurePlaybook(kit: Kit): Promise<number> {
  const { ctx, companyId } = kit;
  const found = await ctx.runQuery(api.marketing.setup, { companyId });
  const services = found.services.map((s) => s.key);
  const focus = ["deep", "standard"].map((name) => found.services.find((s) => s.key === name || s.name.toLowerCase().startsWith(name))?.key).filter((key): key is string => Boolean(key));
  await ctx.runMutation(api.marketing.saveSetup, {
    companyId,
    ...(found.setup ? { revision: found.setup.revision } : {}),
    goals: ["fill_open_dates", "more_recurring", "more_bookings"],
    serviceKinds: ["residential_one_time", "residential_recurring"],
    focusServiceKeys: focus.length ? focus : services.slice(0, 2),
    postalCodes: [...COMPANY.serviceAreas],
    cities: ["Austin", "West Lake Hills", "Rollingwood"],
    channels: ["google_search", "meta_to_booking"],
    monthlyBudgetCents: 90_000,
    voice: "Warm, plain and specific. Say what gets cleaned and when; no hype, no exclamation marks.",
    avoid: ["sparkling", "spotless guarantee", "cheapest"],
    maxDollarOffCents: 3_000,
    maxPercentOff: 10,
    speedToLeadMinutes: 10,
    targetCostPerBookedCents: 6_000,
    website: WEBSITE,
    prefilled: ["postalCodes", "focusServiceKeys"],
  });
  const claims = (await ctx.runQuery(api.marketing.setup, { companyId })).setup?.claims ?? [];
  if (!claims.some((c) => c.kind === "guarantee")) await ctx.runMutation(api.marketing.confirmClaim, { companyId, kind: "guarantee", text: GUARANTEE });
  return 1;
}

/** Saves one stage of the campaign's working version, as the Owner does on the campaign page. */
async function saveStage(kit: Kit, campaignId: Id<"marketingCampaigns">, edit: (stages: NonNullable<Awaited<ReturnType<typeof campaignOf>>["current"]>["stages"]) => Record<string, unknown>) {
  const view = await kit.ctx.runQuery(api.marketing.campaign, { companyId: kit.companyId, campaignId });
  const current = view.current!;
  await kit.ctx.runMutation(api.marketing.saveStage, { companyId: kit.companyId, campaignId, versionId: current.id, revision: current.revision, edit: edit(current.stages) as never });
}

/**
 * The campaign Juniper ran last month: written and approved by the Owner, launched by hand in Google Ads, with the
 * daily figures typed in from the Google Ads report. Every figure is example data and says so.
 */
async function seedEarlierCampaign(kit: Kit): Promise<Record<string, number>> {
  const { ctx, companyId } = kit;
  const campaignId = await ctx.runMutation(api.marketing.createCampaign, { companyId, name: EARLIER_CAMPAIGN, goal: "more_recurring", serviceKind: "residential_recurring", channel: "google_search" });
  await saveStage(kit, campaignId, (s) => ({ stage: "goal", value: { ...s.goal, why: "Turn one-time customers and new households into every-other-week visits. (Demo data.)" } }));
  await saveStage(kit, campaignId, (s) => ({ stage: "audience", value: { ...s.audience, who: "Busy households in Austin who want their home cleaned every week or two.", exclusions: ["People looking for cleaning jobs"] } }));
  await saveStage(kit, campaignId, () => ({ stage: "offer", value: { kind: "fast_quote", headline: "Your recurring price in minutes", terms: "", problem: "Weekends go to cleaning.", promise: "The same careful cleaner every week or two, booked online.", proof: [GUARANTEE], callToAction: "Get your price" } }));
  await saveStage(kit, campaignId, (s) => ({ stage: "channel", value: { ...s.channel, destinationUrl: s.channel.destinationUrl || WEBSITE, dailyBudgetCents: 3_000 } }));
  await saveStage(kit, campaignId, (s) => ({
    stage: "creative",
    value: {
      ...s.creative,
      headlines: ["Home Cleaning in Austin", "Every Week or Every Other", "Book Your Cleaner Online", "See Your Price in Minutes", "The Same Cleaner Each Visit"],
      descriptions: ["Kitchen, bathrooms, dusting and floors on a schedule that suits you.", "Choose your day, see your price and book online in a few minutes."],
      keywords: ["house cleaning austin", "recurring house cleaning", "weekly cleaning service austin"],
      negativeKeywords: ["jobs", "hiring"],
      keywordMatch: "phrase",
      callouts: ["Book online", "Re-clean guarantee"],
    },
  }));
  await saveStage(kit, campaignId, (s) => ({ stage: "tracking", value: { ...s.tracking, salesNote: "They saw a recurring clean with the price online. Answer within 10 minutes.", autoTagging: true } }));
  const view = await ctx.runQuery(api.marketing.campaign, { companyId, campaignId });
  const blocks = view.problems.filter((p) => p.level === "block");
  if (blocks.length) throw new Error(`The earlier campaign could not be approved: ${blocks.map((p) => p.words).join(" ")}`);
  // Approved by the Owner before the demo began, then launched by hand in Google Ads a month ago.
  await ctx.runMutation(api.marketing.approve, { companyId, campaignId, versionId: view.current!.id, revision: view.current!.revision });
  const launchedAt = kit.at(-30, 12 * 60);
  await ctx.runMutation(api.marketing.markLaunched, { companyId, campaignId, externalCampaignId: "2026110801", launchedOn: dayOn(launchedAt, kit.timezone), note: "Demo data: a fictional Google Ads campaign id. Nothing was launched on a real ad platform." });
  // Daily figures typed in from the report. Example data: no ad platform was read.
  let rows = 0;
  for (let back = 29; back >= 1; back -= 2) {
    const n = 30 - back;
    await ctx.runMutation(api.marketingResults.enterResults, { companyId, campaignId, day: dayOn(kit.at(-back, 12 * 60), kit.timezone), spendCents: 2_600 + ((n * 37) % 500), impressions: 480 + ((n * 53) % 220), clicks: 22 + ((n * 7) % 15), platformLeads: 1 + (n % 3) });
    rows += 1;
  }
  return { marketingCampaigns: 1, marketingResultRows: rows };
}

/** Earlier runs' campaigns for this scenario are ended and archived, so each run starts with one fresh campaign. */
async function clearEarlierRuns(kit: Kit): Promise<number> {
  const { ctx, companyId } = kit;
  const listed = await ctx.runQuery(api.marketing.campaigns, { companyId, view: "active" });
  let cleared = 0;
  for (const row of listed.campaigns.filter((c) => c.name === SCENARIO_CAMPAIGN)) {
    if (row.state === "launched") await ctx.runMutation(api.marketing.markEnded, { companyId, campaignId: row.id });
    await ctx.runMutation(api.marketing.archive, { companyId, campaignId: row.id });
    cleared += 1;
  }
  return cleared;
}

export const marketingScenario: Scenario = {
  id: "marketing",
  title: "Marketing: a campaign package, approved and launched by hand",
  summary: "Marketing drafts a Google Search campaign from Juniper's own records; the Owner approves it and launches it themselves.",
  agents: ["Marketing"],
  async seed(kit) {
    const playbook = await ensurePlaybook(kit);
    const earlier = await seedEarlierCampaign(kit);
    return { marketingPlaybook: playbook, marketingClaims: 1, ...earlier };
  },
  async setup(kit) {
    const { ctx, companyId } = kit;
    // The Playbook is the seed's; it is filled in again only if it is missing.
    if (!(await ctx.runQuery(api.marketing.setup, { companyId })).setup) await ensurePlaybook(kit);
    const cleared = await clearEarlierRuns(kit);
    const campaignId = await ctx.runMutation(api.marketing.createCampaign, { companyId, name: SCENARIO_CAMPAIGN, goal: "fill_open_dates", serviceKind: "residential_one_time", channel: "google_search", postalCodes: CENTRAL });
    kit.remember("campaignId", campaignId);
    const started = await ctx.runMutation(api.marketingWork.startDraft, { companyId, campaignId, request: "Fill our open weekday mornings with deep cleans in Central Austin before the holidays. Keep to our voice and the claim we confirmed." });
    if (started.state === "blocked") throw new Error(`Marketing could not start the draft: ${started.message ?? "no reason given"}`);
    kit.remember("draftRunId", started.runId);
    kit.note(`The Owner opened "${SCENARIO_CAMPAIGN}" from Juniper's records and asked Marketing to draft it.`);
    return `Opened "${SCENARIO_CAMPAIGN}" (Google Search, Central Austin) and asked Marketing to draft it.${cleared ? ` Archived ${cleared} campaign${cleared === 1 ? "" : "s"} from an earlier run.` : ""}`;
  },
  steps: [
    {
      key: "drafted",
      title: "Marketing drafted the campaign",
      who: "agent",
      explain: "Marketing writes the audience, the offer, the Google ads and the note for Sales from Juniper's records and the claim the Owner confirmed.",
      open: (refs) => `/app/agents/marketing/campaigns/${refs.campaignId}`,
      async done(kit) {
        const view = await campaignOf(kit);
        const run = view.runs.find((r) => r.id === kit.refs.draftRunId) ?? view.runs[0];
        if (run && (run.state === "failed" || run.state === "blocked")) throw new Error(`Marketing's draft did not finish: ${run.error ?? "no reason given"} Restart the scenario.`);
        return run?.state === "complete" && view.current?.origin === "agent";
      },
    },
    {
      key: "approved",
      title: "The Owner approved the campaign",
      who: "presenter",
      explain: 'Open the campaign, walk through each stage and the claims check, then press "Approve version N". Approval builds the launch package; it launches nothing.',
      open: (refs) => `/app/agents/marketing/campaigns/${refs.campaignId}`,
      async done(kit) {
        const view = await campaignOf(kit);
        return view.approved !== null && view.approved.approvedAt !== null && (view.campaign.state === "approved" || view.campaign.state === "launched");
      },
    },
    {
      key: "package",
      title: "The launch package is ready",
      who: "agent",
      explain: "The approved version becomes a launch package: the ads, keywords, budget and the tracking link to copy into Google Ads.",
      open: (refs) => `/app/agents/marketing/campaigns/${refs.campaignId}`,
      async done(kit) {
        const view = await campaignOf(kit);
        return view.package !== null;
      },
    },
    {
      key: "launched",
      title: "The Owner launched it by hand and recorded the launch",
      who: "presenter",
      explain: 'Say you would now create the campaign in Google Ads from the package. Then, under "After you launch it, tell Selestial", paste a made-up campaign id such as 2026120801 and press "I launched it".',
      open: (refs) => `/app/agents/marketing/campaigns/${refs.campaignId}`,
      async done(kit) {
        const view = await campaignOf(kit);
        return view.campaign.state === "launched" && Boolean(view.campaign.launch?.by);
      },
    },
  ],
};
