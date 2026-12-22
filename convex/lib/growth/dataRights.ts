/**
 * One person's Growth and Partner data, found by an email address or a phone number, for staff to export or erase at
 * the person's request (convex/growthDataRights.ts, docs/growth/00-architecture.md "Data rights").
 *
 * The person is found by index only: prospects by email or phone key (and the records merged into them), stakeholder
 * contacts by email or phone, and partners by their sign-in email. Everything else is reached from those records
 * through an index that starts with the record's id, a page at a time, so a person with many messages is read and
 * erased in bounded steps.
 *
 * What erasure keeps, and why:
 *   - Suppressions: the normalized address and channel stay on growthSuppressions, with nothing else about the
 *     person, so the address is never messaged again. isSuppressed (lib/growth/records.ts) reads the address as it
 *     is, so it cannot be hashed.
 *   - Money: partner commissions, adjustments, payouts, referrals and the payout batches are accounting records and
 *     are kept. A partner with money still owed either way, or a payout not yet sent, is refused (partnerOwed).
 *   - The shape of each record (stage, dates, counts, consent evidence) so reports still add up; the words in it go.
 */
import type { PaginationOptions, PaginationResult } from "convex/server";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { balances } from "../partners/rules";
import { deleteFile } from "../trust/companyDeletion";
import { normalEmail, normalPhone } from "./policy";

type Ctx = QueryCtx | MutationCtx;

/** What an erased message, activity or record says instead. */
export const ERASED = "Erased at the person's request.";
/** The reason recorded on suppressions, holds, cancelled work and paused automation. */
export const ERASED_REASON = "Erased at the person's request";
/** The name an erased prospect is shown with, so a pipeline column still reads sensibly. */
export const ERASED_NAME = "Erased contact";
export const ERASED_PARTNER = "Erased partner";
const ERASED_TASK = "Task (details erased)";
const ERASED_AUDIT = "Details erased at the person's request.";
/** Put in place of the person's name, address or number in someone else's record. */
const MARK = "[erased]";

/** Rows read or changed in one export page or erasure step. */
export const DEFAULT_BATCH = 100;
export const EXPORT_PAGE = 100;
/** An export's pages are read within this long of starting it, by the person who started it. */
export const EXPORT_WINDOW_MS = 60 * 60 * 1000;

const MAX_PROSPECTS = 25;
const MAX_CONTACTS = 25;
const MAX_PARTNERS = 5;
/** Ledger lines read to decide whether a partner is owed money. A longer ledger is refused rather than guessed. */
const LEDGER_LIMIT = 4000;

// ── The key ───────────────────────────────────────────────────────────────────────────────────────

export type Key = { kind: "email" | "phone"; value: string; typed: string };

/** An email address (lower case) or a phone number (+E.164), or null when it is neither. */
export function keyOf(raw: string): Key | null {
  const typed = raw.trim().slice(0, 200);
  if (!typed) return null;
  if (typed.includes("@")) {
    const value = normalEmail(typed);
    return value ? { kind: "email", value, typed } : null;
  }
  const value = normalPhone(typed);
  return value ? { kind: "phone", value, typed } : null;
}

export const KEY_WORDS = "Enter one email address or one phone number, with its area code.";

/** Finds earlier requests for the same person without keeping the address. */
export async function keyHash(key: Key): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`selestial.growth.data-rights.v1:${key.kind}:${key.value}`)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** "j•••@e•••.com" or "•••• 0141": enough to tell requests apart in a list, not enough to contact anyone. */
export function keyHint(key: Key): string {
  if (key.kind === "phone") return `•••• ${key.value.slice(-4)}`;
  const [local, domain] = key.value.split("@");
  const dot = domain.lastIndexOf(".");
  return `${local[0]}•••@${domain[0]}•••${dot > 0 ? domain.slice(dot) : ""}`;
}

// ── Finding the person ────────────────────────────────────────────────────────────────────────────

export type Subjects = Doc<"growthDataRights">["subjects"];
export type Found = { prospects: Doc<"prospects">[]; contacts: Doc<"growthContacts">[]; partners: Doc<"partners">[] };

export const subjectsOf = (found: Found): Subjects => ({
  prospects: found.prospects.map((p) => p._id),
  contacts: found.contacts.map((c) => ({ id: c._id, prospectId: c.prospectId })),
  partners: found.partners.map((p) => p._id),
});

export const isEmpty = (subjects: Subjects) => subjects.prospects.length + subjects.contacts.length + subjects.partners.length === 0;

/**
 * Records merged into this one. A merge clears the merged record's email and phone key (convex/growth.ts merge), so
 * it is found through the survivor's merge entry, and only when the record still names the survivor.
 */
async function mergedInto(ctx: Ctx, survivorId: Id<"prospects">): Promise<{ prospect: Doc<"prospects">; detail: string }[]> {
  const rows = await ctx.db
    .query("growthAudit")
    .withIndex("by_prospect", (q) => q.eq("prospectId", survivorId))
    .filter((q) => q.eq(q.field("kind"), "merge"))
    .take(20);
  const out: { prospect: Doc<"prospects">; detail: string }[] = [];
  for (const row of rows) {
    const id = ctx.db.normalizeId("prospects", /^Merged (\S+) \(/.exec(row.detail)?.[1] ?? "");
    const merged = id ? await ctx.db.get(id) : null;
    if (merged && merged.mergedInto === survivorId) out.push({ prospect: merged, detail: row.detail });
  }
  return out;
}

/** Every Growth and Partner record that is this person, found by index. */
export async function findPerson(ctx: Ctx, key: Key): Promise<Found> {
  const prospects = new Map<Id<"prospects">, Doc<"prospects">>();
  const direct =
    key.kind === "email"
      ? await ctx.db
          .query("prospects")
          .withIndex("by_email", (q) => q.eq("email", key.value))
          .take(MAX_PROSPECTS)
      : await ctx.db
          .query("prospects")
          .withIndex("by_phone_key", (q) => q.eq("phoneKey", key.value))
          .take(MAX_PROSPECTS);
  for (const p of direct) prospects.set(p._id, p);
  const contacts =
    key.kind === "email"
      ? await ctx.db
          .query("growthContacts")
          .withIndex("by_email", (q) => q.eq("email", key.value))
          .take(MAX_CONTACTS)
      : await ctx.db
          .query("growthContacts")
          .withIndex("by_phone", (q) => q.eq("phone", key.value))
          .take(MAX_CONTACTS);
  // A merge of two records with different emails keeps the merged one's as a contact on the survivor and clears it
  // from the merged record (convex/growth.ts merge). That record, which still has the person's name and number, is
  // found through the survivor's merge entry, which names the address.
  const mentions = (detail: string) => (key.kind === "email" ? detail.toLowerCase().includes(key.value) : patternsOf([key.value]).some((pattern) => detail.search(pattern) !== -1));
  for (const survivorId of new Set(contacts.map((c) => c.prospectId))) {
    for (const { prospect, detail } of await mergedInto(ctx, survivorId)) {
      if (prospects.size < MAX_PROSPECTS && mentions(detail)) prospects.set(prospect._id, prospect);
    }
  }
  const queue = [...prospects.values()];
  while (queue.length && prospects.size < MAX_PROSPECTS) {
    for (const { prospect: merged } of await mergedInto(ctx, queue.shift()!._id)) {
      if (prospects.has(merged._id)) continue;
      prospects.set(merged._id, merged);
      queue.push(merged);
    }
  }
  const partners = new Map<Id<"partners">, Doc<"partners">>();
  // A partner's email is the sign-in's, as the sign-in gave it: matched in lower case and as typed.
  if (key.kind === "email") {
    for (const email of new Set([key.value, key.typed])) {
      const rows = await ctx.db
        .query("partners")
        .withIndex("by_email", (q) => q.eq("email", email))
        .take(MAX_PARTNERS);
      for (const p of rows) partners.set(p._id, p);
    }
  }
  return { prospects: [...prospects.values()], contacts, partners: [...partners.values()] };
}

/** The subjects' own rows as they are now. Rows already deleted are left out. */
export async function loadSubjects(ctx: Ctx, subjects: Subjects): Promise<Found> {
  const prospects = (await Promise.all(subjects.prospects.map((id) => ctx.db.get(id)))).filter((row): row is Doc<"prospects"> => row !== null);
  const contacts = (await Promise.all(subjects.contacts.map((c) => ctx.db.get(c.id)))).filter((row): row is Doc<"growthContacts"> => row !== null);
  const partners = (await Promise.all(subjects.partners.map((id) => ctx.db.get(id)))).filter((row): row is Doc<"partners"> => row !== null);
  return { prospects, contacts, partners };
}

/** The union of two subject lists, in a stable order: the first list's, then what the second adds. */
export function mergeSubjects(a: Subjects, b: Subjects): Subjects {
  const prospects = [...a.prospects, ...b.prospects.filter((id) => !a.prospects.includes(id))];
  const contacts = [...a.contacts, ...b.contacts.filter((c) => !a.contacts.some((x) => x.id === c.id))];
  const partners = [...a.partners, ...b.partners.filter((id) => !a.partners.includes(id))];
  return { prospects, contacts, partners };
}

/** Every normalized address the person is known by: the key, and those on their own records. */
export function addressesOf(key: Key, found: Found): { email: string[]; sms: string[] } {
  const email = new Set<string>();
  const sms = new Set<string>();
  (key.kind === "email" ? email : sms).add(key.value);
  const add = (set: Set<string>, value: string | null | undefined) => {
    if (value) set.add(value);
  };
  for (const p of found.prospects) {
    add(email, normalEmail(p.email));
    add(sms, p.phoneKey ?? normalPhone(p.phone));
  }
  for (const c of found.contacts) {
    add(email, normalEmail(c.email));
    add(sms, normalPhone(c.phone));
  }
  for (const p of found.partners) add(email, normalEmail(p.email));
  return { email: [...email], sms: [...sms] };
}

/** The person's suppressions, at most a few rows per address. */
export async function suppressionsOf(ctx: Ctx, addresses: { email: string[]; sms: string[] }): Promise<Doc<"growthSuppressions">[]> {
  const out: Doc<"growthSuppressions">[] = [];
  for (const channel of ["email", "sms"] as const) {
    for (const address of addresses[channel]) {
      const rows = await ctx.db
        .query("growthSuppressions")
        .withIndex("by_address", (q) => q.eq("address", address).eq("channel", channel))
        .take(5);
      out.push(...rows);
    }
  }
  return out;
}

// ── Their names in other people's records ─────────────────────────────────────────────────────────

/** The person's names, addresses and numbers as they appear on their records: what is taken out of anyone else's. */
export function needlesOf(key: Key, found: Found): string[] {
  const out = new Set<string>();
  const add = (value: string | null | undefined) => {
    const text = value?.trim();
    // Short words would take out far more than the person: initials, "Al", "Jo".
    if (text && text.length >= 3 && text !== ERASED_NAME && text !== ERASED_PARTNER) out.add(text);
  };
  add(key.value);
  for (const p of found.prospects) for (const value of [p.name, p.email, p.phone, p.phoneKey]) add(value);
  for (const c of found.contacts) for (const value of [c.name, c.email, c.phone]) add(value);
  for (const p of found.partners) for (const value of [p.name, p.publicName, p.email]) add(value);
  return [...out].slice(0, 40);
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A pattern for one needle. A phone number matches however it was written: +1 512 555 0141, (512) 555-0141, but not
 * inside a longer number. A name or an address matches as a whole word only, so "Sam" leaves "Samsung" alone.
 */
export function patternsOf(needles: readonly string[]): RegExp[] {
  return needles.map((needle) => {
    const phone = /[a-z@]/i.test(needle) ? null : normalPhone(needle);
    if (phone) {
      const national = phone.startsWith("+1") && phone.length === 12 ? phone.slice(2) : phone.slice(1);
      const prefix = phone.startsWith("+1") && phone.length === 12 ? "(?:\\+?1[\\s().-]*)?" : "\\+?";
      return new RegExp(`(?<!\\d)${prefix}${national.split("").join("[\\s().-]*")}(?!\\d)`, "g");
    }
    return new RegExp(`(?<![\\p{L}\\p{N}_])${escape(needle)}(?![\\p{L}\\p{N}_])`, "giu");
  });
}

/** The person's own addresses among the needles, normalized, to match a message's sender or recipient exactly. */
export function addressesIn(needles: readonly string[]): ReadonlySet<string> {
  const out = new Set<string>();
  for (const needle of needles) {
    const address = needle.includes("@") ? normalEmail(needle) : /[a-z]/i.test(needle) ? null : normalPhone(needle);
    if (address) out.add(address);
  }
  return out;
}

const names = (text: unknown, patterns: readonly RegExp[]) => typeof text === "string" && patterns.some((pattern) => text.search(pattern) !== -1);
const scrub = (text: string, patterns: readonly RegExp[]) => patterns.reduce((out, pattern) => out.replace(pattern, MARK), text);

/** Words with the person's names, addresses and numbers taken out (a staff reason that quotes them, for example). */
export const scrubText = (text: string, needles: readonly string[]) => scrub(text, patternsOf(needles));

// ── Partners: money first ─────────────────────────────────────────────────────────────────────────

const dollars = (cents: number) => `$${(Math.abs(cents) / 100).toFixed(2)}`;

/**
 * Why this partner can't be erased yet, or null. Erasure is refused, with nothing changed, while money is owed either
 * way or a payout is on its way: a payout needs the partner's Stripe account and a hold period still ending needs the
 * partner to be reachable. Staff settle it first (pay it out, or record a ledger adjustment), then erase.
 */
export async function partnerOwed(ctx: Ctx, partner: Doc<"partners">, now: number): Promise<string | null> {
  const commissions = await ctx.db
    .query("partnerCommissions")
    .withIndex("by_partner", (q) => q.eq("partnerId", partner._id))
    .take(LEDGER_LIMIT);
  const adjustments = await ctx.db
    .query("partnerAdjustments")
    .withIndex("by_partner", (q) => q.eq("partnerId", partner._id))
    .take(LEDGER_LIMIT);
  if (commissions.length === LEDGER_LIMIT || adjustments.length === LEDGER_LIMIT) return `${partner.name}'s partner ledger is too long to check here. Nothing was changed.`;
  const payouts = await ctx.db
    .query("partnerPayouts")
    .withIndex("by_partner", (q) => q.eq("partnerId", partner._id))
    .order("desc")
    .take(500);
  // The same figures the partner and staff see (convex/partners.ts figures).
  const figures = balances(
    commissions.map((c) => ({ cents: c.cents, reversedCents: c.reversedCents, availableAt: c.availableAt, payoutStatus: c.payoutStatus })),
    adjustments.filter((a) => a.cents !== 0).map((a) => ({ cents: a.cents, reversal: a.kind === "reversal", payoutStatus: a.payoutStatus })),
    now,
  );
  const sending = payouts.filter((p) => p.status === "reserved" || p.status === "processing");
  const unpaid = figures.pendingCents + figures.availableCents;
  const reasons: string[] = [];
  if (sending.length || figures.processingCents) reasons.push(`${sending.length === 1 ? "a payout" : `${sending.length || "a"} payout${sending.length > 1 ? "s" : ""}`} still being prepared or sent${figures.processingCents ? ` (${dollars(figures.processingCents)})` : ""}`);
  if (unpaid > 0) reasons.push(`${dollars(unpaid)} earned and not yet paid${figures.pendingCents > 0 ? ` (${dollars(figures.pendingCents)} still in its hold period)` : ""}`);
  if (unpaid < 0) reasons.push(`${dollars(unpaid)} owed back to Selestial`);
  if (!reasons.length) return null;
  return `${partner.name}'s partner record can't be erased yet: ${reasons.join("; ")}. Let the payout finish, pay what is owed in a payout batch, or settle it with a ledger adjustment (a write-off for money owed back), then erase again. Nothing was changed.`;
}

// ── Blanking the person's own records ─────────────────────────────────────────────────────────────

function without<T extends object>(value: T, keys: readonly string[]): T {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key))) as T;
}

/**
 * A prospect with every personal word gone. Kept: the stage, dates, scheduling and opportunity status, the link to a
 * paying Selestial account (the account is a company's own record, with its own data-rights tools), campaign and UTM
 * source (not the click id or landing URL), and consent, now revoked on both channels.
 */
export function prospectErasure(p: Doc<"prospects">, now: number): Partial<Doc<"prospects">> {
  return {
    name: ERASED_NAME,
    email: undefined,
    phone: undefined,
    phoneKey: undefined,
    company: undefined,
    website: undefined,
    timeZone: undefined,
    iclosedContactId: undefined,
    ghlContactId: undefined,
    ghlOpportunityId: undefined,
    qualification: p.qualification ? { ...p.qualification, answers: {} } : undefined,
    lostNote: undefined,
    nurtureReason: undefined,
    callOutcome: undefined,
    objections: undefined,
    nextAction: undefined,
    first: p.first ? without(p.first, ["fbclid", "landing"]) : undefined,
    last: p.last ? without(p.last, ["fbclid", "landing"]) : undefined,
    landingPage: undefined,
    firstSource: p.firstSource ? without(p.firstSource, ["detail", "referrer"]) : undefined,
    lastSource: p.lastSource ? without(p.lastSource, ["detail", "referrer"]) : undefined,
    consent: { email: "revoked", sms: "revoked" },
    unsubscribedAt: p.unsubscribedAt ?? now,
    syncError: undefined,
    tags: undefined,
    profile: undefined,
    triage: undefined,
    automationPausedAt: now,
    automationPausedReason: ERASED_REASON,
    updatedAt: now,
  };
}

/**
 * A partner with every personal field gone and nothing left to pay to. Kept: the referral code, so it is never given
 * to another partner and an old link never credits someone else; the country, kind and terms version the ledger was
 * earned under. The sign-in no longer finds the record, the partner is suspended (or the application rejected), a
 * payout hold is placed and no notice is sent.
 */
export function partnerErasure(partner: Doc<"partners">, staffId: Id<"staff">, now: number): Partial<Doc<"partners">> {
  const status = partner.status === "active" ? "suspended" : partner.status === "applied" || partner.status === "changes_requested" ? "rejected" : partner.status;
  return {
    userId: `erased:${partner._id}`,
    issuer: "erased",
    email: "",
    name: ERASED_PARTNER,
    publicName: undefined,
    website: undefined,
    audience: undefined,
    status,
    statusNote: ERASED_REASON,
    hold: { reason: ERASED_REASON, at: now, staffId },
    // The payout account and its bank details live at Stripe; only the link to it was here.
    stripeAccountId: undefined,
    payoutsEnabled: false,
    payoutDetailsSubmitted: false,
    payoutProblem: undefined,
    emailOptOut: true,
    updatedAt: now,
  };
}

/** Every address the person is known by stays suppressed, with nothing else about them. */
export async function keepSuppressed(ctx: MutationCtx, addresses: { email: string[]; sms: string[] }, now: number): Promise<number> {
  let added = 0;
  for (const channel of ["email", "sms"] as const) {
    for (const address of addresses[channel]) {
      const rows = await ctx.db
        .query("growthSuppressions")
        .withIndex("by_address", (q) => q.eq("address", address).eq("channel", channel))
        .take(5);
      for (const row of rows) if (row.prospectId) await ctx.db.patch(row._id, { prospectId: undefined });
      if (rows.length) continue;
      await ctx.db.insert("growthSuppressions", { address, channel, reason: ERASED_REASON, at: now });
      added += 1;
    }
  }
  return added;
}

// ── Units of work: one table, through one index, for one record ───────────────────────────────────

type Row = Record<string, unknown> & { _id: string };
type LooseRange = { eq(field: string, value: unknown): LooseRange };
type LooseOrdered = { take(n: number): Promise<Row[]>; paginate(options: PaginationOptions): Promise<PaginationResult<Row>> };
type LooseDb = { query(table: string): { withIndex(name: string, range: (q: LooseRange) => unknown): LooseOrdered }; patch(id: string, value: Record<string, unknown>): Promise<void>; delete(id: string): Promise<void> };
const loose = (ctx: Ctx) => ctx.db as unknown as LooseDb;

type Patch = Record<string, unknown>;
/** How the person is recognised in someone else's record: their words (patterns) and their exact addresses. */
export type Matching = { patterns: RegExp[]; addresses: ReadonlySet<string> };
type Erasing = Matching & { ctx: MutationCtx; now: number; contactId?: string };
type Scope = "prospect" | "contact" | "partner";

type Spec = {
  table: string;
  index: string;
  /** The index's first field: the record's id. */
  field: string;
  /** Rows of this table that are the person's (their own messages on a shared thread). All rows when absent. */
  mine?: (row: Row, unit: Matching & { contactId?: string }) => boolean;
  /** Exported (false: erasure only). */
  exported?: boolean;
  /** Erasure: deleted, kept as they are, or this change to a row (null when there is nothing left to change). */
  erase: "delete" | "keep" | ((row: Row, run: Erasing) => Promise<Patch | null> | Patch | null);
};

const orNull = (patch: Patch) => (Object.keys(patch).length ? patch : null);
function cleared(row: Row, fields: readonly string[]): Patch {
  const patch: Patch = {};
  for (const field of fields) if (row[field] !== undefined) patch[field] = undefined;
  return patch;
}
/** Takes the person's names, addresses and numbers out of these fields, leaving the rest of the words. */
const scrubbing =
  (fields: readonly string[]) =>
  (row: Row, run: Erasing): Patch | null => {
    const patch: Patch = {};
    for (const field of fields) {
      const text = row[field];
      if (typeof text !== "string") continue;
      const next = scrub(text, run.patterns);
      if (next !== text) patch[field] = next;
    }
    return orNull(patch);
  };
const naming = (fields: readonly string[]) => (row: Row, unit: { patterns: RegExp[] }) => fields.some((field) => names(row[field], unit.patterns));
const ownMessage = (row: Row, unit: { contactId?: string }) => row.contactId === unit.contactId;
const addressOf = (value: unknown) => (typeof value !== "string" ? null : value.includes("@") ? normalEmail(value) : normalPhone(value));
/**
 * A stakeholder's own messages on someone else's thread: those filed under their contact, and those sent to or from
 * one of their addresses with no contact named. A merge moves the merged record's messages onto the survivor without
 * a contact (convex/growth.ts merge), so they are found by address. Another stakeholder's messages are never theirs.
 */
const theirMessage = (row: Row, unit: Matching & { contactId?: string }) => {
  if (row.contactId !== undefined) return row.contactId === unit.contactId;
  return [row.to, row.from].some((value) => {
    const address = addressOf(value);
    return address !== null && unit.addresses.has(address);
  });
};

async function eraseMessage(row: Row, run: Erasing): Promise<Patch | null> {
  const patch = cleared(row, ["subject", "to", "from", "problem", "attachments"]);
  if (row.body !== ERASED) patch.body = ERASED;
  if (row.status === "queued" || row.status === "draft") patch.status = "cancelled";
  for (const file of (row.attachments as { storageId?: string }[] | undefined) ?? []) if (file.storageId) await deleteFile(run.ctx, file.storageId);
  return orNull(patch);
}
const eraseConsentNote = (row: Row): Patch | null => (row.note !== undefined && row.note !== ERASED_REASON ? { note: undefined } : null);

/** The person's own prospect records: everything about them goes but the shape. */
const PROSPECT: readonly Spec[] = [
  // Messages to and from them, and staff notes on their thread. A stakeholder's messages on the same thread are that
  // person's, not theirs, and are left alone.
  { table: "growthMessages", index: "by_prospect", field: "prospectId", mine: ownMessage, erase: eraseMessage },
  { table: "growthConsentEvents", index: "by_prospect", field: "prospectId", mine: ownMessage, erase: eraseConsentNote },
  {
    table: "growthConversations",
    index: "by_prospect",
    field: "prospectId",
    erase: (row) => {
      const patch = cleared(row, ["preview", "replyKey", "takeover"]);
      if (row.needsReply) patch.needsReply = false;
      if (row.unread) patch.unread = 0;
      if (row.status !== "closed") patch.status = "closed";
      return orNull(patch);
    },
  },
  {
    table: "growthEnrollments",
    index: "by_prospect",
    field: "prospectId",
    erase: (row, run) => {
      const patch = cleared(row, ["lease"]);
      if (row.state === "active" || row.state === "paused") Object.assign(patch, { state: "exited", exitReason: ERASED_REASON, nextRunAt: undefined, updatedAt: run.now });
      return orNull(patch);
    },
  },
  { table: "growthStepRuns", index: "by_prospect", field: "prospectId", erase: (row) => orNull(cleared(row, ["preview", "detail"])) },
  {
    table: "growthAiRuns",
    index: "by_prospect",
    field: "prospectId",
    erase: (row) => {
      const patch = cleared(row, ["draft", "summary", "escalation", "error"]);
      if ((row.references as unknown[]).length) patch.references = [];
      return orNull(patch);
    },
  },
  {
    table: "growthScopes",
    index: "by_prospect",
    field: "prospectId",
    erase: (row) => {
      const history = row.history as { note?: string }[];
      return history.some((h) => h.note !== undefined) ? { history: history.map((h) => without(h, ["note"])) } : null;
    },
  },
  // System lifecycle events ("Prospect captured", "Stage: call booked"): no personal words, kept for the funnel.
  { table: "growthEvents", index: "by_prospect", field: "prospectId", erase: "keep" },
  { table: "growthImportRows", index: "by_prospect", field: "prospectId", erase: (row) => (Object.keys(row.values as object).length || (row.issues as unknown[]).length ? { values: {}, issues: [] } : null) },
  { table: "growthImportRows", index: "by_match", field: "matchProspectId", erase: (row) => (Object.keys(row.values as object).length || (row.issues as unknown[]).length ? { values: {}, issues: [] } : null) },
  // Staff actions on their record: who did what and when stays; the words go.
  { table: "growthAudit", index: "by_prospect", field: "prospectId", erase: (row) => (row.detail !== ERASED_AUDIT ? { detail: ERASED_AUDIT } : null) },
  { table: "prospectActivities", index: "by_prospect", field: "prospectId", erase: (row) => (row.words !== ERASED ? { words: ERASED } : null) },
  { table: "prospectNotes", index: "by_prospect", field: "prospectId", erase: "delete" },
  {
    table: "prospectTasks",
    index: "by_prospect",
    field: "prospectId",
    erase: (row, run) => {
      const patch = cleared(row, ["detail"]);
      if (row.title !== ERASED_TASK) patch.title = ERASED_TASK;
      if (row.status === "open") Object.assign(patch, { status: "done", doneAt: run.now });
      return orNull(patch);
    },
  },
  { table: "prospectAppointments", index: "by_prospect", field: "prospectId", erase: (row) => orNull(cleared(row, ["cancelReason", "providerOutcome", "noSaleReason", "inviteeUuid", "timeZone"])) },
  { table: "prospectBriefs", index: "by_prospect", field: "prospectId", erase: "delete" },
  { table: "prospectMessages", index: "by_prospect", field: "prospectId", erase: (row, run) => (row.state === "scheduled" ? { state: "cancelled", reason: ERASED_REASON, settledAt: run.now } : null) },
  {
    table: "acquisitionSyncJobs",
    index: "by_prospect",
    field: "prospectId",
    erase: (row, run) => {
      // Never sent to GoHighLevel again. A provider's error can quote the contact, so it goes too.
      if (row.state === "queued" || row.state === "working" || row.state === "needs_attention") return { state: "failed", lastError: `Stopped: ${ERASED_REASON.toLowerCase()}.`, updatedAt: run.now };
      return row.lastError !== undefined && !String(row.lastError).startsWith("Stopped:") ? { lastError: undefined } : null;
    },
  },
];

/**
 * The person as a stakeholder on someone else's record: their own messages and consent, and their names taken out
 * of that record's notes, tasks, activity and AI drafts. The record itself belongs to the other person.
 */
const CONTACT: readonly Spec[] = [
  { table: "growthMessages", index: "by_prospect", field: "prospectId", mine: theirMessage, erase: eraseMessage },
  { table: "growthConsentEvents", index: "by_prospect", field: "prospectId", mine: ownMessage, erase: eraseConsentNote },
  { table: "prospectActivities", index: "by_prospect", field: "prospectId", mine: naming(["words"]), erase: scrubbing(["words"]) },
  { table: "prospectNotes", index: "by_prospect", field: "prospectId", mine: naming(["body"]), erase: scrubbing(["body"]) },
  { table: "prospectTasks", index: "by_prospect", field: "prospectId", mine: naming(["title", "detail"]), erase: scrubbing(["title", "detail"]) },
  { table: "growthAiRuns", index: "by_prospect", field: "prospectId", mine: naming(["draft", "summary", "escalation"]), erase: scrubbing(["draft", "summary", "escalation"]) },
  { table: "growthAudit", index: "by_prospect", field: "prospectId", mine: naming(["detail"]), erase: scrubbing(["detail"]) },
  {
    // The list preview shows the last message: when that was theirs, it goes until the next message.
    table: "growthConversations",
    index: "by_prospect",
    field: "prospectId",
    exported: false,
    erase: async (row, run) => {
      if (row.preview === undefined) return null;
      const last = await run.ctx.db
        .query("growthMessages")
        .withIndex("by_conversation", (q) => q.eq("conversationId", row._id as Id<"growthConversations">))
        .order("desc")
        .first();
      return last && last.contactId === run.contactId ? { preview: undefined } : null;
    },
  },
];

/** The person as a partner: their money records stay; staff and system words about them lose their names. */
const PARTNER: readonly Spec[] = [
  { table: "partnerLinks", index: "by_partner", field: "partnerId", erase: "keep" },
  { table: "partnerClicks", index: "by_partner_at", field: "partnerId", erase: "keep" },
  { table: "partnerReferrals", index: "by_partner", field: "partnerId", erase: "keep" },
  { table: "partnerCommissions", index: "by_partner", field: "partnerId", erase: "keep" },
  { table: "partnerAdjustments", index: "by_partner", field: "partnerId", erase: scrubbing(["reason"]) },
  { table: "partnerPayouts", index: "by_partner", field: "partnerId", erase: "keep" },
  { table: "partnerAudit", index: "by_partner", field: "partnerId", erase: scrubbing(["reason"]) },
];

export type Unit = { scope: Scope; spec: Spec; value: string; contactId?: string };

/** The work for these subjects, in a fixed order: each prospect's tables, then each contact's, then each partner's. */
export function unitsOf(subjects: Subjects, purpose: "export" | "erasure"): Unit[] {
  const out: Unit[] = [];
  for (const id of subjects.prospects) for (const spec of PROSPECT) out.push({ scope: "prospect", spec, value: id });
  for (const c of subjects.contacts) for (const spec of CONTACT) out.push({ scope: "contact", spec, value: c.prospectId, contactId: c.id });
  for (const id of subjects.partners) for (const spec of PARTNER) out.push({ scope: "partner", spec, value: id });
  return out.filter((unit) => (purpose === "export" ? unit.spec.exported !== false : unit.spec.erase !== "keep"));
}

export const unitLabel = (unit: Unit) => `${unit.spec.table} (${unit.scope})`;

// ── Export ────────────────────────────────────────────────────────────────────────────────────────

/** Fields never written to the export, and why. Every other field of every row found is in it. */
export const OMITTED: readonly { table: string; fields: readonly string[]; why: string }[] = [
  { table: "growthConversations", fields: ["replyKey"], why: "A secret: anyone holding it can post into the conversation by email." },
  { table: "growthMessages", fields: ["idempotencyKey", "providerKey"], why: "Internal keys that stop a message being sent, or filed, twice." },
  { table: "growthMessages", fields: ["attachments[].storageId"], why: "Stored-file ids. Attachments are listed by name, type and size; the files themselves are not in the export." },
  { table: "growthEnrollments", fields: ["lease"], why: "The journey worker's lock token." },
  { table: "growthStepRuns", fields: ["key"], why: "An internal key that stops a journey step running twice." },
  { table: "growthEvents", fields: ["key"], why: "An internal key that stops an event being recorded twice." },
  { table: "partnerClicks", fields: ["token"], why: "The referral cookie's value: whoever holds it can credit a sign-up to the partner." },
  { table: "partnerPayouts", fields: ["idempotencyKey"], why: "Sent to Stripe with each payout so a retry never pays twice." },
  { table: "partnerAdjustments", fields: ["sourceRef"], why: "An internal key (a Stripe event or a staff request) that stops an adjustment being recorded twice." },
];

/** What this export and erasure do not reach, said in the file and on the page. */
export const NOT_COVERED: readonly string[] = [
  "Copies held by providers: iClosed and GoHighLevel (contacts and calls), Stripe (a partner's payout account and bank details), and the email and SMS providers' delivery logs. Delete those at each provider.",
  "Import rows of an import that was never committed and matched no record.",
  "Words about the person on someone else's Growth record where they are not a stakeholder.",
  "Early-access requests, demo and setup bookings (erasure does delete the messages, replies, research and text permission around a demo, but not the appointment), help and privacy requests, and anything in a Selestial company workspace: those have their own records and data-rights tools.",
  "Backups, which age out on their own schedule.",
];

const OMIT_BY_TABLE = new Map<string, string[]>();
for (const row of OMITTED) for (const field of row.fields) if (!field.includes("[")) OMIT_BY_TABLE.set(row.table, [...(OMIT_BY_TABLE.get(row.table) ?? []), field]);

/** A row as the export writes it. */
export function exportRow(table: string, row: Record<string, unknown>): Record<string, unknown> {
  const out = without(row, OMIT_BY_TABLE.get(table) ?? []);
  if (table === "growthMessages" && Array.isArray(out.attachments)) out.attachments = (out.attachments as Record<string, unknown>[]).map((file) => without(file, ["storageId"]));
  return out;
}

/** One page of one unit for the export. Bounded: one index range, `size` rows. */
export async function exportPage(ctx: QueryCtx, unit: Unit, cursor: string | null, size: number, matching: Matching): Promise<{ table: string; rows: Record<string, unknown>[]; cursor: string | null }> {
  const { spec } = unit;
  const page = await loose(ctx)
    .query(spec.table)
    .withIndex(spec.index, (q) => q.eq(spec.field, unit.value))
    .paginate({ cursor, numItems: size });
  const rows = page.page.filter((row) => row[spec.field] === unit.value && (!spec.mine || spec.mine(row, { ...matching, contactId: unit.contactId }))).map((row) => exportRow(spec.table, row));
  return { table: spec.table, rows, cursor: page.isDone ? null : page.continueCursor };
}

// ── Erasure ───────────────────────────────────────────────────────────────────────────────────────

/**
 * One batch of one unit. Deleted rows leave the index, so a delete always reads the first rows again; anything kept is
 * paged by cursor. A change that moves a row within the record's index range (an enrollment's state) can only move a
 * row already changed, and changing it again changes nothing, so no row is missed or counted twice.
 */
export async function erasePage(ctx: MutationCtx, unit: Unit, cursor: string | null, size: number, run: Omit<Erasing, "ctx" | "contactId">): Promise<{ changed: number; done: boolean; cursor: string | null }> {
  const { spec } = unit;
  const range = () =>
    loose(ctx)
      .query(spec.table)
      .withIndex(spec.index, (q) => q.eq(spec.field, unit.value));
  if (spec.erase === "keep") return { changed: 0, done: true, cursor: null };
  if (spec.erase === "delete") {
    const rows = await range().take(size);
    for (const row of rows) await loose(ctx).delete(row._id);
    return { changed: rows.length, done: rows.length < size, cursor: null };
  }
  const page = await range().paginate({ cursor, numItems: size });
  let changed = 0;
  for (const row of page.page) {
    if (row[spec.field] !== unit.value) continue;
    if (spec.mine && !spec.mine(row, { patterns: run.patterns, addresses: run.addresses, contactId: unit.contactId })) continue;
    const patch = await spec.erase(row, { ...run, ctx, contactId: unit.contactId });
    if (!patch) continue;
    await loose(ctx).patch(row._id, patch);
    changed += 1;
  }
  return { changed, done: page.isDone, cursor: page.isDone ? null : page.continueCursor };
}
