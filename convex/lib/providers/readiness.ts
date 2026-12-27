/**
 * Provider readiness (agent autonomy brief, workstream 6): for every outside provider an agent's work depends on, one
 * plain answer read from the same records and settings execution uses. It never calls a provider, never spends, never
 * shows a secret, and never claims a vendor's approval that only a setting could record.
 *
 * States, kept apart on purpose:
 *  - unavailable: nothing on Selestial's side can do this yet (not configured, or no integration exists)
 *  - unauthorized: credentials exist, but the vendor hasn't approved Selestial's use, or refused the key
 *  - configured: set up on Selestial's side; the company hasn't connected, or it hasn't been checked
 *  - pending: a connection or a vendor review is under way
 *  - revoked: it was connected and isn't any more (expired, disconnected, needs reconnecting)
 *  - successful: connected and last seen working
 *  - uncertain: the last attempt ended without a clear answer (a timeout); nothing is assumed either way
 * Each item names who acts (Selestial, the Owner or the vendor), the exact missing requirement, the actions it affects
 * (catalog keys, the same ones Agent Controls, Chat and objectives read), where to repair it, and whether a safe retest
 * exists.
 */
import { companyRefusal, connectionState } from "../mcp/access";
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { activeRateCard, priceOf } from "../billing/rateCards";
import { googleApp, GOOGLE_CALLBACK_PATH } from "../google/oauth";
import { metaApp } from "../marketing/meta";
import { metaPaidRelease, PAID_SCOPES } from "../marketing/metaAds";
import { PUBLISH_SCOPES } from "../marketing/metaPages";
import { apolloPlatformStatus, APOLLO_SCOPES } from "../prospector/providers/apollo";
import { hunterStatus } from "../prospector/providers/hunter";
import { GMAIL_SCOPES } from "../recruiter/gmail";
import { grokConfig } from "../research/grok";

export type ProviderState = "unavailable" | "unauthorized" | "configured" | "pending" | "revoked" | "successful" | "uncertain";
export const STATE_WORDS: Record<ProviderState, string> = {
  unavailable: "Not available",
  unauthorized: "Not authorized",
  configured: "Set up, not connected",
  pending: "In progress",
  revoked: "Needs reconnecting",
  successful: "Working",
  uncertain: "Unclear: last attempt didn't finish",
};

export type ProviderKey = "grok_research" | "prospector_credits" | "hunter" | "apollo" | "gmail_outreach" | "meta_publishing" | "google_business" | "google_ads" | "meta_ads" | "mcp_server";

export type ReadinessItem = {
  key: ProviderKey;
  label: string;
  state: ProviderState;
  words: string;
  /** Who has to act for it to work. */
  responsible: "selestial" | "owner" | "vendor" | null;
  /** The exact thing that's missing, or null when nothing is. */
  missing: string | null;
  affects: string[];
  repair: { label: string; href: string } | null;
  lastCheckedAt: number | null;
  /** A retest that only re-reads records and settings: no provider call, no spend, no message. */
  retest: boolean;
};

type Ctx = QueryCtx;
type Env = Record<string, string | undefined>;

async function grokItem(ctx: Ctx, company: Doc<"companies">, env: Env, presenter: boolean): Promise<ReadinessItem> {
  const base = { key: "grok_research" as const, label: "Public research (Grok)", affects: ["prospector.research_accounts", "marketing.gather_research"], retest: true };
  const config = grokConfig(env, presenter);
  const card = activeRateCard();
  const priced = card ? priceOf(card, "research_brief", 1) !== null : false;
  const last = await ctx.db
    .query("publicResearchRuns")
    .withIndex("by_company_created", (q) => q.eq("companyId", company._id))
    .order("desc")
    .first();
  if (!config.ok) return { ...base, state: config.code === "presenter" ? "unavailable" : "unavailable", words: config.why, responsible: "selestial", missing: config.code === "missing_key" ? "A Grok developer key (XAI_API_KEY) on Selestial's deployment." : config.code === "rolled_out_off" ? "Selestial switching public research on (GROK_RESEARCH=on)." : null, repair: null, lastCheckedAt: last?.createdAt ?? null };
  if (!priced) return { ...base, state: "unavailable", words: "Research credits have no approved rate on the price card in force, so research can't be charged and doesn't run.", responsible: "selestial", missing: "An approved rate for research briefs on the active credit price card.", repair: null, lastCheckedAt: last?.createdAt ?? null };
  if (!last) return { ...base, state: "configured", words: "Ready. No research has run for this company yet.", responsible: null, missing: null, repair: null, lastCheckedAt: null };
  if (last.state === "done") return { ...base, state: "successful", words: "Last research finished with sourced findings.", responsible: null, missing: null, repair: null, lastCheckedAt: last.finishedAt ?? last.createdAt };
  if (last.state === "failed" && /refused Selestial's developer key/.test(last.why ?? "")) return { ...base, state: "unauthorized", words: last.why!, responsible: "selestial", missing: "A developer key Grok accepts.", repair: null, lastCheckedAt: last.finishedAt ?? last.createdAt };
  if (last.state === "failed" && /too long|couldn't be reached/.test(last.why ?? "")) return { ...base, state: "uncertain", words: last.why!, responsible: null, missing: null, repair: null, lastCheckedAt: last.finishedAt ?? last.createdAt };
  if (last.state === "queued" || last.state === "running") return { ...base, state: "pending", words: "Research is under way.", responsible: null, missing: null, repair: null, lastCheckedAt: last.createdAt };
  return { ...base, state: last.state === "held" ? "unavailable" : "uncertain", words: last.why ?? "The last research didn't finish.", responsible: last.state === "held" ? "owner" : null, missing: last.state === "held" ? (last.why ?? null) : null, repair: last.state === "held" ? { label: "Open Plan & Usage", href: "/app/settings/billing" } : null, lastCheckedAt: last.finishedAt ?? last.createdAt };
}

function prospectorCreditsItem(): ReadinessItem {
  const card = activeRateCard();
  const tasks = ["prospector_account_research", "prospector_email_lookup", "prospector_email_verification", "prospector_message_draft", "prospector_reply_reading"] as const;
  const missing = card ? tasks.filter((t) => priceOf(card, t, 1) === null) : [...tasks];
  const base = { key: "prospector_credits" as const, label: "Prospector credits", affects: ["prospector.research_accounts", "prospector.find_contacts", "prospector.send_outreach", "prospector.reply_and_qualify"], repair: null, lastCheckedAt: null, retest: true };
  if (!card) return { ...base, state: "unavailable", words: "No credit price card is in force on this deployment.", responsible: "selestial", missing: "An active, approved credit price card (BILLING_RATE_CARD)." };
  if (missing.length) return { ...base, state: "unavailable", words: `The price card in force (${card.version}) has no approved rate for ${missing.length} Prospector task${missing.length === 1 ? "" : "s"}, so that work can't be charged and doesn't run.`, responsible: "selestial", missing: `Approved rates for: ${missing.join(", ")}.` };
  return { ...base, state: "successful", words: `Prospector's work is priced on the card in force (${card.version}).`, responsible: null, missing: null };
}

function platformItem(key: "hunter" | "apollo", status: { state: string; words: string }, connected: Doc<"prospectorProviders"> | null): ReadinessItem {
  const base = { key, label: key === "hunter" ? "Hunter (contact finding)" : "Apollo (your own account)", affects: ["prospector.find_contacts", "prospector.research_accounts"], retest: true, lastCheckedAt: connected?.checkedAt ?? null };
  if (status.state === "not_configured") return { ...base, state: "unavailable", words: status.words, responsible: "selestial", missing: key === "hunter" ? "Selestial's Hunter API key on the deployment." : "Selestial's Apollo app credentials on the deployment.", repair: null };
  // Credentials are there, but the vendor's written approval for use inside Selestial isn't recorded.
  if (status.state === "awaiting_access") return { ...base, state: "unauthorized", words: status.words, responsible: "vendor", missing: key === "hunter" ? "Hunter's written approval of product use, recorded as HUNTER_PLATFORM_USE=approved." : "Apollo's partner approval, recorded as APOLLO_PARTNER_USE=approved.", repair: null };
  if (key === "apollo") {
    if (!connected || connected.state === "available") return { ...base, state: "configured", words: "Available. The Owner hasn't connected an Apollo account.", responsible: "owner", missing: "The Owner connecting their Apollo account.", repair: { label: "Connect Apollo", href: "/app/agents/prospector/strategy" } };
    if (connected.problem) return { ...base, state: "revoked", words: connected.problem, responsible: "owner", missing: "Reconnecting the Apollo account.", repair: { label: "Reconnect Apollo", href: "/app/agents/prospector/strategy" } };
  }
  return { ...base, state: "successful", words: status.words, responsible: null, missing: null, repair: null };
}

async function gmailItem(ctx: Ctx, company: Doc<"companies">): Promise<ReadinessItem> {
  const base = { key: "gmail_outreach" as const, label: "Outreach inbox (Gmail)", affects: ["prospector.send_outreach", "prospector.send_follow_up", "prospector.reply_and_qualify"], retest: true };
  const repair = { label: "Connect an outreach inbox", href: "/app/settings/integrations?tool=inbox" };
  if (!googleApp()) return { ...base, state: "unavailable", words: "Connecting Google inboxes isn't set up on Selestial yet.", responsible: "selestial", missing: "Selestial's Google OAuth app (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).", repair: null, lastCheckedAt: null };
  const inboxes = (await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", company._id)).take(20)).filter((row) => (row.purposes ?? []).includes("outreach"));
  const working = inboxes.find((row) => row.status === "connected" && row.canSend);
  const at = (row: Doc<"mailboxConnections">) => (row as { updatedAt?: number }).updatedAt ?? row._creationTime;
  if (working) return { ...base, state: "successful", words: `${working.address} can send outreach.`, responsible: null, missing: null, repair: null, lastCheckedAt: at(working) };
  const broken = inboxes.find((row) => row.status === "expired" || row.status === "error" || row.status === "disconnected");
  if (broken) return { ...base, state: "revoked", words: `${broken.address} needs reconnecting before Prospector can send from it.`, responsible: "owner", missing: "Reconnecting the outreach inbox.", repair, lastCheckedAt: at(broken) };
  const readOnly = inboxes.find((row) => row.status === "connected" && !row.canSend);
  if (readOnly) return { ...base, state: "unauthorized", words: `${readOnly.address} is connected without permission to send.`, responsible: "owner", missing: "Reconnecting with permission to send email.", repair, lastCheckedAt: at(readOnly) };
  return { ...base, state: "configured", words: "No inbox is connected for Outreach. Prospector researches and prepares, but doesn't send.", responsible: "owner", missing: "Connecting an inbox for Outreach.", repair, lastCheckedAt: null };
}

async function metaPublishingItem(ctx: Ctx, company: Doc<"companies">): Promise<ReadinessItem> {
  const base = { key: "meta_publishing" as const, label: "Facebook Page and Instagram posts", affects: ["marketing.publish_post", "marketing.schedule_post"], retest: true };
  const repair = { label: "Connect where to publish", href: "/app/agents/marketing/content-creative?view=publishing" };
  if (!metaApp()) return { ...base, state: "unavailable", words: "Publishing to Facebook and Instagram isn't set up on Selestial yet.", responsible: "selestial", missing: "Selestial's Meta app settings on the deployment, and Meta's app review for page publishing.", repair: null, lastCheckedAt: null };
  const row = await ctx.db
    .query("marketingPublishConnections")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id))
    .order("desc")
    .first();
  if (!row || row.status === "disconnected") return { ...base, state: row ? "revoked" : "configured", words: row ? "The Facebook connection was disconnected." : "No Facebook Page is connected for publishing.", responsible: "owner", missing: "Connecting a Facebook Page for publishing.", repair, lastCheckedAt: row?.updatedAt ?? null };
  if (row.status === "connecting") return { ...base, state: "pending", words: "Connecting to Facebook is under way.", responsible: "owner", missing: "Finishing the Facebook connection.", repair, lastCheckedAt: row.updatedAt };
  if (row.status === "needs_attention") return { ...base, state: "revoked", words: row.problem ?? "The Facebook connection needs attention.", responsible: "owner", missing: "Reconnecting Facebook.", repair, lastCheckedAt: row.updatedAt };
  const missingScopes = ["pages_manage_posts"].filter((s) => !row.scopes.includes(s));
  if (missingScopes.length) return { ...base, state: "unauthorized", words: "Facebook didn't grant permission to publish posts.", responsible: "owner", missing: `Granting ${missingScopes.join(", ")} when connecting.`, repair, lastCheckedAt: row.updatedAt };
  return { ...base, state: "successful", words: `Connected${row.pageId ? `, publishing to the chosen Page` : ""}.`, responsible: null, missing: null, repair: null, lastCheckedAt: row.updatedAt };
}

async function googleItem(ctx: Ctx, company: Doc<"companies">, feature: "business_profile" | "ads", env: Env): Promise<ReadinessItem> {
  const ads = feature === "ads";
  const base = { key: ads ? ("google_ads" as const) : ("google_business" as const), label: ads ? "Google Search Ads" : "Google Business Profile", affects: ads ? ["marketing.create_paused_campaign", "marketing.activate_paid_campaign", "marketing.resume_paid_campaign", "marketing.pause_paid_campaign", "marketing.adjust_budget"] : ["marketing.publish_post", "retention.draft_review_reply"], retest: true };
  const repair = { label: ads ? "Connect Google Ads" : "Connect Google Business Profile", href: `/app/settings/integrations?tool=${feature}` };
  if (!googleApp()) return { ...base, state: "unavailable", words: "Google isn't set up on Selestial yet.", responsible: "selestial", missing: "Selestial's Google OAuth app (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).", repair: null, lastCheckedAt: null };
  if (ads && !env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim()) return { ...base, state: "unauthorized", words: "Selestial has no Google Ads developer token, so campaigns can't be created through the API.", responsible: "vendor", missing: "Google's approval of Selestial's Ads developer token (GOOGLE_ADS_DEVELOPER_TOKEN).", repair: null, lastCheckedAt: null };
  const rows = await ctx.db
    .query("googleConnections")
    .withIndex("by_company_feature", (q) => q.eq("companyId", company._id).eq("feature", feature))
    .take(5);
  const at = (row: Doc<"googleConnections">) => (row as { updatedAt?: number }).updatedAt ?? row._creationTime;
  const connected = rows.find((row) => row.status === "connected");
  if (connected) return { ...base, state: "successful", words: "Connected.", responsible: null, missing: null, repair: null, lastCheckedAt: at(connected) };
  const lapsed = rows.find((row) => row.status === "expired" || row.status === "disconnected");
  if (lapsed) return { ...base, state: "revoked", words: lapsed.status === "expired" ? "Google's permission expired." : "It was disconnected.", responsible: "owner", missing: "Reconnecting in Settings.", repair, lastCheckedAt: at(lapsed) };
  return { ...base, state: "configured", words: "Available. Not connected yet.", responsible: "owner", missing: "Connecting it in Settings.", repair, lastCheckedAt: null };
}

async function metaAdsItem(ctx: Ctx, company: Doc<"companies">, env: Env): Promise<ReadinessItem> {
  // Its own connection and switch: a granted reading or page-publishing scope never enables advertising.
  const base = { key: "meta_ads" as const, label: "Meta paid campaigns", affects: ["marketing.create_paused_campaign", "marketing.activate_paid_campaign", "marketing.resume_paid_campaign", "marketing.pause_paid_campaign", "marketing.adjust_budget"], retest: true };
  const repair = { label: "Open Launch ads", href: "/app/agents/marketing/launch" };
  const release = metaPaidRelease(env);
  if (release === "off" || !metaApp()) return { ...base, state: "unavailable", words: "Running ads on Facebook and Instagram through Selestial isn't open yet. Approved campaigns come with a launch package you launch yourself in Meta.", responsible: "selestial", missing: "Meta's review of Selestial for ads_management, and Selestial switching it on (META_PAID_ADS).", affects: [], repair: { label: "Open campaigns", href: "/app/agents/marketing/campaigns" }, lastCheckedAt: null, retest: false };
  const row = await ctx.db
    .query("marketingMetaAdsConnections")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "connected"))
    .first();
  if (row) return release === "on" ? { ...base, state: "successful", words: "Connected for running ads.", responsible: null, missing: null, repair: null, lastCheckedAt: row.updatedAt } : { ...base, state: "pending", words: "Connected. Campaigns can be made paused; turning them on isn't open yet.", responsible: "selestial", missing: "Selestial opening spending on Meta (META_PAID_ADS=on).", repair: null, lastCheckedAt: row.updatedAt };
  const lapsed = await ctx.db
    .query("marketingMetaAdsConnections")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "needs_attention"))
    .first();
  if (lapsed) return { ...base, state: "revoked", words: lapsed.problem ?? "Meta's access needs connecting again.", responsible: "owner", missing: "Connecting Meta again.", repair, lastCheckedAt: lapsed.updatedAt };
  return { ...base, state: "configured", words: "Available. Not connected yet.", responsible: "owner", missing: "Connecting Meta for running ads.", repair, lastCheckedAt: null };
}

async function mcpItem(ctx: Ctx, company: Doc<"companies">, env: Env): Promise<ReadinessItem> {
  const base = { key: "mcp_server" as const, label: "Assistants through MCP", affects: [], retest: true, repair: null };
  if (env.MCP_SERVER?.trim().toLowerCase() !== "on") return { ...base, state: "unavailable", words: "Connecting outside assistants isn't switched on for Selestial yet.", responsible: "selestial", missing: "Selestial switching the MCP endpoint on (MCP_SERVER=on).", lastCheckedAt: null };
  const blocked = companyRefusal(company);
  if (blocked === "not_open") return { ...base, state: "unavailable", words: "Selestial has closed assistants for your company.", responsible: "selestial", missing: "Selestial opening them again.", lastCheckedAt: null };
  if (blocked === "plan" || blocked === "plan_not_included") return { ...base, state: "unavailable", words: "Assistants come with the Operate plan and above.", responsible: "owner", missing: "An active plan that includes assistants.", lastCheckedAt: null };
  const repair = { label: "Open Assistants", href: "/app/settings/assistants" };
  const tokens = await ctx.db
    .query("mcpTokens")
    .withIndex("by_company_created", (q) => q.eq("companyId", company._id))
    .order("desc")
    .take(20);
  const connections = await ctx.db
    .query("mcpConnections")
    .withIndex("by_company_created", (q) => q.eq("companyId", company._id))
    .order("desc")
    .take(20);
  const now = Date.now();
  const live = [...tokens.filter((t) => t.revokedAt === undefined && t.expiresAt > now), ...connections.filter((c) => connectionState(c, now) === "active")];
  const used = live.map((row) => row.lastUsedAt).filter((at): at is number => at !== undefined);
  if (blocked === "stopped") return { ...base, repair, state: "revoked", words: "The Owner stopped assistant access.", responsible: "owner", missing: "Turning it back on.", lastCheckedAt: null };
  // Successful only once an assistant really got an answer; access alone proves nothing.
  if (used.length) return { ...base, repair, state: "successful", words: `${live.length} assistant${live.length === 1 ? " has" : "s have"} access.`, responsible: null, missing: null, lastCheckedAt: Math.max(...used) };
  if (live.length) return { ...base, repair, state: "configured", words: `${live.length} assistant${live.length === 1 ? " has" : "s have"} access. None has asked anything yet.`, responsible: null, missing: null, lastCheckedAt: null };
  if (tokens.length || connections.length) return { ...base, repair, state: "revoked", words: "Every assistant's access was revoked or expired.", responsible: "owner", missing: "Connecting the assistant again.", lastCheckedAt: null };
  return { ...base, repair, state: "configured", words: "Available. No assistant has access.", responsible: "owner", missing: null, lastCheckedAt: null };
}

/** Every provider item for one company, read once. */
export async function readinessReport(ctx: Ctx, company: Doc<"companies">, env: Env = process.env, presenter = false): Promise<ReadinessItem[]> {
  const providers = await ctx.db
    .query("prospectorProviders")
    .withIndex("by_company_provider", (q) => q.eq("companyId", company._id))
    .take(10);
  return [
    await grokItem(ctx, company, env, presenter),
    prospectorCreditsItem(),
    platformItem("hunter", hunterStatus(), providers.find((p) => p.provider === "hunter") ?? null),
    platformItem("apollo", apolloPlatformStatus(), providers.find((p) => p.provider === "apollo") ?? null),
    await gmailItem(ctx, company),
    await metaPublishingItem(ctx, company),
    await googleItem(ctx, company, "business_profile", env),
    await googleItem(ctx, company, "ads", env),
    await metaAdsItem(ctx, company, env),
    await mcpItem(ctx, company, env),
  ];
}

// ── Vendor applications ─────────────────────────────────────────────────────────────────────────

export type Application = { vendor: string; requested: readonly string[]; useCase: string; callbackPath: string | null; demoSteps: string[]; evidence: string[]; pendingDecision: string };

/**
 * What each outstanding vendor review asks for, built from the code that uses it: the exact scopes requested and the
 * callback path the deployment's HTTP router serves. Nothing here claims an approval; `pendingDecision` names who decides.
 */
export function applications(): Application[] {
  return [
    {
      vendor: "Google (OAuth verification: Gmail, Business Profile, Ads)",
      requested: [...GMAIL_SCOPES, "https://www.googleapis.com/auth/business.manage", "https://www.googleapis.com/auth/adwords"],
      useCase: "A cleaning company connects its own Gmail inbox so Selestial can send and read the outreach and hiring email it approves, its Business Profile to publish approved posts and draft review replies, and its Google Ads account to create approved Search campaigns paused and turn them on only within an ad-spend authorization the Owner signs.",
      callbackPath: GOOGLE_CALLBACK_PATH,
      demoSteps: ["Sign in as an Owner and open Settings → Integrations.", "Connect Gmail for Outreach; show the consent screen and the granted scopes.", "Approve a post and publish it to Business Profile; show the post's link.", "Create an approved campaign in Ads paused; show it paused in Google Ads."],
      evidence: ["Privacy policy and terms URLs", "Demo video of each scope in use", "Data deletion path (Settings → Data)"],
      pendingDecision: "Google's verification team decides on the restricted Gmail scopes and the Ads developer token.",
    },
    {
      vendor: "Meta (app review: page publishing)",
      requested: [...PUBLISH_SCOPES],
      useCase: "A cleaning company connects its Facebook Page (and linked Instagram account) so Selestial publishes posts the Owner approved, exactly as approved. Advertising is a separate request, with its own consent.",
      callbackPath: "/oauth/meta/pages/callback",
      demoSteps: ["Connect a Facebook Page from Marketing → Content.", "Approve a post; publish it; show the post on the Page and its link in Selestial."],
      evidence: ["Screen recording of the publish flow", "Privacy policy URL", "Data deletion callback or instructions"],
      pendingDecision: "Meta's app review decides on pages_manage_posts and instagram_content_publish.",
    },
    {
      vendor: "Meta (app review: running ads)",
      requested: [...PAID_SCOPES],
      useCase: "A cleaning company's Owner connects their own Meta ad account and Page. Selestial creates the campaign the Owner approved, paused, turns it on only after the Owner separately authorizes the exact budget and dates, pauses it on request, and passes leads from the Owner's own instant form to that company's sales inbox.",
      callbackPath: "/oauth/meta/ads/callback",
      demoSteps: ["Open Marketing → Launch ads and say what work you want.", "Connect Meta; show the consent screen, then choose the ad account and Page.", "Approve the ads; show the campaign paused in Ads Manager.", "Send a test lead from an instant form; show it arrive as a test.", "Authorize spending; show it on in Ads Manager; press Stop advertising and show it paused."],
      evidence: ["Screen recording of each permission in use", "Privacy policy URL", "Business Verification", "Data deletion callback or instructions", "The leadgen webhook at /webhooks/meta/leads verified in the app"],
      pendingDecision: "Meta's app review decides on Advanced Access for ads_management, pages_manage_ads, pages_manage_metadata and leads_retrieval.",
    },
    {
      vendor: "Apollo (partner access)",
      requested: [...APOLLO_SCOPES],
      useCase: "A cleaning company connects its own Apollo account so Prospector searches and enriches commercial accounts with that company's Apollo credits.",
      callbackPath: "/oauth/apollo/callback",
      demoSteps: ["Connect Apollo from Prospector → Adjust strategy.", "Run a research batch; show accounts found through the company's Apollo account."],
      evidence: ["Description of data stored and retention", "Disconnect path that deletes stored tokens"],
      pendingDecision: "Apollo decides on partner approval (recorded as APOLLO_PARTNER_USE=approved).",
    },
    {
      vendor: "Hunter (product use)",
      requested: ["domain-search", "email-finder", "email-verifier"],
      useCase: "Selestial's own Hunter account finds and verifies the work email of the person who buys cleaning at a business Prospector researched, inside each company's Prospector limit.",
      callbackPath: null,
      demoSteps: ["Run a Prospector batch; show a contact found and verified before any email is prepared."],
      evidence: ["Written description of in-product use", "Suppression and opt-out handling"],
      pendingDecision: "Hunter's written confirmation of product use (recorded as HUNTER_PLATFORM_USE=approved).",
    },
  ];
}
