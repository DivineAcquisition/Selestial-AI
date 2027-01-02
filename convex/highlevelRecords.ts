/**
 * Reading what HighLevel holds about the clients Selestial knows, besides messages: the team's notes, tags, and (when the
 * Owner chose them in setup) opportunities and appointments. Context for the agents and nothing else: a note answers
 * nobody, an appointment books nothing, an opportunity's value prices nothing, and a tag permits no message.
 *
 * Each matched client has a time it is read next (highlevelContacts.recordsDueAt): at once when first matched, soon after
 * they write, when HighLevel says one of these changed, and weekly while they are active. A run reads a few clients under
 * a lease and books the next run, so a large account is read over minutes, a crash loses one batch, and a run that was
 * interrupted is taken up by the ten-minute sweep. Contacts who are also an applicant or a cleaner are not read: their
 * card mixes hiring with service, and no service agent may read hiring notes.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";
import { highLevelAccess } from "./highlevel";
import { withholdAccess } from "./lib/clientCare/read";
import { highLevelApp, highLevelClient, HighLevelError, type HighLevelApi } from "./lib/highlevel/client";
import { dropRecord, readable, readsRecords } from "./lib/highlevel/records";
import { findingsOf, keepFindings } from "./lib/imports/findings";
import { atLocalMinute, startOfDate } from "./lib/time";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const LEASE = 5 * MINUTE;
/** Clients per run. Each takes up to four requests, 110 ms apart: about twelve seconds, and a tenth of HighLevel's limit. */
const PER_RUN = 25;
const BETWEEN_RUNS = 2_000;
/** Read again this often while they are in touch. Notes have no notice of their own unless the app is subscribed to them. */
const AGAIN_MS = 7 * DAY;
const ACTIVE_MS = 90 * DAY;
const KEEP = { note: 30, tag: 25, opportunity: 10, appointment: 20 } as const;
const TEXT = 1500;

export const due = internalMutation({
  args: { connectionId: v.id("highlevelConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    const now = Date.now();
    if (!connection || !readsRecords(connection) || connection.status === "checking" || (connection.recordsRun?.leaseUntil ?? 0) > now) return null;
    const rows = await ctx.db
      .query("highlevelContacts")
      .withIndex("by_connection_records_due", (q) => q.eq("connectionId", connection._id).gt("recordsDueAt", 0).lte("recordsDueAt", now))
      .take(PER_RUN * 4);
    const contacts: { id: Id<"highlevelContacts">; contactId: string }[] = [];
    for (const row of rows) {
      if (contacts.length === PER_RUN) break;
      if (readable(row)) contacts.push({ id: row._id, contactId: row.contactId });
      else await ctx.db.patch(row._id, { recordsDueAt: undefined });
    }
    if (!contacts.length) {
      if (rows.length === PER_RUN * 4) await ctx.scheduler.runAfter(0, internal.highlevelRecords.run, { connectionId: connection._id });
      return null;
    }
    await ctx.db.patch(connection._id, { recordsRun: { failures: 0, ...connection.recordsRun, leaseUntil: now + LEASE } });
    return { contacts, opportunities: connection.setup.opportunities, appointments: connection.setup.appointments, locationId: connection.locationId };
  },
});

const rowValidator = v.object({
  kind: v.union(v.literal("note"), v.literal("tag"), v.literal("opportunity"), v.literal("appointment")),
  remoteId: v.string(),
  text: v.string(),
  place: v.optional(v.string()),
  status: v.optional(v.string()),
  valueCents: v.optional(v.number()),
  startsAt: v.optional(v.number()),
  /** An appointment's wall-clock time when HighLevel names no zone: worked out in the company's. */
  local: v.optional(v.string()),
  at: v.optional(v.number()),
});
type Row = typeof rowValidator.type;

const localMoment = (local: string, timezone: string): number | undefined => {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(local);
  return match ? atLocalMinute(startOfDate(match[1], timezone), Number(match[2]) * 60 + Number(match[3]), timezone) : undefined;
};

/** One client's records as HighLevel has them now: what changed is written, what is gone is removed, the rest is left alone. */
export const keep = internalMutation({
  args: { contact: v.id("highlevelContacts"), rows: v.array(rowValidator), /** The kinds HighLevel answered for. One it wouldn't give is left as it was. */ kinds: v.array(v.string()) },
  handler: async (ctx, args): Promise<number> => {
    const contact = await ctx.db.get(args.contact);
    const connection = contact ? await ctx.db.get(contact.connectionId) : null;
    const now = Date.now();
    // Disconnected, or a person said the contact is someone else, while it was being read: nothing is kept.
    if (!contact || !connection || !readsRecords(connection) || !readable(contact)) return 0;
    const company = await ctx.db.get(contact.companyId);
    if (!company) return 0;
    const mirrors = await ctx.db.query("highlevelMirrors").withIndex("by_connection_contact", (q) => q.eq("connectionId", connection._id).eq("contactId", contact.contactId)).take(200);
    const own = new Set(mirrors.flatMap((row) => (row.remoteId ? [row.remoteId] : [])));
    const ours = (row: Row) => own.has(row.remoteId) || (row.kind === "tag" && /^selestial (?:client|applicant|cleaner)$/i.test(row.text)) || (row.kind === "note" && /^Selestial:/.test(row.text));
    const before = await ctx.db.query("highlevelRecords").withIndex("by_connection_contact", (q) => q.eq("connectionId", connection._id).eq("contactId", contact.contactId)).take(300);
    const counts: Record<Row["kind"], number> = { note: 0, tag: 0, opportunity: 0, appointment: 0 };
    const kept = new Set<string>();
    let changed = 0;
    for (const row of args.rows) {
      if (ours(row) || counts[row.kind] >= KEEP[row.kind]) continue;
      counts[row.kind] += 1;
      const key = `${row.kind}:${row.remoteId}`;
      if (kept.has(key)) continue;
      kept.add(key);
      const startsAt = row.startsAt ?? (row.local ? localMoment(row.local, company.timezone) : undefined);
      const fields = { customerId: contact.customerId!, text: withholdAccess(row.text).text.slice(0, TEXT), place: row.place, status: row.status, valueCents: row.valueCents, startsAt, at: row.at };
      const prior = before.find((old) => old.kind === row.kind && old.remoteId === row.remoteId);
      const same = prior && (Object.keys(fields) as (keyof typeof fields)[]).every((name) => prior[name] === fields[name]);
      if (same) continue;
      changed += 1;
      if (prior) await ctx.db.patch(prior._id, { ...fields, readAt: now });
      else await ctx.db.insert("highlevelRecords", { companyId: contact.companyId, connectionId: connection._id, locationId: connection.locationId, contactId: contact.contactId, kind: row.kind, remoteId: row.remoteId, ...fields, readAt: now });
      if (row.kind === "note") {
        // A note rewritten in HighLevel: what was read from its old words, and nobody decided, goes with them.
        if (prior) await dropUndecided(ctx, contact, row.remoteId);
        await keepFindings(ctx, { companyId: contact.companyId, customerId: contact.customerId!, note: row.text, source: "highlevel_note", from: "A HighLevel note", writtenAt: row.at, noteId: row.remoteId, now });
      }
    }
    for (const old of before) {
      if (kept.has(`${old.kind}:${old.remoteId}`) || !args.kinds.includes(old.kind)) continue;
      await ctx.db.delete(old._id);
      if (old.kind === "note") await dropUndecided(ctx, contact, old.remoteId);
      changed += 1;
    }
    const active = (contact.lastMessageAt ?? 0) > now - ACTIVE_MS;
    await ctx.db.patch(contact._id, { recordsReadAt: now, recordsDueAt: active ? now + AGAIN_MS : undefined });
    return changed;
  },
});

async function dropUndecided(ctx: MutationCtx, contact: Doc<"highlevelContacts">, noteId: string) {
  for (const row of await findingsOf(ctx, contact.companyId, contact.customerId!)) if (row.noteId === noteId && row.state === "suggested") await ctx.db.delete(row._id);
}

export const finish = internalMutation({
  args: { connectionId: v.id("highlevelConnections"), ok: v.boolean(), problem: v.optional(v.string()), refused: v.array(v.union(v.literal("opportunities"), v.literal("appointments"))) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return null;
    const now = Date.now();
    const failures = args.ok ? 0 : (connection.recordsRun?.failures ?? 0) + 1;
    const capabilities = { ...connection.capabilities };
    for (const what of args.refused) capabilities[what] = "unavailable";
    await ctx.db.patch(connection._id, { capabilities, recordsRun: { failures, lastAt: now, ...(args.problem ? { problem: args.problem } : {}) } });
    // The rest at once. After a failure the ten-minute sweep takes it up again, so HighLevel isn't pressed while it is down.
    if (args.ok) await ctx.scheduler.runAfter(BETWEEN_RUNS, internal.highlevelRecords.run, { connectionId: connection._id });
    return null;
  },
});

async function readOne(api: HighLevelApi, locationId: string, contactId: string, want: { opportunities: boolean; appointments: boolean }, names: { stages: Map<string, string>; calendars: Map<string, string> }, refused: Set<"opportunities" | "appointments">) {
  const rows: Row[] = [];
  const kinds: Row["kind"][] = [];
  const optional = async (what: "opportunities" | "appointments", read: () => Promise<void>) => {
    if (!want[what] || refused.has(what)) return;
    try {
      await read();
    } catch (error) {
      if (!(error instanceof HighLevelError)) throw error;
      // This install may not read one kind: the others are still read, and the Owner is told which is missing.
      if (error.kind === "not_permitted") refused.add(what);
      else if (error.kind !== "not_found") throw error;
    }
  };
  const card = await api.contact(contactId);
  // The contact was deleted in HighLevel: everything read from it goes.
  if (!card) return { rows, kinds: ["note", "tag", "opportunity", "appointment"] as Row["kind"][] };
  kinds.push("tag");
  for (const tag of card.tags ?? []) rows.push({ kind: "tag", remoteId: tag.slice(0, 120), text: tag.slice(0, 120) });
  const notes = await api.notes(contactId);
  kinds.push("note");
  for (const note of notes.slice(0, KEEP.note + 20)) rows.push({ kind: "note", remoteId: note.id, text: note.body, ...(note.at !== undefined ? { at: note.at } : {}) });
  await optional("opportunities", async () => {
    for (const deal of (await api.opportunitiesOf(locationId, contactId)).slice(0, 20)) {
      const place = deal.stageId ? names.stages.get(deal.stageId) : undefined;
      rows.push({ kind: "opportunity", remoteId: deal.id, text: deal.name, ...(place ? { place } : {}), ...(deal.status ? { status: deal.status } : {}), ...(deal.value ? { valueCents: Math.round(deal.value * 100) } : {}), ...(deal.at !== undefined ? { at: deal.at } : {}) });
    }
    kinds.push("opportunity");
  });
  await optional("appointments", async () => {
    for (const booking of (await api.appointmentsOf(contactId)).slice(0, 40)) {
      const place = booking.calendarId ? names.calendars.get(booking.calendarId) : undefined;
      rows.push({ kind: "appointment", remoteId: booking.id, text: booking.title, ...(place ? { place } : {}), ...(booking.status ? { status: booking.status } : {}), ...(booking.at !== undefined ? { startsAt: booking.at } : booking.local ? { local: booking.local } : {}) });
    }
    kinds.push("appointment");
  });
  return { rows, kinds };
}

export const run = internalAction({
  args: { connectionId: v.id("highlevelConnections") },
  handler: async (ctx, args): Promise<number> => {
    const begun = await ctx.runMutation(internal.highlevelRecords.due, args);
    if (!begun) return 0;
    const refused = new Set<"opportunities" | "appointments">();
    let read = 0;
    try {
      const app = highLevelApp();
      const found = await highLevelAccess(ctx, args.connectionId);
      if (!found || !app) throw new HighLevelError("unauthorized", "HighLevel isn't available on Selestial right now.");
      const api = highLevelClient(found.token, app.version);
      const names = { stages: new Map<string, string>(), calendars: new Map<string, string>() };
      // Names are a help, never a condition: without them a stage is simply not named.
      if (begun.opportunities) for (const p of await api.pipelines(begun.locationId).catch(() => [])) for (const stage of p.stages) names.stages.set(stage.id, `${stage.name} (${p.name})`);
      if (begun.appointments) for (const c of await api.calendars(begun.locationId).catch(() => [])) names.calendars.set(c.id, c.name);
      for (const contact of begun.contacts) {
        const { rows, kinds } = await readOne(api, begun.locationId, contact.contactId, begun, names, refused);
        await ctx.runMutation(internal.highlevelRecords.keep, { contact: contact.id, rows, kinds });
        read += 1;
      }
      await ctx.runMutation(internal.highlevelRecords.finish, { connectionId: args.connectionId, ok: true, refused: [...refused] });
    } catch (error) {
      if (!(error instanceof HighLevelError)) throw error;
      // The message sync decides whether the access really ended; here it is only tried again.
      await ctx.runMutation(internal.highlevelRecords.finish, { connectionId: args.connectionId, ok: false, problem: error.kind === "not_permitted" ? error.message : "HighLevel couldn't be read. Selestial tries again.", refused: [...refused] });
    }
    return read;
  },
});

/** The Owner turned this on for a connection that already knows its clients: each is read once, soon. */
export const readAll = internalMutation({
  args: { connectionId: v.id("highlevelConnections"), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<null> => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || !readsRecords(connection)) return null;
    const page = await ctx.db.query("highlevelContacts").withIndex("by_connection_contact", (q) => q.eq("connectionId", connection._id)).paginate({ numItems: 400, cursor: args.cursor ?? null });
    const now = Date.now();
    for (const row of page.page) if (readable(row)) await ctx.db.patch(row._id, { recordsDueAt: now });
    if (page.isDone) await ctx.scheduler.runAfter(0, internal.highlevelRecords.run, { connectionId: connection._id });
    else await ctx.scheduler.runAfter(0, internal.highlevelRecords.readAll, { connectionId: connection._id, cursor: page.continueCursor });
    return null;
  },
});

/** The Owner turned it off: what was read is removed, a batch at a time. What a person confirmed from it stays theirs. */
export const forgetAll = internalMutation({
  args: { connectionId: v.id("highlevelConnections") },
  handler: async (ctx, args): Promise<null> => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.setup.records === true) return null;
    const rows = await ctx.db.query("highlevelRecords").withIndex("by_connection_contact", (q) => q.eq("connectionId", connection._id)).take(200);
    for (const row of rows) await dropRecord(ctx, row);
    if (rows.length === 200) await ctx.scheduler.runAfter(0, internal.highlevelRecords.forgetAll, args);
    return null;
  },
});
