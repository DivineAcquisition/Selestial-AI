/**
 * Writing one checked migration row into Selestial's own tables: customers, contacts, properties, service
 * plans and visits. Every check runs before the first write, so a row that fails leaves nothing half made.
 *
 * What a migration writes never starts work on its own:
 *  - a plan is set up and held, never started: it books nothing until the owner releases it;
 *  - a visit is held: Dispatch doesn't offer it, no confirmation is sent, nothing is invoiced;
 *  - an imported price on a plan is proposed as the property's own price, for the Owner to approve;
 *  - no permission to text or email anyone is created. A documented opt-out is kept as an opt-out.
 */
import { keepFindings } from "../imports/findings";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { MemberAccess } from "../builders";
import { createWorker } from "../cleaners/enroll";
import { cleanerCommitments } from "../cleaners/schedule";
import { refreshClient } from "../clients/directory";
import { addSuppression, customerNumberChanged } from "../compliance/permissions";
import { type Actor } from "../events";
import { quote } from "../services/engine";
import { visitScope } from "../services/operations";
import { instantOn } from "../clients/plans";
import { proposePropertyPrice } from "../services/propertyPrices";
import { publishedSpec } from "../services/store";
import type { Schedule } from "../services/spec";
import { optionalEmail, optionalText, text } from "../text";
import { cleanAddress } from "../../properties";
import { addressComplete, addressKey, customerNameOf, firstEmail, firstPhone, isOptOut, nameKey, type Category } from "./rules";
import { normalAddress, phoneKeyOf } from "../compliance/recipients";

export type WriteCtx = MutationCtx & MemberAccess;
export type Outcome = { outcome: "created" | "updated" | "linked" | "skipped" | "failed"; table?: string; id?: string; reason?: string };

class RowFailure extends Error {}
const DAY = 24 * 60 * 60_000;

const failRow = (reason: string): never => {
  throw new RowFailure(reason);
};

/** Values with the owner's edits over them. */
export const effective = (row: Doc<"migrationRows">): Record<string, string> => ({ ...row.values, ...row.edits });

/** The old system's name for links: what importing the same export again is matched by. */
export function linkSource(migration: { source: string | null }): string {
  return migration.source === "jobber" || migration.source === "housecall_pro" || migration.source === "instant_shine" ? migration.source : "csv";
}

/**
 * Visits and history: the id an export gives them is often the job's, shared by every visit of a recurring job
 * ("Job #"), so a visit is known by that id with its day and time (platform review P2-065: every visit after the first
 * was taken for one already imported and never made).
 */
const VISIT_KINDS: ReadonlySet<string> = new Set(["bookings", "history"]);

/** The key a record is found again by: the old system's id, or else what identifies it in the file. */
export function stableKey(row: Doc<"migrationRows">): string {
  const values = effective(row);
  const id = values.externalId?.trim();
  if (id && VISIT_KINDS.has(row.kind)) {
    const p = row.parsed ?? {};
    return `${id.slice(0, 80)}|${p.day ?? p.startsOn ?? ""}|${p.time ?? ""}`.slice(0, 120);
  }
  if (id) return id.slice(0, 120);
  if (row.kind === "customers") {
    const who = `name:${nameKey(customerNameOf(values))}|${(firstEmail(values.email) ?? "").toLowerCase()}|${(values.phone ?? "").replace(/\D/g, "")}`;
    // One business at several addresses shares its name, email and phone on purpose: each row is known by its address
    // too, first, so a long name can't cut it off. Without it every site after the first was taken for one already here.
    return (row.groupKey ? `site:${addressKey(values)}|${who}` : who).slice(0, 120);
  }
  if (row.kind === "properties") return `address:${addressKey(values)}`.slice(0, 120);
  if (row.kind === "cleaners") return `person:${nameKey(customerNameOf(values))}|${(firstEmail(values.email) ?? "").toLowerCase()}|${(values.phone ?? "").replace(/\D/g, "")}`.slice(0, 120);
  const p = row.parsed ?? {};
  return `${row.kind}:${row.parent?.customerId ?? row.parent?.rowId ?? ""}|${row.parent?.propertyId ?? row.parent?.propertyRowId ?? ""}|${p.serviceId ?? ""}|${p.day ?? p.startsOn ?? ""}|${p.time ?? ""}`.slice(0, 120);
}

function linksAt(ctx: WriteCtx, migration: Doc<"migrations">, row: Doc<"migrationRows">, key: string) {
  return ctx.db.query("migrationLinks").withIndex("by_company_source_kind_external", (q) => q.eq("companyId", ctx.companyId).eq("source", linkSource(migration)).eq("kind", row.kind).eq("externalId", key));
}

async function linked(ctx: WriteCtx, migration: Doc<"migrations">, row: Doc<"migrationRows">) {
  const exact = await linksAt(ctx, migration, row, stableKey(row)).first();
  if (exact) return exact;
  // A business's site imported before its key had an address is kept under the business alone: it is this site only if
  // it was at the same address. The others were left out then, and are brought in now.
  if (row.kind === "customers" && row.groupKey && !effective(row).externalId?.trim()) {
    const earlier = await linksAt(ctx, migration, row, stableKey({ ...row, groupKey: undefined })).first();
    const source = earlier && (await ctx.db.get(earlier.rowId));
    return source && addressKey(effective(source)) === addressKey(effective(row)) ? earlier : null;
  }
  // A visit imported before its key had a day and time is kept under the bare id: it is this visit only if it was
  // on the same day at the same time; another visit of the same job is a different visit.
  const id = effective(row).externalId?.trim();
  if (!id || !VISIT_KINDS.has(row.kind)) return null;
  const p = row.parsed ?? {};
  for (const earlier of await linksAt(ctx, migration, row, id.slice(0, 120)).take(100)) {
    const source = await ctx.db.get(earlier.rowId);
    // Its row is gone: nothing says it was another visit, so it is taken as this one, as before.
    if (!source) return earlier;
    const q = source.parsed ?? {};
    if ((q.day ?? q.startsOn ?? "") === (p.day ?? p.startsOn ?? "") && (q.time ?? "") === (p.time ?? "")) return earlier;
  }
  return null;
}

async function link(ctx: WriteCtx, migration: Doc<"migrations">, row: Doc<"migrationRows">, table: string, recordId: string) {
  if (await linksAt(ctx, migration, row, stableKey(row)).first()) return;
  await ctx.db.insert("migrationLinks", { companyId: ctx.companyId, source: linkSource(migration), kind: row.kind, externalId: stableKey(row), table, recordId, migrationId: migration._id, rowId: row._id, createdAt: Date.now() });
}

function kinds(category: Category | undefined): { customer: Doc<"customers">["kind"]; property: Doc<"properties">["kind"] } {
  switch (category) {
    case "commercial":
      return { customer: "commercial", property: "commercial" };
    case "office":
      return { customer: "commercial", property: "office" };
    case "short_term_rental":
      return { customer: "short_term_rental", property: "short_term_rental" };
    case "property_manager":
      return { customer: "property_manager", property: "property_manager" };
    default:
      return { customer: "home", property: "home" };
  }
}

function addressOf(values: Record<string, string>) {
  return cleanAddress({ line1: values.line1.trim(), ...(values.line2?.trim() ? { line2: values.line2.trim() } : {}), city: values.city.trim(), region: values.region.trim(), postalCode: values.postalCode.trim() });
}

async function ownCustomer(ctx: WriteCtx, id: string | undefined): Promise<Doc<"customers"> | null> {
  if (!id) return null;
  const customer = await ctx.db.get(id as Id<"customers">).catch(() => null);
  return customer && customer.companyId === ctx.companyId ? (customer as Doc<"customers">) : null;
}
async function ownProperty(ctx: WriteCtx, id: string | undefined): Promise<Doc<"properties"> | null> {
  if (!id) return null;
  const property = await ctx.db.get(id as Id<"properties">).catch(() => null);
  return property && property.companyId === ctx.companyId ? (property as Doc<"properties">) : null;
}

/** Joined by the check to the record it repeats, with no choice of the owner's to the contrary. */
const grouped = (row: Doc<"migrationRows">) => !row.decision && row.state === "duplicate" && row.auto?.choice === "group";

/** The choice that applies to a row: the owner's, what the check settled, or the default for a row that needs none. Null: it waits for the owner. */
export function choiceFor(row: Doc<"migrationRows">): string | null {
  if (row.decision) return row.decision.choice === "review" ? null : row.decision.choice;
  if (row.state === "ready") return "create";
  // A certain duplicate: written onto the record it repeats (writeCustomer and writeProperty find it), kept, or left out.
  if (row.state === "duplicate" && row.auto) return row.auto.choice === "group" ? "create" : row.auto.choice;
  // Imported before: kept as it is unless the owner chooses to update fields.
  if (row.state === "update") return "keep_existing";
  if (row.state === "skip") return "skip";
  return null;
}

/** The existing record a "keep" or "update" applies to: the owner's pick, or the only match. */
function target(row: Doc<"migrationRows">, table: string): string | undefined {
  if (row.decision?.targetId) return row.decision.targetId;
  if (!row.decision && row.auto?.targetId) return row.auto.targetId;
  const matches = row.matches.filter((m) => m.table === table);
  return matches.length === 1 ? matches[0].id : undefined;
}

async function customerOfParent(ctx: WriteCtx, row: Doc<"migrationRows">): Promise<Doc<"customers">> {
  if (row.parent?.customerId) return (await ownCustomer(ctx, row.parent.customerId)) ?? failRow("Its client is no longer in Selestial.");
  if (row.parent?.rowId) {
    const parent = await ctx.db.get(row.parent.rowId);
    if (!parent || parent.migrationId !== row.migrationId) failRow("Its client row is gone.");
    const result = parent!.result;
    if (!result || result.outcome === "failed" || result.outcome === "skipped") failRow(`Its client, ${customerNameOf(effective(parent!))}, wasn't imported${result?.reason ? `: ${result.reason}` : ""}.`);
    // A row that became another address of an account stands for that account.
    const id = result!.table === "customers" ? result!.id : result!.table === "properties" ? (await ownProperty(ctx, result!.id))?.customerId : undefined;
    return (await ownCustomer(ctx, id)) ?? failRow("Its client wasn't imported.");
  }
  return failRow("It isn't linked to a client yet.");
}

async function propertyOfParent(ctx: WriteCtx, row: Doc<"migrationRows">, customer: Doc<"customers">): Promise<Doc<"properties">> {
  if (row.parent?.propertyId) {
    const property = await ownProperty(ctx, row.parent.propertyId);
    if (!property || property.customerId !== customer._id) failRow("Its property is no longer this client's.");
    return property!;
  }
  if (row.parent?.propertyRowId) {
    const parent = await ctx.db.get(row.parent.propertyRowId);
    const result = parent?.result;
    if (!result || result.table !== "properties" || !result.id) failRow(`Its property wasn't imported${result?.reason ? `: ${result.reason}` : ""}.`);
    return (await ownProperty(ctx, result!.id)) ?? failRow("Its property wasn't imported.");
  }
  // The customer's own property, chosen by address, or the only one.
  const list = (await ctx.db.query("properties").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id)).take(100)).filter((p) => p.status === "active");
  const key = addressKey(effective(row));
  const same = key ? list.filter((p) => addressKey({ line1: p.address.line1, line2: p.address.line2 ?? "", postalCode: p.address.postalCode }) === key) : list;
  if (same.length === 1) return same[0];
  return failRow(same.length ? `${customer.name} has several properties. Say which one.` : `${customer.name} has no matching property.`);
}

/**
 * Documented opt-outs, kept with their scope: all messages, texts only, email only, or marketing only.
 * Nothing here ever grants permission.
 */
async function keepOptOuts(ctx: WriteCtx, values: Record<string, string>, migration: Doc<"migrations">, actor: Actor, email?: string, phone?: string) {
  const where = migration.source === "spreadsheet" || !migration.source ? "imported file" : `${migration.source.replace("_", " ")} export`;
  const stop = async (channel: "email" | "sms", scope: "all" | "marketing", word: string) => {
    // The address a message would go to, read the same way as when one is sent. Read another way, a number written with an
    // extension lost its opt-out while Selestial could still text it.
    const address = normalAddress(channel, channel === "email" ? email : phone);
    if (!address) return;
    await addSuppression(ctx, { companyId: ctx.companyId, channel, address, scope, reason: "manual", note: `Opted out in the ${where} ("${word.slice(0, 40)}").`, at: Date.now(), actor });
  };
  if (isOptOut(values.doNotContact)) {
    await stop("email", "all", values.doNotContact);
    await stop("sms", "all", values.doNotContact);
  }
  if (isOptOut(values.smsOptOut)) await stop("sms", "all", values.smsOptOut);
  if (isOptOut(values.emailOptOut)) await stop("email", "all", values.emailOptOut);
  if (isOptOut(values.marketingOptOut)) {
    await stop("email", "marketing", values.marketingOptOut);
    await stop("sms", "marketing", values.marketingOptOut);
  }
}

/**
 * The row's documented opt-outs, on the addresses the file gives, whatever became of the row: a client kept,
 * updated or linked from an earlier import keeps them too (platform review P4-037: only a new client did, so a
 * newer export's opt-out never took effect).
 */
async function keepRowOptOuts(ctx: WriteCtx, values: Record<string, string>, migration: Doc<"migrations">, actor: Actor) {
  const email = optionalEmail(firstEmail(values.email));
  const phone = optionalText(firstPhone(values.phone), "Phone", 40);
  await keepOptOuts(ctx, values, migration, actor, email, phone);
}

const FROM: Record<string, string> = { jobber: "Jobber", housecall_pro: "Housecall Pro", instant_shine: "Your old system", csv: "Your imported file" };

/** What a row's notes seem to say about the client, kept as suggestions for a person. The notes stay on the record as they came. */
async function readNotes(ctx: WriteCtx, migration: Doc<"migrations">, customerId: Id<"customers">, note: string | undefined, writtenAt?: number) {
  await keepFindings(ctx, { companyId: ctx.companyId, customerId, note, source: "migration", from: FROM[linkSource(migration)] ?? "Your old system", migrationId: migration._id, now: Date.now(), ...(writtenAt !== undefined ? { writtenAt } : {}) });
}

// ── Customers ────────────────────────────────────────────────────────────────────────────────────────

async function writeCustomer(ctx: WriteCtx, migration: Doc<"migrations">, row: Doc<"migrationRows">, choice: string, actor: Actor): Promise<Outcome> {
  const values = effective(row);
  const category = row.category?.value;
  // Another site of a commercial account, or the same customer given twice: at most another property of that customer.
  if (row.parent?.rowId && choice === "create") {
    const account = await customerOfParent(ctx, row);
    if (!addressComplete(values) && !grouped(row)) failRow("The address is incomplete, so it can't be added as a property.");
    // This row can be the only one that says they opted out. An address that can't be read has nothing to keep.
    await keepOptOuts(ctx, values, migration, actor, firstEmail(values.email), firstPhone(values.phone));
    if (!addressComplete(values)) return { outcome: "linked", table: "customers", id: account._id, reason: `The same client as another row of your file: ${account.name}.` };
    const address = addressOf(values);
    const known = (await ctx.db.query("properties").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", account._id)).take(100)).find((p) => addressKey({ line1: p.address.line1, line2: p.address.line2 ?? "", postalCode: p.address.postalCode }) === addressKey(values));
    if (known) return { outcome: "linked", table: "properties", id: known._id, reason: `Already an address of ${account.name}` };
    const id = await ctx.db.insert("properties", { companyId: ctx.companyId, customerId: account._id, address, kind: kinds(category).property, ...(values.notes ? { crewNotes: values.notes.slice(0, 2000) } : {}), status: "active", revision: 1, createdAt: Date.now(), updatedAt: Date.now() });
    await readNotes(ctx, migration, account._id, values.notes);
    await refreshClient(ctx, account._id);
    return { outcome: "created", table: "properties", id, reason: `Added to ${account.name}` };
  }
  if (choice === "keep_existing") {
    const existing = await ownCustomer(ctx, target(row, "customers"));
    if (!existing) failRow("Choose which existing client this is.");
    await keepRowOptOuts(ctx, values, migration, actor);
    return { outcome: "linked", table: "customers", id: existing!._id, reason: "Kept the existing client as it is." };
  }
  if (choice === "update_fields") {
    const existing = (await ownCustomer(ctx, target(row, "customers"))) ?? failRow("Choose which existing client to update.");
    const fields = row.decision?.fields ?? [];
    if (!fields.length) failRow("Choose which fields to update.");
    // Every check runs before the first write, so a row that fails leaves the client as it was and a retry adds
    // nothing twice (platform review P4-083: the notes were saved, then the phone failed its check).
    const email = optionalEmail(firstEmail(values.email));
    const phone = optionalText(firstPhone(values.phone), "Phone", 40);
    const address = fields.includes("address") && addressComplete(values) ? addressOf(values) : null;
    const patch: Partial<Doc<"customers">> = {};
    if (fields.includes("email")) patch.email = email;
    if (fields.includes("phone")) {
      patch.phone = phone;
      patch.phoneKey = phoneKeyOf(phone);
    }
    if (fields.includes("notes") && values.notes) patch.preferences = [existing.preferences, values.notes].filter(Boolean).join("\n").slice(0, 2000);
    if (fields.includes("category") && category) patch.kind = kinds(category).customer;
    const now = Date.now();
    await ctx.db.patch(existing._id, { ...patch, revision: (existing.revision ?? 0) + 1, updatedAt: now });
    if (fields.includes("phone")) await customerNumberChanged(ctx, { companyId: ctx.companyId, customerId: existing._id, before: existing.phone, after: phone, actor });
    if (address) {
      const list = await ctx.db.query("properties").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", existing._id)).take(100);
      if (!list.some((p) => addressKey({ line1: p.address.line1, line2: p.address.line2 ?? "", postalCode: p.address.postalCode }) === addressKey(values))) {
        await ctx.db.insert("properties", { companyId: ctx.companyId, customerId: existing._id, address, kind: kinds(category).property, status: "active", revision: 1, createdAt: now, updatedAt: now });
      }
    }
    await keepOptOuts(ctx, values, migration, actor, email, phone);
    if (fields.includes("notes")) await readNotes(ctx, migration, existing._id, values.notes);
    await refreshClient(ctx, existing._id);
    return { outcome: "updated", table: "customers", id: existing._id, reason: `Updated ${fields.join(", ")}.` };
  }
  // create, or separate: a new customer.
  const name = text(customerNameOf(values), "Name", 160);
  const email = optionalEmail(firstEmail(values.email));
  const phone = optionalText(firstPhone(values.phone), "Phone", 40);
  const address = addressComplete(values) ? addressOf(values) : null;
  const now = Date.now();
  const kind = kinds(category);
  const business = category === "commercial" || category === "office" || category === "property_manager" || Boolean(values.company && !values.firstName && !values.lastName);
  const customerId = await ctx.db.insert("customers", {
    companyId: ctx.companyId,
    name,
    kind: kind.customer,
    type: business ? "business" : "person",
    email,
    phone,
    phoneKey: phoneKeyOf(phone),
    ...(values.notes ? { preferences: values.notes.slice(0, 2000) } : {}),
    status: "active",
    relationship: "active",
    relationshipAt: now,
    // No communication permission is set: an import is never consent to text or email.
    source: `import:${linkSource(migration)}`,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  });
  if (email || phone) await ctx.db.insert("clientContacts", { companyId: ctx.companyId, customerId, name: values.company && (values.firstName || values.lastName) ? [values.firstName, values.lastName].filter(Boolean).join(" ") : name, email, phone, roles: ["primary", "billing"], propertyIds: [], status: "active", createdAt: now, updatedAt: now });
  if (address) await ctx.db.insert("properties", { companyId: ctx.companyId, customerId, address, kind: kind.property, status: "active", revision: 1, createdAt: now, updatedAt: now });
  await keepOptOuts(ctx, values, migration, actor, email, phone);
  if (values.consentNote) {
    // Kept for the Owner only. Selestial can't see the old system's evidence, so it isn't used as permission.
    await ctx.db.patch(customerId, { privateNotes: `From your old system: consent recorded as "${values.consentNote.slice(0, 200)}". The original evidence wasn't transferred, so Selestial doesn't treat it as permission to message.` });
  }
  // The older client import finds these too, so the two never make a second copy.
  if (values.externalId?.trim()) await ctx.db.insert("importedRecords", { companyId: ctx.companyId, source: linkSource(migration), externalId: values.externalId.trim().slice(0, 120), customerId, createdAt: now });
  await readNotes(ctx, migration, customerId, values.notes);
  await refreshClient(ctx, customerId);
  return { outcome: "created", table: "customers", id: customerId };
}

// ── Properties ───────────────────────────────────────────────────────────────────────────────────────

async function addSiteContact(ctx: WriteCtx, customerId: Id<"customers">, propertyId: Id<"properties">, contact: { name: string; email?: string; phone?: string }) {
  const now = Date.now();
  const contactId = await ctx.db.insert("clientContacts", { companyId: ctx.companyId, customerId, ...contact, roles: ["site"], propertyIds: [propertyId], status: "active", createdAt: now, updatedAt: now });
  await ctx.db.patch(propertyId, { siteContactId: contactId });
}

/** Whether this migration created the property, with its customer or from an earlier row, and nobody has edited it since. */
async function madeHere(ctx: WriteCtx, row: Doc<"migrationRows">, property: Doc<"properties">): Promise<boolean> {
  if ((property.revision ?? 1) > 1) return false;
  const customerRow = row.parent?.rowId ? await ctx.db.get(row.parent.rowId) : null;
  if (customerRow?.result?.outcome === "created") return true;
  for (const match of row.matches) {
    const id = match.table === "row" ? ctx.db.normalizeId("migrationRows", match.id) : null;
    const earlier = id ? await ctx.db.get(id) : null;
    if (earlier?.migrationId === row.migrationId && earlier.result?.outcome === "created" && earlier.result.id === property._id) return true;
  }
  return false;
}

async function writeProperty(ctx: WriteCtx, migration: Doc<"migrations">, row: Doc<"migrationRows">, choice: string): Promise<Outcome> {
  const values = effective(row);
  if (choice === "keep_existing") {
    const existing = await ownProperty(ctx, target(row, "properties"));
    if (!existing) failRow("Choose which existing property this is.");
    return { outcome: "linked", table: "properties", id: existing!._id, reason: "Kept the existing property." };
  }
  if (choice === "update_fields") failRow("Properties can be kept or added, not updated, in this import.");
  const customer = await customerOfParent(ctx, row);
  if (!addressComplete(values)) failRow("The address is incomplete.");
  const address = addressOf(values);
  const parentRow = row.parent?.rowId ? await ctx.db.get(row.parent.rowId) : null;
  const kindWords = `${values.kind ?? ""}`.toLowerCase();
  const kind: Doc<"properties">["kind"] = /office/.test(kindWords) ? "office" : /airbnb|vacation|short|rental|str/.test(kindWords) ? "short_term_rental" : /commercial|retail|business/.test(kindWords) ? "commercial" : /home|house|apartment|condo|residential/.test(kindWords) ? "home" : kinds(parentRow?.category?.value).property;
  const details: NonNullable<Doc<"properties">["details"]> = {};
  const p = row.parsed ?? {};
  if (typeof p.bedrooms === "number") details.bedrooms = p.bedrooms;
  if (typeof p.bathrooms === "number") details.bathrooms = p.bathrooms;
  if (typeof p.squareFeet === "number") details.squareFeet = p.squareFeet;
  // The site contact is checked before anything is written: a row that fails leaves nothing half made (platform review
  // P4-024: a mistyped email failed the row after its property was created, untracked by the migration).
  const contact = values.siteContactName ? { name: values.siteContactName.slice(0, 160), email: optionalEmail(firstEmail(values.siteContactEmail)), phone: optionalText(firstPhone(values.siteContactPhone), "Phone", 40) } : null;
  const now = Date.now();
  const given = {
    ...(values.label ? { label: values.label.slice(0, 120) } : {}),
    ...(values.accessNotes ? { accessInstructions: values.accessNotes.slice(0, 2000) } : {}),
    ...(values.crewNotes ? { crewNotes: values.crewNotes.slice(0, 2000) } : {}),
    ...(Object.keys(details).length ? { details } : {}),
  };
  // The same customer's address again, often from the customer file, which has no door codes or rooms. Only what is still
  // empty is added, and only to a property this import made: one already in Selestial stays as it is.
  if (grouped(row)) {
    const known = (await ctx.db.query("properties").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id)).take(100)).find((p) => p.status === "active" && addressKey({ line1: p.address.line1, line2: p.address.line2 ?? "", postalCode: p.address.postalCode }) === addressKey(values));
    if (known) {
      if (!(await madeHere(ctx, row, known))) return { outcome: "linked", table: "properties", id: known._id, reason: "Kept the existing property." };
      await ctx.db.patch(known._id, {
        ...(known.label ? {} : given.label ? { label: given.label } : {}),
        ...(known.accessInstructions ? {} : given.accessInstructions ? { accessInstructions: given.accessInstructions } : {}),
        ...(known.crewNotes ? {} : given.crewNotes ? { crewNotes: given.crewNotes } : {}),
        ...(given.details ? { details: { ...given.details, ...known.details } } : {}),
      });
      if (contact && !known.siteContactId) await addSiteContact(ctx, customer._id, known._id, contact);
      await readNotes(ctx, migration, customer._id, values.crewNotes);
      await refreshClient(ctx, customer._id);
      return { outcome: "linked", table: "properties", id: known._id, reason: `The same address as another row of your files, added once to ${customer.name}.` };
    }
  }
  await readNotes(ctx, migration, customer._id, values.crewNotes);
  const id = await ctx.db.insert("properties", {
    companyId: ctx.companyId,
    customerId: customer._id,
    address,
    kind,
    ...given,
    status: "active",
    revision: 1,
    createdAt: now,
    updatedAt: now,
  });
  if (contact) await addSiteContact(ctx, customer._id, id, contact);
  await refreshClient(ctx, customer._id);
  return { outcome: "created", table: "properties", id };
}

// ── Recurring services ───────────────────────────────────────────────────────────────────────────────

async function liveService(ctx: WriteCtx, id: unknown) {
  const service = typeof id === "string" ? await ctx.db.get(id as Id<"services">).catch(() => null) : null;
  if (!service || (service as Doc<"services">).companyId !== ctx.companyId || (service as Doc<"services">).status !== "active") failRow("Its Selestial service isn't live. Choose a live service.");
  const live = await publishedSpec(ctx, service as Doc<"services">);
  if (!live) failRow("Its Selestial service has no published version.");
  return { service: service as Doc<"services">, live: live! };
}

function serviceMinutes(spec: Doc<"serviceVersions">["spec"], schedule?: Schedule): number | null {
  const result = quote(spec, schedule ? { schedule } : {});
  return result.outcome === "incomplete" ? null : Math.max(15, result.time.elapsedMinutes);
}

async function writePlan(ctx: WriteCtx, migration: Doc<"migrations">, row: Doc<"migrationRows">, choice: string, actor: Actor): Promise<Outcome & { proposal?: string }> {
  if (choice !== "create" && choice !== "separate") failRow("A recurring service can be added or skipped.");
  const p = row.parsed ?? {};
  const customer = await customerOfParent(ctx, row);
  const property = await propertyOfParent(ctx, row, customer);
  const { service, live } = await liveService(ctx, p.serviceId);
  const schedule = p.schedule as Schedule | undefined;
  const startsOn = typeof p.startsOn === "string" ? p.startsOn : null;
  const time = typeof p.time === "string" ? p.time : null;
  if (!schedule || !startsOn || !time) failRow("It needs a schedule, a next visit and a time.");
  const minutes = typeof p.minutes === "number" ? p.minutes : serviceMinutes(live.spec, schedule);
  const values = effective(row);
  const now = Date.now();
  const planId = await ctx.db.insert("servicePlans", {
    companyId: ctx.companyId,
    customerId: customer._id,
    propertyId: property._id,
    serviceId: service._id,
    kind: "recurring",
    // Set up, never started: it books nothing until the owner releases the migration.
    state: "setup",
    cadence: schedule!,
    startsOn: startsOn!,
    startTime: time!,
    durationMinutes: minutes ?? 120,
    arrivalWindowMinutes: live.spec.team.arrivalWindowMinutes ?? 0,
    crewSize: live.spec.team.crewSize,
    quoteInput: JSON.stringify({ schedule }),
    // The price is the property's own price once approved; a typed plan price would bill before approval.
    priceCents: null,
    firstVisit: null,
    scopeNote: (values.notes ?? "").slice(0, 1000),
    preferredCleanerIds: await preferredOf(ctx, row),
    ...(typeof p.endsOn === "string" ? { endsOn: p.endsOn } : {}),
    ...(p.paused ? { pausedFrom: startsOn! } : {}),
    skipped: [],
    migration: { migrationId: migration._id, held: true },
    revision: 1,
    createdBy: actor,
    createdAt: now,
    updatedAt: now,
  });
  let proposal: string | undefined;
  if (typeof p.cents === "number" && p.cents >= 100) {
    try {
      const made = await proposePropertyPrice(ctx, { serviceId: service._id, propertyId: property._id, baseCents: p.cents, laborMinutes: null, until: null, reason: `Imported from your ${migration.source === "spreadsheet" || !migration.source ? "spreadsheet" : migration.source.replace("_", " ")}: the price this property paid per visit (${values.price}).`, actor, via: "workspace" });
      proposal = made.changeId;
    } catch (error) {
      // The plan is still set up; the price waits for a person.
      proposal = undefined;
      void error;
    }
  }
  await refreshClient(ctx, customer._id);
  return { outcome: "created", table: "servicePlans", id: planId, reason: [`Set up, waiting for release${minutes === null ? ". Length set to 2 hours: change it on the plan" : ""}.`, proposal ? "Its price is waiting for your approval in Services." : typeof p.cents === "number" ? "Its price couldn't be proposed; set it in Services." : ""].filter(Boolean).join(" "), proposal };
}

/** The preferred cleaner the check matched: someone already on the team, or a team row this import created. */
async function preferredOf(ctx: WriteCtx, row: Doc<"migrationRows">): Promise<Id<"cleaners">[]> {
  const p = row.parsed ?? {};
  if (typeof p.cleanerId === "string") {
    const id = ctx.db.normalizeId("cleaners", p.cleanerId);
    const cleaner = id ? await ctx.db.get(id) : null;
    if (cleaner && cleaner.companyId === ctx.companyId && cleaner.status !== "ended") return [cleaner._id];
  }
  if (typeof p.cleanerRowId === "string") {
    const rowId = ctx.db.normalizeId("migrationRows", p.cleanerRowId);
    const teamRow = rowId ? await ctx.db.get(rowId) : null;
    const id = teamRow?.result?.table === "cleaners" && teamRow.result.id ? ctx.db.normalizeId("cleaners", teamRow.result.id) : null;
    if (id) return [id];
  }
  return [];
}

// ── Upcoming visits ──────────────────────────────────────────────────────────────────────────────────

async function writeVisit(ctx: WriteCtx, migration: Doc<"migrations">, row: Doc<"migrationRows">, choice: string): Promise<Outcome> {
  if (choice !== "create" && choice !== "separate") failRow("A booking can be added or skipped.");
  const p = row.parsed ?? {};
  const customer = await customerOfParent(ctx, row);
  const property = await propertyOfParent(ctx, row, customer);
  const { service, live } = await liveService(ctx, p.serviceId);
  const day = typeof p.day === "string" ? p.day : failRow("It has no date.");
  const time = typeof p.time === "string" ? p.time : failRow("It has no start time.");
  const minutes = typeof p.minutes === "number" ? p.minutes : (serviceMinutes(live.spec) ?? failRow("Add a length: the service doesn't give one."));
  const startsAt = instantOn(day, time, migration.timezone);
  const endsAt = startsAt + minutes * 60_000;
  // A visit of an imported plan joins that plan's series, so the plan never books the same day again.
  let plan: { planId: Id<"servicePlans">; planDate: string } | null = null;
  if (row.parent?.planRowId && row.parent.planDate) {
    const planRow = await ctx.db.get(row.parent.planRowId);
    if (planRow?.result?.table === "servicePlans" && planRow.result.id) plan = { planId: planRow.result.id as Id<"servicePlans">, planDate: row.parent.planDate };
  }
  const already = await ctx.db.query("jobs").withIndex("by_company_property_start", (q) => q.eq("companyId", ctx.companyId).eq("propertyId", property._id).gte("startsAt", startsAt - 60_000).lte("startsAt", startsAt + 60_000)).first();
  if (already && already.status !== "cancelled") return { outcome: "linked", table: "jobs", id: already._id, reason: "A visit at this property and time was already on the schedule." };
  const values = effective(row);
  const cents = typeof p.cents === "number" ? p.cents : undefined;
  // Every check on an accepted crew runs before anything is written, so a refused visit leaves nothing behind.
  const crew = await crewOf(ctx, migration, values.crew, startsAt, endsAt);
  const id = await ctx.db.insert("jobs", {
    companyId: ctx.companyId,
    customerId: customer._id,
    propertyId: property._id,
    serviceType: live.spec.name.slice(0, 80),
    scope: visitScope(live.spec).slice(0, 2000),
    requiredSkills: live.spec.team.skills,
    serviceSnapshot: { serviceId: service.key, name: live.spec.name, scope: visitScope(live.spec), durationMinutes: minutes, defaultCrew: live.spec.team.crewSize, skills: live.spec.team.skills, capturedAt: Date.now(), versionId: live._id, version: live.version, priceSource: cents !== undefined ? "manual" : "none" },
    ...(cents !== undefined ? { priceCents: cents } : {}),
    startsAt,
    endsAt,
    status: "scheduled",
    ...(Math.max(live.spec.team.crewSize, crew.length) > 1 ? { requiredCrew: Math.max(live.spec.team.crewSize, crew.length) } : {}),
    ...(values.notes ? { instructions: values.notes.slice(0, 4000) } : {}),
    ...(plan ? plan : {}),
    ...(await preferredOf(ctx, row).then((ids) => (ids.length ? { preferredCleanerIds: ids } : {}))),
    // Held: Dispatch doesn't offer it and nothing is sent about it until the owner releases the migration.
    migration: { migrationId: migration._id, held: true },
    createdAt: Date.now(),
  });
  // The crew the old system already confirmed: accepted, with its pay as recorded there. No offer, message or link.
  for (const member of crew) {
    await ctx.db.insert("assignments", {
      companyId: ctx.companyId,
      jobId: id,
      cleanerId: member.cleanerId,
      status: "accepted",
      scope: visitScope(live.spec).slice(0, 2000),
      payCents: member.payCents,
      offeredAt: member.acceptedAt,
      respondBy: member.acceptedAt,
      respondedAt: member.acceptedAt,
      jobStartsAt: startsAt,
      imported: { source: linkSource(migration), ref: member.ref, payLocked: member.payLocked, acceptedAt: member.acceptedAt },
    });
  }
  await refreshClient(ctx, customer._id);
  const crewWords = crew.length ? ` With ${crew.length} accepted cleaner${crew.length === 1 ? "" : "s"} from the old system.` : "";
  return { outcome: "created", table: "jobs", id, reason: plan ? `Part of its recurring service.${crewWords}` : crewWords.trim() || undefined };
}

/**
 * An accepted crew sent by a source adapter as `cleaner ref|pay cents|locked or provisional|accepted at`, one
 * per cleaner, separated by `;`. Each cleaner must already be imported by this migration's source, and must not
 * already be accepted on another visit at the same time. Only adapter sources send it; a CSV column can't.
 */
async function crewOf(ctx: WriteCtx, migration: Doc<"migrations">, raw: string | undefined, startsAt: number, endsAt: number) {
  if (!raw?.trim() || migration.source !== "instant_shine") return [];
  const out: { cleanerId: Id<"cleaners">; payCents: number; payLocked: boolean; acceptedAt: number; ref: string }[] = [];
  for (const entry of raw.split(";").map((s) => s.trim()).filter(Boolean)) {
    const [ref, pay, lock, at] = entry.split("|");
    const link = await ctx.db
      .query("migrationLinks")
      .withIndex("by_company_source_kind_external", (q) => q.eq("companyId", ctx.companyId).eq("source", linkSource(migration)).eq("kind", "cleaners").eq("externalId", (ref ?? "").slice(0, 120)))
      .first();
    if (!link) failRow("One of its accepted cleaners wasn't imported. Import that cleaner, or skip this visit.");
    const cleanerId = link!.recordId as Id<"cleaners">;
    const payCents = Number(pay);
    if (!Number.isSafeInteger(payCents) || payCents < 0) failRow("An accepted cleaner's pay isn't a whole number of cents.");
    const acceptedAt = Date.parse(at ?? "");
    if (!Number.isFinite(acceptedAt)) failRow("An accepted cleaner has no acceptance time, so the acceptance can't be shown as it happened.");
    if (out.some((m) => m.cleanerId === cleanerId)) failRow("The same cleaner is on its crew twice.");
    // Their visits around this one, read by start time: the oldest 500 accepted places were read before, so a cleaner with
    // a long history was booked twice at the same time (platform review P3-061). A visit starting up to a day earlier
    // can still overlap.
    const theirs = await cleanerCommitments(ctx, ctx.company, cleanerId, startsAt - DAY, endsAt, false);
    if (theirs.some((c) => c.status === "accepted" && c.startsAt < endsAt && startsAt < c.endsAt)) failRow("One of its accepted cleaners is already on another visit at that time. Check the schedule in the old system.");
    out.push({ cleanerId, payCents, payLocked: lock === "locked", acceptedAt, ref: (ref ?? "").slice(0, 120) });
  }
  return out;
}

// ── Cleaners ─────────────────────────────────────────────────────────────────────────────────────────

async function writeCleaner(ctx: WriteCtx, migration: Doc<"migrations">, row: Doc<"migrationRows">, choice: string, actor: Actor): Promise<Outcome> {
  if (choice === "keep_existing") {
    const id = target(row, "cleaners");
    const cleaner = id ? await ctx.db.get(id as Id<"cleaners">).catch(() => null) : null;
    if (!cleaner || (cleaner as Doc<"cleaners">).companyId !== ctx.companyId) failRow("Choose which person on your team this is.");
    return { outcome: "linked", table: "cleaners", id: id!, reason: "Kept the person already on your team as they are." };
  }
  if (choice === "update_fields") failRow("Team members can be kept or added, not updated, in this import.");
  const values = effective(row);
  const p = row.parsed ?? {};
  const engagement = p.engagement === "employee" || p.engagement === "contractor" ? p.engagement : p.engagement === "subcontractor" ? "contractor" : failRow("Say whether this person is an employee or a contractor.");
  const windows = typeof p.availability === "string" ? (JSON.parse(p.availability) as { weekday: number; startMinute: number; endMinute: number }[]) : [];
  const split = (value: unknown) => (typeof value === "string" && value ? value.split("|") : []);
  const cleanerId = await createWorker(ctx, ctx.company, { name: customerNameOf(values), engagement, email: firstEmail(values.email), phone: firstPhone(values.phone), skills: split(p.skills).slice(0, 20), serviceAreas: split(p.areas).slice(0, 100) }, actor, { template: true, source: "imported" });
  // Held: no onboarding follow-up or offer reaches them until the Owner releases the team.
  await ctx.db.patch(cleanerId, { migration: { migrationId: migration._id, held: true } });
  for (const w of windows.slice(0, 28)) await ctx.db.insert("availabilityWindows", { companyId: ctx.companyId, cleanerId, weekday: w.weekday, startMinute: w.startMinute, endMinute: w.endMinute });
  return { outcome: "created", table: "cleaners", id: cleanerId, reason: `Added as onboarding${windows.length ? `, with ${windows.length} weekly availability ${windows.length === 1 ? "window" : "windows"}` : ""}. Nothing was sent to them.${p.engagement === "subcontractor" ? " Added as a contractor because no subcontractor company was named; change it on their profile." : ""}` };
}

// ── Service history and opening balances ─────────────────────────────────────────────────────────────

async function writeHistory(ctx: WriteCtx, migration: Doc<"migrations">, row: Doc<"migrationRows">, choice: string): Promise<Outcome> {
  if (choice !== "create" && choice !== "separate") failRow("A past visit can be added or skipped.");
  const values = effective(row);
  const p = row.parsed ?? {};
  const customer = await customerOfParent(ctx, row);
  const day = typeof p.day === "string" ? p.day : failRow("It has no date.");
  let propertyId: Id<"properties"> | undefined;
  if (row.parent?.propertyId || row.parent?.propertyRowId) propertyId = (await propertyOfParent(ctx, row, customer).catch(() => null))?._id;
  const id = await ctx.db.insert("importedHistory", {
    companyId: ctx.companyId,
    customerId: customer._id,
    ...(propertyId ? { propertyId } : {}),
    day,
    ...(values.service ? { service: values.service.slice(0, 120) } : {}),
    ...(typeof p.cents === "number" ? { priceCents: p.cents } : {}),
    ...(values.cleaner ? { cleaner: values.cleaner.slice(0, 120) } : {}),
    ...(values.status ? { outcome: values.status.slice(0, 80) } : {}),
    ...(values.notes ? { notes: values.notes.slice(0, 1000) } : {}),
    source: linkSource(migration),
    ...(values.externalId ? { externalId: values.externalId.slice(0, 120) } : {}),
    migrationId: migration._id,
    rowId: row._id,
    createdAt: Date.now(),
  });
  await readNotes(ctx, migration, customer._id, values.notes, Date.parse(`${day}T12:00:00Z`));
  return { outcome: "created", table: "importedHistory", id, reason: "Kept as read-only history on the client." };
}

async function writeBalance(ctx: WriteCtx, migration: Doc<"migrations">, row: Doc<"migrationRows">, choice: string): Promise<Outcome> {
  if (choice !== "create" && choice !== "separate") failRow("An opening balance can be added or skipped.");
  const values = effective(row);
  const p = row.parsed ?? {};
  const customer = await customerOfParent(ctx, row);
  const cents = typeof p.cents === "number" && p.cents > 0 ? p.cents : failRow("It has no amount owed.");
  const reference = (values.externalId ?? "").trim().slice(0, 80) || failRow("It has no invoice number.");
  const already = (await ctx.db.query("openingBalances").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id)).take(500)).find((b) => b.reference.toLowerCase() === reference.toLowerCase());
  if (already) return { outcome: "linked", table: "openingBalances", id: already._id, reason: "This invoice was already brought over; it isn't counted twice." };
  const id = await ctx.db.insert("openingBalances", {
    companyId: ctx.companyId,
    customerId: customer._id,
    amountCents: cents,
    reference,
    ...(typeof p.issued === "string" ? { issuedOn: p.issued } : {}),
    ...(typeof p.due === "string" ? { dueOn: p.due } : {}),
    ...(values.notes ? { notes: values.notes.slice(0, 500) } : {}),
    source: linkSource(migration),
    migrationId: migration._id,
    rowId: row._id,
    createdAt: Date.now(),
  });
  return { outcome: "created", table: "openingBalances", id, reason: "Kept as an opening balance for reference. It's never charged or reminded." };
}

/**
 * Writes one row. Already written (a retry, a second run): the earlier result. Imported before under the
 * same key: linked, not copied. A row's problem fails that row only.
 */
export async function writeRow(ctx: WriteCtx, migration: Doc<"migrations">, row: Doc<"migrationRows">, actor: Actor): Promise<Outcome | null> {
  if (row.result) return null;
  const choice = choiceFor(row);
  if (choice === null || row.state === "error" || row.state === "held") return null;
  if (choice === "skip") {
    // Left out as a record, not as a request: the same person often has a second row or is already a client, and this row
    // can be the only one that says they opted out. An address that can't be read has nothing to keep.
    if (row.kind === "customers") {
      const values = effective(row);
      await keepOptOuts(ctx, values, migration, actor, firstEmail(values.email), firstPhone(values.phone));
    }
    return { outcome: "skipped", reason: row.decision ? "You chose to skip it." : row.auto ? `A duplicate, left out. ${row.matches[0]?.why ?? ""}`.trim() : (row.notes[0] ?? "Skipped.") };
  }
  // Imported before under the same key: what it became, whatever kind of record that was. A person's own choice wins, and
  // a repeated address is found by writeProperty, which also keeps the details only this row gives.
  const prior = (choice === "create" && !(grouped(row) && row.kind === "properties")) || (choice === "keep_existing" && !row.decision) ? await linked(ctx, migration, row) : null;
  try {
    // Inside the try: a linked row whose phone fails its check fails that row only, never the whole batch.
    if (prior) {
      if (row.kind === "customers") await keepRowOptOuts(ctx, effective(row), migration, actor);
      return { outcome: "linked", table: prior.table, id: prior.recordId, reason: "Imported before; not copied again." };
    }
    const result =
      row.kind === "customers"
        ? await writeCustomer(ctx, migration, row, choice, actor)
        : row.kind === "properties"
          ? await writeProperty(ctx, migration, row, choice)
          : row.kind === "cleaners"
            ? await writeCleaner(ctx, migration, row, choice, actor)
            : row.kind === "recurring"
              ? await writePlan(ctx, migration, row, choice, actor)
              : row.kind === "bookings"
                ? await writeVisit(ctx, migration, row, choice)
                : row.kind === "history"
                  ? await writeHistory(ctx, migration, row, choice)
                  : row.kind === "balances"
                    ? await writeBalance(ctx, migration, row, choice)
                    : null;
    if (!result) return null;
    if (result.id && result.table && (result.outcome === "created" || result.outcome === "linked" || result.outcome === "updated")) await link(ctx, migration, row, result.table, result.id);
    return { outcome: result.outcome, table: result.table, id: result.id, reason: result.reason };
  } catch (error) {
    if (error instanceof RowFailure) return { outcome: "failed", reason: error.message };
    const words = (error as { data?: { message?: string } }).data?.message;
    if (words) return { outcome: "failed", reason: words };
    throw error;
  }
}
