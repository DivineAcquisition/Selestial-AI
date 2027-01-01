/**
 * Google Calendar for a company: visits and interviews on the calendar the Owner chose, busy times from
 * the calendars the Owner chose, the events on the calendars they chose to show on Calendar, and notice when an event Selestial made is moved or deleted in Google.
 *
 * Selestial is the source of truth for visits. A change made in Google is never applied to a visit: it
 * opens a task for a person, and the next sync puts Selestial's version back only after the person acts.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { accessTokenFor } from "./google";
import { companyQuery, managerMutation } from "./lib/builders";
import { notFound } from "./lib/errors";
import { byMember, recordEvent, type Actor } from "./lib/events";
import { isNonProduction } from "./lib/environment";
import { changes, draftHash, eventIdFor, eventsBetween, freeBusy, stopChannel, watch, type EventDraft } from "./lib/google/calendar";
import { calendarBusy, isBusy } from "./lib/google/busy";
import { activeConnection, requireFeature } from "./lib/google/connection";
import { enquire } from "./lib/google/enquire";
import { GoogleError } from "./lib/google/http";
import { endpoints } from "./lib/google/platform";
import { hashToken, randomToken } from "./lib/recruiter/secrets";
import { localInstant } from "./lib/sales/cadence";
import { openTask, setTaskState } from "./lib/taskState";

const DAY = 86_400_000;
const HORIZON = 60 * DAY;

/** What a calendar event in Google can stand for: a visit, an interview, or one of Calendar's own events. */
const subjectValidator = v.union(v.object({ table: v.literal("jobs"), id: v.id("jobs") }), v.object({ table: v.literal("interviews"), id: v.id("interviews") }), v.object({ table: v.literal("calendarEvents"), id: v.id("calendarEvents") }));
type Subject = typeof subjectValidator.type;
const WHAT = { jobs: "visit", interviews: "interview", calendarEvents: "event" } as const;
const EVENT_WORDS: Record<Doc<"calendarEvents">["kind"], string> = { meeting: "A meeting", appointment: "An appointment", unavailable: "Time away", training: "A training session", inspection: "An inspection" };

type Loaded = { table: "jobs"; doc: Doc<"jobs"> } | { table: "interviews"; doc: Doc<"interviews"> } | { table: "calendarEvents"; doc: Doc<"calendarEvents"> };

async function subjectOf(ctx: { db: MutationCtx["db"] | import("./_generated/server").QueryCtx["db"] }, subject: Subject): Promise<Loaded | null> {
  if (subject.table === "jobs") {
    const doc = await ctx.db.get(subject.id);
    return doc ? { table: "jobs", doc } : null;
  }
  if (subject.table === "interviews") {
    const doc = await ctx.db.get(subject.id);
    return doc ? { table: "interviews", doc } : null;
  }
  const doc = await ctx.db.get(subject.id);
  return doc ? { table: "calendarEvents", doc } : null;
}

/** Whether Google's copy should be removed. A record that is past keeps its event, as history. */
export function isStale(subject: Subject, loaded: Loaded | null, now: number): boolean {
  if (!loaded) return true;
  if (loaded.table === "jobs") return loaded.doc.status === "cancelled" || loaded.doc.startsAt >= now + HORIZON;
  if (loaded.table === "interviews") return loaded.doc.status !== "confirmed" && loaded.doc.status !== "completed" && loaded.doc.status !== "no_show";
  return loaded.doc.status === "cancelled" || loaded.doc.startsAt >= now + HORIZON;
}

/** The event-log subject for a change to a mapped record. */
function eventSubject(link: Doc<"googleCalendarLinks">) {
  return link.subject.table === "jobs" ? { table: "jobs" as const, id: link.subject.id } : link.subject.table === "calendarEvents" ? { table: "calendarEvents" as const, id: link.subject.id } : { table: "interviews" as const, id: link.subject.id };
}

export const syncNow = managerMutation({
  args: {},
  handler: async (ctx) => {
    const connection = await requireFeature(ctx, ctx.companyId, "calendar");
    const asked = await enquire(ctx, ctx.companyId, connection._id, "calendar_sync", `calendar_sync:${Math.floor(Date.now() / 60_000)}`, {}, ctx.member._id);
    // Both ways: Selestial's own to Google, and Google's events to Calendar. Once a minute at most.
    if (!asked.repeated) await ctx.scheduler.runAfter(0, internal.googleCalendar.refreshEvents, { companyId: ctx.companyId });
    return asked;
  },
});

/** Busy times Selestial last read, between two times, for the calendars the Owner chose. */
export const busy = companyQuery({
  args: { from: v.number(), to: v.number() },
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("googleBusy").withIndex("by_company_calendar", (q) => q.eq("companyId", ctx.companyId)).take(50);
    return rows.map((row) => ({ calendarId: row.calendarId, fetchedAt: row.fetchedAt, problem: row.problem ?? null, covers: { from: row.from, to: row.to }, busy: row.busy.filter((b) => b.end > args.from && b.start < args.to) }));
  },
});

// ── The plan the worker carries out ─────────────────────────────────────────────────────────────

export const plan = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    const target = (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", args.companyId).eq("kind", "calendar_sync")).take(5)).find((r) => r.access !== "lost");
    if (!company || !target) return null;
    const now = Date.now();
    const desired: (EventDraft & { subject: Subject })[] = [];
    const jobs = await ctx.db.query("jobs").withIndex("by_company_start", (q) => q.eq("companyId", args.companyId).gte("startsAt", now - DAY).lt("startsAt", now + HORIZON)).take(1000);
    for (const job of jobs) {
      // A visit held by a migration isn't live yet: nothing about it goes to an outside calendar until release.
      if (job.status === "cancelled" || job.migration?.held) continue;
      const customer = await ctx.db.get(job.customerId);
      const property = await ctx.db.get(job.propertyId);
      const location = property ? `${property.address.line1}, ${property.address.city}, ${property.address.region} ${property.address.postalCode}` : undefined;
      desired.push({ id: eventIdFor(args.companyId, target.externalId, job._id), summary: `${job.serviceType} for ${customer?.name ?? "a customer"}`, description: `Visit in Selestial. Change it in Selestial, not here: changes made here are flagged for review and not applied.\n\n${job.scope.slice(0, 1500)}`, location, startsAt: job.startsAt, endsAt: job.endsAt, timeZone: company.timezone, subjectId: job._id, subject: { table: "jobs", id: job._id } });
    }
    // By the time they are at, like visits: a company's first 500 interviews ever used to be read, so later ones never reached the calendar.
    const interviews = await ctx.db.query("interviews").withIndex("by_company_start", (q) => q.eq("companyId", args.companyId).gte("startsAt", now - 2 * DAY)).take(500);
    for (const interview of interviews) {
      if (interview.status !== "confirmed" || !interview.startsAt || !interview.endsAt || interview.endsAt < now - DAY) continue;
      desired.push({ id: eventIdFor(args.companyId, target.externalId, interview._id), summary: "Interview (Selestial)", description: `Interview scheduled in Selestial${interview.how ? `: ${interview.how}` : ""}. Change it in Selestial.`, startsAt: interview.startsAt, endsAt: interview.endsAt, timeZone: company.timezone, subjectId: interview._id, subject: { table: "interviews", id: interview._id } });
    }
    // Calendar's own events. A private one is written as "Busy" with nothing else: its title, notes and place
    // are for the people on it, not for whoever can see the company's calendar.
    const events = await ctx.db.query("calendarEvents").withIndex("by_company_start", (q) => q.eq("companyId", args.companyId).gte("startsAt", now - 32 * DAY).lt("startsAt", now + HORIZON)).take(1000);
    for (const event of events) {
      if (event.status === "cancelled" || event.endsAt < now - DAY) continue;
      desired.push({
        id: eventIdFor(args.companyId, target.externalId, event._id),
        summary: event.private ? "Busy" : event.title,
        description: event.private ? "A private event in Selestial." : `${EVENT_WORDS[event.kind]} in Selestial. Change it in Selestial, not here: changes made here are flagged for review and not applied.${event.notes ? `\n\n${event.notes.slice(0, 1500)}` : ""}`,
        location: event.private ? undefined : event.location,
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        timeZone: event.timezone,
        subjectId: event._id,
        subject: { table: "calendarEvents", id: event._id },
      });
    }
    // Every link that can matter now, however many past ones there are: an upcoming visit's, interview's or event's link
    // was written within the horizon before it starts, and older ones are past visits that stay (platform review
    // P4-053: the first 2,000 links were read, so after about 200 days a cancelled visit stayed on the calendar).
    const links: Doc<"googleCalendarLinks">[] = [];
    for await (const link of ctx.db.query("googleCalendarLinks").withIndex("by_company_updated", (q) => q.eq("companyId", args.companyId).gte("updatedAt", now - HORIZON - 7 * DAY))) {
      if (link.calendarId === target.externalId) links.push(link);
    }
    // Removed from the calendar: a record that is gone or cancelled, an interview whose time was cancelled
    // (it goes back to waiting for a time), and a visit or event moved past the horizon. Past ones stay.
    const stale: string[] = [];
    for (const link of links) if (isStale(link.subject, await subjectOf(ctx, link.subject), now)) stale.push(link.eventId);
    return { calendarId: target.externalId, desired, stale, links: links.map((l) => ({ subjectId: l.subjectId, eventId: l.eventId, writtenHash: l.writtenHash, externalChange: l.externalChange ?? null })) };
  },
});

export const saveLink = internalMutation({
  args: { companyId: v.id("companies"), calendarId: v.string(), subject: subjectValidator, eventId: v.string(), writtenHash: v.string() },
  handler: async (ctx, args) => {
    const existing = (await ctx.db.query("googleCalendarLinks").withIndex("by_company_subject", (q) => q.eq("companyId", args.companyId).eq("subjectId", args.subject.id)).take(5)).find((l) => l.calendarId === args.calendarId);
    // Writing Selestial's version again settles a change someone made in Google: it was changed in Selestial since.
    if (existing?.externalChange) await settleChange(ctx, existing, "It was changed in Selestial; the calendar now shows Selestial's version.", { kind: "system" });
    if (existing) await ctx.db.patch(existing._id, { eventId: args.eventId, writtenHash: args.writtenHash, externalChange: undefined, externalTimes: undefined, externalTaskId: undefined, updatedAt: Date.now() });
    else await ctx.db.insert("googleCalendarLinks", { companyId: args.companyId, calendarId: args.calendarId, subject: args.subject, subjectId: args.subject.id, eventId: args.eventId, writtenHash: args.writtenHash, updatedAt: Date.now() });
    return null;
  },
});

export const dropLink = internalMutation({
  args: { companyId: v.id("companies"), eventId: v.string() },
  handler: async (ctx, args) => {
    for (const link of await ctx.db.query("googleCalendarLinks").withIndex("by_company_event", (q) => q.eq("companyId", args.companyId).eq("eventId", args.eventId)).take(5)) await ctx.db.delete(link._id);
    return null;
  },
});

/** Closes the task a change in Google opened, saying how it was settled. */
async function settleChange(ctx: MutationCtx, link: Doc<"googleCalendarLinks">, outcome: string, actor: Actor) {
  const task = link.externalTaskId ? await ctx.db.get(link.externalTaskId) : null;
  if (task && task.status !== "done" && task.status !== "cancelled") await setTaskState(ctx, task, "done", { outcome, closedAt: Date.now(), withPersonSince: null }, actor);
  await recordEvent(ctx, { companyId: link.companyId, type: "google.calendar_change_settled", actor, subject: eventSubject(link), data: { change: link.externalChange ?? "none" } });
}

/**
 * An event Selestial made was changed in Google by someone else. The visit is not changed: a person is
 * asked to decide, once per change. It stays held (the sync does not overwrite it) until the visit is
 * changed again in Selestial, or a person chooses to put Selestial's version back (`keepSelestial`).
 */
export const externalChange = internalMutation({
  args: { companyId: v.id("companies"), eventId: v.string(), change: v.union(v.literal("moved"), v.literal("deleted"), v.literal("edited")), startsAt: v.optional(v.number()), endsAt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const link = (await ctx.db.query("googleCalendarLinks").withIndex("by_company_event", (q) => q.eq("companyId", args.companyId).eq("eventId", args.eventId)).take(1))[0];
    const times = args.startsAt !== undefined && args.endsAt !== undefined ? { startsAt: args.startsAt, endsAt: args.endsAt } : undefined;
    if (!link) return null;
    if (link.externalChange === args.change) {
      // Moved again in Google: the time shown is kept current, without a second task.
      if (times && (link.externalTimes?.startsAt !== times.startsAt || link.externalTimes?.endsAt !== times.endsAt)) await ctx.db.patch(link._id, { externalTimes: times, updatedAt: Date.now() });
      return null;
    }
    const what = WHAT[link.subject.table];
    const own = link.subject.table === "calendarEvents" ? await ctx.db.get(link.subject.id) : null;
    const taskId = await openTask(ctx, {
      companyId: args.companyId,
      // Whose queue: visits are Dispatch's, interviews and training Recruiter's, inspections Quality's.
      agent: link.subject.table === "interviews" || own?.kind === "training" ? "recruiter" : own?.kind === "inspection" ? "quality" : "dispatch",
      title: `A ${what}'s Google Calendar event was ${args.change} outside Selestial`,
      nextAction: `Check the ${what} in Selestial. Selestial did not change it. If the new time is right, change the ${what} in Selestial; the calendar then follows. If not, choose "Put Selestial's time back" under Settings › Connected apps › Google Calendar.`,
      dueAt: Date.now() + 2 * 3600_000,
      completionCondition: `The ${what} in Selestial and the calendar agree.`,
      key: `calendar-change:${link._id}:${args.change}:${Math.floor(Date.now() / 3_600_000)}`,
      about: link.subject.table === "jobs" ? { table: "jobs", id: link.subject.id } : undefined,
      actor: { kind: "system" },
    });
    await ctx.db.patch(link._id, { externalChange: args.change, externalTimes: times, externalTaskId: taskId, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: args.companyId, type: "google.calendar_external_change", actor: { kind: "system" }, subject: eventSubject(link), data: { change: args.change } });
    return null;
  },
});

/**
 * Visits and interviews in the next two weeks that sit on a busy time of a calendar chosen for availability.
 * A person may schedule over a busy time; this is where it is flagged, so the Owner can decide.
 */
export const overBusy = companyQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const to = now + 14 * DAY;
    const busy = await calendarBusy(ctx, ctx.companyId, now, to);
    if (busy.length === 0) return [];
    const out: { what: "visit" | "interview"; id: string; startsAt: number; endsAt: number }[] = [];
    const jobs = await ctx.db.query("jobs").withIndex("by_company_start", (q) => q.eq("companyId", ctx.companyId).gte("startsAt", now).lt("startsAt", to)).take(1000);
    for (const job of jobs) if (job.status !== "cancelled" && isBusy(busy, job)) out.push({ what: "visit", id: job._id, startsAt: job.startsAt, endsAt: job.endsAt });
    const interviews = await ctx.db.query("interviews").withIndex("by_company_start", (q) => q.eq("companyId", ctx.companyId).gte("startsAt", now - DAY).lte("startsAt", to)).take(500);
    for (const interview of interviews) {
      if (interview.status !== "confirmed" || !interview.startsAt || !interview.endsAt || interview.endsAt < now || interview.startsAt > to) continue;
      if (isBusy(busy, { startsAt: interview.startsAt, endsAt: interview.endsAt })) out.push({ what: "interview", id: interview._id, startsAt: interview.startsAt, endsAt: interview.endsAt });
    }
    return out.sort((a, b) => a.startsAt - b.startsAt).slice(0, 50);
  },
});

/** Events changed in Google that are waiting for a person, with the time Selestial has and the time Google shows. */
export const changed = companyQuery({
  args: {},
  handler: async (ctx) => {
    const links = await ctx.db.query("googleCalendarLinks").withIndex("by_company_subject", (q) => q.eq("companyId", ctx.companyId)).take(2000);
    const out = [];
    for (const link of links) {
      if (!link.externalChange) continue;
      const subject = await subjectOf(ctx, link.subject);
      if (!subject) continue;
      // Office does not see Calendar's own events or interviews, here as on the Calendar.
      if (ctx.role === "office" && link.subject.table !== "jobs") continue;
      out.push({ linkId: link._id, what: WHAT[link.subject.table], subjectId: link.subjectId, change: link.externalChange, google: link.externalTimes ?? null, selestial: { startsAt: subject.doc.startsAt ?? null, endsAt: subject.doc.endsAt ?? null }, since: link.updatedAt });
      if (out.length >= 50) break;
    }
    return out;
  },
});

/**
 * "Put Selestial's time back": a person decided the change made in Google was wrong. The flag is cleared and
 * the next sync writes Selestial's version over it. To keep Google's time instead, the visit is changed in
 * Selestial, which settles the change the same way.
 */
export const keepSelestial = managerMutation({
  args: { linkId: v.id("googleCalendarLinks") },
  handler: async (ctx, args) => {
    const link = await ctx.db.get(args.linkId);
    if (!link || link.companyId !== ctx.companyId) notFound();
    if (!link.externalChange) return { queued: false };
    const connection = await requireFeature(ctx, ctx.companyId, "calendar");
    await settleChange(ctx, link, "A person chose to put Selestial's version back on the calendar.", byMember(ctx));
    // An empty hash makes the next sync write the event again, whatever Google now shows.
    await ctx.db.patch(link._id, { externalChange: undefined, externalTimes: undefined, externalTaskId: undefined, writtenHash: "", updatedAt: Date.now() });
    await enquire(ctx, ctx.companyId, connection._id, "calendar_sync", `calendar_sync:keep:${link._id}:${Date.now()}`, {}, ctx.member._id);
    return { queued: true };
  },
});

export const storeBusy = internalMutation({
  args: { companyId: v.id("companies"), calendarId: v.string(), from: v.number(), to: v.number(), busy: v.array(v.object({ start: v.number(), end: v.number() })), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    for (const old of await ctx.db.query("googleBusy").withIndex("by_company_calendar", (q) => q.eq("companyId", args.companyId).eq("calendarId", args.calendarId)).take(5)) await ctx.db.delete(old._id);
    await ctx.db.insert("googleBusy", { ...args, busy: args.busy.slice(0, 2000), fetchedAt: Date.now() });
    return null;
  },
});

// ── Push channels ───────────────────────────────────────────────────────────────────────────────

export const watchTarget = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const connection = await activeConnection(ctx, args.companyId, "calendar");
    const target = (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", args.companyId).eq("kind", "calendar_sync")).take(5)).find((r) => r.access !== "lost");
    const watches = await ctx.db.query("googleWatches").withIndex("by_company", (q) => q.eq("companyId", args.companyId)).take(20);
    return connection && connection.status === "connected" && target ? { connectionId: connection._id, calendarId: target.externalId, current: watches.find((w) => w.kind === "calendar" && w.target === target.externalId) ?? null } : null;
  },
});

export const saveWatch = internalMutation({
  args: { companyId: v.id("companies"), connectionId: v.id("googleConnections"), target: v.string(), channelId: v.string(), resourceId: v.string(), tokenHash: v.string(), expiresAt: v.number(), replace: v.optional(v.id("googleWatches")) },
  handler: async (ctx, args) => {
    const old = args.replace ? await ctx.db.get(args.replace) : null;
    if (old) await ctx.db.delete(old._id);
    await ctx.db.insert("googleWatches", { companyId: args.companyId, connectionId: args.connectionId, kind: "calendar", target: args.target, channelId: args.channelId, resourceId: args.resourceId, tokenHash: args.tokenHash, expiresAt: args.expiresAt, syncToken: old?.syncToken, createdAt: Date.now() });
    return null;
  },
});

/** Opens (or renews) the notification channel for the sync calendar. Without a public site address it does nothing; the timer still catches changes. */
export const ensureWatch = internalAction({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<null> => {
    const target = await ctx.runQuery(internal.googleCalendar.watchTarget, args);
    const address = endpoints().calendarWebhook;
    // A backend that is not production opens no channel on a company's calendar (convex/lib/google/http.ts).
    if (!target || !address || isNonProduction()) return null;
    if (target.current && target.current.expiresAt > Date.now() + 2 * DAY) return null;
    const access = await accessTokenFor(ctx, target.connectionId);
    if (!access.ok) return null;
    const channelToken = await randomToken();
    const channelId = `selestial-${crypto.randomUUID()}`;
    const opened = await watch(access.token, target.calendarId, { channelId, address, token: channelToken, ttlSeconds: 7 * 86_400 });
    await ctx.runMutation(internal.googleCalendar.saveWatch, { companyId: args.companyId, connectionId: target.connectionId, target: target.calendarId, channelId, resourceId: opened.resourceId, tokenHash: await hashToken(channelToken), expiresAt: opened.expiration, replace: target.current?._id });
    if (target.current?.resourceId) await stopChannel(access.token, target.current.channelId, target.current.resourceId).catch(() => undefined);
    return null;
  },
});

/** A Calendar notification, checked against the channel's own secret token. Anything else is ignored. */
export const notified = internalMutation({
  args: { channelId: v.string(), tokenHash: v.string(), state: v.string(), resourceId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const watchRow = await ctx.db.query("googleWatches").withIndex("by_channel", (q) => q.eq("channelId", args.channelId)).unique();
    if (!watchRow || watchRow.tokenHash !== args.tokenHash || (args.resourceId && watchRow.resourceId !== args.resourceId)) return "ignored" as const;
    await ctx.db.patch(watchRow._id, { lastNotifiedAt: Date.now() });
    if (args.state === "sync") return "handshake" as const;
    await ctx.scheduler.runAfter(0, internal.googleCalendar.pullChanges, { companyId: watchRow.companyId });
    return "scheduled" as const;
  },
});

/** A calendar row with no push channel, kept only to remember where the timed read got to. */
const POLL_PREFIX = "poll:";

/**
 * Where to read changes from: the sync calendar, with the push channel's sync token if there is one. Without a
 * channel (no public site address, or not production) the timer still reads changes, keeping its own token.
 */
export const watchFor = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const connection = await activeConnection(ctx, args.companyId, "calendar");
    const target = (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", args.companyId).eq("kind", "calendar_sync")).take(5)).find((r) => r.access !== "lost");
    if (!connection || connection.status !== "connected" || !target) return null;
    const rows = (await ctx.db.query("googleWatches").withIndex("by_company", (q) => q.eq("companyId", args.companyId)).take(10)).filter((w) => w.kind === "calendar" && w.target === target.externalId);
    const row = rows.find((w) => !w.channelId.startsWith(POLL_PREFIX)) ?? rows[0] ?? null;
    const links = await ctx.db.query("googleCalendarLinks").withIndex("by_company_subject", (q) => q.eq("companyId", args.companyId)).take(2000);
    return { watchId: row?._id ?? null, connectionId: connection._id, calendarId: target.externalId, syncToken: row?.syncToken ?? null, links: links.filter((l) => l.calendarId === target.externalId).map((l) => ({ eventId: l.eventId, writtenHash: l.writtenHash })) };
  },
});

export const saveSyncToken = internalMutation({
  args: { watchId: v.union(v.id("googleWatches"), v.null()), companyId: v.id("companies"), connectionId: v.id("googleConnections"), calendarId: v.string(), syncToken: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const row = args.watchId ? await ctx.db.get(args.watchId) : null;
    if (row) await ctx.db.patch(row._id, { syncToken: args.syncToken ?? undefined });
    // No channel: a row that only remembers the timed read's place. It never matches a notification (convex/http.ts checks the channel id's form).
    else if (args.syncToken) await ctx.db.insert("googleWatches", { companyId: args.companyId, connectionId: args.connectionId, kind: "calendar", target: args.calendarId, channelId: `${POLL_PREFIX}${args.companyId}`, tokenHash: "none", expiresAt: 0, syncToken: args.syncToken, createdAt: Date.now() });
    return null;
  },
});

/**
 * What changed in the sync calendar since last time. Run on each notification and on a timer, so a missed
 * notification is caught. Only Selestial's own events are looked at.
 */
export const pullChanges = internalAction({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<null> => {
    const state = await ctx.runQuery(internal.googleCalendar.watchFor, args);
    if (!state) return null;
    const access = await accessTokenFor(ctx, state.connectionId);
    if (!access.ok) return null;
    let result = await changes(access.token, state.calendarId, state.syncToken ?? undefined);
    if (result.resync) result = await changes(access.token, state.calendarId, undefined);
    const known = new Map(state.links.map((l) => [l.eventId, l]));
    const plan = await ctx.runQuery(internal.googleCalendar.plan, args);
    const desired = new Map((plan?.desired ?? []).map((d) => [d.id, d]));
    for (const event of result.events) {
      const link = known.get(event.id);
      if (event.extendedProperties?.private?.selestial !== "1" || !link) continue;
      const wanted = desired.get(event.id);
      if (!wanted) continue;
      // Only a difference from what Selestial last WROTE is someone else's change. While a visit has changed in
      // Selestial and the sync has not written it yet, Google still shows Selestial's older version: that is
      // not a change made in Google, and the sync is about to replace it.
      if (link.writtenHash !== draftHash(wanted)) continue;
      if (event.status === "cancelled") {
        await ctx.runMutation(internal.googleCalendar.externalChange, { companyId: args.companyId, eventId: event.id, change: "deleted" });
        continue;
      }
      const start = Date.parse(event.start?.dateTime ?? event.start?.date ?? "");
      const end = Date.parse(event.end?.dateTime ?? event.end?.date ?? "");
      if (start !== wanted.startsAt || end !== wanted.endsAt) await ctx.runMutation(internal.googleCalendar.externalChange, { companyId: args.companyId, eventId: event.id, change: "moved", ...(Number.isFinite(start) && Number.isFinite(end) ? { startsAt: start, endsAt: end } : {}) });
    }
    if (result.nextSyncToken) await ctx.runMutation(internal.googleCalendar.saveSyncToken, { watchId: state.watchId, companyId: args.companyId, connectionId: state.connectionId, calendarId: state.calendarId, syncToken: result.nextSyncToken });
    return null;
  },
});

/** Refreshes busy times for the next two weeks from the calendars chosen for availability. */
export const busyTargets = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    const connection = await activeConnection(ctx, args.companyId, "calendar");
    const rows = await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", args.companyId).eq("kind", "calendar_busy")).take(20);
    return company && connection?.status === "connected" ? { connectionId: connection._id, timezone: company.timezone, calendars: rows.filter((r) => r.access !== "lost").map((r) => r.externalId) } : null;
  },
});

export const refreshBusy = internalAction({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<null> => {
    const targets = await ctx.runQuery(internal.googleCalendar.busyTargets, args);
    if (!targets || targets.calendars.length === 0) return null;
    const access = await accessTokenFor(ctx, targets.connectionId);
    if (!access.ok) return null;
    const from = Date.now();
    const to = from + 14 * DAY;
    const answer = await freeBusy(access.token, { calendarIds: targets.calendars, from, to, timeZone: targets.timezone });
    for (const calendarId of targets.calendars) await ctx.runMutation(internal.googleCalendar.storeBusy, { companyId: args.companyId, calendarId, from, to, busy: answer.busy[calendarId] ?? [], problem: answer.errors[calendarId] });
    return null;
  },
});

/** How far back and ahead events are read, so last month and the next three open with them already there. */
const SHOWN_BACK = 31 * DAY;
const SHOWN_AHEAD = 92 * DAY;

const shownValidator = v.object({ id: v.string(), title: v.string(), place: v.optional(v.string()), startsAt: v.number(), endsAt: v.number(), allDay: v.optional(v.string()), private: v.optional(v.boolean()), link: v.optional(v.string()) });

/** The calendars whose events are shown on Calendar. */
export const eventTargets = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    const connection = await activeConnection(ctx, args.companyId, "calendar");
    const rows = await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", args.companyId).eq("kind", "calendar_show")).take(20);
    return company && connection?.status === "connected" ? { connectionId: connection._id, timezone: company.timezone, calendars: rows.filter((r) => r.access !== "lost" && r.connectionId === connection._id).map((r) => r.externalId) } : null;
  },
});

/** Keeps what was read, unless the calendar was turned off or Google disconnected while it was being read. */
export const storeEvents = internalMutation({
  args: { companyId: v.id("companies"), connectionId: v.id("googleConnections"), calendarId: v.string(), from: v.number(), to: v.number(), events: v.array(shownValidator), more: v.optional(v.boolean()), problem: v.optional(v.string()) },
  handler: async (ctx, { connectionId, ...row }) => {
    const chosen = (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", row.companyId).eq("kind", "calendar_show")).take(20)).some((r) => r.externalId === row.calendarId && r.connectionId === connectionId);
    if (!chosen) return null;
    for (const old of await ctx.db.query("googleEvents").withIndex("by_company_calendar", (q) => q.eq("companyId", row.companyId).eq("calendarId", row.calendarId)).take(5)) await ctx.db.delete(old._id);
    await ctx.db.insert("googleEvents", { ...row, fetchedAt: Date.now() });
    return null;
  },
});

/** Reads the events on each calendar shown. One that can't be read says so and never stops the others. */
export const refreshEvents = internalAction({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<null> => {
    const targets = await ctx.runQuery(internal.googleCalendar.eventTargets, args);
    if (!targets || targets.calendars.length === 0) return null;
    const access = await accessTokenFor(ctx, targets.connectionId);
    if (!access.ok) return null;
    const from = Date.now() - SHOWN_BACK;
    const to = Date.now() + SHOWN_AHEAD;
    for (const calendarId of targets.calendars) {
      const row = { companyId: args.companyId, connectionId: targets.connectionId, calendarId, from, to };
      try {
        const { events, more } = await eventsBetween(access.token, calendarId, { from, to, dayStart: (date) => localInstant(date, 0, targets.timezone) });
        await ctx.runMutation(internal.googleCalendar.storeEvents, { ...row, events, ...(more ? { more } : {}) });
      } catch (error) {
        // No longer shared, or deleted: what was read before is not shown as if it still held. Anything else is Google
        // having a moment, and the last read stays until the next one.
        if (error instanceof GoogleError && (error.kind === "not_found" || error.kind === "forbidden")) await ctx.runMutation(internal.googleCalendar.storeEvents, { ...row, events: [], problem: error.message });
      }
    }
    return null;
  },
});

/** Every few minutes: sync, busy times, events shown, watch renewal, and a catch-up read in case a notification was missed. */
// Companies a page at a time (later pages as their own steps, in the same ten minutes), so every company with a
// calendar is reached (platform review P5-007: it read the first 2,000 Google resource rows of all companies, of every
// kind, and a company past them never synced).
export const sweep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), bucket: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const bucket = args.bucket ?? Math.floor(Date.now() / (10 * 60_000));
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor ?? null, numItems: 200 });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.googleCalendar.sweep, { cursor: page.continueCursor, bucket });
    const companies: Id<"companies">[] = [];
    for (const company of page.page) {
      for (const kind of ["calendar_sync", "calendar_busy", "calendar_show"] as const) {
        const found = await ctx.db
          .query("googleResources")
          .withIndex("by_company_kind", (q) => q.eq("companyId", company._id).eq("kind", kind))
          .first();
        if (found) {
          companies.push(company._id);
          break;
        }
      }
    }
    for (const companyId of companies) {
      const connection = await activeConnection(ctx, companyId, "calendar");
      if (!connection || connection.status !== "connected") continue;
      await enquire(ctx, companyId, connection._id, "calendar_sync", `calendar_sync:auto:${bucket}`, {});
      await ctx.scheduler.runAfter(0, internal.googleCalendar.refreshBusy, { companyId });
      await ctx.scheduler.runAfter(0, internal.googleCalendar.refreshEvents, { companyId });
      await ctx.scheduler.runAfter(0, internal.googleCalendar.ensureWatch, { companyId });
      await ctx.scheduler.runAfter(0, internal.googleCalendar.pullChanges, { companyId });
    }
    return companies.length;
  },
});

export type LinkRow = Doc<"googleCalendarLinks">;
