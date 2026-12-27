/**
 * What Marketing reads from the company's own records: its published services, service area, setup, assets and
 * booking page. Read here once, so every function sees the same facts and nothing is copied into Marketing's tables.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { isRealWork } from "../ai/media";
import { linkOrigin } from "../dispatch/links";
import { salesSettings } from "../sales/settings";
import { startingCents } from "../services/engine";
import { publishedCatalog } from "../services/store";
import { businessSettingsOf } from "../settings/business";
import type { RuleContext } from "./stages";
import type { ServiceKind } from "./spec";

type Ctx = QueryCtx | MutationCtx;

export type ServiceFact = { key: string; name: string; category: string; fromCents: number | null; summary: string };

export async function servicesOf(ctx: Ctx, companyId: Id<"companies">): Promise<ServiceFact[]> {
  const rows = await publishedCatalog(ctx, companyId);
  return rows.map(({ service, version }) => ({ key: service.key, name: version.spec.name, category: service.category, fromCents: startingCents(version.spec), summary: version.spec.summary }));
}

export async function setupOf(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"marketingSetups"> | null> {
  return ctx.db
    .query("marketingSetups")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
}

/** The company's published booking page, with the tracking parameters still to add. Null when there is none. */
export async function bookingPageUrl(ctx: Ctx, companyId: Id<"companies">): Promise<string | null> {
  const origin = linkOrigin();
  const settings = await ctx.db
    .query("bookingSettings")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
  if (!origin || !origin.startsWith("https://") || !settings?.handle) return null;
  const page = await ctx.db
    .query("bookingExperiences")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "published"))
    .order("desc")
    .first();
  return page ? `${origin}/b/${settings.handle}/${page.slug}` : null;
}

/** The kinds of campaign a company's published services can support. */
export function kindsFromServices(services: readonly ServiceFact[]): ServiceKind[] {
  const out = new Set<ServiceKind>();
  for (const service of services) {
    if (service.category === "residential") {
      out.add("residential_recurring");
      out.add("residential_one_time");
      if (/move/i.test(service.name)) out.add("move_in_out");
    }
    if (service.category === "commercial") {
      out.add("commercial");
      out.add("office");
    }
    if (service.category === "short_term_rental") out.add("short_term_rental");
  }
  return [...out];
}

/** Assets named by a campaign, described for the rules. An id from another company is simply not found. */
export async function assetFacts(ctx: Ctx, companyId: Id<"companies">, ids: readonly string[]): Promise<RuleContext["assets"]> {
  const out = new Map<string, { generated: boolean; real: boolean; permission: boolean; archived: boolean; notForAds: boolean; label: string }>();
  for (const raw of ids) {
    const id = ctx.db.normalizeId("mediaAssets", raw);
    const asset = id ? await ctx.db.get(id) : null;
    if (!asset || asset.companyId !== companyId) continue;
    const real = await isRealWork(ctx, asset);
    // A composition carries the permission of the real photos it was made from: composing already required it.
    const permission = asset.marketingPermission !== undefined || (asset.origin === "composed" && real);
    out.set(raw, { generated: asset.origin === "generated" || asset.generation !== undefined, real, permission, archived: asset.archivedAt !== undefined, notForAds: asset.adApproval?.state === "not_for_ads", label: asset.label });
  }
  return out;
}

/** Everything the stage rules need for one company and one set of assets. */
export async function ruleContext(ctx: Ctx, company: Doc<"companies">, assetIds: readonly string[]): Promise<RuleContext> {
  const [services, setup] = await Promise.all([servicesOf(ctx, company._id), setupOf(ctx, company._id)]);
  return {
    serviceAreas: businessSettingsOf(company).serviceAreas,
    cities: setup?.cities ?? [],
    services: new Map(services.map((s) => [s.key, { name: s.name, fromCents: s.fromCents }])),
    claims: setup?.claims ?? [],
    maxDollarOffCents: setup?.maxDollarOffCents,
    maxPercentOff: setup?.maxPercentOff ?? salesSettings(company).discounts.maxPercent,
    assets: await assetFacts(ctx, company._id, assetIds),
  };
}

/**
 * The company's campaigns whose recorded launch has this ad platform campaign id (digits only, as markLaunched keeps
 * it). markLaunched allows one campaign per id, so this is one campaign or none; a few are read in case older
 * records repeat an id.
 */
export async function campaignsLaunchedAs(ctx: Ctx, companyId: Id<"companies">, externalCampaignId: string): Promise<Doc<"marketingCampaigns">[]> {
  const id = externalCampaignId.replace(/\D/g, "");
  if (!id) return [];
  return ctx.db
    .query("marketingCampaigns")
    .withIndex("by_company_external", (q) => q.eq("companyId", companyId).eq("launch.externalCampaignId", id))
    .take(5);
}

/** A tracking code: "sel-" and six letters or digits, unique in the company. */
export async function newTrackingCode(ctx: MutationCtx, companyId: Id<"companies">): Promise<string> {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let code = "sel-";
    for (let i = 0; i < 6; i += 1) code += alphabet[Math.floor(Math.random() * alphabet.length)];
    const taken = await ctx.db
      .query("marketingCampaigns")
      .withIndex("by_company_code", (q) => q.eq("companyId", companyId).eq("trackingCode", code))
      .first();
    if (!taken) return code;
  }
  throw new Error("Could not make a tracking code.");
}

const CODE = /^sel-[a-z0-9]{6}$/;
/** A utm_campaign word an Owner may register for links that already exist. Not one of Selestial's codes, and not a number. */
export const cleanAlias = (word: string | undefined): string | null => {
  const alias = word?.trim().toLowerCase().replace(/\s+/g, " ") ?? "";
  return /^[a-z0-9][\w .:/-]{1,78}$/.test(alias) && !CODE.test(alias) && !/^\d+$/.test(alias) ? alias : null;
};

/**
 * The company's campaign that an address names: by its own tracking code, by the platform's campaign id it was launched
 * as, or by the word the Owner registered for links that existed before. Each whole and exact, never a guess from words.
 */
export async function campaignNamed(ctx: Ctx, companyId: Id<"companies">, named: { word?: string; platformId?: string }): Promise<Doc<"marketingCampaigns"> | null> {
  const word = named.word?.trim().toLowerCase();
  if (word && CODE.test(word))
    return ctx.db
      .query("marketingCampaigns")
      .withIndex("by_company_code", (q) => q.eq("companyId", companyId).eq("trackingCode", word))
      .first();
  for (const id of [named.platformId, word]) {
    if (!id || !/^\d{10,25}$/.test(id)) continue;
    const [found] = await campaignsLaunchedAs(ctx, companyId, id);
    if (found) return found;
  }
  const alias = cleanAlias(word);
  if (!alias) return null;
  const rows = await ctx.db
    .query("marketingCampaigns")
    .withIndex("by_company_alias", (q) => q.eq("companyId", companyId).eq("alias", alias))
    .take(2);
  return rows.length === 1 ? rows[0] : null;
}

/** Records that a booking session or an inquiry named one of the company's campaigns in its own attribution. One touch per record. */
export async function noteTouch(ctx: MutationCtx, input: { companyId: Id<"companies">; campaignWord: string | undefined; /** A Meta lead's campaign word is Selestial's own code or Meta's name for the campaign: only the code counts. */ codeOnly?: boolean; platformId?: string; kind: "booking_session" | "inquiry"; recordId: string; clickKind?: "gclid" | "gbraid" | "wbraid" | "fbclid"; content?: string; at: number }): Promise<Id<"marketingCampaigns"> | null> {
  if (input.codeOnly && !CODE.test(input.campaignWord?.trim().toLowerCase() ?? "")) return null;
  const campaign = await campaignNamed(ctx, input.companyId, { word: input.campaignWord, platformId: input.platformId });
  if (!campaign) return null;
  const existing = await touchOf(ctx, input.companyId, input.recordId);
  if (existing) return existing.campaignId;
  await ctx.db.insert("marketingTouches", { companyId: input.companyId, campaignId: campaign._id, kind: input.kind, recordId: input.recordId, ...(input.clickKind ? { clickKind: input.clickKind } : {}), ...(input.content ? { content: input.content.slice(0, 80) } : {}), at: input.at });
  return campaign._id;
}

const touchOf = (ctx: Ctx, companyId: Id<"companies">, recordId: string) =>
  ctx.db
    .query("marketingTouches")
    .withIndex("by_record", (q) => q.eq("companyId", companyId).eq("recordId", recordId))
    .first();

/** They came back through another campaign's link before finishing. The first keeps the credit; the later one is kept beside it. */
export async function noteReturn(ctx: MutationCtx, input: { companyId: Id<"companies">; campaignWord: string | undefined; platformId?: string; recordId: string; at: number }): Promise<void> {
  const campaign = await campaignNamed(ctx, input.companyId, { word: input.campaignWord, platformId: input.platformId });
  const touch = campaign ? await touchOf(ctx, input.companyId, input.recordId) : null;
  if (campaign && touch && touch.campaignId !== campaign._id) await ctx.db.patch(touch._id, { last: { campaignId: campaign._id, at: input.at } });
}
