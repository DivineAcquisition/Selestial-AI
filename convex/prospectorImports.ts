/**
 * Uploaded lists (the brief, section 7): the way Prospector works with no paid provider at all. The browser reads
 * the file and sends its rows; nothing in a file is ever followed as an instruction.
 *
 *  - A preview (`dryRun`) shows what would be kept, what is already known and what is skipped, and why.
 *  - Committing the same file twice (the same key) is one import.
 *  - A row gains no consent from being on a list: whatever the list says about permission is not stored, and every
 *    business still goes through the fit checks, verification and the Owner's permission to write.
 *  - The company's customers, its open opportunities and its do-not-contact list are never imported as prospects.
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { managerMutation } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { requireWorkspace } from "./lib/prospector/access";
import { roleFromTitle } from "./lib/prospector/contacts";
import { domainOf, knownRecords, nameKeyOf, WEBMAIL } from "./lib/prospector/fit";
import { wakeBlocked } from "./lib/prospector/runs";
import { stateCode } from "./lib/prospector/schedule";
import { settingsOf } from "./lib/prospector/settings";
import { isSegment } from "./lib/prospector/spec";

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
});

const clean = (value: string | undefined, max: number) => value?.replace(/\s+/g, " ").trim().slice(0, max) || undefined;

export const importRows = managerMutation({
  args: { key: v.string(), fileName: v.string(), target: v.optional(v.string()), rows: v.array(rowValidator), dryRun: v.boolean() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    if (args.rows.length > MAX_ROWS) throw userError(`A list can have at most ${MAX_ROWS} rows. Split it and upload the rest separately.`);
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
    const seen = new Set<string>();
    const skipped: { row: number; reason: string }[] = [];
    const keep: { index: number; name: string; nameKey: string; domain: string | null; email: string | null; contactName?: string; title?: string; phone?: string; address: Record<string, string>; employees?: number }[] = [];
    let duplicates = 0;
    for (const [index, row] of args.rows.entries()) {
      const number = index + 2; // The header is row 1.
      const name = clean(row.name, 160);
      if (!name) {
        skipped.push({ row: number, reason: "No business name." });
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
      const dedupe = domain ?? `name:${nameKey}`;
      if (seen.has(dedupe)) {
        duplicates += 1;
        continue;
      }
      seen.add(dedupe);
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
      const employees = Number((row.employees ?? "").replace(/[^0-9]/g, ""));
      keep.push({ index: number, name, nameKey, domain, email, contactName: clean(row.contactName, 120), title: clean(row.title, 120), phone: clean(row.phone, 40), address, ...(Number.isFinite(employees) && employees > 0 ? { employees } : {}) });
    }
    const summary = { rows: args.rows.length, kept: keep.length, duplicates, skipped: skipped.slice(0, 200) };
    if (args.dryRun) return { importId: null, ...summary, already: false, preview: keep.slice(0, 20).map((row) => ({ name: row.name, domain: row.domain, email: row.email, city: row.address.city ?? null })) };

    const importId = await ctx.db.insert("prospectorImports", { companyId: ctx.companyId, key, fileName: clean(args.fileName, 160) ?? "list.csv", rows: summary.rows, kept: summary.kept, duplicates, skipped: summary.skipped, ...(target ? { target } : {}), importedBy: ctx.member._id, createdAt: now });
    const source = { kind: "upload" as const, importId, at: now };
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
    // A batch waiting for businesses to research goes on now.
    await wakeBlocked(ctx, ctx.companyId);
    return { importId, ...summary, already: false };
  },
});
