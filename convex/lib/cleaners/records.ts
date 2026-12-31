/**
 * Reads the facts the Cleaners workspace needs from the shared record, in a few company-wide reads rather
 * than one per cleaner, so the directory stays fast and within a query's read limits. Nothing here decides
 * anything: readiness.ts and attention.ts do.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { publishedOf, type PublishedOnboarding } from "./onboarding";
import { readiness, type ReadinessFacts, type RequirementRow } from "./readiness";
import { cleanersSettings, definitionsOf, fromSnapshot, resolveFor, type Definition } from "./settings";

type Ctx = QueryCtx | MutationCtx;

/** The most cleaners one company's directory reads. A company beyond this is told the list is capped. */
export const DIRECTORY_CAP = 1000;

/** Agreement types that count as a worker's working agreement when a requirement names no type. */
export const WORKING_AGREEMENT_TYPES = ["contractor_agreement", "employee_offer", "employment_agreement", "subcontractor_agreement"];

/** The company's onboarding content in force (lib/cleaners/onboarding.ts): its latest published version, or the starting content. */
export async function companyOnboarding(ctx: Ctx, companyId: Id<"companies">): Promise<PublishedOnboarding> {
  const rows = await ctx.db
    .query("onboardingConfigs")
    .withIndex("by_company_version", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(5);
  return publishedOf(rows);
}

/**
 * The template, with what the published onboarding says about each versioned step: a completion from before
 * the version the Owner asked for again no longer counts. One function, so every reader agrees.
 */
export function withOnboarding(definitions: Definition[], onboarding: PublishedOnboarding): Definition[] {
  return definitions.map((def) => {
    const floor = onboarding.reack[def.key];
    const versioned = def.guide !== undefined || def.kind === "training" || def.kind === "equipment";
    return versioned ? { ...def, versionFloor: floor ?? 0 } : def;
  });
}

export async function companyDefinitions(ctx: Ctx, company: Doc<"companies">): Promise<Definition[]> {
  return withOnboarding(await liveDefinitions(ctx, company), await companyOnboarding(ctx, company._id));
}

/** The rules in force for people joining now, before the published content's version floors are added. */
export async function liveDefinitions(ctx: Ctx, company: Doc<"companies">): Promise<Definition[]> {
  const rows = await ctx.db
    .query("requirementDefinitions")
    .withIndex("by_company_key", (q) => q.eq("companyId", company._id))
    .take(200);
  return definitionsOf(company, rows);
}

// ── Versions a person can be pinned to ───────────────────────────────────────────────────────────

/** The rules and content one person's journey follows. */
export type JourneyRules = { definitions: Definition[]; onboarding: PublishedOnboarding };

export type OnboardingVersions = {
  current: JourneyRules;
  /** The version people added before rules were versioned follow, once a later publish recorded it. */
  baseline: number | null;
  byVersion: Map<number, JourneyRules>;
};

function onboardingOfRow(row: Doc<"onboardingConfigs">): PublishedOnboarding {
  return { version: row.version, content: row.content, reack: row.reack, publishedAt: row.publishedAt ?? null };
}

/**
 * A pinned version's rules, with steps added since that were given to this person on purpose: those count by
 * today's rules (a requirement only ever counts for someone who has its row). A step the pinned version had keeps
 * that version's rule, even if it was changed or removed later.
 */
function rulesAt(row: Doc<"onboardingConfigs">, live: Definition[]): JourneyRules {
  const onboarding = onboardingOfRow(row);
  const pinned = fromSnapshot(row.rules ?? []);
  const known = new Set((row.rules ?? []).map((rule) => rule.key));
  return { definitions: withOnboarding([...pinned, ...live.filter((def) => !known.has(def.key))], onboarding), onboarding };
}

/** The company's current rules and every recent version someone can be pinned to. */
export async function onboardingVersions(ctx: Ctx, company: Doc<"companies">, extra: number[] = []): Promise<OnboardingVersions> {
  const rows = await ctx.db
    .query("onboardingConfigs")
    .withIndex("by_company_version", (q) => q.eq("companyId", company._id))
    .order("desc")
    .take(50);
  for (const version of new Set(extra)) {
    if (rows.some((row) => row.version === version)) continue;
    const row = (await ctx.db.query("onboardingConfigs").withIndex("by_company_version", (q) => q.eq("companyId", company._id).eq("version", version)).take(1))[0];
    if (row) rows.push(row);
  }
  const live = await liveDefinitions(ctx, company);
  const onboarding = publishedOf(rows);
  const current = { definitions: withOnboarding(live, onboarding), onboarding };
  const byVersion = new Map<number, JourneyRules>();
  for (const row of rows) if (row.status !== "draft" && row.rules && row.version !== onboarding.version) byVersion.set(row.version, rulesAt(row, live));
  const baseline = rows.find((row) => row.baseline && row.status !== "draft")?.version ?? null;
  return { current, baseline, byVersion };
}

/** The version a person follows: their pin, or the baseline for people added before pins, or the current one. */
export function pinOf(cleaner: Pick<Doc<"cleaners">, "onboardingVersion">, versions: Pick<OnboardingVersions, "current" | "baseline">): number {
  return cleaner.onboardingVersion ?? versions.baseline ?? versions.current.onboarding.version;
}

export function rulesFor(cleaner: Pick<Doc<"cleaners">, "onboardingVersion">, versions: OnboardingVersions): JourneyRules {
  const pin = pinOf(cleaner, versions);
  return pin === versions.current.onboarding.version ? versions.current : (versions.byVersion.get(pin) ?? versions.current);
}

/** One person's rules, resolved for their relationship type: what review, expiry and readiness use for them. */
export async function cleanerDefinitions(ctx: Ctx, company: Doc<"companies">, cleaner: Doc<"cleaners">): Promise<Definition[]> {
  const versions = await onboardingVersions(ctx, company, cleaner.onboardingVersion !== undefined ? [cleaner.onboardingVersion] : []);
  return rulesFor(cleaner, versions).definitions.map((def) => resolveFor(def, cleaner.engagement));
}

/** Every cleaner in the company except the ended ones, unless asked. */
export async function companyCleaners(ctx: Ctx, companyId: Id<"companies">, includeEnded = false): Promise<Doc<"cleaners">[]> {
  const out: Doc<"cleaners">[] = [];
  const statuses = includeEnded ? (["onboarding", "ready", "paused", "suspended", "ended"] as const) : (["onboarding", "ready", "paused", "suspended"] as const);
  for (const status of statuses) {
    if (out.length >= DIRECTORY_CAP) break;
    out.push(
      ...(await ctx.db
        .query("cleaners")
        .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
        .take(DIRECTORY_CAP - out.length)),
    );
  }
  return out;
}

export function toRow(row: Doc<"workerRequirements">): RequirementRow {
  return { key: row.key, status: row.status, expiresAt: row.expiresAt, acceptedAt: row.acceptedAt, submittedAt: row.submittedAt, reviewNote: row.reviewNote, waiver: row.waiver ? { reason: row.waiver.reason, at: row.waiver.at } : undefined, acknowledged: row.acknowledged };
}

async function grouped<T extends { cleanerId: Id<"cleaners"> }>(rows: T[]): Promise<Map<string, T[]>> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.cleanerId) ?? [];
    list.push(row);
    map.set(row.cleanerId, list);
  }
  return map;
}

export type CompanyFacts = {
  /** The current rules. A person pinned to an earlier version is read through `versions` (rulesFor). */
  definitions: Definition[];
  versions: OnboardingVersions;
  requirements: Map<string, Doc<"workerRequirements">[]>;
  windows: Map<string, Doc<"availabilityWindows">[]>;
  agreements: Map<string, ReadinessFacts["agreements"]>;
  /** Subcontractor companies whose working relationship has ended, by id, with their names. */
  endedSuppliers: Map<string, string>;
  /** The onboarding content in force: which agreement each relationship signs, the supplies catalog. */
  onboarding: PublishedOnboarding;
};

/** The names of the company's subcontractors whose working relationship has ended. */
async function endedSuppliersOf(ctx: Ctx, companyId: Id<"companies">): Promise<Map<string, string>> {
  const rows = await ctx.db
    .query("subcontractors")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "ended"))
    .take(500);
  return new Map(rows.map((row) => [row._id as string, row.name]));
}

/** The requirement rows, weekly windows and linked agreements of every cleaner in the company. */
export async function companyFacts(ctx: Ctx, company: Doc<"companies">): Promise<CompanyFacts> {
  const versions = await onboardingVersions(ctx, company);
  const { onboarding, definitions } = versions.current;
  // Stay inside one query's document budget (4,096). A company past this still reads every cleaner;
  // readiness for a person whose rows fell past the bound is filled on their own profile.
  const requirementRows = await ctx.db
    .query("workerRequirements")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id))
    .take(3000);
  const windowRows = await ctx.db
    .query("availabilityWindows")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id))
    .take(3000);
  const agreements = new Map<string, ReadinessFacts["agreements"]>();
  const links = await ctx.db
    .query("agreementLinks")
    .withIndex("by_company_record", (q) => q.eq("companyId", company._id).eq("table", "cleaners"))
    .take(DIRECTORY_CAP * 4);
  for (const link of links) {
    const agreement = await ctx.db.get(link.agreementId);
    if (!agreement || agreement.companyId !== company._id || agreement.category !== "workforce") continue;
    const state = agreement.workflow === "signed" ? "signed" : agreement.workflow === "sent" || agreement.workflow === "partially_signed" ? "sent" : "draft";
    // A signed agreement that has ended or been replaced no longer satisfies anything.
    if (state === "signed" && (agreement.lifecycle.terminatedOn || agreement.lifecycle.supersededBy)) continue;
    const list = agreements.get(link.recordId) ?? [];
    list.push({ docType: agreement.docType, state });
    agreements.set(link.recordId, list);
  }
  return { definitions, versions, requirements: await grouped(requirementRows), windows: await grouped(windowRows), agreements, endedSuppliers: await endedSuppliersOf(ctx, company._id), onboarding };
}

/** The facts readiness needs about one cleaner. */
export function readinessFacts(cleaner: Doc<"cleaners">, facts: CompanyFacts): ReadinessFacts {
  const own = facts.agreements.get(cleaner._id) ?? [];
  return {
    status: cleaner.status,
    engagement: cleaner.engagement,
    weeklyWindows: facts.windows.get(cleaner._id)?.length ?? 0,
    serviceAreas: cleaner.serviceAreas.length,
    // A requirement with no document type is met by any working agreement.
    agreements: own.flatMap((row) => (WORKING_AGREEMENT_TYPES.includes(row.docType) ? [row, { ...row, docType: "*" }] : [row])),
    supplierEnded: cleaner.subcontractorId ? facts.endedSuppliers.get(cleaner.subcontractorId) : undefined,
  };
}

/**
 * An agreement requirement with no document type is met by the agreement the company's onboarding names for
 * this worker's relationship (an employee does not sign a contractor agreement), or else by any working agreement.
 */
export function agreementTypeFor(def: Pick<Definition, "kind" | "agreementDocType">, engagement: Doc<"cleaners">["engagement"], onboarding: PublishedOnboarding): string | undefined {
  if (def.kind !== "agreement") return def.agreementDocType;
  if (def.agreementDocType) return def.agreementDocType;
  return (engagement === "employee" || engagement === "contractor" ? onboarding.content.agreementTypes[engagement] : undefined) ?? "*";
}

function forWorker(definitions: Definition[], engagement: Doc<"cleaners">["engagement"], onboarding: PublishedOnboarding): Definition[] {
  return definitions.map((def) => resolveFor(def, engagement)).map((def) => (def.kind === "agreement" ? { ...def, agreementDocType: agreementTypeFor(def, engagement, onboarding) } : def));
}

export function readinessOf(cleaner: Doc<"cleaners">, facts: CompanyFacts, company: Doc<"companies">, now: number, service: { name: string; skills: string[] } | null = null) {
  const own = rulesFor(cleaner, facts.versions);
  return readiness({
    definitions: forWorker(own.definitions, cleaner.engagement, own.onboarding),
    rows: (facts.requirements.get(cleaner._id) ?? []).map(toRow),
    facts: readinessFacts(cleaner, facts),
    now,
    warningDays: cleanersSettings(company).expiryWarningDays,
    service,
  });
}

/** The same, for one cleaner, reading only that cleaner's rows. Used by Dispatch, the portal and mutations. */
export async function cleanerReadiness(ctx: Ctx, company: Doc<"companies">, cleaner: Doc<"cleaners">, now: number, service: { name: string; skills: string[] } | null = null) {
  const versions = await onboardingVersions(ctx, company, cleaner.onboardingVersion !== undefined ? [cleaner.onboardingVersion] : []);
  const { onboarding, definitions } = rulesFor(cleaner, versions);
  const rows = await ctx.db
    .query("workerRequirements")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id))
    .take(100);
  const windows = await ctx.db
    .query("availabilityWindows")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id))
    .take(100);
  const agreements: ReadinessFacts["agreements"] = [];
  const links = await ctx.db
    .query("agreementLinks")
    .withIndex("by_company_record", (q) => q.eq("companyId", company._id).eq("table", "cleaners").eq("recordId", cleaner._id))
    .take(50);
  for (const link of links) {
    const agreement = await ctx.db.get(link.agreementId);
    if (!agreement || agreement.companyId !== company._id || agreement.category !== "workforce") continue;
    const state = agreement.workflow === "signed" ? "signed" : agreement.workflow === "sent" || agreement.workflow === "partially_signed" ? "sent" : "draft";
    if (state === "signed" && (agreement.lifecycle.terminatedOn || agreement.lifecycle.supersededBy)) continue;
    agreements.push({ docType: agreement.docType, state });
  }
  const facts: CompanyFacts = {
    definitions,
    versions,
    requirements: new Map([[cleaner._id, rows]]),
    windows: new Map([[cleaner._id, windows]]),
    agreements: new Map([[cleaner._id, agreements]]),
    endedSuppliers: new Map(),
    onboarding,
  };
  const supplier = cleaner.subcontractorId ? await ctx.db.get(cleaner.subcontractorId) : null;
  if (supplier && supplier.companyId === company._id && supplier.status === "ended") facts.endedSuppliers.set(supplier._id, supplier.name);
  return { readiness: readinessOf(cleaner, facts, company, now, service), rows, windows, definitions, onboarding };
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : "";
  return (first + last).toUpperCase();
}
