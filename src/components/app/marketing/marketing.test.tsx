import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { type FunctionReturnType, getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";

import type { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { STARTING_PLAYBOOK } from "../../../../convex/lib/marketing/drafter";
import { marketingCampaign } from "../../../../tests/visual/marketing-fixture";
import { metaCampaign, metaCampaigns, metaDeliveries, metaForms, metaOverview, type MetaScene } from "../../../../tests/visual/meta-fixture";
import type { CampaignList, ContentPlan, MarketingOverview, ResultsView, SetupView } from "./shared";

// ── Convex and Next, replaced by what each test hands them ──────────────────────────────────────────

let data: Record<string, unknown> = {};
let search = new URLSearchParams();
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => mutate,
  useAction: () => mutate,
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const page = args === "skip" ? undefined : (data[getFunctionName(ref)] as unknown[] | undefined);
    return page === undefined ? { results: [], status: "LoadingFirstPage", loadMore: () => undefined } : { results: page, status: "Exhausted", loadMore: () => undefined };
  },
}));
// Every mutation the screens could call goes through here, so a test can say none was made while rendering.
const mutate = vi.fn(async () => undefined);
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/marketing", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => search }));

const { MarketingOverviewScreen } = await import("./overview");
const { CampaignsScreen } = await import("./campaigns");
const { ResultsScreen } = await import("./results");
const { MarketingSetupScreen } = await import("./setup");
const { ReportedResults } = await import("./reported");
const { ContentPlanView } = await import("../creative/content-plan");
const { CampaignReviews } = await import("./reviews");
const { MarketingResearch } = await import("./research");
const { CampaignBuilder } = await import("./builder");
const { setupPlan } = await import("./meta-card");
const { RunInMeta } = await import("./meta-launch");

const companyId = "company1" as Id<"companies">;
function render(role: Role, node: React.ReactNode) {
  return renderToStaticMarkup(<CompanyProvider company={{ companyId, name: "Cedar Cleaning", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
}
/** With MARKETING_SNAPSHOT_DIR set, each screen is also written out for a visual check in a browser. */
function snapshot(name: string, html: string) {
  const dir = process.env.MARKETING_SNAPSHOT_DIR;
  if (dir) writeFileSync(`${dir}/${name}.html`, html);
}
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ([,.])/g, "$1");

const ok = { ok: true as const };
const campaignId = "campaign1" as Id<"marketingCampaigns">;
const platform = { status: "not_connected" as const, source: "none" as const, words: "No connection to read it from" };

const emptyOverview = {
  access: { workspace: ok, agent: ok },
  drafterReady: true,
  setup: { done: false, claims: 0 },
  counts: { draft: 0, in_review: 0, approved: 0, launched: 0, ended: 0, archived: 0 },
  campaigns: [],
  opportunities: [],
  ahead: null,
  missing: ["No published services yet. Publish your services so campaigns can name real prices."],
  reviews: [],
  runs: [],
  content: { month: "2026-12", planned: 0, approved: 0, posted: 0 },
  playbook: [...STARTING_PLAYBOOK],
  canEdit: true,
} satisfies MarketingOverview;

const setupView = {
  setup: null,
  suggested: { serviceKinds: ["residential_recurring"], focusServiceKeys: ["standard-clean"], postalCodes: ["78701", "78702"], website: "https://cedar.example.com/book", maxPercentOff: 15, claimSuggestions: [{ kind: "rating", text: "Rated 4.8 stars from 32 Google reviews", why: "From your Google reviews as last read. Confirm it only if it is still true." }], from: { services: 1, areas: 2, bookingPage: true, reviews: 32 } },
  services: [{ key: "standard-clean", name: "Standard clean", category: "residential", fromCents: 12000 }],
  serviceAreas: ["78701", "78702"],
  playbook: [...STARTING_PLAYBOOK],
  canEdit: true,
  access: ok,
} satisfies SetupView;

const launched = {
  id: campaignId,
  name: "Move-out cleans · Meta",
  channel: "meta_to_booking" as const,
  channelWords: "Meta ads to your booking page",
  state: "launched" as const,
  trackingCode: "sel-abc123",
  launchedAt: Date.UTC(2026, 10, 20),
  endedAt: null,
  ad: null,
  platform,
  funnel: {
    reported: { spendCents: 42_000, impressions: 18_000, clicks: 410, platformLeads: 9, days: 12, sources: ["manual" as const], firstDay: "2026-11-20", lastDay: "2026-12-01" },
    matched: { visits: 120, inquiries: 14, qualified: 7, booked: 4, completed: 3, revenueCents: 96_000, recurring: 1 },
    costPerBookedCents: 10_500,
    costPerQualifiedCents: 6_000,
    notes: [],
    readiness: { judged: true, bookingsJudged: false, why: null, daysRunning: 15 },
  },
};

const results = { view: "campaigns" as const, targets: { costPerBookedCents: 15_000, costPerQualifiedCents: 5_000 }, campaigns: [launched], sources: null, canEdit: true, access: ok } satisfies ResultsView;

const plan = {
  month: "2026-12",
  items: [
    { id: "item1" as Id<"marketingContentItems">, picture: null, day: "2026-12-08", channel: "facebook" as const, channelWords: "Facebook", format: "text" as const, pillar: "local" as const, pillarWords: "Local", title: "Insured team", caption: "We are fully insured and bonded.", assets: [], needs: [], state: "draft" as const, origin: "agent" as const, campaignId: null, revision: 0, approvedAt: null, postedAt: null, postedUrl: null, published: [], scheduledFor: null, problems: ["“insured” isn't a claim you confirmed in Marketing's Playbook."] },
    { id: "item2" as Id<"marketingContentItems">, picture: null, day: "2026-12-10", channel: "instagram" as const, channelWords: "Instagram", format: "photo" as const, pillar: "proof" as const, pillarWords: "Real results", title: "Kitchen this week", caption: "A kitchen we cleaned this week.", assets: [{ id: "asset1", label: "Kitchen after", kind: "image", generated: false, real: true, archived: false, notForAds: false, approved: true, permission: true }], needs: [], state: "approved" as const, origin: "person" as const, campaignId: null, revision: 2, approvedAt: Date.UTC(2026, 11, 1), postedAt: null, postedUrl: null, published: [], scheduledFor: null, problems: [] },
  ],
  run: null,
  months: ["2026-12", "2027-01", "2027-02"],
  drafterReady: true,
  canEdit: true,
  access: ok,
  agent: ok,
} satisfies ContentPlan;

describe("Marketing screens", () => {
  beforeEach(() => {
    data = {};
    search = new URLSearchParams();
    mutate.mockClear();
  });

  const chatRow = { agent: "marketing", name: "Marketing", responsibility: "", available: true, why: null, fix: null, feedId: null, feedPreview: null, unread: false, activity: "idle" };
  const draft = (n: number, name: string) => ({ id: `draft${n}` as Id<"marketingCampaigns">, name, channelWords: "Meta ads to your booking page", version: { number: 1, state: "draft", origin: "person" }, updatedAt: Date.UTC(2026, 11, n), state: "draft", stateWords: "Draft", platform: null });

  it("starts honestly when there is nothing yet: one header, a campaign to build, what is missing, and no made-up numbers", () => {
    data["marketing:overview"] = emptyOverview;
    data["agentChat:agents"] = [chatRow];
    const html = render("owner", <MarketingOverviewScreen />);
    snapshot("overview-empty", html);
    const words = text(html);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(words).toContain("Marketing");
    expect(words).toContain("Plan campaigns, create posts and track results.");
    expect(words).toContain("Build a campaign");
    expect(words).toContain("Ask Marketing");
    expect(words.match(/More/g)?.length ?? 0).toBeLessThanOrEqual(1);
    for (const view of ["Overview", "Activity", "Performance", "Controls"]) expect(words).toContain(view);
    expect(words).toContain("No ads yet.");
    expect(words).toContain("Posts this month None planned");
    expect(words).toContain("Campaigns Nothing yet");
    // The sample ad is named as one, and what is missing is a press away beside it.
    expect(words).toContain("An example. Yours uses your own words and photos.");
    expect(words).toContain("What it needs");
    expect(words).not.toMatch(/\$\d/);
    // The old order put permission and knowledge cards and a second avatar above the title.
    expect(words.indexOf("Marketing")).toBeLessThan(words.indexOf("Needs you"));
    expect(words).not.toContain("What Marketing knows");
    expect(mutate).not.toHaveBeenCalled();
  });

  it("with two drafts and nothing awaiting approval, opens on the drafts: their names, dates and a way back into each", () => {
    data["marketing:overview"] = { ...emptyOverview, setup: { done: true, claims: 1 }, counts: { ...emptyOverview.counts, draft: 2 }, campaigns: [draft(3, "Spring deep cleans"), draft(2, "Move-out specials")] } as never;
    const page = render("owner", <MarketingOverviewScreen />);
    snapshot("overview-two-drafts", page);
    const words = text(page);
    const needs = words.slice(words.indexOf("2 ads to finish"));
    expect(needs.startsWith("2 ads to finish")).toBe(true);
    expect(needs).toContain("Spring deep cleans");
    expect(needs).toContain("Move-out specials");
    expect(page).toContain('href="/app/agents/marketing/campaigns/draft3"');
    expect(words).toContain("Campaigns 2 drafts");
    expect(words).not.toContain("Waiting for your yes");
  });

  it("lifts a campaign waiting for approval above the drafts, and says where approved work can go beside launching", () => {
    const waiting = { ...draft(4, "Holiday gift cards"), state: "in_review", stateWords: "Waiting for approval" };
    const ready = { ...draft(5, "Recurring plan push"), state: "approved", stateWords: "Approved" };
    data["marketing:overview"] = { ...emptyOverview, setup: { done: true, claims: 1 }, counts: { ...emptyOverview.counts, draft: 2, in_review: 1, approved: 1 }, campaigns: [waiting, ready, draft(3, "Spring deep cleans"), draft(2, "Move-out specials")] } as never;
    const words = text(render("owner", <MarketingOverviewScreen />));
    const needs = words.slice(words.indexOf("1 ad waiting for your yes"));
    expect(needs.startsWith("1 ad waiting for your yes")).toBe(true);
    const [review, launch, drafts] = ["Holiday gift cards", "Recurring plan push", "Spring deep cleans"].map((name) => needs.indexOf(name));
    expect(review).toBeGreaterThan(-1);
    expect(review).toBeLessThan(launch!);
    expect(launch).toBeLessThan(drafts!);
    expect(needs).toMatch(/You launch it\. An ad runs only from an ad account you connected, inside an ad-spend authorization from the Owner/);
  });

  it("says a missing publishing connection beside the posts, while planning stays available", () => {
    data["marketing:overview"] = { ...emptyOverview, setup: { done: true, claims: 1 } };
    data["marketingExecution:overview"] = { targets: { facebook: { ok: false, why: "No Facebook Page is connected for publishing.", label: "Facebook" }, instagram: { ok: false, why: "", label: "Instagram" }, google_business: { ok: false, why: "", label: "Google Business Profile" } }, steps: [], running: [], spending: false, authorizations: 0 };
    const words = text(render("owner", <MarketingOverviewScreen />));
    const posts = words.slice(words.indexOf("Posts this month"));
    expect(posts).toContain("Publishing isn't connected");
    expect(posts).toContain("Planning and drafting still work");
    expect(posts).toContain("Connect a page");
  });

  it("keeps Marketing's run traces in Activity and the results in Performance", () => {
    data["marketing:overview"] = { ...emptyOverview, runs: [{ id: "run1", kind: "content_plan", state: "done", campaignId: null, steps: [{ label: "Read your services", state: "done", at: 1 }], error: null, queuedAt: 1, finishedAt: 2 }] } as never;
    search = new URLSearchParams("view=activity");
    expect(text(render("owner", <MarketingOverviewScreen />))).toContain("Planning a month of posts");
    search = new URLSearchParams("view=performance");
    const performance = text(render("owner", <MarketingOverviewScreen />));
    expect(performance).toContain("Campaign results");
    expect(performance).toContain("Lead sources");
    expect(performance).not.toContain("No ads yet.");
  });

  it("lists campaigns with Selestial's status and the platform's report apart, and offers no launch button", () => {
    const row = { id: campaignId, name: "Move-out cleans · Meta", goal: "more_bookings" as const, goalWords: "More booked cleanings", channel: "meta_to_booking" as const, channelWords: "Meta ads to your booking page", state: "launched" as const, stateWords: "Launched by you", platform, trackingCode: "sel-abc123", version: { number: 2, state: "approved" as const, origin: "person" as const }, approved: true, launchedAt: Date.UTC(2026, 10, 20), updatedAt: Date.UTC(2026, 11, 1), offer: null, ad: null };
    data["marketing:campaigns"] = { campaigns: [row], canEdit: true, access: ok } satisfies CampaignList;
    const html = render("owner", <CampaignsScreen />);
    snapshot("campaigns", html);
    const words = text(html);
    expect(words).toContain("Launched by you");
    expect(words).toContain("Platform: No connection to read it from");
    expect(words).toContain("sel-abc123");
    expect(words).toMatch(/spends only inside an ad-spend authorization from the Owner/);
    expect(words).not.toMatch(/\bPublish\b|Turn on|Activate/);
  });

  it("prefills Marketing's Playbook from the records but chooses no goal, and confirms no claim by itself", () => {
    data["marketing:setup"] = setupView;
    const html = render("owner", <MarketingSetupScreen />);
    snapshot("setup", html);
    const words = text(html);
    expect(words).toContain("From your records: 1 published service, 2 service-area ZIPs, your booking page, 32 Google reviews");
    expect(words).toContain("Choose at least one goal.");
    expect(words).toContain("No claims confirmed yet, so ads make none.");
    expect(words).toContain("Rated 4.8 stars from 32 Google reviews");
    expect(words).toContain("Confirm it");
    expect(html).toContain(">78701, 78702</textarea>");
    // Office reads it but changes nothing (the server says so with canEdit).
    data["marketing:setup"] = { ...setupView, canEdit: false };
    const office = text(render("office", <MarketingSetupScreen />));
    expect(office).toContain("Only Owners and Managers can change Marketing's Playbook.");
    expect(office).not.toContain("Confirm it");
  });

  it("keeps what the platform reported and what the records matched in separate columns, and shows cost against the target", () => {
    data["marketingResults:results"] = results;
    const html = render("manager", <ResultsScreen />);
    snapshot("results", html);
    const words = text(html);
    expect(words).toContain("Reported Platform reported");
    expect(words).toContain("Matched in your records Your records");
    expect(words).toContain("$420");
    expect(words).toContain("$60 per qualified lead");
    expect(words).toContain("$105 per booked job");
    expect(words).toContain("Your targets: $50 per qualified lead, $150 per booked job");
    expect(words).toContain("settles about two weeks in");
    expect(words).toContain("12 days, Nov 20, 2026 to Dec 1, 2026, from entered by hand.");
  });

  it("says where customers come from, from the company's own records only", () => {
    search = new URLSearchParams("view=sources");
    data["marketingResults:results"] = { ...results, view: "sources", campaigns: [], sources: { since: Date.UTC(2026, 8, 6), capped: false, bookingPages: [{ source: "google", medium: "cpc", visits: 40, requested: 6, confirmed: 4 }], inquiries: [{ source: "Website form", inquiries: 9, won: 3, lost: 2, open: 4 }] } } satisfies ResultsView;
    const words = text(render("owner", <ResultsScreen />));
    expect(words).toContain("Nothing here comes from an ad platform.");
    expect(words).toContain("google · cpc");
    expect(words).toContain("Website form");
  });

  it("connects ad platforms read only, says what needs the Owner, and offers Office no connect button", () => {
    search = new URLSearchParams("view=connections&meta=no_permission");
    const view = {
      google: { available: true, connected: true, accounts: [{ id: "1112223333", label: "Cedar Ads", verified: true }] },
      meta: { available: true, status: "needs_attention", person: "Pat Owner", accounts: [{ id: "5550001", name: "Cedar Ads" }], accountId: "5550001", problem: "Meta no longer accepts Selestial's access. The Owner reconnects Meta.", lastReadAt: null, expiresAt: null },
      canConnect: true,
      canRead: true,
      canImport: true,
    } satisfies FunctionReturnType<typeof api.marketingResults.connections>;
    data["marketingResults:connections"] = view;
    const lost = metaOverview(Date.UTC(2026, 11, 7), "working");
    lost.capabilities[0] = { ...lost.capabilities[0], state: "revoked", words: "Access lost", blocker: view.meta.problem, next: { label: "Reconnect", action: "reconnect" } };
    data["marketingMetaAccess:overview"] = lost;
    const html = render("owner", <ResultsScreen />);
    snapshot("results-connections", html);
    const words = text(html);
    expect(words).toContain("Read only. Selestial reads spend");
    expect(words).toContain("Reading never changes anything in your ad accounts.");
    expect(words).toContain("Meta didn't grant permission to read ads (ads_read), so nothing was kept.");
    expect(words).toContain("Connected, read only");
    expect(words).toContain("Meta needs you to sign in again.");
    expect(words).toContain("The Owner reconnects Meta.");
    expect(words).toContain("Read only access");
    expect(words).toContain("Import leads from a Meta instant form");
    expect(words).toContain("none is assumed");
    expect(words).not.toMatch(/Launch|Publish|Turn on|Activate/);
    data["marketingResults:connections"] = { ...view, meta: { ...view.meta, status: null, accounts: [], accountId: null, problem: null, person: null }, canConnect: false, canRead: false, canImport: false };
    data["marketingMetaAccess:overview"] = { ...metaOverview(Date.UTC(2026, 11, 7), "new"), canConnect: false, canManage: false };
    const office = text(render("office", <ResultsScreen />));
    expect(office).toContain("Asks Meta only for permission to read ads (ads_read).");
    expect(office).not.toContain("Connect an ad account");
    expect(office).not.toContain("Connect a Page");
    expect(office).toContain("The Owner does this part.");
    expect(office).not.toContain("Connect in Connected apps");
    expect(office).not.toContain("Import leads");
    expect(mutate).not.toHaveBeenCalled();
  });

  it("puts one Meta step first, in order, and never calls a step done that isn't", () => {
    const at = Date.UTC(2026, 11, 7);
    const plan = (scene: MetaScene, change: (o: ReturnType<typeof metaOverview>) => void = () => undefined, list = metaCampaigns(at, scene)) => {
      const o = metaOverview(at, scene);
      change(o);
      return setupPlan(o.capabilities, metaForms(at, scene), list);
    };
    expect(plan("new")).toMatchObject({ current: 0, title: "Connect your ad account.", button: { connect: "reporting" }, done: [false, false, false, false, false] });
    expect(plan("forms", undefined, metaCampaigns(at, "new"))).toMatchObject({ current: 1, title: "Choose the campaigns to follow.", done: [true, false, false, false, false] });
    expect(plan("forms", (o) => Object.assign(o.capabilities[1], { asset: null, state: "configured" }))).toMatchObject({ current: 1, button: { connect: "leads" } });
    expect(plan("forms")).toMatchObject({ current: 2, title: "Say what your form is for.", done: [true, true, false, false, false] });
    expect(plan("working", (o) => Object.assign(o.capabilities[1], { state: "awaiting_test" }))).toMatchObject({ current: 3, title: "Send one test lead.", done: [true, true, true, false, false] });
    // A lead that got stuck later isn't "send a test".
    expect(plan("working")).toMatchObject({ title: "Some leads need you." });
    expect(plan("working", (o) => Object.assign(o.capabilities[1], { state: "active", blocker: null }))).toMatchObject({ title: "Meta is set up.", done: [true, true, true, true, true] });
    expect(plan("lost")).toMatchObject({ title: "Meta needs you to sign in again.", button: { connect: "leads" } });
    // Lead delivery not offered: reporting alone finishes, says so, and mapping and testing are not ticked.
    expect(plan("forms", (o) => Object.assign(o.capabilities[1], { asset: null, state: "unavailable" }))).toMatchObject({ title: "Your results are connected.", done: [true, true, false, false, true] });
    expect(plan("off").button).toBeNull();
  });

  it("shows Office everything about forms and campaigns, and lets them change none of it", () => {
    const at = Date.UTC(2026, 11, 7);
    data["marketingLeadDelivery:forms"] = { ...metaForms(at, "forms"), canEdit: false, canBringHistory: false };
    data["marketingLeadDelivery:deliveries"] = { ...metaDeliveries(at, "working"), canRetry: false };
    search = new URLSearchParams("view=forms");
    const html = render("office", <ResultsScreen />);
    const forms = text(html);
    expect(forms).toContain("What each question means");
    expect(forms).toContain("An Owner or Manager changes this.");
    for (const word of ["Send its leads to Sales", "Try again", "Bring in earlier leads"]) expect(forms).not.toContain(word);
    expect(html).not.toMatch(/<\/svg> Check again/);
    data["marketingAdCampaigns:list"] = { ...metaCampaigns(at, "working"), canEdit: false };
    search = new URLSearchParams("view=campaigns-meta");
    const list = text(render("office", <ResultsScreen />));
    expect(list).toContain("An Owner or Manager chooses what to follow.");
    expect(list).not.toContain("Read now");
    data["marketingAdCampaigns:detail"] = { ...metaCampaign(at), canEdit: false };
    search = new URLSearchParams("view=campaigns-meta&campaign=camp00home");
    const one = render("office", <ResultsScreen />);
    expect(text(one)).toContain("3 new customers, $900 collected.");
    expect(one).not.toContain('aria-label="More for Baltimore recurring homes"');
    expect(mutate).not.toHaveBeenCalled();
  });

  it("says a figure isn't known, and why, instead of showing a zero, and never turns another currency into dollars", () => {
    const d = metaCampaign(Date.UTC(2026, 11, 7));
    data["marketingAdCampaigns:detail"] = { ...d, reported: { ...d.reported, currency: "CAD" }, figures: d.figures.map((f) => (f.name === "roas" ? { ...f, value: null, why: "The ad account is in CAD and payments are in USD. They aren't mixed." } : f)) } satisfies typeof d;
    search = new URLSearchParams("view=campaigns-meta&campaign=camp00home");
    const words = text(render("owner", <ResultsScreen />));
    expect(words).toContain("300.00 CAD");
    expect(words).toContain("Not known yet");
    expect(words).toContain("They aren't mixed.");
    expect(words).not.toMatch(/Spent \$/);
  });

  it("shows no Meta controls on a campaign where Selestial doesn't run them, and never says paused before Meta does", () => {
    const run = { execution: null, authorization: null, history: [], steps: [], findings: [], capacity: null, numbers: {} };
    data["marketingExecution:campaign"] = run;
    data["marketingMetaAds:operations"] = null;
    data["marketingMetaAds:preview"] = { offered: false, simulated: false, isOwner: true, forms: [], problem: "Selestial doesn't run Meta campaigns yet.", view: null, key: null };
    const panel = () => render("owner", <RunInMeta campaignId={campaignId} approved lead={false} onLimit={() => undefined} />);
    expect(panel()).toBe("");
    data["marketingExecution:campaign"] = { ...run, execution: { platform: "meta", state: "active", dailyCents: 2000, versionId: "v1", everRan: true, updatedAt: 1 } };
    data["marketingMetaAds:operations"] = { state: "active", pause: "unconfirmed", adsManager: "https://adsmanager.facebook.com/", ids: null, log: [] };
    const words = text(panel());
    expect(words).toContain("Meta hasn't confirmed the pause.");
    expect(words).toContain("It may still be spending.");
    expect(words).toContain("Ask again to pause");
    expect(words).toContain("See it in Ads Manager");
    expect(mutate).not.toHaveBeenCalled();
  });

  it("shows a campaign's reported days with where each came from, and lets only hand-entered or imported days be removed", () => {
    data["marketingResults:reported"] = {
      platform: "meta",
      channel: "meta_lead_form",
      rows: [
        { id: "r1" as Id<"marketingResults">, day: "2026-12-03", source: "meta", spendCents: 999, impressions: 500, clicks: 12, platformLeads: 2, updatedAt: 1 },
        { id: "r2" as Id<"marketingResults">, day: "2026-12-02", source: "import", spendCents: 1500, impressions: 1500, clicks: 25, platformLeads: 3, updatedAt: 1 },
      ],
      imports: [{ id: "i1" as Id<"marketingImports">, fileName: "ads-manager.csv", rows: 3, accepted: 1, replaced: 0, rejected: 1, problems: ["Row 4: a number couldn't be read. Skipped."], createdAt: Date.UTC(2026, 11, 3) }],
      canEdit: true,
    } satisfies FunctionReturnType<typeof api.marketingResults.reported>;
    data["marketingResults:connections"] = { google: { available: false, connected: false, accounts: [] }, meta: { available: true, status: "connected", person: "Pat", accounts: [], accountId: null, problem: null, lastReadAt: null, expiresAt: null }, canConnect: true, canRead: true, canImport: true } satisfies FunctionReturnType<typeof api.marketingResults.connections>;
    const html = render("owner", <ReportedResults campaignId={campaignId} canRead />);
    snapshot("results-reported", html);
    const words = text(html);
    expect(words).toContain("Read from Meta when it is connected, or entered here.");
    expect(words).toContain("Imported file");
    expect(words).toContain("$9.99");
    expect(words).toContain("Enter a day by hand");
    expect(words).toContain("Import a results file");
    expect(words).toContain("ads-manager.csv");
    expect(words).toContain("Import leads from a Meta instant form");
    expect(html).toContain('aria-label="Remove Dec 2, 2026 (Imported file)"');
    expect(html).not.toContain('aria-label="Remove Dec 3, 2026');
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe("one ad and what it led to", () => {
  const now = Date.UTC(2026, 11, 14, 15, 0);
  const open = (which: string, role: Role = "owner", change: Record<string, unknown> = {}) => {
    data["marketing:campaign"] = { ...marketingCampaign(which, now), ...change };
    return render(role, <CampaignBuilder campaignId={campaignId} />);
  };
  beforeEach(() => {
    data = {};
    search = new URLSearchParams();
    mutate.mockClear();
  });

  it("says a draft in one sentence, with what is missing as the next press and no number made up", () => {
    const words = text(open("draft"));
    expect(words).toContain("Get me commercial and office accounts from office cleaning in Evanston");
    expect(words).toContain("Offer choose an offer");
    expect(words).toContain("for choose a budget");
    expect(words).toContain("Finish it: the offer");
    expect(words).toContain("3 things left before you can say yes. Nothing runs or spends until you say so.");
    expect(words).not.toMatch(/\$\d/);
  });

  it("asks for a yes, says what was checked, and never says approving launches or spends", () => {
    const words = text(open("review"));
    expect(words).toContain("Happy with this ad?");
    expect(words).toContain("$15 a day, once you start it");
    expect(words).toContain("It launches nothing and spends nothing.");
    expect(words).toContain("The offer and terms are ones Sales will honor");
    // Something still to fix: the yes can't be pressed, and the part that needs work says so.
    const blocked = open("review", "owner", { problems: [{ stage: "creative", level: "block", words: "“Bonded” isn't a claim you confirmed." }] });
    expect(text(blocked)).toContain("Almost ready.");
    expect(text(blocked)).not.toContain("Says only what you've confirmed");
    expect(blocked.split("</button>").find((part) => part.endsWith("Yes, it&#x27;s good"))).toContain("disabled");
    // Office reads it and has nothing to press.
    expect(text(open("review", "office", { canEdit: false }))).not.toContain("Yes, it's good");
    expect(mutate).not.toHaveBeenCalled();
  });

  it("names where each number on a running ad comes from: the platform, or the company's own records", () => {
    const words = text(open("running"));
    expect(words).toContain("Keep it running.");
    expect(words).toContain("Saw it Reported 4,120");
    expect(words).toContain("Clicked Reported 186");
    expect(words).toContain("Asked Your records 21");
    expect(words).toContain("Booked Your records 9");
  });

  it("names a best ad only when one is clearly ahead, and calls spend unknown rather than zero", () => {
    data["marketingResults:results"] = { ...results, campaigns: [launched, { ...launched, id: "campaign2" as Id<"marketingCampaigns">, name: "Deep cleans" }] };
    expect(text(render("owner", <ResultsScreen />))).toContain("Your ads booked 8 jobs.");
    data["marketing:overview"] = { ...emptyOverview, setup: { done: true, claims: 1 } };
    data["marketingResults:totals"] = { campaigns: [{ id: campaignId, launchedAt: now, spendCents: null, inquiries: 1, booked: 1, completed: 0, revenueCents: 0, costPerBookedCents: null }], spendCents: null, booked: 1, completed: 0, revenueCents: 0, since: now };
    expect(text(render("owner", <MarketingOverviewScreen />))).toContain("Spent on ads Not known No spend reported yet");
    // Someone who can't manage Marketing sees the jobs and no money.
    data["marketing:overview"] = { ...emptyOverview, canEdit: false };
    const office = text(render("office", <MarketingOverviewScreen />));
    expect(office).toContain("Jobs booked 1");
    expect(office).not.toContain("Spent on ads");
    expect(office).not.toContain("Earned so far");
  });
});

type Reviews = FunctionReturnType<typeof api.marketing.campaign>["reviews"];
const review = {
  id: "review1" as Id<"marketingReviews">,
  week: "2026-11-30",
  verdict: "improve",
  findings: [
    { statement: "$150 reported spend over 3 days, 120 clicks.", basis: "reported" },
    { statement: "5 inquiries matched by the tracking code; none reached a quote.", basis: "record" },
  ],
  recommendation: "Leads are coming in but none reached a quote. Check how they were answered before changing the ad.",
  metrics: { spendCents: 15_000, impressions: 4_500, clicks: 120, platformLeads: 6, inquiries: 5, qualified: 0, booked: 0, completed: 0, revenueCents: 0 },
  state: "open",
  createdAt: Date.UTC(2026, 11, 7),
  suggestedHandoff: { to: "sales", toName: "Sales", request: "Spring brought 5 inquiries and none reached a quote. How were they answered, and how fast?", evidence: ["5 inquiries, 0 qualified"] },
  handoffSent: false,
} satisfies Reviews[number];

type Research = FunctionReturnType<typeof api.marketingResearch.list>;
const research = {
  rows: [
    { id: "res1" as Id<"marketingResearch">, kind: "own_records", kindWords: "Your records", title: "Your records, the last 90 days", findings: [{ statement: "48 visits completed in the last 90 days, 30 of them on a recurring plan, for $7,920.", basis: "record" }], state: "ready", note: null, sourceUrl: null, untrusted: false, observedAt: Date.UTC(2026, 11, 4), fileUrl: null },
    { id: "res2" as Id<"marketingResearch">, kind: "ad_library", kindWords: "Meta Ad Library", title: "Sparkle Maids in the Ad Library", findings: [{ statement: "Sparkle Maids's ad has run since 2026-08-06: 120 days when you saw it on 2026-12-04.", basis: "observed", detail: "Longevity only. An ad that keeps running has kept running; the Ad Library shows no spend or results, so this isn't evidence that it works." }], state: "ready", note: null, sourceUrl: "https://www.facebook.com/ads/library/?id=123", untrusted: true, observedAt: Date.UTC(2026, 11, 4), fileUrl: null },
    { id: "res3" as Id<"marketingResearch">, kind: "site_check", kindWords: "Website check", title: "Website check: cedar.example.com", findings: [], state: "unavailable", note: "cedar.example.com didn't answer within 10 seconds.", sourceUrl: "https://cedar.example.com/", untrusted: true, observedAt: Date.UTC(2026, 11, 4), fileUrl: null },
  ],
  runs: [{ id: "run1" as Id<"marketingRuns">, state: "running", steps: [{ label: "Visit the page", state: "done", at: 1 }, { label: "Read what a visitor sees", state: "running", at: 2 }, { label: "Save what was found", state: "waiting", at: 3 }], result: null, error: null, queuedAt: 1, key: "site_check:1" }],
  briefs: [{ id: "brief1" as Id<"researchBriefs">, question: "What do deep cleans cost in Austin?", geography: "Austin, TX", findings: 4, finishedAt: Date.UTC(2026, 11, 1) }],
  website: "https://cedar.example.com/",
  reviewCount: 32,
  keywords: { ok: false, why: "Connect Google Ads under Settings › Connected apps and confirm an ad account to ask Keyword Planner." },
  canEdit: true,
  agent: ok,
} satisfies Research;

describe("learning and research", () => {
  beforeEach(() => {
    data = {};
    search = new URLSearchParams();
    mutate.mockClear();
  });

  it("shows a review as a recommendation with labelled evidence, and a question for Sales that a person sends", () => {
    const html = render("manager", <CampaignReviews reviews={[review]} campaignId={campaignId} canEdit canReview />);
    snapshot("reviews", html);
    const words = text(html);
    expect(words).toContain("A recommendation only: Marketing changes nothing in your ad accounts.");
    expect(words).toContain("Needs improving");
    expect(words).toContain("A question for Sales:");
    expect(words).toContain("Ask Sales");
    expect(words).toContain("I've read it");
    expect(words).toContain("Review now");
    expect(mutate).not.toHaveBeenCalled();
    // Office reads it: no button to send, decide or review.
    const office = text(render("office", <CampaignReviews reviews={[{ ...review, handoffSent: true }]} campaignId={campaignId} canEdit={false} canReview={false} />));
    expect(office).toContain("Sent to Sales.");
    expect(office).not.toMatch(/Ask Sales|I've read it|Review now/);
  });

  it("lists research with what each finding rests on, marks outside material, and labels the Ad Library as longevity only", () => {
    data["marketingResearch:list"] = research;
    const html = render("owner", <MarketingResearch />);
    snapshot("research", html);
    const words = text(html);
    expect(words).toContain("never as instructions");
    expect(words).toContain("Meta Ad Library · ");
    expect(words).toContain("From outside: read as data");
    expect(words).toContain("Longevity only.");
    expect(words).toContain("didn't answer within 10 seconds");
    expect(words).toContain("Checking your website");
    expect(words).toContain("Use for Marketing");
    expect(words).toContain("Connect Google Ads under Settings");
    expect(mutate).not.toHaveBeenCalled();
    data["marketingResearch:list"] = { ...research, canEdit: false };
    const office = text(render("office", <MarketingResearch />));
    expect(office).not.toMatch(/Read my records|Use for Marketing|Add a file/);
    expect(office).toContain("Longevity only.");
  });
});

/**
 * Screens rendered from what the test backend answered (tests/visualRecord.ts), for the screenshots in
 * docs/screenshots/marketing. Runs only when MARKETING_SNAPSHOT_DIR holds those answers.
 */
const recorded = (name: string) => {
  const dir = process.env.MARKETING_SNAPSHOT_DIR;
  const file = dir ? `${dir}/${name}.json` : "";
  return file && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as unknown) : undefined;
};
describe.skipIf(!process.env.MARKETING_SNAPSHOT_DIR)("recorded screens for the visual check", () => {
  beforeEach(() => {
    data = {};
    mutate.mockClear();
  });

  it("renders a drafted campaign, a launched campaign's results and reviews, and Marketing's Playbook with research", () => {
    const drafted = recorded("campaign-drafted");
    if (drafted) {
      data["marketing:campaign"] = drafted;
      for (const stage of ["goal", "creative", "tracking"]) {
        search = new URLSearchParams(`stage=${stage}`);
        snapshot(`campaign-drafted-${stage}`, render("owner", <CampaignBuilder campaignId={campaignId} />));
      }
    }
    const launchedView = recorded("campaign-results");
    if (launchedView) {
      data["marketing:campaign"] = launchedView;
      data["marketingResults:reported"] = recorded("campaign-reported");
      data["marketingResults:connections"] = recorded("campaign-connections");
      search = new URLSearchParams("stage=results");
      const html = render("owner", <CampaignBuilder campaignId={campaignId} />);
      snapshot("campaign-results", html);
      expect(text(html)).toContain("Weekly reviews");
      search = new URLSearchParams("stage=launch");
      snapshot("campaign-launch", render("owner", <CampaignBuilder campaignId={campaignId} />));
    }
    const researchView = recorded("research");
    if (researchView) {
      data["marketing:setup"] = setupView;
      data["marketingResearch:list"] = researchView;
      snapshot("setup-research", render("owner", <MarketingSetupScreen />));
    }
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe("the content plan in Creative Studio", () => {
  beforeEach(() => {
    data = {};
    mutate.mockClear();
  });

  it("publishes only what was approved: a flagged draft can't be approved, an approved post can be published or marked posted", () => {
    data["marketingContent:plan"] = plan;
    const html = render("owner", <ContentPlanView assets={[]} month="2026-12" onMonth={() => undefined} look="all" />);
    snapshot("content-plan", html);
    const words = text(html);
    expect(words).toContain("Approve a post, then publish it to a place you connected");
    expect(words).toContain("Publish…");
    expect(words).toContain("2 posts in December 2026: 1 draft (1 with something to fix), 1 approved, 0 posted.");
    expect(words).toContain("isn't a claim you confirmed");
    expect(words).toContain("I posted it");
    expect(words).toContain("Kitchen after · real photo");
    expect(words).toContain("Drafted by Marketing");
    // The flagged draft's Approve button is disabled.
    const approve = html.split("</button>").find((part) => part.endsWith("Approve")) ?? "";
    expect(approve).toContain("disabled");
    expect(mutate).not.toHaveBeenCalled();
  });

  it("shows an empty month plainly and lets Office read without changing anything", () => {
    data["marketingContent:plan"] = { ...plan, items: [], canEdit: false };
    const words = text(render("office", <ContentPlanView assets={[]} month="2026-12" onMonth={() => undefined} />));
    expect(words).toContain("No posts planned for December 2026");
    expect(words).not.toContain("Add a post");
    expect(words).not.toContain("Draft this month");
  });
});
