/**
 * Who a permission is about, and the addresses on their record. A recipient must belong to the company:
 * another company's person reads as missing.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { sendablePhone } from "../messaging/provider";
import { CLEANER_STATUSES, RECORD_STATUSES } from "../statuses";
import { isEmail } from "../text";
import type { Channel, Recipient } from "./schema";

type Ctx = QueryCtx | MutationCtx;

export type RecipientRecord = { kind: Recipient["kind"]; id: string; name: string; phone: string | null; email: string | null };

/** The address a channel sends to, in the one form suppressions are kept in. Null when it is not a usable address. */
export function normalAddress(channel: Channel, value: string | undefined | null): string | null {
  if (!value) return null;
  if (channel === "sms") return sendablePhone(value);
  const cleaned = value.trim().toLowerCase();
  return isEmail(cleaned) ? cleaned : null;
}

/**
 * The customer, cleaner or applicant a recipient names, if it is in this company. An applicant whose
 * details were removed reads as missing.
 */
export async function recipientRecord(ctx: Ctx, companyId: Id<"companies">, recipient: Recipient): Promise<RecipientRecord | null> {
  if (recipient.kind === "cleaner") {
    const id = ctx.db.normalizeId("cleaners", recipient.id);
    const doc = id ? await ctx.db.get(id) : null;
    if (!doc || doc.companyId !== companyId) return null;
    return { kind: "cleaner", id: doc._id, name: doc.name, phone: normalAddress("sms", doc.phone), email: normalAddress("email", doc.email) };
  }
  if (recipient.kind === "customer") {
    const id = ctx.db.normalizeId("customers", recipient.id);
    const doc = id ? await ctx.db.get(id) : null;
    if (!doc || doc.companyId !== companyId) return null;
    return { kind: "customer", id: doc._id, name: doc.name, phone: normalAddress("sms", doc.phone), email: normalAddress("email", doc.email) };
  }
  if (recipient.kind === "applicant") {
    const id = ctx.db.normalizeId("applicants", recipient.id);
    const doc = id ? await ctx.db.get(id) : null;
    if (!doc || doc.companyId !== companyId || doc.redactedAt) return null;
    return applicantRecord(doc);
  }
  return null;
}

/** Applicants keep a phone as digits with the country code; the policy keeps it with a leading plus. */
function applicantRecord(doc: Doc<"applicants">): RecipientRecord {
  return { kind: "applicant", id: doc._id, name: doc.name ?? "An applicant", phone: normalAddress("sms", doc.phone), email: normalAddress("email", doc.email) };
}

const SCAN_LIMIT = 2000;

/** A client's phone in the one form texts arrive from, kept on the record to find it by. "" when there is no usable phone. */
export function phoneKeyOf(phone: string | undefined | null): string {
  return normalAddress("sms", phone) ?? "";
}

/**
 * The newest records a lookup also reads, for one its index doesn't have, stop at `before`. A change that adds a client
 * passes it: reading right up to now, it read the client everyone else was adding at that moment, so of twenty-five people
 * asking for a price at once most were turned away. Every client added now is kept with its phone key and its email in
 * lower case, so the index finds one made since. Who may be messaged is always asked without it.
 */
const madeBefore = <Before, Rest extends { lt(field: "_creationTime", value: number): Before }>(range: Rest, before: number | undefined): Rest | Before => (before === undefined ? range : range.lt("_creationTime", before));

type People = { sms: Map<string, string[]>; email: Map<string, string[]> };
/** What one call to the backend already scanned, kept by its own database handle and gone with it. */
const scans = new WeakMap<object, Map<string, Promise<unknown>>>();
function once<T>(ctx: Ctx, key: string, scan: () => Promise<T>): Promise<T> {
  const mine = scans.get(ctx.db) ?? new Map<string, Promise<unknown>>();
  scans.set(ctx.db, mine);
  const before = mine.get(key) as Promise<T> | undefined;
  if (before) return before;
  const made = scan();
  mine.set(key, made);
  return made;
}

/**
 * The records a lookup's index may miss, by phone and by email, read once in a call however many people it looks for. Read
 * again for each, a page of a hundred HighLevel messages in a company with a few hundred clients went past what one call may
 * read, and its history never finished. Only ids are kept: each match is read again, so a change made since is seen.
 */
async function scanned(ctx: Ctx, table: "customers" | "cleaners", companyId: Id<"companies">, before?: number): Promise<People> {
  return once(ctx, `${table}:${companyId}:${before ?? ""}`, async () => {
    const people: People = { sms: new Map(), email: new Map() };
    const add = (map: Map<string, string[]>, key: string | null, id: string) => void (key && map.set(key, [...(map.get(key) ?? []), id]));
    for (const status of table === "customers" ? RECORD_STATUSES : CLEANER_STATUSES) {
      const rows = table === "customers"
        ? await ctx.db.query("customers").withIndex("by_company_status", (q) => madeBefore(q.eq("companyId", companyId).eq("status", status as (typeof RECORD_STATUSES)[number]), before)).order("desc").take(SCAN_LIMIT)
        : await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status as (typeof CLEANER_STATUSES)[number])).take(SCAN_LIMIT);
      for (const row of rows) {
        add(people.sms, normalAddress("sms", row.phone), row._id);
        add(people.email, normalAddress("email", row.email), row._id);
      }
    }
    return people;
  });
}

/** The same for the people at clients, whose records have no index by phone or email. */
export const scannedContacts = (ctx: Ctx, companyId: Id<"companies">): Promise<People> =>
  once(ctx, `contacts:${companyId}`, async () => {
    const people: People = { sms: new Map(), email: new Map() };
    for (const row of await ctx.db.query("clientContacts").withIndex("by_company_customer", (q) => q.eq("companyId", companyId)).take(5000)) {
      for (const [channel, value] of [["sms", row.phone], ["email", row.email]] as const) {
        const key = normalAddress(channel, value);
        if (key) people[channel].set(key, [...(people[channel].get(key) ?? []), row._id]);
      }
    }
    return people;
  });

/**
 * The clients whose own phone is this number, found by the phone key at any size of company (platform review P2-063:
 * a client past the first 2,000 was taken for a stranger). A record whose key is missing (written before the key, until
 * customers.keyPhones fills it in) or out of step (a phone written some other way) is still found among the newest
 * records, as it was before the key. The phone itself always decides.
 */
export async function customersAtPhone(ctx: Ctx, companyId: Id<"companies">, address: string, before?: number): Promise<Doc<"customers">[]> {
  const found = new Map<string, Doc<"customers">>();
  const keyed = await ctx.db
    .query("customers")
    .withIndex("by_company_phone_key", (q) => q.eq("companyId", companyId).eq("phoneKey", address))
    .take(50);
  for (const row of keyed) if (normalAddress("sms", row.phone) === address) found.set(row._id, row);
  for (const id of (await scanned(ctx, "customers", companyId, before)).sms.get(address) ?? []) {
    const row = found.has(id) ? null : await ctx.db.get(id as Id<"customers">);
    if (row && normalAddress("sms", row.phone) === address) found.set(row._id, row);
  }
  return [...found.values()];
}

/** The clients whose own email is this address: by the email index, and among the newest records for one kept in another case. */
export async function customersAtEmail(ctx: Ctx, companyId: Id<"companies">, address: string, before?: number): Promise<Doc<"customers">[]> {
  const found = new Map<string, Doc<"customers">>();
  const exact = await ctx.db
    .query("customers")
    .withIndex("by_company_email", (q) => q.eq("companyId", companyId).eq("email", address))
    .take(50);
  for (const row of exact) found.set(row._id, row);
  for (const id of (await scanned(ctx, "customers", companyId, before)).email.get(address) ?? []) {
    const row = found.has(id) ? null : await ctx.db.get(id as Id<"customers">);
    if (row && normalAddress("email", row.email) === address) found.set(row._id, row);
  }
  return [...found.values()];
}

/**
 * Everyone in the company whose record has this address. The people tables have no index on the
 * address, so this reads a bounded number of rows; an index on the normalised address replaces it once
 * those tables carry one.
 */
export async function recipientsAt(ctx: Ctx, companyId: Id<"companies">, channel: Channel, address: string): Promise<RecipientRecord[]> {
  const out: RecipientRecord[] = [];
  for (const id of (await scanned(ctx, "cleaners", companyId))[channel].get(address) ?? []) {
    const doc = await ctx.db.get(id as Id<"cleaners">);
    if (doc && normalAddress(channel, channel === "sms" ? doc.phone : doc.email) === address) out.push({ kind: "cleaner", id: doc._id, name: doc.name, phone: normalAddress("sms", doc.phone), email: normalAddress("email", doc.email) });
  }
  const customers = channel === "sms" ? await customersAtPhone(ctx, companyId, address) : await customersAtEmail(ctx, companyId, address);
  for (const doc of customers) out.push({ kind: "customer", id: doc._id, name: doc.name, phone: normalAddress("sms", doc.phone), email: normalAddress("email", doc.email) });
  // Applicants are found through their own indexes, so a STOP or an unsubscribe reaches them too.
  const applicants =
    channel === "email"
      ? await ctx.db
          .query("applicants")
          .withIndex("by_company_email", (q) => q.eq("companyId", companyId).eq("email", address))
          .take(20)
      : await ctx.db
          .query("applicants")
          .withIndex("by_company_phone", (q) => q.eq("companyId", companyId).eq("phone", address.replace(/^\+/, "")))
          .take(20);
  for (const doc of applicants) if (!doc.redactedAt) out.push(applicantRecord(doc));
  return out;
}

/**
 * `recipientsAt` for many text numbers in one read: the cleaner and client records are scanned once, and each number
 * then costs only its indexed lookups (the client phone key, the applicant phone). The Inbox list uses it, so a list of
 * a hundred conversations doesn't scan the people tables a hundred times. Same answers as `recipientsAt` for "sms".
 */
export async function smsDirectory(ctx: Ctx, companyId: Id<"companies">): Promise<(address: string) => Promise<RecipientRecord[]>> {
  const cleaners = new Map<string, RecipientRecord[]>();
  for (const status of CLEANER_STATUSES) {
    const rows = await ctx.db
      .query("cleaners")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
      .take(SCAN_LIMIT);
    for (const doc of rows) {
      const phone = normalAddress("sms", doc.phone);
      if (phone) cleaners.set(phone, [...(cleaners.get(phone) ?? []), { kind: "cleaner", id: doc._id, name: doc.name, phone, email: normalAddress("email", doc.email) }]);
    }
  }
  const customers = new Map<string, Doc<"customers">[]>();
  for (const status of RECORD_STATUSES) {
    const rows = await ctx.db
      .query("customers")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
      .order("desc")
      .take(SCAN_LIMIT);
    for (const row of rows) {
      const phone = normalAddress("sms", row.phone);
      if (phone) customers.set(phone, [...(customers.get(phone) ?? []), row]);
    }
  }
  return async (address) => {
    const out: RecipientRecord[] = [...(cleaners.get(address) ?? [])];
    const found = new Map<string, Doc<"customers">>();
    const keyed = await ctx.db
      .query("customers")
      .withIndex("by_company_phone_key", (q) => q.eq("companyId", companyId).eq("phoneKey", address))
      .take(50);
    for (const row of keyed) if (normalAddress("sms", row.phone) === address) found.set(row._id, row);
    for (const row of customers.get(address) ?? []) found.set(row._id, row);
    for (const doc of found.values()) out.push({ kind: "customer", id: doc._id, name: doc.name, phone: normalAddress("sms", doc.phone), email: normalAddress("email", doc.email) });
    const applicants = await ctx.db
      .query("applicants")
      .withIndex("by_company_phone", (q) => q.eq("companyId", companyId).eq("phone", address.replace(/^\+/, "")))
      .take(20);
    for (const doc of applicants) if (!doc.redactedAt) out.push(applicantRecord(doc));
    return out;
  };
}
