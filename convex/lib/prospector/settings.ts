/**
 * Prospector's strategy: its defaults, what the company's own records suggest, the sentence that explains it
 * and the changes that widen it.
 *
 * Nothing here is authorization. A suggestion is unconfirmed until the Owner confirms Prospector's onboarding;
 * completing Selestial's general onboarding never is (docs/prospector/01-decisions.md). A change under Adjust
 * strategy that widens targeting, spending or sending is shown as a preview and needs the Owner's confirmation.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { readProfile } from "../compliance/profile";
import { localDay } from "../controls/allowance";
import { userError } from "../errors";
import { publishedCatalog } from "../services/store";
import { businessSettingsOf, coverageConfig } from "../settings/business";
import { CEILINGS, DEFAULTS, isSegment, MODE_WORDS, SEGMENT_DEFS, type CustomSegment, type Mode, type Segment } from "./spec";

type Ctx = QueryCtx | MutationCtx;
export type Settings = Doc<"prospectorSettings">;
export type Limits = Settings["limits"];

/** Service categories Prospector can offer a business. Residential work is never pitched to a business. */
export const COMMERCIAL_CATEGORIES = ["commercial", "property_management", "short_term_rental", "post_construction", "specialty"] as const;

/** Which segments a published category makes worth suggesting. A suggestion only: the Owner chooses. */
const SUGGEST_FROM_CATEGORY: Record<string, Segment[]> = {
  commercial: ["office", "retail", "fitness"],
  property_management: ["property_management", "multifamily"],
  short_term_rental: ["vacation_rental"],
};

export function defaultLimits(): Limits {
  return {
    monthlyCreditCap: DEFAULTS.monthlyCreditCap,
    firstBatch: DEFAULTS.firstBatch,
    dailyNew: DEFAULTS.dailyNew,
    dailyNewAfterRamp: DEFAULTS.dailyNewAfterRamp,
    followUps: DEFAULTS.followUps,
    followUpDays: [...DEFAULTS.followUpDays],
    coolDownDays: DEFAULTS.coolDownDays,
    sendStartHour: DEFAULTS.sendStartHour,
    sendEndHour: DEFAULTS.sendEndHour,
  };
}

export async function settingsOf(ctx: Ctx, companyId: Id<"companies">): Promise<Settings | null> {
  return ctx.db
    .query("prospectorSettings")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
}

/** "2026-12" in the company's own time zone: the month Prospector's credit cap counts. */
export function monthOf(company: Pick<Doc<"companies">, "timezone">, at: number): string {
  return localDay(at, company.timezone || "America/New_York").slice(0, 7);
}

// ── What the company's records suggest ────────────────────────────────────────────────────────────────

export type ServiceChoice = { id: Id<"services">; name: string; category: string; commercial: boolean };
export type ClaimChoice = { id: string; kind: string; text: string };

export type Suggestions = {
  targets: Segment[];
  services: ServiceChoice[];
  claims: ClaimChoice[];
  senderName: string | null;
  postalAddress: string | null;
  area: { zips: number; radii: number; excluded: number; words: string };
  /** Which suggestions came from records, for the "from your records" marks. */
  from: string[];
};

export function addressLine(address: { line1?: string; line2?: string; city?: string; region?: string; postalCode?: string } | undefined | null): string | null {
  if (!address) return null;
  const street = [address.line1, address.line2].filter((part) => part && part.trim()).join(", ");
  const place = [address.city, [address.region, address.postalCode].filter(Boolean).join(" ")].filter((part) => part && part.trim()).join(", ");
  const text = [street, place].filter(Boolean).join(", ").trim();
  return text.length >= 10 ? text.slice(0, 200) : null;
}

export function areaWords(config: { serviceAreas: string[]; radii: { label: string; miles: number }[]; excludedAreas: string[] }): string {
  const parts: string[] = [];
  if (config.serviceAreas.length) parts.push(`${config.serviceAreas.length} ZIP code${config.serviceAreas.length === 1 ? "" : "s"}`);
  for (const radius of config.radii.slice(0, 3)) parts.push(`${radius.miles} miles around ${radius.label}`);
  if (!parts.length) return "No service area is set yet. Prospector needs one before it researches anything.";
  return `Your service area: ${parts.join(" and ")}${config.excludedAreas.length ? `, leaving out ${config.excludedAreas.length} excluded ZIP code${config.excludedAreas.length === 1 ? "" : "s"}` : ""}.`;
}

export async function suggestionsFor(ctx: Ctx, company: Doc<"companies">): Promise<Suggestions> {
  const [catalog, profile, marketing] = await Promise.all([
    publishedCatalog(ctx as QueryCtx, company._id),
    readProfile(ctx as QueryCtx, company._id),
    ctx.db
      .query("marketingSetups")
      .withIndex("by_company", (q) => q.eq("companyId", company._id))
      .first(),
  ]);
  const services: ServiceChoice[] = catalog.map(({ service, version }) => ({ id: service._id, name: version.spec.name, category: service.category, commercial: (COMMERCIAL_CATEGORIES as readonly string[]).includes(service.category) }));
  const targets = [...new Set(services.filter((s) => s.commercial).flatMap((s) => SUGGEST_FROM_CATEGORY[s.category] ?? []))];
  const claims = (marketing?.claims ?? []).map((claim) => ({ id: claim.id, kind: claim.kind, text: claim.text }));
  const identity = profile.identity;
  const senderName = identity.tradingName?.trim() || identity.legalName?.trim() || company.name;
  const postalAddress = addressLine(identity.address);
  const config = coverageConfig(businessSettingsOf(company));
  const from: string[] = [];
  if (targets.length) from.push("targets");
  if (services.some((s) => s.commercial)) from.push("services");
  if (claims.length) from.push("claims");
  if (senderName) from.push("senderName");
  if (postalAddress) from.push("postalAddress");
  if (config.serviceAreas.length || config.radii.length) from.push("area");
  return {
    targets,
    services,
    claims,
    senderName: senderName || null,
    postalAddress,
    area: { zips: config.serviceAreas.length, radii: config.radii.length, excluded: config.excludedAreas.length, words: areaWords(config) },
    from,
  };
}

/**
 * The services Prospector may offer: the ones chosen, while they are still published commercial services. When none is
 * (they were set before one existed, or have since been archived), every published commercial service. A company that
 * runs Prospector without campaigns keeps exactly what its Owner confirmed.
 */
export async function servicesToOffer(ctx: Ctx, companyId: Id<"companies">, settings: Pick<Settings, "serviceIds" | "status" | "campaignsAt"> | null): Promise<Id<"services">[]> {
  const live: Id<"services">[] = [];
  for (const id of settings?.serviceIds ?? []) {
    const row = await ctx.db.get(id);
    if (row && row.companyId === companyId && row.status === "active" && (COMMERCIAL_CATEGORIES as readonly string[]).includes(row.category)) live.push(id);
  }
  if (live.length || (settings?.status === "active" && settings.campaignsAt === undefined)) return live;
  return (await publishedCatalog(ctx as QueryCtx, companyId)).filter(({ service }) => (COMMERCIAL_CATEGORIES as readonly string[]).includes(service.category)).map(({ service }) => service._id);
}

/** Said wherever a search or a campaign stops for want of one. */
export const NO_SERVICE = "No commercial service is published yet, and Prospector only offers your published services. Ask in chat and it drafts one with you, or publish one in Services.";

// ── Words ─────────────────────────────────────────────────────────────────────────────────────────────

export function targetLabel(target: string, custom: readonly CustomSegment[]): string {
  if (isSegment(target)) return SEGMENT_DEFS[target].label;
  const key = target.startsWith("custom:") ? target.slice(7) : target;
  return custom.find((row) => row.key === key)?.label ?? key;
}

const list = (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** The strategy in one plain sentence, as onboarding and Prospector's Playbook show it (the brief, section 8). */
export function strategySentence(input: { targets: string[]; customSegments: CustomSegment[]; mode: Mode; serviceNames: string[] }): string {
  const who = input.targets.length ? list(input.targets.map((t) => targetLabel(t, input.customSegments).toLowerCase())) : "the businesses you choose";
  const offer = input.serviceNames.length ? `, offering ${list(input.serviceNames.slice(0, 3))}` : "";
  // Both modes: the Owner reviews Prospector's first email, then the rest go within the limits (decision 7).
  const how = "You review Prospector's first email; once you approve it, the rest go within your limits and you're told what went.";
  return `Prospector will research ${who} within your service area and approach the people who buy cleaning there, using your approved business details${offer}. ${how}`;
}

// ── Validation ────────────────────────────────────────────────────────────────────────────────────────

const int = (value: number, min: number, max: number, label: string) => {
  if (!Number.isInteger(value) || value < min || value > max) throw userError(`${label} must be a whole number from ${min} to ${max}.`);
  return value;
};

export function cleanLimits(input: Limits): Limits {
  const followUps = int(input.followUps, 0, CEILINGS.followUps, "Follow-ups");
  const followUpDays = input.followUpDays.slice(0, followUps).map((days, i) => int(days, 1, CEILINGS.followUpDay, `Follow-up ${i + 1}'s wait`));
  if (followUpDays.length !== followUps) throw userError("Give a wait, in business days, for each follow-up.");
  for (let i = 1; i < followUpDays.length; i += 1) if (followUpDays[i]! <= followUpDays[i - 1]!) throw userError("Each follow-up must wait longer than the one before it.");
  const sendStartHour = int(input.sendStartHour, 6, 20, "The first sending hour");
  const sendEndHour = int(input.sendEndHour, 7, 21, "The last sending hour");
  if (sendEndHour <= sendStartHour) throw userError("Sending hours must end after they start.");
  const dailyNew = int(input.dailyNew, 1, CEILINGS.dailyNew, "New businesses a day");
  return {
    monthlyCreditCap: int(input.monthlyCreditCap, 0, CEILINGS.monthlyCreditCap, "The monthly credit limit"),
    firstBatch: int(input.firstBatch, 5, CEILINGS.firstBatch, "The first research batch"),
    dailyNew,
    dailyNewAfterRamp: Math.max(dailyNew, int(input.dailyNewAfterRamp, 1, CEILINGS.dailyNew, "New businesses a day after two weeks")),
    followUps,
    followUpDays,
    coolDownDays: int(input.coolDownDays, CEILINGS.coolDownDaysMin, CEILINGS.coolDownDaysMax, "The cool-down"),
    sendStartHour,
    sendEndHour,
  };
}

export function cleanTargets(targets: readonly string[], custom: readonly CustomSegment[]): string[] {
  const keys = new Set(custom.map((row) => `custom:${row.key}`));
  const out = [...new Set(targets)].filter((t) => isSegment(t) || keys.has(t));
  if (out.length > SEGMENTS_MAX) throw userError(`Choose at most ${SEGMENTS_MAX} industries.`);
  return out;
}
const SEGMENTS_MAX = 16;

export function cleanCustom(rows: readonly CustomSegment[]): CustomSegment[] {
  const out: CustomSegment[] = [];
  for (const row of rows.slice(0, 6)) {
    const label = row.label.replace(/\s+/g, " ").trim().slice(0, 60);
    if (!label) continue;
    const key = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "custom";
    if (out.some((existing) => existing.key === key)) continue;
    out.push({ key, label, keywords: row.keywords.map((k) => k.replace(/\s+/g, " ").trim().slice(0, 40)).filter(Boolean).slice(0, 8) });
  }
  return out;
}

// ── Widening ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * The part of the strategy whose widening needs the Owner's confirmation. `sources` is compared when both sides
 * have it (Prospector's Playbook and Chat always pass it); it isn't part of the confirmed strategy's hash.
 */
export type Scope = Pick<Settings, "mode" | "targets" | "limits" | "excludedPostalCodes" | "serviceIds" | "claims"> & { minEmployees?: number; maxEmployees?: number; sources?: Settings["sources"] };

const SOURCE_NAMES: Record<"hunter" | "dataAxle", string> = { hunter: "Hunter (Selestial's account, paid from your Prospector limit)", dataAxle: "Data Axle" };

export function strategyHash(scope: Scope): string {
  const stable = {
    mode: scope.mode,
    targets: [...scope.targets].sort(),
    limits: scope.limits,
    excluded: [...scope.excludedPostalCodes].sort(),
    services: [...scope.serviceIds].sort(),
    claims: [...scope.claims].sort(),
    min: scope.minEmployees ?? null,
    max: scope.maxEmployees ?? null,
  };
  return JSON.stringify(stable);
}

/** What a change widens, in words. Empty: it only narrows or keeps, and applies at once. */
export function widenings(before: Scope, after: Scope, custom: readonly CustomSegment[]): string[] {
  const out: string[] = [];
  const added = after.targets.filter((t) => !before.targets.includes(t));
  if (added.length) out.push(`Adds ${list(added.map((t) => targetLabel(t, custom)))} to the industries Prospector approaches.`);
  if (before.mode === "focused" && after.mode === "broader") out.push(`Switches to ${MODE_WORDS.broader.label.toLowerCase()}: more accounts with lighter research.`);
  if (after.limits.monthlyCreditCap > before.limits.monthlyCreditCap) out.push(`Raises the monthly credit limit from ${before.limits.monthlyCreditCap} to ${after.limits.monthlyCreditCap}.`);
  if (after.limits.dailyNew > before.limits.dailyNew || after.limits.dailyNewAfterRamp > before.limits.dailyNewAfterRamp) out.push(`Contacts more new businesses a day (${after.limits.dailyNew}, then ${after.limits.dailyNewAfterRamp}).`);
  if (after.limits.followUps > before.limits.followUps) out.push(`Sends up to ${after.limits.followUps} follow-ups.`);
  if (after.limits.coolDownDays < before.limits.coolDownDays) out.push(`Shortens the wait before writing to a business again to ${after.limits.coolDownDays} days.`);
  if (after.limits.sendStartHour < before.limits.sendStartHour || after.limits.sendEndHour > before.limits.sendEndHour) out.push(`Widens sending hours to ${after.limits.sendStartHour}:00–${after.limits.sendEndHour}:00.`);
  const unexcluded = before.excludedPostalCodes.filter((zip) => !after.excludedPostalCodes.includes(zip));
  if (unexcluded.length) out.push(`Stops excluding ${unexcluded.length} ZIP code${unexcluded.length === 1 ? "" : "s"}.`);
  const services = after.serviceIds.filter((id) => !before.serviceIds.includes(id));
  if (services.length) out.push(`Lets Prospector offer ${services.length} more service${services.length === 1 ? "" : "s"}.`);
  const claims = after.claims.filter((id) => !before.claims.includes(id));
  if (claims.length) out.push(`Lets Prospector state ${claims.length} more company claim${claims.length === 1 ? "" : "s"}.`);
  if ((after.minEmployees ?? 0) < (before.minEmployees ?? 0) || (after.maxEmployees ?? Infinity) > (before.maxEmployees ?? Infinity)) out.push("Widens the account sizes Prospector approaches.");
  // A data source turned on finds and looks up businesses with it, which can be paid: turning one on stays the Owner's choice.
  if (before.sources && after.sources) {
    const on = (Object.keys(SOURCE_NAMES) as (keyof typeof SOURCE_NAMES)[]).filter((key) => after.sources![key] && !before.sources![key]);
    if (on.length) out.push(`Turns on ${list(on.map((key) => SOURCE_NAMES[key]))} as a data source.`);
  }
  return out;
}

/** A first row for a company that opens Prospector: nothing authorized, the defaults and the suggestions. */
export async function draftRow(ctx: Ctx, company: Doc<"companies">, now: number): Promise<Omit<Settings, "_id" | "_creationTime">> {
  const suggested = await suggestionsFor(ctx, company);
  return {
    companyId: company._id,
    status: "draft",
    mode: "focused",
    targets: suggested.targets,
    customSegments: [],
    roles: [],
    serviceIds: suggested.services.filter((s) => s.commercial).map((s) => s.id),
    claims: suggested.claims.map((c) => c.id),
    excludedPostalCodes: [],
    limits: defaultLimits(),
    ...(suggested.senderName ? { senderName: suggested.senderName } : {}),
    ...(suggested.postalAddress ? { postalAddress: suggested.postalAddress } : {}),
    // Selestial provides every source (decision 10); each is used only once it can be, and each can be turned off.
    sources: { hunter: true, apollo: false, dataAxle: true },
    prefilled: suggested.from,
    createdAt: now,
    updatedAt: now,
  };
}
