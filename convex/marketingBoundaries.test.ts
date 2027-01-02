/**
 * Marketing's boundaries (docs/marketing/02-execution.md). These replace the old blanket rule that Marketing never
 * publishes, launches or spends. Since the Owner's decision of December 18, 2026, Marketing may do those things
 * where the company authorized them. What is checked here:
 *
 *  - One module, convex/marketingExecution.ts, reaches Meta publishing, the Google Ads paused-campaign path and the
 *    marketing_post and marketing_ads jobs; one other, convex/marketingMetaAds.ts, reaches the paid Meta adapter. Every worker there, and every executor in
 *    googleExecutors.ts, calls `claim` before it asks a platform anything.
 *  - Reading stays reading: meta.ts is GET-only with ads_read, Google reports are queries, website checks are GET.
 *  - One file can build or change a Meta campaign, lib/marketing/metaAds.ts, and one module uses it, convex/marketingMetaAds.ts.
 *    It is off unless the deployment turns it on, every change claims its step first, everything is made paused, and no other
 *    Marketing code names ads_management or a Meta budget (docs/marketing/04-meta-ads.md).
 *  - Anything else Marketing sends Meta goes through lib/marketing/metaWrite.ts, whose three users are named here: a Page's lead
 *    notices, an outcome for the company's own dataset, and that campaign adapter.
 *  - A combined launch adds no second way to spend: the Owner approves and authorizes in two separate Owner-only
 *    functions, and every channel's step still goes through `prepareStep`.
 *  - The permissions: publishing starts on Ask me first, and anything that spends starts on Off and is a money
 *    action. No permission approves a budget: only the Owner's ad-spend authorization does that.
 *  - Chat reaches external steps only through `prepareStep`, the path the agent uses itself.
 *  - Selestial's own acquisition (lib/acquisition) is separate, and Marketing's code never reaches into it.
 *
 * This is a static check of the code as written. marketingExecution.test.ts runs the paths against fake providers.
 * Neither one is live provider verification.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { ALL_TOOLS } from "./lib/chat/tools";
import { answerAsMeta, SIM } from "./lib/marketing/metaSimulator";
import { ACTIONS } from "./lib/permissionCatalog";

function files(dir: string, keep: (path: string) => boolean): string[] {
  const out: string[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path, keep));
    else if (keep(path)) out.push(path);
  }
  return out;
}

const source = (path: string) => !/\.test\.tsx?$/.test(path) && /\.tsx?$/.test(path);
const MARKETING = [
  ...files("convex", (p) => /^convex\/marketing[A-Z]?\w*\.ts$/.test(p) && source(p)),
  ...files("convex/lib/marketing", source),
  "convex/lib/chat/marketingTools.ts",
  ...files("src/components/app/marketing", source),
  ...files("src/app/(product)/app/agents/marketing", source),
];
const read = (path: string) => readFileSync(path, "utf8");
const between = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from) + from.length));

/** Write paths, and the one file each may appear in. */
const WRITES: { pattern: RegExp; only: string[] }[] = [
  { pattern: /\bcreateDraft\b/, only: ["convex/marketingExecution.ts"] },
  { pattern: /from\s+["'][./]*googleAds["']/, only: ["convex/marketingExecution.ts"] },
  { pattern: /\b(publishToPage|publishToInstagram)\(/, only: ["convex/marketingExecution.ts", "convex/lib/marketing/metaPages.ts"] },
  { pattern: /\bpages_manage_posts\b|\binstagram_content_publish\b/, only: ["convex/lib/marketing/metaPages.ts", "convex/marketingPublishing.ts", "convex/lib/marketing/execution.ts", "src/components/app/marketing/publishing.tsx"] },
  { pattern: /\bprepareStep\(/, only: ["convex/lib/marketing/execution.ts", "convex/marketingExecution.ts", "convex/marketingMetaAds.ts", "convex/marketingLaunches.ts", "convex/lib/chat/marketingTools.ts"] },
  { pattern: /insert\("marketingAdAuthorizations"/, only: ["convex/marketingSpend.ts"] },
  { pattern: /"marketing_post"|"marketing_ads"/, only: ["convex/marketingExecution.ts", "convex/lib/marketing/execution.ts"] },
];
/** The gated Meta campaign adapter: the one file that may name these. */
const META_ADS = "convex/lib/marketing/metaAds.ts";
/** The sandbox's made-up Meta answers reads about campaigns that don't exist, and takes no change to one. */
const SIMULATOR = "convex/lib/marketing/metaSimulator.ts";
const META_ONLY = [/\bads_management\b/, /\bdaily_budget\b/, /\blifetime_budget\b/, /act_\$\{[^}]*\}\/(campaigns|adsets|ads|adcreatives)\b/, /\/(campaigns|adsets|ads|adcreatives)`,\s*params\b/, /special_ad_categories|OUTCOME_LEADS"|"ACTIVE" \| "PAUSED"/];
/** Never anywhere in Marketing: video publishing, and the older Google Ads screen's functions. */
const NEVER = [
  /\bpublish_video\b/,
  /\bapproveCampaign\b/,
  /googleAds\.(draftCampaign|approve|activate|campaignCreated|campaignActivated)/,
  /\bsetCampaignStatus\b|\bsetBudgetAmount\b|:mutate\b/,
];
/** Reads from the Google Ads module that any Marketing file may name. */
const GOOGLE_ADS_READS = new Set(["adsAccountsFor", "adsConnectionFor"]);

describe("Marketing's boundaries", () => {
  it("finds Marketing's code to check", () => {
    for (const path of ["convex/marketing.ts", "convex/marketingWork.ts", "convex/marketingExecution.ts", "convex/marketingSpend.ts", "convex/lib/marketing/execution.ts"]) expect(MARKETING).toContain(path);
  });

  it("reaches each write path from the one module it belongs to", () => {
    const found: string[] = [];
    for (const path of MARKETING) {
      const text = read(path);
      for (const { pattern, only } of WRITES) if (pattern.test(text) && !only.includes(path)) found.push(`${path}: ${pattern}`);
      for (const pattern of NEVER) if (pattern.test(text)) found.push(`${path}: ${pattern}`);
      for (const pattern of META_ONLY) if (pattern.test(text) && path !== META_ADS && path !== SIMULATOR) found.push(`${path}: ${pattern}`);
      for (const match of text.matchAll(/(?:api|internal)\.googleAds\.(\w+)/g)) if (!GOOGLE_ADS_READS.has(match[1])) found.push(`${path}: ${match[0]}`);
    }
    expect(found).toEqual([]);
    // From the Google Ads module, Marketing uses createDraft alone: the path that makes a campaign paused.
    const imported = read("convex/marketingExecution.ts").match(/import \{([^}]*)\} from "\.\/googleAds";/);
    expect(imported?.[1].trim()).toBe("createDraft");
  });

  it("every worker checks the step again before asking a platform anything", () => {
    const execution = read("convex/marketingExecution.ts");
    const meta = between(execution, "export const publishMeta", "export const sweep");
    const firstAwait = meta.match(/await ([\w.]+)\(([^,)]*)/);
    expect(firstAwait?.[1]).toBe("ctx.runMutation");
    expect(firstAwait?.[2]).toBe("internal.marketingExecution.claim");
    expect(meta.indexOf("marketingExecution.claim")).toBeLessThan(meta.indexOf("publishToPage("));
    const executors = read("convex/googleExecutors.ts");
    for (const [from, to] of [["const marketingPost", "const marketingAds"], ["const marketingAds", "};"]] as const) {
      const body = between(executors, from, to === "};" ? "\n};" : to);
      expect(body.length).toBeGreaterThan(100);
      const claim = body.indexOf("internal.marketingExecution.claim");
      expect(claim).toBeGreaterThan(0);
      for (const call of ["createLocalPost(", "recentLocalPosts(", "campaignBudget(", "setCampaignStatus(", "setBudgetAmount("]) if (body.includes(call)) expect(body.indexOf(call), `${from}: ${call}`).toBeGreaterThan(claim);
    }
    // Claim reads Agent Controls, the step's stamp and, for spending, the authorization, again.
    const claim = between(execution, "export const claim", "function partTargets");
    for (const check of ["controlsChanged", "checkStep", "stampOf", "spendCheck"]) expect(claim, check).toContain(check);
    // Posts go out while the company is suspended only if they were never held: marketing_post is a public write.
    expect(read("convex/googleWork.ts")).toMatch(/const PUBLIC_WRITES[^\n]*"marketing_post"/);
  });

  it("a launch across channels is two Owner decisions, and drafting, Chat and the workers can make neither", () => {
    const launches = read("convex/marketingLaunches.ts");
    for (const name of ["approve", "authorize", "continueWith", "changeBudget", "prepareAgain"]) expect(launches, name).toMatch(new RegExp(`export const ${name} = ownerMutation\\(`));
    for (const name of ["start", "edit", "revise", "sendToOwner", "pause", "stop"]) expect(launches, name).toMatch(new RegExp(`export const ${name} = managerMutation\\(`));
    // Approving never writes an authorization; authorizing checks the approval, the read-back and every channel first.
    expect(between(launches, "export const approve = ownerMutation(", "export const prepareAgain")).not.toMatch(/insertAuthorization|"activate"|"resume"/);
    const authorize = between(launches, "export const authorize = ownerMutation(", "export const pause");
    for (const check of ["approvalProblem", "readback?.matches", "readinessOf", "wholeProblems", "terms.summary !== args.summary"]) expect(authorize.indexOf(check), check).toBeGreaterThan(0);
    expect(authorize.indexOf("insertAuthorization")).toBeGreaterThan(authorize.indexOf("terms.summary !== args.summary"));
    // Drafting reaches no ad platform and no permission to spend.
    expect(read("convex/lib/marketing/launches.ts")).not.toMatch(/prepareStep|insertAuthorization|scheduler|internal\./);
    const chat = read("convex/lib/chat/marketingTools.ts");
    expect(chat).toMatch(/import \{ reviseLaunch, sendLaunch, stopLaunch \} from "\.\.\/\.\.\/marketingLaunches";/);
    expect(chat).not.toMatch(/insertAuthorization|approveVersion/);
  });

  it("sends Meta anything but a read through one door, used by three files for three things", () => {
    const door = read("convex/lib/marketing/metaWrite.ts");
    expect(door.match(/\?\? fetch\)\(/g)).toHaveLength(1);
    const users = MARKETING.filter((path) => /from\s+["']\.[./\w]*metaWrite["']/.test(read(path))).sort();
    expect(users).toEqual(["convex/lib/marketing/metaAds.ts", "convex/lib/marketing/metaDataset.ts", "convex/lib/marketing/metaLeads.ts"]);
    // Leads: a Page's own notices, and nothing else.
    const leads = read("convex/lib/marketing/metaLeads.ts");
    expect([...leads.matchAll(/graphWrite\([^`]*`([^`]*)`/g)].map((m) => m[1])).toEqual(["/${pageId}/subscribed_apps", "/${pageId}/subscribed_apps", "/${pageId}/subscribed_apps"]);
    // Outcomes: the company's dataset, never Selestial's own settings, and nothing that says who someone is.
    const dataset = read("convex/lib/marketing/metaDataset.ts");
    expect([...dataset.matchAll(/graphWrite<[^>]*>\([^`]*`([^`]*)`/g)].map((m) => m[1])).toEqual(["/${datasetId}/events", "/${datasetId}/events"]);
    for (const path of MARKETING) expect(read(path), path).not.toMatch(/process\.env\.(NEXT_PUBLIC_)?META_(PIXEL_ID|CONVERSIONS_API_\w+|TEST_EVENT_CODE)|from\s+["'][./]*(lib\/)?meta\/capi["']|metaConversions["']/);
    expect(dataset.slice(dataset.indexOf("export function eventBody"), dataset.indexOf("export const eventJson"))).not.toMatch(/\b(em|ph|fn|ln|email|phone|name:|notes?|inquiry|answers?)\b/);
    // And Selestial's own advertising never reads a company's.
    for (const path of ["convex/metaConversions.ts", "convex/lib/meta/capi.ts"]) expect(read(path), path).not.toMatch(/marketing(MetaGrants|ConversionEvents|LeadForms|LeadDeliveries)|lib\/marketing\//);
  });

  it("lets the made-up Meta answer only on the sandbox, and make or change no campaign", () => {
    const simulator = read(SIMULATOR);
    expect(simulator).toMatch(/internalEnvironment\(\)\.kind !== "sandbox"\) throw/);
    expect(simulator).not.toMatch(/graphWrite|[^d]fetch\(/);
    expect(answerAsMeta({ method: "POST", url: `https://graph.facebook.com/v27.0/act_${SIM.account}/campaigns`, body: "name=x" }, 0).status).toBe(403);
    expect(answerAsMeta({ method: "POST", url: `https://graph.facebook.com/v27.0/${SIM.homeCampaign}`, body: "status=ACTIVE" }, 0).status).toBe(403);
  });

  it("keeps the Meta campaign adapter off by default, behind the claim, paused, and in one pair of hands", () => {
    const users = MARKETING.filter((path) => /import \{[^}]*\b(createObject|setStatus|setDailyBudget|setEnd)\b[^}]*\} from\s+["']\.[./\w]*metaAds["']/.test(read(path)));
    expect(users).toEqual(["convex/marketingMetaAds.ts"]);
    expect(read("convex/lib/marketing/metaCapabilities.ts")).toMatch(/toLowerCase\(\) === "on"/);
    const adapter = read(META_ADS);
    // Every object that can deliver is asked for paused. Only setStatus can say otherwise.
    expect(adapter.match(/status: "PAUSED"/g)).toHaveLength(3);
    expect(between(adapter, "export function objectBody", "export const BUILD_ORDER")).not.toMatch(/ACTIVE/);
    const worker = read("convex/marketingMetaAds.ts");
    const change = between(worker, "export const change = internalAction", "/** Refused part of the way through");
    expect(change.match(/await ([\w.]+)\(([^,)]*)/)?.slice(1)).toEqual(["ctx.runMutation", "internal.marketingExecution.claim"]);
    for (const call of ["setStatus(", "setDailyBudget(", "setEnd("]) expect(change.indexOf(call), call).toBeGreaterThan(change.indexOf("internal.marketingExecution.claim"));
    // The authorization's end is set in Meta before anything is turned on, and the campaign is turned on last.
    const on = change.slice(change.indexOf("await setEnd("));
    expect([...on.matchAll(/setStatus\(app, token, claimed\.(\w+), "ACTIVE"/g)].map((m) => m[1])).toEqual(["adId", "adSetId", "campaignId"]);
    // Someone may press Stop after the claim: looked at again before the first change, and before the campaign itself.
    expect(change.indexOf("await allowed();")).toBeLessThan(change.indexOf("await setDailyBudget("));
    expect(change.slice(change.indexOf('claimed.adSetId, "ACTIVE"'), change.indexOf('claimed.campaignId, "ACTIVE"'))).toContain("await allowed();");
    // One from a launch is compared with everything its Owner approved before it can be turned on.
    expect(change.indexOf("compareWith(")).toBeLessThan(change.indexOf('"ACTIVE"'));
    // Making one never turns it on.
    expect(between(worker, "export const build = internalAction", "// ── Turning on")).not.toMatch(/"ACTIVE"/);
    // No other path in the backend reaches it.
    const elsewhere = files("convex", source).filter((path) => !MARKETING.includes(path) && /lib\/marketing\/metaAds|marketing\/metaWrite|marketingMetaAds\.(begin|build|change)/.test(read(path)) && !path.includes("_generated"));
    expect(elsewhere).toEqual([]);
  });

  it("starts no message from a Meta lead: Sales' own run is the only way, and only for a lead that gave permission", () => {
    const delivery = read("convex/marketingLeadDelivery.ts");
    expect(delivery).not.toMatch(/queueMessage|sendPlatform|insert\("messages"|messaging\./);
    expect(delivery.match(/enqueueRun\(/g)).toHaveLength(1);
    expect(delivery).toMatch(/const mayStart = form\.followUp === "sales" && input\.how === "webhook" && now - receivedAt < FRESH && !stops/);
  });

  it("reads Meta with GET requests for ads_read only, and Google with queries and keyword ideas only", () => {
    const meta = read("convex/lib/marketing/meta.ts");
    expect(meta.match(/\bfetcher\(/g)).toHaveLength(1);
    expect([...meta.matchAll(/method:\s*["'](\w+)["']/g)].map((m) => m[1])).toEqual(["GET"]);
    expect(meta.split("\n").find((line) => /\bfetcher\(/.test(line))).not.toMatch(/\bbody\b/);
    expect(meta).toMatch(/META_SCOPES = \["ads_read"\] as const/);
    const google = read("convex/lib/marketing/googleReports.ts");
    expect(google.match(/\bgoogleCall</g)).toHaveLength(1);
    expect(google).toMatch(/:generateKeywordIdeas`/);
    for (const query of google.matchAll(/`(SELECT [^`]*)`/g)) expect(query[1]).toMatch(/^SELECT [\w., ]+ FROM campaign WHERE /);
    expect(read("convex/googleWork.ts")).toMatch(/const READS[^\n]*"marketing_results"[^\n]*"marketing_keywords"|const READS[^\n]*"marketing_keywords"[^\n]*"marketing_results"/);
    const site = read("convex/lib/marketing/siteCheck.ts");
    expect([...site.matchAll(/method:\s*["'](\w+)["']/g)].map((m) => m[1])).toEqual(["GET"]);
    expect(site).toMatch(/redirect: "manual"/);
    // Publishing asks Meta for posting scopes only: never ads_management, never a budget.
    const pages = read("convex/lib/marketing/metaPages.ts");
    expect(pages).toMatch(/PUBLISH_SCOPES = \[[^\]]*"pages_manage_posts"[^\]]*\]/);
    expect(pages).not.toMatch(/ads_management|\/campaigns|budget/);
  });

  it("starts publishing on Ask me first and spending on Off, and has no permission that approves a budget", () => {
    const marketing = ACTIONS.filter((row) => row.key.startsWith("marketing."));
    expect(marketing.map((row) => row.key)).toEqual([
      "marketing.draft_campaign",
      "marketing.draft_content_plan",
      "marketing.read_results",
      "marketing.review_results",
      "marketing.gather_research",
      "marketing.hand_off",
      "marketing.schedule_post",
      "marketing.publish_post",
      "marketing.create_paused_campaign",
      "marketing.pause_paid_campaign",
      "marketing.activate_paid_campaign",
      "marketing.resume_paid_campaign",
      "marketing.adjust_budget",
      "marketing.app_action",
    ]);
    const byKey = new Map(marketing.map((row) => [row.key, row]));
    for (const key of ["marketing.schedule_post", "marketing.publish_post", "marketing.create_paused_campaign", "marketing.pause_paid_campaign"]) {
      expect(byKey.get(key)!.standard, key).toBe("propose");
      expect(byKey.get(key)!.money, key).toBe(false);
    }
    for (const key of ["marketing.activate_paid_campaign", "marketing.resume_paid_campaign", "marketing.adjust_budget"]) expect(byKey.get(key), key).toMatchObject({ standard: "propose", money: true, initial: "off" });
    for (const row of marketing) expect(row.key).not.toMatch(/approve|authorize|total_budget|increase/);
    // The authorization itself is the Owner's: an ownerMutation, and decisions on spending steps are Owner-only.
    expect(read("convex/marketingSpend.ts")).toMatch(/export const authorize = ownerMutation\(/);
    expect(read("convex/approvals.ts")).toMatch(/Only the Owner approves ad spending\./);
  });

  it("offers Chat external steps only through prepareStep, the agent's own path", () => {
    const byName = new Map(ALL_TOOLS.map((tool) => [tool.name, tool]));
    expect(byName.get("launch_campaign")?.kind).toBe("unavailable");
    expect(byName.get("draft_google_ads_campaign")?.kind).toBe("unavailable");
    const marketing = ALL_TOOLS.filter((tool) => tool.specialist === "marketing" && tool.kind !== "unavailable").map((tool) => tool.name).sort();
    expect(marketing).toEqual([
      "ad_launch_status",
      // Approving a post is the Content page's own approval (marketingContent.approveItem); it publishes nothing.
      "approve_marketing_post",
      "draft_marketing_campaign",
      "google_ads_results",
      "list_marketing_posts",
      "marketing_campaign",
      "marketing_campaign_step",
      "marketing_capacity",
      "marketing_hand_off",
      "marketing_overview",
      "marketing_results",
      "marketing_spend_status",
      "plan_marketing_content",
      "prepare_ad_launch",
      "publish_marketing_post",
      "request_creative",
      "revise_ad_launch",
      "send_ad_launch_to_owner",
      "start_marketing_campaign",
      "stop_ad_launch",
    ]);
    for (const name of ["approve_marketing_post", "publish_marketing_post", "marketing_campaign_step", "stop_ad_launch"]) expect(byName.get(name), name).toMatchObject({ kind: "write", confirm: true });
    const tools = read("convex/lib/chat/marketingTools.ts");
    expect(tools).toMatch(/const MARKETING: Actor = \{ kind: "agent", agent: "marketing" \}/);
    expect(tools).not.toMatch(/person:\s*\{/);
    expect(tools).not.toMatch(/marketingExecution\.(dispatch|claim|publishMeta)|internal\.|scheduler/);
    expect(tools).not.toMatch(/marketingAdAuthorizations"\)\s*\.insert|insert\("marketingAdAuthorizations"|afterMarketingDecision/);
  });

  it("keeps Selestial's own acquisition apart from the Marketing agent", () => {
    for (const path of MARKETING) expect(read(path), path).not.toMatch(/from\s+["'][./]*(lib\/)?acquisition\//);
    for (const path of files("convex/lib/acquisition", source)) expect(read(path), path).not.toMatch(/marketingActions|marketingAdAuthorizations|marketingPublishConnections|lib\/marketing\/execution/);
  });
});
