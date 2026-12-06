/**
 * Reading iClosed with the server-side key (convex/lib/prospects/iclosed.ts has the verified API facts).
 *
 *   hint        a webhook delivery named a person: their calls are read back from the API and only that answer is
 *               recorded. iClosed webhooks are unsigned, so their bodies are never trusted for anything but "look".
 *   reconcile   every 15 minutes: the most recently updated calls (newest first, until the saved cursor minus an
 *               overlap) and recently updated contacts, so a missed or failed webhook is recovered.
 * Rate limits: a 429 waits iClosed's retryAfter and tries again a bounded number of times.
 */
// The presenter demo's network firewall, installed for this function file too (convex/presenterFirewall.test.ts).
import "./lib/presenter/identity";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { iclosedConfig, iclosedGet, parseApiCall, parseApiContact, type IclosedCall } from "./lib/prospects/iclosed";
import { ensureSettings, settingsOf } from "./lib/prospects/records";

const OVERLAP_MS = 15 * 60_000;
const MAX_PAGES = 5;
const MAX_HINT_ATTEMPTS = 5;

type Listed<K extends string> = { data?: { count?: number } & Partial<Record<K, unknown[]>> };

export const hint = internalAction({
  args: { key: v.string(), email: v.union(v.string(), v.null()), contactId: v.union(v.string(), v.null()), inviteeUuid: v.union(v.string(), v.null()), attempt: v.number() },
  handler: async (ctx, args): Promise<string> => {
    const config = iclosedConfig();
    if (!config) {
      await ctx.runMutation(internal.prospects.inboxSettled, { key: args.key, status: "failed", detail: "ICLOSED_API_KEY isn't set, so the booking couldn't be verified. Reconciliation will pick it up once it is." });
      await ctx.runMutation(internal.prospects.healthNoted, { provider: "iclosed", error: "ICLOSED_API_KEY isn't set on this backend." });
      return "not_configured";
    }
    const params = args.email ? { inviteeEmails: args.email } : { contactId: args.contactId ?? undefined };
    const answer = await iclosedGet<Listed<"eventCalls">>(config, "/v1/eventCalls", { ...params, eventType: "ALL", limit: 100, page: 0, orderColumn: "updatedAt", orderBy: "desc" });
    if (answer.kind === "rate_limited" || answer.kind === "unavailable") {
      if (args.attempt < MAX_HINT_ATTEMPTS) {
        await ctx.scheduler.runAfter(answer.kind === "rate_limited" ? answer.retryAfterMs : 30_000 * 2 ** args.attempt, internal.iclosedSync.hint, { ...args, attempt: args.attempt + 1 });
        return "retry";
      }
      await ctx.runMutation(internal.prospects.inboxSettled, { key: args.key, status: "failed", detail: `${answer.message} Gave up after ${args.attempt + 1} tries; reconciliation will retry.` });
      await ctx.runMutation(internal.prospects.healthNoted, { provider: "iclosed", error: answer.message });
      return "gave_up";
    }
    if (answer.kind !== "ok") {
      await ctx.runMutation(internal.prospects.inboxSettled, { key: args.key, status: "failed", detail: answer.message });
      await ctx.runMutation(internal.prospects.healthNoted, { provider: "iclosed", error: answer.message });
      return answer.kind;
    }
    const calls = (answer.data.data?.eventCalls ?? []).map(parseApiCall).filter((call): call is IclosedCall => call !== null);
    // Only calls for the person the hint named: an API search is never taken as someone else's record.
    const mine = calls.filter((call) => (args.email ? call.inviteeEmail === args.email : call.contactId === args.contactId));
    if (mine.length) {
      await ctx.runMutation(internal.prospects.iclosedSynced, { calls: mine, inviteeUuid: args.inviteeUuid });
    } else if (args.email) {
      const contacts = await iclosedGet<Listed<"contacts">>(config, "/v1/contacts", { search: args.email, limit: 10, page: 0 });
      const contact = contacts.kind === "ok" ? (contacts.data.data?.contacts ?? []).map(parseApiContact).find((c) => c?.email === args.email) : null;
      if (contact) await ctx.runMutation(internal.prospects.iclosedContactSeen, { contact });
    }
    await ctx.runMutation(internal.prospects.inboxSettled, { key: args.key, status: mine.length ? "processed" : "ignored", ...(mine.length ? {} : { detail: "No call found for this person when read back from iClosed." }) });
    await ctx.runMutation(internal.prospects.healthNoted, { provider: "iclosed" });
    return mine.length ? "processed" : "no_calls";
  },
});

export const cursors = internalQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await settingsOf(ctx);
    return { calls: settings?.iclosedCursor ?? null, contacts: settings?.iclosedContactCursor ?? null };
  },
});

export const saveCursors = internalMutation({
  args: { calls: v.optional(v.number()), contacts: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const settings = await ensureSettings(ctx);
    await ctx.db.patch(settings._id, {
      ...(args.calls !== undefined && args.calls > (settings.iclosedCursor ?? 0) ? { iclosedCursor: args.calls } : {}),
      ...(args.contacts !== undefined && args.contacts > (settings.iclosedContactCursor ?? 0) ? { iclosedContactCursor: args.contacts } : {}),
      updatedAt: Date.now(),
    });
  },
});

/** Incremental reconciliation. Bounded per run; anything left is taken on the next run. */
export const reconcile = internalAction({
  args: {},
  handler: async (ctx): Promise<{ calls: number; contacts: number } | string> => {
    const config = iclosedConfig();
    if (!config) return "not_configured";
    const cursor = await ctx.runQuery(internal.iclosedSync.cursors, {});
    const since = (cursor.calls ?? 0) - OVERLAP_MS;
    const byPerson = new Map<string, IclosedCall[]>();
    let newest = cursor.calls ?? 0;
    let seen = 0;
    let error: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answer = await iclosedGet<Listed<"eventCalls">>(config, "/v1/eventCalls", { eventType: "ALL", limit: 100, page, orderColumn: "updatedAt", orderBy: "desc" });
      if (answer.kind !== "ok") {
        error = answer.message;
        break;
      }
      const rows = (answer.data.data?.eventCalls ?? []).map(parseApiCall).filter((call): call is IclosedCall => call !== null);
      let reachedCursor = false;
      for (const call of rows) {
        if (call.updatedAt !== null && call.updatedAt < since) {
          reachedCursor = true;
          continue;
        }
        const who = call.inviteeEmail ?? (call.contactId ? `contact:${call.contactId}` : null);
        if (!who) continue;
        byPerson.set(who, [...(byPerson.get(who) ?? []), call]);
        if (call.updatedAt !== null) newest = Math.max(newest, call.updatedAt);
        seen += 1;
      }
      const count = answer.data.data?.count ?? 0;
      if (reachedCursor || rows.length < 100 || (page + 1) * 100 >= count) break;
    }
    for (const calls of byPerson.values()) await ctx.runMutation(internal.prospects.iclosedSynced, { calls });
    // Contacts who started the form but haven't booked (POTENTIAL / QUALIFIED).
    let contacts = 0;
    let newestContact = cursor.contacts ?? 0;
    const listed = await iclosedGet<Listed<"contacts">>(config, "/v1/contacts", { statuses: "POTENTIAL,QUALIFIED", limit: 100, page: 0, orderColumn: "updatedAt", orderBy: "desc" });
    if (listed.kind === "ok") {
      for (const contact of (listed.data.data?.contacts ?? []).map(parseApiContact)) {
        if (!contact || (contact.updatedAt !== null && contact.updatedAt < (cursor.contacts ?? 0) - OVERLAP_MS)) continue;
        await ctx.runMutation(internal.prospects.iclosedContactSeen, { contact });
        if (contact.updatedAt !== null) newestContact = Math.max(newestContact, contact.updatedAt);
        contacts += 1;
      }
    } else error = error ?? listed.message;
    // The cursor only moves when the read succeeded, so a failed run is redone from the same point.
    if (!error) await ctx.runMutation(internal.iclosedSync.saveCursors, { calls: newest, contacts: newestContact });
    await ctx.runMutation(internal.prospects.healthNoted, { provider: "iclosed", reconcile: true, ...(error ? { error } : {}) });
    return { calls: seen, contacts };
  },
});
