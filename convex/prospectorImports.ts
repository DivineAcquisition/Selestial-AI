/**
 * Uploaded lists (the brief, section 7): the way Prospector works with no paid provider at all. The browser reads
 * the file and sends its rows; nothing in a file is ever followed as an instruction.
 *
 *  - A preview (`dryRun`) shows what would be kept, what is already known and what is skipped, and why.
 *  - Committing the same file twice (the same key) is one import.
 *  - A row gains no consent from being on a list: whatever the list says about permission is not stored, and every
 *    business still goes through the fit checks, verification and the Owner's permission to write.
 *    What it says about being left alone is kept to: a row marked unsubscribed or do-not-contact is skipped.
 *  - The company's customers, its open opportunities and its do-not-contact list are never imported as prospects.
 *  - A business listed twice (by its website or its name) is kept once. An address that another business already has,
 *    or that is on the company's suppression list for marketing email, is left off: the business is kept without it.
 *  - Rows sent without an industry (the upload card has no picker) are the company's own choice: the fit checks
 *    treat them as within the strategy, and still check the area, customers, size and everything else.
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, type QueryCtx } from "./_generated/server";
import { steadyCtx } from "./agents/runtime/steady";
import { aboutNumber } from "./lib/aboutNumber";
import { entitledBuilders } from "./lib/builders";
import { activeSuppressions, blockingSuppression } from "./lib/compliance/permissions";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isOptOut } from "./lib/migration/rules";
import { evaluateCoverage } from "./lib/coverage";
import { geocodeUS, locateZip } from "./lib/geocode";
import { requireWorkspace } from "./lib/prospector/access";
import { businessSettingsOf, coverageConfig, prospectingArea } from "./lib/prospector/area";
import { openWorkspace } from "./lib/prospector/business";
import { roleFromTitle, splitName } from "./lib/prospector/contacts";
import { domainOf, knownRecords, nameKeyOf, WEBMAIL } from "./lib/prospector/fit";
import { isOn } from "./lib/prospector/release";
import { wakeBlocked } from "./lib/prospector/runs";
import { stateCode } from "./lib/prospector/schedule";
import { settingsOf } from "./lib/prospector/settings";
import { isSegment } from "./lib/prospector/spec";

const { managerMutation } = entitledBuilders({ agent: "prospector" });

const MAX_ROWS = 2000;
const EMAIL = /^[^\s@]{1,64}@[a-z0-9.-]{1,120}\.[a-z]{2,}$/;

const rowValidator = v.object({
  name: v.string(),
  website: v.optional(v.string()),
  email: v.optional(v.string()),
  contactName: v.optional(v.string()),
  title: v.optional(v.string()),
  phone: v.optional(v.string()),
  street: v.optional(v.string()),
  city: v.optional(v.string()),
  state: v.optional(v.string()),
  postalCode: v.optional(v.string()),
  employees: v.optional(v.string()),
  /** The list's own "unsubscribed" or "do not contact" column. */
  optedOut: v.optional(v.string()),
});

const clean = (value: string | undefined, max: number) => value?.replace(/\s+/g, " ").trim().slice(0, max) || undefined;

/** Whether a business of this company already has this address as a contact. */
async function contactWith(ctx: QueryCtx, companyId: Id<"companies">, email: string): Promise<boolean> {
  const row = await ctx.db
    .query("prospectorContacts")
    .withIndex("by_company_email", (q) => q.eq("companyId", companyId).eq("email", email))
    .first();
  return row !== null;
}

/** Whether the address is on the company's suppression list for marketing email (which every Selestial sender honours). */
async function suppressed(ctx: QueryCtx, companyId: Id<"companies">, email: string): Promise<boolean> {
  return blockingSuppression(await activeSuppressions(ctx, companyId, "email", email), "marketing") !== null;
}

export const importRows = managerMutation({
  args: { key: v.string(), fileName: v.string(), target: v.optional(v.string()), rows: v.array(rowValidator), dryRun: v.boolean(), campaignId: v.optional(v.id("prospectorCampaigns")) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    if (args.rows.length > MAX_ROWS) throw userError(`A list can have at most ${MAX_ROWS} rows. Split it and upload the rest separately.`);
    // With the five views a list can be the very first thing (docs/prospector/08-five-views.md). It authorizes nothing.
    if (isOn("views", ctx.companyId)) await openWorkspace(ctx, ctx.company, Date.now());
    const settings = await settingsOf(ctx, ctx.companyId);
    if (!settings) throw userError("Open Prospector's onboarding first.");
    const target = args.target && (isSegment(args.target) || settings.customSegments.some((row) => `custom:${row.key}` === args.target)) ? args.target : undefined;
    const key = args.key.slice(0, 120);
    const existingImport = await ctx.db
      .query("prospectorImports")
      .withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", key))
      .first();
    if (existingImport && !args.dryRun) return { importId: existingImport._id, rows: existingImport.rows, kept: existingImport.kept, duplicates: existingImport.duplicates, skipped: existingImport.skipped, already: true };

    const known = await knownRecords(ctx, ctx.companyId);
    const now = Date.now();
    // Each kept business by its domain and by its name: a row matching either is the same business (as the database
    // check below and saveDiscovered match it), so one listed with and without a website is kept once.
    const seen = new Set<string>();
    // Addresses already given to a business earlier in this file: one person is verified and written to once.
    const seenEmails = new Set<string>();
    const skipped: { row: number; reason: string }[] = [];
    const keep: { index: number; name: string; nameKey: string; domain: string | null; email: string | null; listedEmail: boolean; contactName?: string; title?: string; phone?: string; address: Record<string, string>; employees?: number }[] = [];
    let duplicates = 0;
    // Addresses left off a kept business: already a contact here, or on the company's suppression list.
    let addressesLeftOut = 0;
    for (const [index, row] of args.rows.entries()) {
      const number = index + 2; // The header is row 1.
      const name = clean(row.name, 160);
      if (!name) {
        skipped.push({ row: number, reason: "No business name." });
        continue;
      }
      if (isOptOut(row.optedOut)) {
        skipped.push({ row: number, reason: "Your list says not to contact them." });
        continue;
      }
      const nameKey = nameKeyOf(name);
      const email = clean(row.email, 200)?.toLowerCase() ?? null;
      if (email && !EMAIL.test(email)) {
        skipped.push({ row: number, reason: "The email address isn't valid." });
        continue;
      }
      const fromSite = domainOf(row.website);
      const fromEmail = domainOf(email);
      const domain = fromSite ?? (fromEmail && !WEBMAIL.has(fromEmail) ? fromEmail : null);
      if (known.customerNames.has(nameKey) || (domain && known.customerDomains.has(domain))) {
        skipped.push({ row: number, reason: "Already one of your customers." });
        continue;
      }
      if (known.openNames.has(nameKey) || (domain && known.openDomains.has(domain))) {
        skipped.push({ row: number, reason: "Already an open opportunity in Sales." });
        continue;
      }
      if ((domain && known.excludedDomains.has(domain)) || known.excludedNames.has(nameKey) || (email && known.excludedEmails.has(email))) {
        skipped.push({ row: number, reason: "On your do-not-contact list." });
        continue;
      }
      const keys = [...(domain ? [domain] : []), `name:${nameKey}`];
      if (keys.some((dedupe) => seen.has(dedupe))) {
        duplicates += 1;
        continue;
      }
      for (const dedupe of keys) seen.add(dedupe);
      const already =
        (domain
          ? await ctx.db
              .query("prospectorOrganizations")
              .withIndex("by_company_domain", (q) => q.eq("companyId", ctx.companyId).eq("domain", domain))
              .first()
          : null) ??
        (await ctx.db
          .query("prospectorOrganizations")
          .withIndex("by_company_name", (q) => q.eq("companyId", ctx.companyId).eq("nameKey", nameKey))
          .first());
      if (already) {
        duplicates += 1;
        continue;
      }
      const postalCode = clean(row.postalCode, 10)?.replace(/[^0-9-]/g, "");
      const address: Record<string, string> = {};
      if (clean(row.street, 160)) address.line1 = clean(row.street, 160)!;
      if (clean(row.city, 80)) address.city = clean(row.city, 80)!;
      const state = stateCode(row.state) ?? clean(row.state, 40);
      if (state) address.state = state;
      if (postalCode) address.postalCode = postalCode.slice(0, 10);
      if (Object.keys(address).length) address.country = "US";
      const employees = aboutNumber(row.employees) ?? 0;
      // The business is kept either way; only the address is left off it. An address another business here already
      // has (in this file or before) would be verified, charged and written to twice; one on the company's suppression
      // list for marketing email is never written to, so it isn't imported and no credits are spent verifying it.
      const usableEmail = email && !seenEmails.has(email) && !(await contactWith(ctx, ctx.companyId, email)) && !(await suppressed(ctx, ctx.companyId, email)) ? email : null;
      if (email) {
        if (!usableEmail) addressesLeftOut += 1;
        seenEmails.add(email);
      }
      // A named person is looked up by name only when the list gave no address for them: one it gave and was left
      // out (suppressed, already a contact) is never searched for again.
      keep.push({ index: number, name, nameKey, domain, email: usableEmail, listedEmail: Boolean(email), contactName: clean(row.contactName, 120), title: clean(row.title, 120), phone: clean(row.phone, 40), address, ...(Number.isFinite(employees) && employees > 0 ? { employees } : {}) });
    }
    const summary = { rows: args.rows.length, kept: keep.length, duplicates, skipped, addressesLeftOut };
    if (args.dryRun) return { importId: null, ...summary, already: false, preview: keep.slice(0, 20).map((row) => ({ name: row.name, domain: row.domain, email: row.email, city: row.address.city ?? null })) };

    const importId = await ctx.db.insert("prospectorImports", { companyId: ctx.companyId, key, fileName: clean(args.fileName, 160) ?? "list.csv", rows: summary.rows, kept: summary.kept, duplicates, skipped: summary.skipped, ...(target ? { target } : {}), importedBy: ctx.member._id, createdAt: now });
    const source = { kind: "upload" as const, importId, at: now };
    const toPlace: { id: Id<"prospectorOrganizations">; postalCode: string }[] = [];
    for (const row of keep) {
      const orgId: Id<"prospectorOrganizations"> = await ctx.db.insert("prospectorOrganizations", {
        companyId: ctx.companyId,
        name: row.name,
        nameKey: row.nameKey,
        ...(row.domain ? { domain: row.domain, website: `https://${row.domain}` } : {}),
        ...(row.phone ? { phone: row.phone } : {}),
        kind: target === "property_management" ? "management_company" : "business",
        ...(target ? { target } : {}),
        ...(Object.keys(row.address).length ? { address: row.address } : {}),
        ...(row.employees ? { employees: row.employees } : {}),
        stage: "new",
        owner: "prospector",
        source: { ...source, ref: `row-${row.index}` },
        createdAt: now,
        updatedAt: now,
      });
      if (row.address.postalCode) toPlace.push({ id: orgId, postalCode: row.address.postalCode });
      if (!row.listedEmail && row.contactName && row.domain && splitName(row.contactName)) {
        // A person named on the list without an address: their address is looked up by name at the business's
        // domain (Hunter's Email Finder) during research, and verified like any other before anything is sent.
        const role = roleFromTitle(row.title);
        await ctx.db.insert("prospectorContacts", {
          companyId: ctx.companyId,
          organizationId: orgId,
          name: row.contactName,
          ...(row.title ? { title: row.title } : {}),
          role,
          roleBasis: row.title ? "source" : "inferred",
          central: role === "regional_manager" || role === "purchasing",
          state: "candidate",
          source,
          createdAt: now,
          updatedAt: now,
        });
      }
      if (row.email) {
        const role = roleFromTitle(row.title);
        await ctx.db.insert("prospectorContacts", {
          companyId: ctx.companyId,
          organizationId: orgId,
          ...(row.contactName ? { name: row.contactName } : {}),
          ...(row.title ? { title: row.title } : {}),
          role,
          roleBasis: row.title ? "source" : "inferred",
          central: role === "regional_manager" || role === "purchasing",
          email: row.email,
          emailOrigin: "provided",
          emailSource: { kind: "upload", words: `From your list ${clean(args.fileName, 80) ?? ""}, row ${row.index}. Not yet verified.`.replace(/\s+/g, " "), at: now },
          state: "candidate",
          source,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.list_imported", actor: byMember(ctx), subject: { table: "prospectorImports", id: importId }, data: { rows: summary.rows, kept: summary.kept, duplicates, skipped: summary.skipped.length } });
    // A list uploaded for a campaign is offered there for choosing (docs/prospector/05-campaigns.md). Uploading chooses nobody.
    if (args.campaignId) {
      const campaign = await ctx.db.get(args.campaignId);
      if (campaign && campaign.companyId === ctx.companyId && campaign.status !== "archived") await ctx.db.patch(campaign._id, { importIds: [...campaign.importIds, importId].slice(-20), source: "upload", step: "which", updatedAt: now });
    }
    // A circle on the map can't be told from a ZIP code alone, so the list is placed first: nothing is spent on a business outside the area.
    const placing = toPlace.length > 0 && coverageConfig(businessSettingsOf(ctx.company)).radii.length > 0;
    if (placing) await ctx.scheduler.runAfter(0, internal.prospectorImports.placeRows, { companyId: ctx.companyId, rows: toPlace });
    // A batch waiting for businesses to research goes on now, or as soon as they are placed.
    else await wakeBlocked(ctx, ctx.companyId);
    return { importId, ...summary, already: false };
  },
});

// ── Placing a list on the map ─────────────────────────────────────────────────────────────────────────

const rowsValidator = v.array(v.object({ id: v.id("prospectorOrganizations"), postalCode: v.string() }));
/** This close to the edge of a circle (less for a small one), the middle of a ZIP code doesn't say which side a business is on. */
const EDGE_MILES = 5;
const EXACT = 200;

/**
 * Finds roughly where an uploaded list's businesses are, from the US Census Bureau's free service. Only ZIP codes are sent, and for a business near the
 * edge of a circle its street address. One it can't place stays as it was, and is never treated as inside.
 */
export const placeRows = internalAction({
  args: { companyId: v.id("companies"), rows: rowsValidator },
  handler: async (raw, args) => {
    const ctx = steadyCtx(raw);
    const byZip = new Map<string, Id<"prospectorOrganizations">[]>();
    for (const row of args.rows) byZip.set(row.postalCode.slice(0, 5), [...(byZip.get(row.postalCode.slice(0, 5)) ?? []), row.id]);
    const zips = [...byZip.keys()];
    let exact = 0;
    for (let i = 0; i < zips.length; i += 8) {
      const found = await Promise.all(zips.slice(i, i + 8).map(async (zip) => ({ zip, at: await locateZip(zip) })));
      for (const { zip, at } of found) {
        const ids = byZip.get(zip)!;
        for (let n = 0; at && n < ids.length; n += 100) {
          const near = await ctx.runMutation(internal.prospectorImports.placed, { companyId: args.companyId, ids: ids.slice(n, n + 100), ...at, exact: false });
          for (let k = 0; k < near.length && exact < EXACT; k += 8) {
            const some = near.slice(k, k + 8);
            exact += some.length;
            await Promise.all(
              some.map(async (row) => {
                const spot = await geocodeUS(row.address);
                if (spot) await ctx.runMutation(internal.prospectorImports.placed, { companyId: args.companyId, ids: [row.id], lat: spot.lat, lng: spot.lng, exact: true });
              }),
            );
          }
        }
      }
    }
    await ctx.runMutation(internal.prospectorImports.placedAll, { companyId: args.companyId });
    return null;
  },
});

/** Writes down where some businesses are. Gives back those too near the edge of the area to tell, with the address to ask about. */
export const placed = internalMutation({
  args: { companyId: v.id("companies"), ids: v.array(v.id("prospectorOrganizations")), lat: v.number(), lng: v.number(), exact: v.boolean() },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    const settings = company ? await settingsOf(ctx, company._id) : null;
    const near: { id: Id<"prospectorOrganizations">; address: { line1: string; city: string; region: string; postalCode: string } }[] = [];
    if (!company || !settings) return near;
    const area = prospectingArea(company, settings);
    for (const id of args.ids) {
      const org = await ctx.db.get(id);
      if (!org || org.companyId !== company._id || !org.address || org.address.lat !== undefined) continue;
      const spot = evaluateCoverage(area, { postalCode: org.address.postalCode ?? "", lat: args.lat, lng: args.lng });
      if (!args.exact && "miles" in spot && Math.abs(spot.miles - spot.limit) < Math.min(EDGE_MILES, spot.limit * 0.4)) {
        const { line1, city, state, postalCode } = org.address;
        if (line1) near.push({ id, address: { line1, city: city ?? "", region: state ?? "", postalCode: postalCode ?? "" } });
        continue;
      }
      await ctx.db.patch(id, { address: { ...org.address, lat: args.lat, lng: args.lng } });
    }
    return near;
  },
});

export const placedAll = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    await wakeBlocked(ctx, args.companyId);
    return null;
  },
});
