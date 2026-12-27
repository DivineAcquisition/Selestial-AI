/**
 * Marketing's boundaries (docs/marketing/02-execution.md). These replace the old blanket rule that Marketing never
 * publishes, launches or spends. Since the Owner's decision of December 18, 2026, Marketing may do those things
 * where the company authorized them. What is checked here:
 *
 *  - One module, convex/marketingExecution.ts, reaches Meta publishing, the Google Ads paused-campaign path and the
 *    marketing_post and marketing_ads jobs; one other, convex/marketingMetaAds.ts, reaches the paid Meta adapter. Every worker there, and every executor in
 *    googleExecutors.ts, calls `claim` before it asks a platform anything.
 *  - Reading stays reading: meta.ts is GET-only with ads_read, Google reports are queries, website checks are GET.
 *  - Paid Meta ads are built in one adapter (lib/marketing/metaAds.ts) and used by one worker (marketingMetaAds.ts).
 *    Nothing else asks for ads_management, builds a Meta campaign or sets a Meta budget. The worker claims each step,
 *    and looks again right before every request that changes the ad account. It is off until META_PAID_ADS opens it.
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
import { metaPaidRelease, PAID_SCOPES } from "./lib/marketing/metaAds";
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

/** The one adapter that makes, turns on and pauses paid Meta campaigns. */
const PAID_META = "convex/lib/marketing/metaAds.ts";
/** Write paths, and the one file each may appear in. */
const WRITES: { pattern: RegExp; only: string[] }[] = [
  { pattern: /\bcreateDraft\b/, only: ["convex/marketingExecution.ts"] },
  { pattern: /from\s+["'][./]*googleAds["']/, only: ["convex/marketingExecution.ts"] },
  { pattern: /\b(publishToPage|publishToInstagram)\(/, only: ["convex/marketingExecution.ts", "convex/lib/marketing/metaPages.ts"] },
  { pattern: /\bpages_manage_posts\b|\binstagram_content_publish\b/, only: ["convex/lib/marketing/metaPages.ts", "convex/marketingPublishing.ts", "convex/lib/marketing/execution.ts", "src/components/app/marketing/publishing.tsx"] },
  { pattern: /\b(makeCampaign|makeAdSet|makeCreative|makeAd|uploadImage|setStatus|setDaily|subscribeLeads|sendTestLead)\(/, only: ["convex/marketingMetaAds.ts", PAID_META] },
  { pattern: /\bads_management\b|\bdaily_budget\b|\blifetime_budget\b|act_\$\{[^}]*\}\/(campaigns|adsets|adcreatives|ads)\b/, only: [PAID_META] },
  { pattern: /\bprepareStep\(/, only: ["convex/lib/marketing/execution.ts", "convex/marketingExecution.ts", "convex/marketingLaunches.ts", "convex/lib/chat/marketingTools.ts"] },
  { pattern: /insert\("marketingAdAuthorizations"/, only: ["convex/marketingSpend.ts"] },
  { pattern: /"marketing_post"|"marketing_ads"/, only: ["convex/marketingExecution.ts", "convex/lib/marketing/execution.ts"] },
];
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

  it("changes a Meta ad account only after a claim and a last look, always starting paused, and only once opened", () => {
    const worker = read("convex/marketingMetaAds.ts");
    const run = between(worker, "export const run = internalAction", "/** How a campaign Selestial runs");
    expect(run.match(/await ([\w.]+)\(([^,)]*)/)?.slice(1, 3)).toEqual(["ctx.runMutation", "internal.marketingExecution.claim"]);
    // Turning on and changing a budget look again first. A pause is never held back.
    for (const call of ['await setStatus(app, token, id, "ACTIVE")', "await setDaily("]) {
      const at = run.indexOf(call);
      expect(at, call).toBeGreaterThan(0);
      expect(run.slice(Math.max(0, at - 90), at), call).toContain("await check();");
    }
    const making = between(worker, "async function makePaused", "/** One step on a Meta campaign.");
    expect(between(making, "const once = async", "const account")).toMatch(/if \(found\) return found;\s+await check\(\);\s+return make\(\);/);
    for (const call of ["makeCampaign(", "makeAdSet(", "makeCreative(", "makeAd("]) expect(making.split("\n").filter((line) => line.includes(call)).every((line) => line.includes("await once(")), call).toBe(true);
    expect(making.slice(Math.max(0, making.indexOf("await uploadImage(") - 160), making.indexOf("await uploadImage("))).toContain("await check();");
    const adapter = read(PAID_META);
    expect(adapter.match(/\bfetcher\(/g)).toHaveLength(1);
    expect(adapter).toMatch(/method === "POST" && \(blocksExternal\(\) \|\| environment\(\) === "non_production"\)/);
    for (const params of ["campaignParams", "adSetParams"]) expect(between(adapter, `export function ${params}`, "\n}"), params).toMatch(/status: "PAUSED"/);
    expect(between(adapter, "export async function makeAd(", "\n}")).toMatch(/status: "PAUSED"/);
    expect(metaPaidRelease({})).toBe("off");
    expect(metaPaidRelease({ META_PAID_ADS: "yes" })).toBe("off");
    // The three Meta consents stay apart: reading, posting and advertising each ask for their own.
    for (const scope of ["ads_read", "pages_manage_posts", "instagram_content_publish"]) expect(PAID_SCOPES as readonly string[]).not.toContain(scope);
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
      "prepare_ad_launch",
      "publish_marketing_post",
      "request_creative",
      "revise_ad_launch",
      "send_ad_launch_to_owner",
      "start_marketing_campaign",
      "stop_ad_launch",
    ]);
    for (const name of ["publish_marketing_post", "marketing_campaign_step", "stop_ad_launch"]) expect(byName.get(name), name).toMatchObject({ kind: "write", confirm: true });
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
