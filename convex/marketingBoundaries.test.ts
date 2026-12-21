/**
 * Marketing's boundaries (docs/marketing/02-execution.md). These replace the old blanket rule that Marketing never
 * publishes, launches or spends. Since the Owner's decision of December 18, 2026, Marketing may do those things
 * where the company authorized them. What is checked here:
 *
 *  - Exactly one module, convex/marketingExecution.ts, reaches a write path: Meta publishing, the Google Ads
 *    paused-campaign path, or the marketing_post and marketing_ads jobs. Every worker there, and every executor in
 *    googleExecutors.ts, calls `claim` before it asks a platform anything.
 *  - Reading stays reading: meta.ts is GET-only with ads_read, Google reports are queries, website checks are GET.
 *  - Nothing builds a Meta campaign or sets a Meta budget. Meta campaign execution isn't built, and Marketing
 *    never asks for ads_management.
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
  { pattern: /"marketing_post"|"marketing_ads"/, only: ["convex/marketingExecution.ts", "convex/lib/marketing/execution.ts"] },
];
/** Never anywhere in Marketing: Meta campaign building, Meta budgets, and the older Google Ads screen's functions. */
const NEVER = [
  /\bads_management\b/,
  /\bdaily_budget\b/,
  /\blifetime_budget\b/,
  /\bpublish_video\b/,
  /act_\$\{[^}]*\}\/(campaigns|adsets|ads)\b/,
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

  it("reaches a write path from one module only, and never builds Meta campaigns or budgets", () => {
    const found: string[] = [];
    for (const path of MARKETING) {
      const text = read(path);
      for (const { pattern, only } of WRITES) if (pattern.test(text) && !only.includes(path)) found.push(`${path}: ${pattern}`);
      for (const pattern of NEVER) if (pattern.test(text)) found.push(`${path}: ${pattern}`);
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
      "draft_marketing_campaign",
      "google_ads_results",
      "marketing_campaign",
      "marketing_campaign_step",
      "marketing_capacity",
      "marketing_hand_off",
      "marketing_overview",
      "marketing_results",
      "marketing_spend_status",
      "plan_marketing_content",
      "publish_marketing_post",
      "request_creative",
      "start_marketing_campaign",
    ]);
    for (const name of ["publish_marketing_post", "marketing_campaign_step"]) expect(byName.get(name), name).toMatchObject({ kind: "write", confirm: true });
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
