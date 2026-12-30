/**
 * What Selestial writes into the company's HighLevel sub-account, and only what the Owner turned on in setup
 * (docs/integrations/highlevel.md):
 *
 *   opportunities  Sales' deals in the pipeline and stages the Owner chose (needs Sales allowed to use HighLevel).
 *   appointments   Upcoming visits on the calendar the Owner chose (needs Dispatch allowed). Selestial stays the
 *                  schedule: HighLevel's copy is never read back, a cancelled visit is marked cancelled there and
 *                  nothing is deleted. Always written with toNotify false, so HighLevel's automations don't run.
 *   tags           One tag per kind of record a matched contact is. Tags can start HighLevel workflows; the setup
 *                  screen says so before the Owner turns them on.
 *   notes          A note on the contact for each visit or deal change written above.
 *
 * It reconciles rather than reacting to every change: each run compares Selestial's records with what was last
 * written (highlevelMirrors) and writes only the difference. Only contacts already matched to a Selestial record are
 * written to; Selestial never creates a HighLevel contact. A write with no clear answer is looked for in HighLevel
 * before it is made again, so nothing is doubled. Nothing here sends a message.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";
import { highLevelAccess, liveConnection, markReconnect } from "./highlevel";
import { companyQuery, ownerMutation } from "./lib/builders";
import { normalAddress } from "./lib/compliance/recipients";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { HighLevelError, highLevelApp, highLevelClient, type HighLevelApi, type HighLevelAppointment, type HighLevelOpportunity, type HighLevelWrite } from "./lib/highlevel/client";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Visits from a little before now up to this far ahead are shown on the calendar. */
const AHEAD = 30 * DAY;
const LEASE = 5 * MINUTE;
/** Writes per run, well under HighLevel's 100 requests per 10 seconds; the next run continues. */
const PER_RUN = 40;

type Connection = Doc<"highlevelConnections">;

const OPPORTUNITY_SCOPE = "opportunities.write";
const CALENDAR_SCOPE = "calendars/events.write";
const CONTACT_SCOPE = "contacts.write";

/** Whether each kind of write is on and allowed now, with why not in the Owner's words. */
export function writesFor(connection: Connection) {
  const s = connection.setup;
  const on = connection.status === "connected" && s.activatedAt !== undefined;
  const has = (scope: string) => connection.scopes.includes(scope);
  return {
    opportunities: on && s.opportunities && !!s.pipeline && s.agents.includes("sales") && has(OPPORTUNITY_SCOPE),
    appointments: on && s.appointments && !!s.calendarId && s.agents.includes("dispatch") && has(CALENDAR_SCOPE),
    tags: on && !!s.tags && has(CONTACT_SCOPE),
    notes: on && !!s.notes && has(CONTACT_SCOPE),
  };
}

const fp = (value: unknown) => JSON.stringify(value);
const STAGE_WORDS = { new: "New", qualifying: "Qualifying", quoting: "Quoting", won: "Won", lost: "Lost" } as const;

type Item =
  | { kind: "tags"; sourceId: string; contactId: string; fp: string; tags: string[] }
  /** `taken`: HighLevel ids already copies of the client's other deals, never adopted for this one. */
  | { kind: "opportunity"; sourceId: string; contactId: string; fp: string; remoteId?: string; taken?: string[]; fields: HighLevelOpportunity; note?: string }
  | { kind: "appointment"; sourceId: string; contactId: string; fp: string; remoteId?: string; fields: HighLevelAppointment; startMs: number; note?: string };

/** HighLevel contacts read for tags per run; a round of all of them takes as many runs as it needs. */
const CONTACT_PAGE = 500;
/** The most recently changed deals read each run, before a page of the rest. */
const NEWEST_DEALS = 200;

/**
 * Which HighLevel contact a client is: the first matched one by HighLevel's id, when there is more than one.
 * Unmatched and dismissed contacts are never written to. Looked up per client, so no contact is out of reach.
 */
function contactsOfCustomers(ctx: MutationCtx, connection: Connection) {
  const known = new Map<string, string | null>();
  return async (customerId: Id<"customers">): Promise<string | undefined> => {
    if (!known.has(customerId)) {
      const rows = await ctx.db.query("highlevelContacts").withIndex("by_connection_customer", (q) => q.eq("connectionId", connection._id).eq("customerId", customerId)).take(20);
      known.set(customerId, rows.filter((r) => r.state === "matched").map((r) => r.contactId).sort()[0] ?? null);
    }
    return known.get(customerId) ?? undefined;
  };
}

async function mirrorOf(ctx: MutationCtx, connectionId: Id<"highlevelConnections">, kind: Item["kind"], sourceId: string) {
  return ctx.db.query("highlevelMirrors").withIndex("by_connection_kind_source", (q) => q.eq("connectionId", connectionId).eq("kind", kind).eq("sourceId", sourceId)).unique();
}

/** Due unless this exact state was already written, or refused. */
const due = (row: Doc<"highlevelMirrors"> | null, print: string) => !row || (row.written !== print && row.refused !== print) || row.state === "uncertain";

type MirrorCursor = Connection["mirrorCursor"];

async function plan(ctx: MutationCtx, connection: Connection, now: number): Promise<{ items: Item[]; cursor: MirrorCursor }> {
  const allowed = writesFor(connection);
  if (!allowed.opportunities && !allowed.appointments && !allowed.tags) return { items: [], cursor: connection.mirrorCursor };
  const company = await ctx.db.get(connection.companyId);
  if (!company) return { items: [], cursor: connection.mirrorCursor };
  const contactOf = contactsOfCustomers(ctx, connection);
  const cursor = { ...connection.mirrorCursor };
  const items: Item[] = [];
  const when = (at: number) => new Date(at).toLocaleString("en-US", { timeZone: company.timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  if (allowed.tags) {
    // A page of the connection's contacts per run, from where the last run stopped, so every matched contact is
    // reached however many contacts the location has.
    const after = connection.mirrorCursor?.contact;
    const page = await ctx.db.query("highlevelContacts").withIndex("by_connection_contact", (q) => q.eq("connectionId", connection._id).gt("contactId", after ?? "")).take(CONTACT_PAGE);
    let last = after;
    let full = false;
    for (const contact of page) {
      if (items.length >= PER_RUN) {
        full = true;
        break;
      }
      last = contact.contactId;
      if (contact.state !== "matched") continue;
      const tags = [contact.customerId ? "selestial client" : null, contact.applicantId ? "selestial applicant" : null, contact.cleanerId ? "selestial cleaner" : null].filter((t): t is string => t !== null);
      if (!tags.length) continue;
      const print = fp(tags);
      if (due(await mirrorOf(ctx, connection._id, "tags", contact._id), print)) items.push({ kind: "tags", sourceId: contact._id, contactId: contact.contactId, fp: print, tags });
    }
    // The last page read to its end: the next round starts again from the first contact.
    cursor.contact = !full && page.length < CONTACT_PAGE ? undefined : last;
  }

  if (allowed.opportunities && connection.setup.pipeline) {
    const pipeline = connection.setup.pipeline;
    const seen = new Set<string>();
    const consider = async (deal: Doc<"salesOpportunities">) => {
      const contactId = deal.customerId ? await contactOf(deal.customerId) : undefined;
      if (!contactId) return;
      const row = await mirrorOf(ctx, connection._id, "opportunity", deal._id);
      // A deal that was already won or lost before it was ever copied isn't brought in closed.
      if (!row && (deal.stage === "won" || deal.stage === "lost")) return;
      const open = deal.stage === "new" || deal.stage === "qualifying" || deal.stage === "quoting";
      const fields: HighLevelOpportunity = {
        pipelineId: pipeline.id,
        name: deal.title.slice(0, 200),
        status: open ? "open" : deal.stage === "won" ? "won" : "lost",
        ...(open ? { pipelineStageId: pipeline.stages[deal.stage as "new" | "qualifying" | "quoting"] } : {}),
        ...(deal.estimateCents !== undefined ? { monetaryValue: Math.round(deal.estimateCents) / 100 } : {}),
      };
      const print = fp(fields);
      if (!due(row, print)) return;
      const moved = !row || !row.written || (JSON.parse(row.written) as HighLevelOpportunity).status !== fields.status || (JSON.parse(row.written) as HighLevelOpportunity).pipelineStageId !== fields.pipelineStageId;
      // A returning client's deals share a title: the earlier deals' copies are theirs, not this deal's to take over.
      const taken: string[] = [];
      if (!row?.remoteId && deal.customerId) {
        const others = await ctx.db.query("salesOpportunities").withIndex("by_company_customer", (q) => q.eq("companyId", connection.companyId).eq("customerId", deal.customerId)).take(100);
        for (const other of others) {
          if (other._id === deal._id) continue;
          const copy = (await mirrorOf(ctx, connection._id, "opportunity", other._id))?.remoteId;
          if (copy) taken.push(copy);
        }
      }
      items.push({ kind: "opportunity", sourceId: deal._id, contactId, fp: print, remoteId: row?.remoteId, ...(taken.length ? { taken } : {}), fields, ...(moved ? { note: `Selestial: Sales moved "${fields.name}" to ${STAGE_WORDS[deal.stage]}.` } : {}) });
    };
    // The deals changed most recently first, then a page of the rest from where the last run stopped: a deal pushed
    // past the newest ones by busier deals (leads with no HighLevel contact, say) is still reached within a round.
    const newest = await ctx.db.query("salesOpportunities").withIndex("by_company_updated", (q) => q.eq("companyId", connection.companyId).gte("updatedAt", pipeline.since)).order("desc").take(NEWEST_DEALS);
    for (const deal of newest) {
      seen.add(deal._id);
      await consider(deal);
    }
    // Sized to the room left, so nothing the page finds is cut from this run.
    const room = PER_RUN - items.length;
    if (room > 0) {
      const from = connection.mirrorCursor?.deals?.since === pipeline.since ? connection.mirrorCursor.deals.cursor : null;
      try {
        const rest = await ctx.db.query("salesOpportunities").withIndex("by_company_updated", (q) => q.eq("companyId", connection.companyId).gte("updatedAt", pipeline.since)).paginate({ cursor: from, numItems: room });
        for (const deal of rest.page) if (!seen.has(deal._id)) await consider(deal);
        cursor.deals = rest.isDone ? undefined : { since: pipeline.since, cursor: rest.continueCursor };
      } catch {
        // A mark that no longer fits (the period changed): the round starts again on the next run.
        cursor.deals = undefined;
      }
    }
  }

  if (allowed.appointments && connection.setup.calendarId) {
    const calendarId = connection.setup.calendarId;
    const jobs = await ctx.db.query("jobs").withIndex("by_company_start", (q) => q.eq("companyId", connection.companyId).gte("startsAt", now - 6 * HOUR).lte("startsAt", now + AHEAD)).take(300);
    for (const job of jobs) {
      if (job.migration) continue;
      const contactId = await contactOf(job.customerId);
      if (!contactId) continue;
      const row = await mirrorOf(ctx, connection._id, "appointment", job._id);
      const cancelled = job.status === "cancelled";
      // A visit cancelled before it was ever shown isn't added just to be cancelled.
      if (!row && cancelled) continue;
      const fields: HighLevelAppointment = { calendarId, title: `Cleaning: ${job.serviceType}`.slice(0, 200), description: `Selestial visit ${job._id}. Scheduled in Selestial; changes made here aren't read back.`, startTime: new Date(job.startsAt).toISOString(), endTime: new Date(job.endsAt).toISOString(), appointmentStatus: cancelled ? "cancelled" : "confirmed" };
      const print = fp(fields);
      if (!due(row, print)) continue;
      const before = row?.written ? (JSON.parse(row.written) as HighLevelAppointment) : null;
      const note = cancelled ? `Selestial: the visit on ${when(job.startsAt)} was ${job.skipped ? "skipped" : "cancelled"}.` : !before ? `Selestial: visit booked for ${when(job.startsAt)}.` : before.startTime !== fields.startTime ? `Selestial: visit moved to ${when(job.startsAt)}.` : undefined;
      items.push({ kind: "appointment", sourceId: job._id, contactId, fp: print, remoteId: row?.remoteId, fields, startMs: job.startsAt, ...(note ? { note } : {}) });
    }
  }
  return { items: items.slice(0, PER_RUN), cursor: cursor.contact === undefined && cursor.deals === undefined ? undefined : cursor };
}

/** Takes the run (one at a time) and returns what to write. */
export const begin = internalMutation({
  args: { connectionId: v.id("highlevelConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return null;
    const now = Date.now();
    if (connection.mirrorLeaseUntil !== undefined && connection.mirrorLeaseUntil > now) return null;
    const { items, cursor } = await plan(ctx, connection, now);
    const mirrorCursor = JSON.stringify(cursor ?? null) === JSON.stringify(connection.mirrorCursor ?? null) ? {} : { mirrorCursor: cursor };
    if (!items.length) {
      if ("mirrorCursor" in mirrorCursor) await ctx.db.patch(connection._id, mirrorCursor);
      return null;
    }
    await ctx.db.patch(connection._id, { mirrorLeaseUntil: now + LEASE, ...mirrorCursor });
    return { locationId: connection.locationId, notes: writesFor(connection).notes, items };
  },
});

const outcome = v.object({
  kind: v.union(v.literal("opportunity"), v.literal("appointment"), v.literal("tags")),
  sourceId: v.string(),
  contactId: v.string(),
  fp: v.string(),
  remoteId: v.optional(v.string()),
  result: v.union(v.literal("written"), v.literal("uncertain"), v.literal("refused"), v.literal("gone")),
  why: v.optional(v.string()),
});

export const finish = internalMutation({
  args: { connectionId: v.id("highlevelConnections"), outcomes: v.array(outcome), stop: v.optional(v.union(v.literal("unauthorized"), v.literal("rate_limited"))) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return null;
    const now = Date.now();
    for (const o of args.outcomes) {
      const row = await mirrorOf(ctx, connection._id, o.kind, o.sourceId);
      const base = { companyId: connection.companyId, connectionId: connection._id, kind: o.kind, sourceId: o.sourceId, contactId: o.contactId, updatedAt: now };
      const fields =
        o.result === "written"
          ? { state: "written" as const, written: o.fp, refused: undefined, why: undefined, remoteId: o.remoteId ?? row?.remoteId }
          : o.result === "uncertain"
            ? { state: "uncertain" as const, why: o.why, remoteId: o.remoteId ?? row?.remoteId }
            : o.result === "refused"
              ? { state: "refused" as const, refused: o.fp, why: o.why, remoteId: o.remoteId ?? row?.remoteId }
              : // The copy was removed in HighLevel: written again on the next run.
                { state: "uncertain" as const, remoteId: undefined, written: undefined, why: o.why };
      if (row) await ctx.db.patch(row._id, fields);
      else await ctx.db.insert("highlevelMirrors", { ...base, ...fields });
    }
    await ctx.db.patch(connection._id, { mirrorLeaseUntil: undefined, lastMirrorAt: now });
    if (args.stop === "unauthorized") await markReconnect(ctx, connection._id, "HighLevel refused Selestial's access while writing. Reconnect HighLevel.");
    return null;
  },
});

/** Writes one item, finding an earlier copy first when there's no id for it yet. */
async function writeOne(api: HighLevelApi, locationId: string, item: Item): Promise<{ write: HighLevelWrite; remoteId?: string }> {
  if (item.kind === "tags") return { write: await api.addTags(item.contactId, item.tags) };
  if (item.kind === "opportunity") {
    let remoteId = item.remoteId;
    // An earlier run that made the copy but never heard back: found by name, unless it's another deal's copy.
    if (!remoteId) remoteId = (await api.findOpportunities(locationId, item.contactId, item.fields.pipelineId)).find((o) => o.name === item.fields.name && !(item.taken ?? []).includes(o.id))?.id;
    if (remoteId) return { write: await api.updateOpportunity(remoteId, item.fields), remoteId };
    const write = await api.createOpportunity({ ...item.fields, locationId, contactId: item.contactId });
    return { write, remoteId: write.ok && write.id ? write.id : undefined };
  }
  let remoteId = item.remoteId;
  if (!remoteId) {
    const marker = `Selestial visit ${item.sourceId}.`;
    remoteId = (await api.findAppointments(locationId, item.fields.calendarId, item.startMs - DAY, item.startMs + DAY)).find((a) => a.contactId === item.contactId && a.description?.startsWith(marker))?.id;
  }
  if (remoteId) return { write: await api.updateAppointment(remoteId, item.fields), remoteId };
  const write = await api.createAppointment({ ...item.fields, locationId, contactId: item.contactId });
  return { write, remoteId: write.ok && write.id ? write.id : undefined };
}

export const run = internalAction({
  args: { connectionId: v.id("highlevelConnections") },
  handler: async (ctx, args): Promise<number> => {
    const begun = await ctx.runMutation(internal.highlevelMirror.begin, args);
    if (!begun) return 0;
    const outcomes: (typeof outcome.type)[] = [];
    let stop: "unauthorized" | "rate_limited" | undefined;
    try {
      const app = highLevelApp();
      const found = await highLevelAccess(ctx, args.connectionId);
      if (!found || !app) throw new HighLevelError("unauthorized", "HighLevel isn't available.");
      const api = highLevelClient(found.token, app.version);
      for (const item of begun.items) {
        const { write, remoteId } = await writeOne(api, begun.locationId, item);
        const keep = { kind: item.kind, sourceId: item.sourceId, contactId: item.contactId, fp: item.fp, ...(remoteId ? { remoteId } : {}) };
        if (write.ok) {
          outcomes.push({ ...keep, result: "written" });
          // The note follows the change it describes; a note that fails isn't worth stopping for.
          if (begun.notes && "note" in item && item.note) await api.addNote(item.contactId, item.note);
          continue;
        }
        if (write.kind === "unauthorized" || write.kind === "rate_limited") {
          stop = write.kind;
          break;
        }
        outcomes.push({ ...keep, result: write.kind === "not_found" ? "gone" : write.kind === "uncertain" ? "uncertain" : "refused", why: write.words });
      }
    } catch (error) {
      if (error instanceof HighLevelError && error.kind === "unauthorized") stop = "unauthorized";
      // Anything else (HighLevel unreachable) is tried again on the next run.
    }
    await ctx.runMutation(internal.highlevelMirror.finish, { connectionId: args.connectionId, outcomes, ...(stop ? { stop } : {}) });
    return outcomes.filter((o) => o.result === "written").length;
  },
});

// ── The Owner's choices ──────────────────────────────────────────────────────────────────────────

/** Lists the sub-account's pipelines and calendars so the Owner can choose. Reads only. */
export const loadChoices = internalAction({
  args: { connectionId: v.id("highlevelConnections") },
  handler: async (ctx, args): Promise<null> => {
    const app = highLevelApp();
    const found = await highLevelAccess(ctx, args.connectionId);
    if (!found || !app) {
      await ctx.runMutation(internal.highlevelMirror.choicesLoaded, { connectionId: args.connectionId, pipelines: [], calendars: [], problem: "HighLevel isn't available right now. Try again shortly." });
      return null;
    }
    const api = highLevelClient(found.token, app.version);
    const problems: string[] = [];
    // The numbers are read apart: an install that may not list them still texts, from HighLevel's default number.
    const numbers = await api.phoneNumbers(found.locationId).catch(() => null);
    if (numbers) await ctx.runMutation(internal.highlevelMirror.numbersLoaded, { connectionId: args.connectionId, numbers });
    const pipelines = await api.pipelines(found.locationId).catch(() => (problems.push("HighLevel didn't list the pipelines."), []));
    const calendars = await api.calendars(found.locationId).catch(() => (problems.push("HighLevel didn't list the calendars."), []));
    await ctx.runMutation(internal.highlevelMirror.choicesLoaded, { connectionId: args.connectionId, pipelines, calendars, ...(problems.length ? { problem: `${problems.join(" ")} If the app was installed before these were allowed, install it again.` } : {}) });
    return null;
  },
});

/** The sub-account's numbers that can text, in the one form numbers are kept in. */
export const numbersLoaded = internalMutation({
  args: { connectionId: v.id("highlevelConnections"), numbers: v.array(v.object({ number: v.string(), name: v.optional(v.string()), main: v.boolean() })) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status === "disconnected") return null;
    const numbers = args.numbers.flatMap((n) => {
      const number = normalAddress("sms", n.number);
      return number ? [{ ...n, number }] : [];
    });
    await ctx.db.patch(connection._id, { numbers });
    return null;
  },
});

export const choicesLoaded = internalMutation({
  args: { connectionId: v.id("highlevelConnections"), pipelines: v.array(v.object({ id: v.string(), name: v.string(), stages: v.array(v.object({ id: v.string(), name: v.string() })) })), calendars: v.array(v.object({ id: v.string(), name: v.string() })), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return null;
    await ctx.db.patch(connection._id, { choices: { pipelines: args.pipelines, calendars: args.calendars, at: Date.now(), ...(args.problem ? { problem: args.problem } : {}) } });
    return null;
  },
});

export const refreshChoices = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const connection = await liveConnection(ctx, ctx.companyId);
    if (!connection || connection.status !== "connected") throw userError("HighLevel has to be connected first.");
    await ctx.scheduler.runAfter(0, internal.highlevelMirror.loadChoices, { connectionId: connection._id });
    return null;
  },
});

/** The Owner's choices for what Selestial writes into HighLevel. Every id must be one HighLevel listed. */
export const saveWrites = ownerMutation({
  args: { notes: v.boolean(), tags: v.boolean(), pipeline: v.optional(v.object({ id: v.string(), stages: v.object({ new: v.string(), qualifying: v.string(), quoting: v.string() }) })), calendarId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const connection = await liveConnection(ctx, ctx.companyId);
    if (!connection) throw userError("Connect HighLevel first.");
    const choices = connection.choices;
    let pipeline = undefined as Connection["setup"]["pipeline"];
    if (args.pipeline) {
      const listed = choices?.pipelines.find((p) => p.id === args.pipeline!.id);
      if (!listed) throw userError("Choose a pipeline HighLevel listed. Refresh the list if it's new.");
      const stages = Object.values(args.pipeline.stages);
      if (!stages.every((id) => listed.stages.some((st) => st.id === id))) throw userError("Choose a stage from that pipeline for each Selestial stage.");
      // Deals are copied from when the pipeline was chosen; choosing a different one starts again from now.
      pipeline = { id: listed.id, stages: args.pipeline.stages, since: connection.setup.pipeline?.id === listed.id ? connection.setup.pipeline.since : Date.now() };
    }
    if (args.calendarId && !choices?.calendars.some((c) => c.id === args.calendarId)) throw userError("Choose a calendar HighLevel listed. Refresh the list if it's new.");
    const setup = { ...connection.setup, notes: args.notes, tags: args.tags, pipeline, calendarId: args.calendarId };
    await ctx.db.patch(connection._id, { setup });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "highlevel.writes_saved", actor: byMember(ctx), subject: { table: "highlevelConnections", id: connection._id }, data: { notes: args.notes, tags: args.tags, pipeline: pipeline ? "chosen" : "none", calendar: args.calendarId ? "chosen" : "none" } });
    await ctx.scheduler.runAfter(0, internal.highlevelMirror.run, { connectionId: connection._id });
    return null;
  },
});

/** The choices and what is being written, for the setup screen. Ids and names only, never tokens. */
export const writes = companyQuery({
  args: {},
  handler: async (ctx) => {
    const connection = await liveConnection(ctx, ctx.companyId);
    if (!connection) return null;
    const allowed = writesFor(connection);
    const rows = await ctx.db.query("highlevelMirrors").withIndex("by_connection_kind_source", (q) => q.eq("connectionId", connection._id)).take(500);
    const count = (kind: Doc<"highlevelMirrors">["kind"], state: Doc<"highlevelMirrors">["state"]) => rows.filter((r) => r.kind === kind && r.state === state).length;
    const has = (scope: string) => connection.scopes.includes(scope);
    return {
      choices: connection.choices ?? null,
      chosen: { notes: !!connection.setup.notes, tags: !!connection.setup.tags, pipeline: connection.setup.pipeline ? { id: connection.setup.pipeline.id, stages: connection.setup.pipeline.stages } : null, calendarId: connection.setup.calendarId ?? null },
      allowed,
      /** The install's grant: an older install may not include these. */
      granted: { contacts: has(CONTACT_SCOPE), opportunities: has(OPPORTUNITY_SCOPE), appointments: has(CALENDAR_SCOPE) },
      written: { opportunities: count("opportunity", "written"), appointments: count("appointment", "written"), tags: count("tags", "written") },
      refused: rows.filter((r) => r.state === "refused").length,
      lastMirrorAt: connection.lastMirrorAt ?? null,
    };
  },
});
