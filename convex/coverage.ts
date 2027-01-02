/**
 * Coverage: the ZIP codes a company serves, the ones it never serves, and its circles around operating
 * locations (lib/coverage.ts says how an address is evaluated). The Owner edits coverage; any member reads
 * it and checks an address; an Owner or Manager may approve one property outside it, with a reason.
 *
 * Coverage is part of the business settings document and moves its revision, so a save from an older tab
 * is refused instead of overwriting newer coverage.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { owned } from "./lib/access";
import { companyMutation, companyQuery, managerMutation, ownerMutation } from "./lib/builders";
import { COVERAGE_LIMITS, coverageAnswer, coverageWords, evaluateCoverage, radiusValidator, type Radius } from "./lib/coverage";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { geocodeUS, locateZip } from "./lib/geocode";
import { finishPaid } from "./lib/booking/handoff";
import { recalc } from "./lib/booking/session";
import { locateIfNeeded } from "./lib/locate";
import { isManager } from "./lib/roles";
import { businessSettingsOf, coverageConfig, normalizeAreas, overrideHolds, propertyCoverage, revisionOf, type BusinessSettings } from "./lib/settings/business";
import { text } from "./lib/text";
import { STALE } from "./settings";

const RADIUS_ID = /^[a-z0-9][a-z0-9-]{2,47}$/;

function cleanRadii(input: Radius[]): Radius[] {
  if (input.length > COVERAGE_LIMITS.radii) throw userError(`Coverage can have up to ${COVERAGE_LIMITS.radii} circles.`);
  const ids = new Set<string>();
  return input.map((radius) => {
    if (!RADIUS_ID.test(radius.id) || ids.has(radius.id)) throw userError("Each circle needs its own id.");
    ids.add(radius.id);
    if (!Number.isFinite(radius.lat) || !Number.isFinite(radius.lng) || Math.abs(radius.lat) > 90 || Math.abs(radius.lng) > 180) throw userError(`“${radius.label}” needs a real map location for its center.`);
    if (!Number.isFinite(radius.miles) || radius.miles < COVERAGE_LIMITS.miles.min || radius.miles > COVERAGE_LIMITS.miles.max) throw userError(`A circle's distance must be from ${COVERAGE_LIMITS.miles.min} to ${COVERAGE_LIMITS.miles.max} miles.`);
    return {
      id: radius.id,
      label: text(radius.label, "A circle's name", 80),
      ...(radius.address?.trim() ? { address: text(radius.address, "A circle's center address", 300) } : {}),
      lat: Math.round(radius.lat * 1e6) / 1e6,
      lng: Math.round(radius.lng * 1e6) / 1e6,
      miles: Math.round(radius.miles * 10) / 10,
    };
  });
}

/** Coverage as the editor and the booking screens read it. */
export const view = companyQuery({
  args: {},
  handler: async (ctx) => {
    const settings = businessSettingsOf(ctx.company);
    return {
      revision: revisionOf(ctx.company),
      serviceAreas: settings.serviceAreas,
      excludedAreas: settings.excludedAreas,
      radii: settings.radii,
      limits: COVERAGE_LIMITS,
      canEdit: ctx.role === "owner",
      canOverride: isManager(ctx.role),
    };
  },
});

/**
 * Saves coverage, all of it or nothing. The editor shows a review of what changes before calling this.
 * Visits already booked are not changed; coverage applies to new bookings and moves.
 */
export const save = ownerMutation({
  support: { capability: "records.edit", summary: "updated your service coverage" },
  args: { expectedRevision: v.number(), serviceAreas: v.array(v.string()), excludedAreas: v.array(v.string()), radii: v.array(radiusValidator) },
  handler: async (ctx, args) => {
    const revision = revisionOf(ctx.company);
    if (args.expectedRevision !== revision) throw userError(STALE);
    const current = businessSettingsOf(ctx.company);
    const serviceAreas = normalizeAreas(args.serviceAreas);
    const excludedAreas = normalizeAreas(args.excludedAreas);
    if (excludedAreas.length > COVERAGE_LIMITS.excluded) throw userError(`Up to ${COVERAGE_LIMITS.excluded} ZIP codes can be excluded.`);
    const both = excludedAreas.filter((code) => serviceAreas.includes(code));
    if (both.length) throw userError(`${both.slice(0, 5).join(", ")} ${both.length === 1 ? "is" : "are"} both served and excluded. Keep each ZIP code in one list.`);
    const radii = cleanRadii(args.radii);
    const next: BusinessSettings = { ...current, serviceAreas, excludedAreas, radii };
    const changed = JSON.stringify([current.serviceAreas, current.excludedAreas, current.radii]) !== JSON.stringify([serviceAreas, excludedAreas, radii]);
    if (!changed) return { revision, changed: false };
    await ctx.db.patch(ctx.companyId, { businessSettings: { ...(ctx.company.businessSettings ?? {}), serviceAreas, excludedAreas, radii: next.radii }, settingsRevision: revision + 1 });
    await recordEvent(ctx, {
      companyId: ctx.companyId,
      type: "company.business_settings_changed",
      actor: byMember(ctx),
      subject: { table: "companies", id: ctx.companyId },
      data: { sections: "coverage", revision: revision + 1, zips: serviceAreas.length, excluded: excludedAreas.length, circles: radii.length },
    });
    return { revision: revision + 1, changed: true };
  },
});

/** Checks an address before it is saved: a ZIP and, when known, its map location. Says which rule decided. */
export const check = companyQuery({
  args: { postalCode: v.string(), lat: v.optional(v.number()), lng: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const coverage = evaluateCoverage(coverageConfig(businessSettingsOf(ctx.company)), args);
    return { coverage, answer: coverageAnswer(coverage), words: coverageWords(coverage) };
  },
});

/** Where a saved property stands, its override included. */
export const forProperty = companyQuery({
  args: { propertyId: v.id("properties") },
  handler: async (ctx, args) => {
    const property = await owned(ctx, args.propertyId);
    const { coverage, overridden } = propertyCoverage(businessSettingsOf(ctx.company), property);
    const o = property.coverageOverride;
    return {
      coverage,
      answer: overridden ? true : coverageAnswer(coverage),
      words: coverageWords(coverage),
      overridden,
      override: o && overrideHolds(property) ? { reason: o.reason, at: o.at, role: o.role, coverageWas: o.coverageWas } : null,
      canOverride: isManager(ctx.role),
    };
  },
});

/**
 * An Owner or Manager approves serving this property although coverage says no (or can't tell yet). The
 * reason is required and kept. Office cannot; the public booking form never can.
 */
export const approveOutside = managerMutation({
  fullPlan: true,
  args: { propertyId: v.id("properties"), reason: v.string() },
  handler: async (ctx, args) => {
    const property = await owned(ctx, args.propertyId);
    const reason = text(args.reason, "A reason", 300);
    const { coverage } = propertyCoverage(businessSettingsOf(ctx.company), property);
    if (coverage.state === "in" || coverage.state === "anywhere") throw userError("This address is already inside your coverage. Nothing to approve.");
    await ctx.db.patch(property._id, {
      coverageOverride: {
        by: ctx.member._id,
        role: ctx.role === "owner" ? "owner" : "manager",
        at: Date.now(),
        reason,
        postalCode: property.address.postalCode,
        line1: property.address.line1,
        coverageWas: coverageWords(coverage),
      },
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "property.coverage_overridden", actor: byMember(ctx), subject: { table: "properties", id: property._id }, data: { state: coverage.state } });
    return { overridden: true };
  },
});

export const withdrawApproval = managerMutation({
  fullPlan: true,
  args: { propertyId: v.id("properties") },
  handler: async (ctx, args) => {
    const property = await owned(ctx, args.propertyId);
    if (!property.coverageOverride || property.coverageOverride.revokedAt !== undefined) return { withdrawn: false };
    await ctx.db.patch(property._id, { coverageOverride: { ...property.coverageOverride, revokedAt: Date.now() } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "property.coverage_override_withdrawn", actor: byMember(ctx), subject: { table: "properties", id: property._id } });
    return { withdrawn: true };
  },
});

/** Asks for this property to be located again now (for example after the address was corrected). */
export const locate = companyMutation({
  args: { propertyId: v.id("properties") },
  handler: async (ctx, args) => {
    const property = await owned(ctx, args.propertyId);
    return { scheduled: await locateIfNeeded(ctx, property._id, true) };
  },
});

// ── Locating typed addresses (lib/locate.ts schedules this) ─────────────────────────────────────

export const propertyAddress = internalQuery({
  args: { propertyId: v.id("properties") },
  handler: async (ctx, args) => {
    const property = await ctx.db.get(args.propertyId);
    return property ? { address: property.address, companyId: property.companyId } : null;
  },
});

export const locateProperty = internalAction({
  args: { propertyId: v.id("properties") },
  handler: async (ctx, args) => {
    const found = await ctx.runQuery(internal.coverage.propertyAddress, args);
    if (!found) return;
    const result = await geocodeUS(found.address);
    await ctx.runMutation(internal.coverage.saveLocation, { propertyId: args.propertyId, expected: { line1: found.address.line1, postalCode: found.address.postalCode }, location: result ? { lat: result.lat, lng: result.lng } : null });
  },
});

export const saveLocation = internalMutation({
  args: { propertyId: v.id("properties"), expected: v.object({ line1: v.string(), postalCode: v.string() }), location: v.union(v.null(), v.object({ lat: v.number(), lng: v.number() })) },
  handler: async (ctx, args) => {
    const property = await ctx.db.get(args.propertyId);
    // The address changed while it was being looked up: the answer is for another address.
    if (!property || property.address.line1 !== args.expected.line1 || property.address.postalCode !== args.expected.postalCode) return;
    if (!args.location) {
      await recordEvent(ctx, { companyId: property.companyId, type: "property.location_not_found", actor: { kind: "system" }, subject: { table: "properties", id: property._id } });
      return;
    }
    if (typeof property.address.lat === "number") return;
    await ctx.db.patch(property._id, { address: { ...property.address, lat: args.location.lat, lng: args.location.lng } });
    await recordEvent(ctx, { companyId: property.companyId, type: "property.located", actor: { kind: "system" }, subject: { table: "properties", id: property._id }, data: { via: "census" } });
  },
});

/** The public booking form: the visitor's typed address, located when a coverage circle needs it. */
export const sessionAddress = internalQuery({
  args: { sessionId: v.id("bookingSessions") },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    return session?.address ?? null;
  },
});

export const locateSession = internalAction({
  args: { sessionId: v.id("bookingSessions") },
  handler: async (ctx, args) => {
    const address = await ctx.runQuery(internal.coverage.sessionAddress, args);
    if (!address) return;
    const [result, zip] = await Promise.all([geocodeUS(address), locateZip(address.postalCode)]);
    await ctx.runMutation(internal.coverage.saveSessionLocation, { sessionId: args.sessionId, expected: { line1: address.line1, postalCode: address.postalCode, city: address.city, region: address.region }, ...(zip ? { zip } : {}), location: result ? { lat: result.lat, lng: result.lng } : null });
  },
});

export const saveSessionLocation = internalMutation({
  // `city` and `region` are optional only for a lookup already running when they were added.
  args: { sessionId: v.id("bookingSessions"), expected: v.object({ line1: v.string(), postalCode: v.string(), city: v.optional(v.string()), region: v.optional(v.string()) }), location: v.union(v.null(), v.object({ lat: v.number(), lng: v.number() })), zip: v.optional(v.object({ lat: v.number(), lng: v.number() })) },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    // The address changed while it was being looked up: the answer is for another place, and its own lookup is running.
    const { line1, postalCode, city, region } = args.expected;
    if (!session?.address || session.address.line1 !== line1 || session.address.postalCode !== postalCode || (city !== undefined && session.address.city !== city) || (region !== undefined && session.address.region !== region)) return;
    const company = await ctx.db.get(session.companyId);
    if (!company) return;
    // Not found: the ZIP code decides (lib/booking/session.ts currentArea), so the customer can still book and pay.
    if (!args.location) {
      if (session.areaLookup?.state !== "pending") return;
      await ctx.db.patch(session._id, { areaLookup: { state: "not_found", at: Date.now(), ...(args.zip ? { zip: args.zip } : {}) } });
      await finishPaid(ctx, await recalc(ctx, session._id));
      return;
    }
    const address = { ...session.address, lat: args.location.lat, lng: args.location.lng };
    await ctx.db.patch(session._id, { address, areaLookup: undefined });
    // Decides coverage from the located address, by the same rule as every other step.
    await finishPaid(ctx, await recalc(ctx, session._id));
  },
});

/** A ZIP code just typed on a booking form, for a company that serves a distance. Only its five digits are sent. */
export const locateSessionZip = internalAction({
  args: { sessionId: v.id("bookingSessions") },
  handler: async (ctx, args) => {
    const postalCode = await ctx.runQuery(internal.coverage.sessionZip, args);
    const zip = postalCode ? await locateZip(postalCode) : null;
    if (postalCode && zip) await ctx.runMutation(internal.coverage.saveSessionZip, { ...args, postalCode, zip });
  },
});

export const sessionZip = internalQuery({
  args: { sessionId: v.id("bookingSessions") },
  handler: async (ctx, args) => (await ctx.db.get(args.sessionId))?.postalCode ?? null,
});

export const saveSessionZip = internalMutation({
  args: { sessionId: v.id("bookingSessions"), postalCode: v.string(), zip: v.object({ lat: v.number(), lng: v.number() }) },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    // Another ZIP code was typed meanwhile: its own lookup is running.
    if (!session || session.status !== "active" || session.postalCode !== args.postalCode) return;
    await ctx.db.patch(session._id, { zipPlace: { postalCode: args.postalCode, ...args.zip } });
    await recalc(ctx, session._id);
  },
});
