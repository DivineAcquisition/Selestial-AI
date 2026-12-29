/**
 * HQ › Sales › Contacts › Import: a reviewed CSV import (docs/growth/00-architecture.md, "Contacts").
 *
 *   upload    the file is read on the server, rows kept as text, a mapping suggested
 *   review    the mapping is confirmed; every row is validated and checked for exact duplicates (email, phone)
 *   commit    valid rows become prospects; duplicates are skipped or only fill empty fields, as chosen
 *
 * Imports never opt anyone in: a "consent" column is recorded as a claim (an event with state unknown and the
 * file's word for it), never as granted consent. Imported contacts are never emailed or texted by automation until
 * consent is recorded with evidence or they write in first (lib/growth/policy.ts).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { staffMutation, staffQuery } from "./lib/builders";
import { parseCsv } from "./lib/csv";
import { userError } from "./lib/errors";
import { duplicatesOf } from "./lib/growth/identity";
import { IMPORT_FIELDS, IMPORT_FIELD_WORDS, mapRow, suggestMapping, validateRow } from "./lib/growth/importer";
import { SOURCE_CHANNELS } from "./lib/growth/schema";
import { triage } from "./lib/growth/triage";
import { audit, setConsent } from "./lib/growth/records";
import { activity, upsertProspect } from "./lib/prospects/records";
import { literals } from "./lib/statuses";

const MAX_ROWS = 2000;
const MAX_BYTES = 1_500_000;
const CHUNK = 200;

export const upload = staffMutation({
  capability: "growth.edit",
  args: { name: v.string(), csv: v.string(), source: literals(SOURCE_CHANNELS), sourceDetail: v.optional(v.string()), campaignId: v.optional(v.id("growthCampaigns")) },
  handler: async (ctx, args) => {
    if (args.csv.length > MAX_BYTES) throw userError("That file is too large. Split it into files under 1.5 MB.");
    const rows = parseCsv(args.csv).filter((r) => r.some((cell) => cell.trim()));
    if (rows.length < 2) throw userError("The file needs a header row and at least one contact.");
    const headers = rows[0].map((h, i) => h.trim() || `Column ${i + 1}`);
    if (new Set(headers).size !== headers.length) throw userError("Two columns have the same name. Rename one and upload again.");
    const body = rows.slice(1);
    if (body.length > MAX_ROWS) throw userError(`An import holds at most ${MAX_ROWS.toLocaleString()} contacts. Split the file.`);
    const now = Date.now();
    const importId = await ctx.db.insert("growthImports", {
      name: args.name.trim().slice(0, 80) || "Import",
      state: "mapping",
      headers,
      mapping: suggestMapping(headers),
      source: { channel: args.source, at: now, ...(args.sourceDetail?.trim() ? { detail: args.sourceDetail.trim().slice(0, 120) } : {}), ...(args.campaignId ? { campaignId: args.campaignId } : {}) },
      counts: { rows: body.length, valid: 0, invalid: 0, duplicates: 0, created: 0, updated: 0, skipped: 0 },
      duplicatePolicy: "skip",
      createdBy: ctx.staff._id,
      createdAt: now,
    });
    for (let i = 0; i < body.length; i += 1) {
      const values: Record<string, string> = {};
      headers.forEach((h, j) => {
        const cell = body[i][j]?.trim();
        if (cell) values[h] = cell.slice(0, 500);
      });
      await ctx.db.insert("growthImportRows", { importId, index: i, values, status: "valid", issues: [] });
    }
    return importId;
  },
});

export const get = staffQuery({
  capability: "growth.read",
  args: { importId: v.id("growthImports") },
  handler: async (ctx, args) => {
    const imp = await ctx.db.get(args.importId);
    if (!imp) return null;
    const rows = await ctx.db
      .query("growthImportRows")
      .withIndex("by_import", (q) => q.eq("importId", imp._id))
      .take(150);
    const matches = new Map<string, string>();
    for (const r of rows) {
      const id = r.matchProspectId ?? r.prospectId;
      if (id && !matches.has(id)) {
        const p = await ctx.db.get(id);
        if (p) matches.set(id, p.company ?? p.name ?? p.email ?? "Existing contact");
      }
    }
    return {
      id: imp._id,
      name: imp.name,
      state: imp.state,
      headers: imp.headers,
      mapping: imp.mapping,
      duplicatePolicy: imp.duplicatePolicy,
      counts: imp.counts,
      source: imp.source,
      fields: IMPORT_FIELDS.map((key) => ({ key, words: IMPORT_FIELD_WORDS[key] })),
      rows: rows.map((r) => ({ index: r.index, values: r.values, status: r.status, issues: r.issues, match: r.matchProspectId ? { id: r.matchProspectId, title: matches.get(r.matchProspectId) ?? "Existing contact" } : null, prospectId: r.prospectId ?? null })),
      shown: rows.length,
      createdAt: imp.createdAt,
      committedAt: imp.committedAt ?? null,
    };
  },
});

export const list = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("growthImports").withIndex("by_created").order("desc").take(30);
    return rows.map((r) => ({ id: r._id, name: r.name, state: r.state, counts: r.counts, createdAt: r.createdAt, committedAt: r.committedAt ?? null }));
  },
});

/** Confirms the mapping and validates every row. Nothing is created yet. */
export const review = staffMutation({
  capability: "growth.edit",
  args: { importId: v.id("growthImports"), mapping: v.record(v.string(), v.string()), duplicatePolicy: v.union(v.literal("skip"), v.literal("update_empty")) },
  handler: async (ctx, args) => {
    const imp = await ctx.db.get(args.importId);
    if (!imp || (imp.state !== "mapping" && imp.state !== "previewed")) throw userError("This import can no longer be changed.");
    const mapping: Record<string, string> = {};
    const used = new Set<string>();
    for (const [header, field] of Object.entries(args.mapping)) {
      if (!imp.headers.includes(header) || !field) continue;
      if (!(IMPORT_FIELDS as readonly string[]).includes(field)) throw userError(`“${field}” isn't a field.`);
      if (used.has(field)) throw userError(`Two columns are mapped to ${IMPORT_FIELD_WORDS[field as keyof typeof IMPORT_FIELD_WORDS]}.`);
      used.add(field);
      mapping[header] = field;
    }
    if (!used.has("email") && !used.has("phone")) throw userError("Map a column to Email or Phone.");
    if (!used.has("name") && !used.has("company")) throw userError("Map a column to Name or Company.");
    const counts = { rows: 0, valid: 0, invalid: 0, duplicates: 0, created: 0, updated: 0, skipped: 0 };
    const seen = new Map<string, number>();
    const rows = await ctx.db
      .query("growthImportRows")
      .withIndex("by_import", (q) => q.eq("importId", imp._id))
      .take(MAX_ROWS + 1);
    for (const r of rows) {
      counts.rows += 1;
      const mapped = mapRow(imp.headers, imp.headers.map((h) => r.values[h] ?? ""), mapping);
      const checked = validateRow(mapped);
      const issues = [...checked.issues];
      // The same person twice in one file.
      for (const key of [checked.email, checked.phone]) {
        if (!key) continue;
        const first = seen.get(key);
        if (first !== undefined && first !== r.index) issues.push(`Same ${key.includes("@") ? "email" : "phone"} as row ${first + 2}`);
        else seen.set(key, r.index);
      }
      if (issues.length) {
        counts.invalid += 1;
        await ctx.db.patch(r._id, { status: "invalid", issues, matchProspectId: undefined });
        continue;
      }
      const dupes = await duplicatesOf(ctx, checked.email, checked.phone);
      if (dupes.length) {
        counts.duplicates += 1;
        await ctx.db.patch(r._id, { status: "duplicate", issues: [dupes.length > 1 ? "Matches more than one existing contact" : "Matches an existing contact"], matchProspectId: dupes[0]._id });
        continue;
      }
      counts.valid += 1;
      await ctx.db.patch(r._id, { status: "valid", issues: [], matchProspectId: undefined });
    }
    await ctx.db.patch(imp._id, { mapping, duplicatePolicy: args.duplicatePolicy, counts, state: "previewed" });
    return counts;
  },
});

async function commitRow(ctx: MutationCtx, imp: Doc<"growthImports">, r: Doc<"growthImportRows">, staffId: Id<"staff">): Promise<"created" | "updated" | "skipped"> {
  const mapped = mapRow(imp.headers, imp.headers.map((h) => r.values[h] ?? ""), imp.mapping);
  const checked = validateRow(mapped);
  if (checked.issues.length) return "skipped";
  const list = (value: string | undefined) => (value ? value.split(/[;,|]/).map((s) => s.trim()).filter(Boolean).slice(0, 15) : undefined);
  const profile = {
    ...(mapped.currentSoftware ? { currentSoftware: mapped.currentSoftware.slice(0, 120) } : {}),
    ...(checked.teamSize !== null ? { teamSize: checked.teamSize } : {}),
    ...(list(mapped.services)?.length ? { services: list(mapped.services) } : {}),
    ...(mapped.bottleneck ? { bottleneck: mapped.bottleneck.slice(0, 300) } : {}),
  };
  const now = Date.now();
  const claim = async (prospectId: Id<"prospects">) => {
    // A consent column is a claim from the file, never evidence. It is recorded, and consent stays unknown.
    for (const [channel, claimed] of [["sms", checked.smsClaimed], ["email", checked.emailClaimed]] as const) {
      if (claimed) await ctx.db.insert("growthConsentEvents", { prospectId, channel, state: "unknown", source: "import_claim", note: `The import “${imp.name}” says yes. Not accepted as consent: record the evidence to grant it.`, staffId, at: now });
    }
  };
  // An opt-out in the file is kept, even for a contact the import otherwise leaves alone.
  const refuse = async (prospectId: Id<"prospects">) => {
    for (const [channel, refused] of [["sms", checked.smsRefused], ["email", checked.emailRefused]] as const) {
      const p = refused ? await ctx.db.get(prospectId) : null;
      if (!p || p.consent[channel] === "revoked" || (refused === "no" && p.consent[channel] === "granted")) continue;
      await setConsent(ctx, prospectId, channel, "revoked", { source: "import_claim", staffId, note: `The import “${imp.name}” says ${refused === "no" ? "no" : "they opted out"}.` });
    }
  };
  if (r.status === "duplicate" && r.matchProspectId) {
    const p = await ctx.db.get(r.matchProspectId);
    if (!p || p.mergedInto) return "skipped";
    if (imp.duplicatePolicy === "skip") {
      await refuse(p._id);
      return "skipped";
    }
    // Only empty fields are filled. Nothing already on record is overwritten.
    const fill: Partial<Doc<"prospects">> = {};
    if (!p.name && mapped.name) fill.name = mapped.name.slice(0, 120);
    if (!p.company && mapped.company) fill.company = mapped.company.slice(0, 120);
    if (!p.website && mapped.website) fill.website = mapped.website.slice(0, 200);
    if (!p.email && checked.email) fill.email = checked.email;
    if (!p.phone && checked.phone) {
      fill.phone = checked.phone;
      fill.phoneKey = checked.phone;
    }
    if (!p.timeZone && mapped.timeZone) fill.timeZone = mapped.timeZone;
    const tags = list(mapped.tags)?.map((t) => t.toLowerCase().replace(/\s+/g, "-").slice(0, 32));
    if (tags?.length) fill.tags = [...new Set([...(p.tags ?? []), ...tags])].slice(0, 15);
    if (Object.keys(profile).length) fill.profile = { ...profile, ...(p.profile ?? {}) };
    await ctx.db.patch(p._id, { ...fill, lastSource: imp.source, updatedAt: now });
    await activity(ctx, p._id, "import", `Updated from the import “${imp.name}” (empty fields only)`, { kind: "staff", staffId });
    await claim(p._id);
    await refuse(p._id);
    await ctx.db.patch(r._id, { status: "updated", prospectId: p._id });
    return "updated";
  }
  if (r.status !== "valid") return "skipped";
  // Checked again: a contact made since the review is a duplicate now.
  const since = await duplicatesOf(ctx, checked.email, checked.phone);
  if (since.length) {
    await refuse(since[0]._id);
    await ctx.db.patch(r._id, { status: "skipped", issues: ["Became a duplicate after review"] });
    return "skipped";
  }
  const { prospect } = await upsertProspect(ctx, { email: checked.email, phone: checked.phone ?? undefined, name: mapped.name, company: mapped.company, website: mapped.website, timeZone: mapped.timeZone }, { kind: "staff", staffId }, { journeys: false });
  const tags = list(mapped.tags)?.map((t) => t.toLowerCase().replace(/\s+/g, "-").slice(0, 32));
  await ctx.db.patch(prospect._id, { firstSource: imp.source, lastSource: imp.source, importId: imp._id, ownerStaffId: imp.createdBy, ...(tags?.length ? { tags: [...new Set(tags)].slice(0, 15) } : {}), ...(Object.keys(profile).length ? { profile } : {}), triage: triage(profile, null, now), updatedAt: now });
  if (mapped.notes) await ctx.db.insert("prospectNotes", { prospectId: prospect._id, staffId, body: `From the import: ${mapped.notes.slice(0, 1000)}`, at: now });
  if (mapped.role && mapped.name) await activity(ctx, prospect._id, "import", `Role on import: ${mapped.role.slice(0, 80)}`, { kind: "staff", staffId });
  await claim(prospect._id);
  await refuse(prospect._id);
  await ctx.db.patch(r._id, { status: "created", prospectId: prospect._id });
  return "created";
}

export const commit = staffMutation({
  capability: "growth.edit",
  args: { importId: v.id("growthImports") },
  handler: async (ctx, args) => {
    const imp = await ctx.db.get(args.importId);
    if (!imp || imp.state !== "previewed") throw userError("Review the import before adding the contacts.");
    await ctx.db.patch(imp._id, { state: "committed", committedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.growthImports.commitChunk, { importId: imp._id, from: 0, staffId: ctx.staff._id });
    await audit(ctx, ctx.staff._id, "import_committed", `${imp.name}: ${imp.counts.valid} new, ${imp.counts.duplicates} duplicates (${imp.duplicatePolicy})`);
    return null;
  },
});

export const commitChunk = internalMutation({
  args: { importId: v.id("growthImports"), from: v.number(), staffId: v.id("staff") },
  handler: async (ctx, args) => {
    const imp = await ctx.db.get(args.importId);
    if (!imp || imp.state !== "committed") return;
    const rows = await ctx.db
      .query("growthImportRows")
      .withIndex("by_import", (q) => q.eq("importId", imp._id).gte("index", args.from))
      .take(CHUNK);
    const counts = { ...imp.counts };
    for (const r of rows) {
      if (r.status === "invalid" || r.status === "created" || r.status === "updated" || r.status === "skipped") continue;
      const outcome = await commitRow(ctx, imp, r, args.staffId);
      counts[outcome] += 1;
      if (outcome === "skipped") await ctx.db.patch(r._id, { status: "skipped" });
    }
    await ctx.db.patch(imp._id, { counts });
    if (rows.length === CHUNK) await ctx.scheduler.runAfter(0, internal.growthImports.commitChunk, { importId: imp._id, from: rows[rows.length - 1].index + 1, staffId: args.staffId });
  },
});

export const discard = staffMutation({
  capability: "growth.edit",
  args: { importId: v.id("growthImports") },
  handler: async (ctx, args) => {
    const imp = await ctx.db.get(args.importId);
    if (!imp || imp.state === "committed") throw userError("A committed import can't be discarded.");
    await ctx.db.patch(imp._id, { state: "discarded" });
    return null;
  },
});
