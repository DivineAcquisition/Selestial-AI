/**
 * The wall around Marketing (docs/marketing/00-architecture.md): Marketing prepares the work; the Owner launches
 * it. This reads Marketing's own code and fails if any of it reaches a function or endpoint that creates,
 * activates, pauses or budgets a campaign, or publishes a post: the older Google Ads draft-and-create path stays
 * in convex/googleAds.ts and lib/google/ads.ts for drafts made before, and Marketing never calls it.
 *
 * It is a static check of the code as written. It does not prove what a provider would do; the provider tests
 * that use mocked responses are separate, and none of this was verified against a live ad account.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { ALL_TOOLS } from "./lib/chat/tools";
import { ACTIONS } from "./lib/permissionCatalog";
import { MARKETING_DRAFTING } from "./agents/tools/appActions";
import { toolsFor } from "./agents/runtime/registry";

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

/** Names of the Google Ads write path, and of Meta write permissions and endpoints. */
const FORBIDDEN = [
  /\bcreateDraft\b/,
  /\bcreatePausedCampaign\b/,
  /\bsetCampaignStatus\b/,
  /\bcampaignOperations\b/,
  /\bcampaignGaps\b/,
  /\bcampaignByName\b/,
  /\bsuggestGeoTargets\b/,
  /\bapproveCampaign\b/,
  /\bactivateCampaign\b/,
  /googleAds\.(draftCampaign|approve|activate|campaignCreated|campaignActivated)/,
  /:mutate\b/,
  /campaignBudgets/,
  /\bads_management\b/,
  /\bpages_manage_posts\b/,
  /\bpublish_video\b/,
  /\bdaily_budget\b/,
  /\blifetime_budget\b/,
  /status["']?\s*[:=]\s*["'](ACTIVE|ENABLED)["']/,
];

/** The only parts of the Google Ads module Marketing may name: reads. */
const GOOGLE_ADS_READS = new Set(["adsAccountsFor", "adsConnectionFor"]);

describe("Marketing never launches, publishes or changes a budget", () => {
  it("finds Marketing's code to check", () => {
    expect(MARKETING).toContain("convex/marketing.ts");
    expect(MARKETING).toContain("convex/marketingWork.ts");
    expect(MARKETING.some((p) => p.startsWith("convex/lib/marketing/"))).toBe(true);
  });

  it("names no campaign-creation, activation, budget or publishing function or endpoint", () => {
    const found: string[] = [];
    for (const path of MARKETING) {
      const text = readFileSync(path, "utf8");
      for (const pattern of FORBIDDEN) if (pattern.test(text)) found.push(`${path}: ${pattern}`);
      if (/from\s+["'][./]*googleAds["']/.test(text)) found.push(`${path}: imports convex/googleAds.ts`);
      for (const match of text.matchAll(/(?:api|internal)\.googleAds\.(\w+)/g)) if (!GOOGLE_ADS_READS.has(match[1])) found.push(`${path}: ${match[0]}`);
    }
    expect(found).toEqual([]);
  });

  it("reads Meta with GET requests for ads_read only, and Google with queries and keyword ideas only", () => {
    const meta = readFileSync("convex/lib/marketing/meta.ts", "utf8");
    // Every Meta call goes through one GET; nothing in the file sends a body or another method.
    expect(meta.match(/\bfetcher\(/g)).toHaveLength(1);
    expect([...meta.matchAll(/method:\s*["'](\w+)["']/g)].map((m) => m[1])).toEqual(["GET"]);
    expect(meta.split("\n").find((line) => /\bfetcher\(/.test(line))).not.toMatch(/\bbody\b/);
    expect(meta).toMatch(/META_SCOPES = \["ads_read"\] as const/);
    const google = readFileSync("convex/lib/marketing/googleReports.ts", "utf8");
    expect(google.match(/\bgoogleCall</g)).toHaveLength(1);
    expect(google).toMatch(/:generateKeywordIdeas`/);
    for (const query of google.matchAll(/`(SELECT [^`]*)`/g)) expect(query[1]).toMatch(/^SELECT [\w., ]+ FROM campaign WHERE /);
    // The Google job that reads results is a read in the job runner, and uses only Marketing's read functions.
    expect(readFileSync("convex/googleWork.ts", "utf8")).toMatch(/const READS[^\n]*"marketing_results"/);
    const executors = readFileSync("convex/googleExecutors.ts", "utf8");
    const reader = executors.slice(executors.indexOf("const marketingResultsRead"), executors.indexOf("const marketingKeywords"));
    expect(reader.length).toBeGreaterThan(100);
    for (const pattern of FORBIDDEN) expect(reader).not.toMatch(pattern);
    expect([...reader.matchAll(/await ([\w.]+)\(/g)].map((m) => m[1])).toEqual(["ctx.runQuery", "Promise.all", "ctx.runMutation"]);
    expect(reader).toMatch(/Promise\.all\(\[campaignDaily\(.*campaignStatuses\(/);
    // Keyword ideas: one Keyword Planner read, then the research row. A read in the job runner too.
    expect(readFileSync("convex/googleWork.ts", "utf8")).toMatch(/const READS[^\n]*"marketing_keywords"/);
    const keywords = executors.slice(executors.indexOf("const marketingKeywords"), executors.indexOf("const lsaPoll"));
    expect(keywords.length).toBeGreaterThan(100);
    for (const pattern of FORBIDDEN) expect(keywords).not.toMatch(pattern);
    expect([...keywords.matchAll(/await ([\w.]+)\(/g)].map((m) => m[1])).toEqual(["keywordIdeas", "ctx.runMutation", "ctx.runMutation"]);
  });

  it("checks a website with GET only, and imports leads from a file a person downloaded rather than from Meta", () => {
    const site = readFileSync("convex/lib/marketing/siteCheck.ts", "utf8");
    expect(site.match(/\bfetcher\(/g)).toHaveLength(1);
    expect([...site.matchAll(/method:\s*["'](\w+)["']/g)].map((m) => m[1])).toEqual(["GET"]);
    expect(site.split("\n").find((line) => /\bfetcher\(/.test(line))).not.toMatch(/\bbody\b/);
    expect(site).toMatch(/redirect: "manual"/);
    for (const file of ["convex/lib/marketing/leads.ts", "convex/marketingLeads.ts", "convex/marketingReviews.ts"]) {
      const code = readFileSync(file, "utf8");
      expect(code).not.toMatch(/\bfetch\(|graph\.facebook\.com|googleCall/);
    }
  });

  it("offers Chat no tool that launches, and walls off the older Google Ads drafting tool", () => {
    const byName = new Map(ALL_TOOLS.map((tool) => [tool.name, tool]));
    expect(byName.get("launch_campaign")?.kind).toBe("unavailable");
    expect(byName.get("draft_google_ads_campaign")?.kind).toBe("unavailable");
    const marketing = ALL_TOOLS.filter((tool) => tool.specialist === "marketing" && tool.kind !== "unavailable").map((tool) => tool.name).sort();
    expect(marketing).toEqual(["draft_marketing_campaign", "google_ads_results", "marketing_campaign", "marketing_hand_off", "marketing_overview", "marketing_results", "plan_marketing_content", "request_creative", "start_marketing_campaign"]);
    for (const name of marketing) expect(name).not.toMatch(/launch|publish|activate|budget|post_to/);
  });

  it("gives Marketing no permission an Owner could switch on to launch, post or spend", () => {
    const actions = ACTIONS.filter((row) => row.key.startsWith("marketing.")).map((row) => row.key);
    expect(actions).toEqual(["marketing.draft_campaign", "marketing.draft_content_plan", "marketing.read_results", "marketing.review_results", "marketing.gather_research", "marketing.hand_off", "marketing.app_action"]);
    for (const key of actions) expect(key).not.toMatch(/launch|publish|activate|budget|post|spend|approve/);
    // marketing.app_action offers only Company Chat's drafting actions, and Marketing's own campaign draft and content
    // plan (which start drafting work and wait for approval): nothing that sends, publishes or spends.
    const offered = (toolsFor("marketing").find((tool) => tool.name === "use_app_action")!.input.properties.tool as unknown as { enum: string[] }).enum;
    const kinds = new Map(ALL_TOOLS.map((tool) => [tool.name, tool.kind]));
    expect(offered.length).toBeGreaterThan(0);
    for (const name of offered) if (!MARKETING_DRAFTING.has(name)) expect(kinds.get(name), name).toBe("draft");
    expect(offered).toEqual(expect.arrayContaining([...MARKETING_DRAFTING]));
  });
});
