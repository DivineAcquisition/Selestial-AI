/**
 * What's new in Help & Support (docs/releases/00-runbook.md): the newest product notes from the public changelog, and
 * which of them this person hasn't been shown.
 *
 *   feed   up to three notes for this person's company, and whether any is new to them
 *   begin  what was already there when they first came is not news: it is all noted as seen, once
 *   seen   the notes just shown to them, and only those
 *
 * What someone has seen is theirs alone, in this company (`notificationPreferences`, one row for each member of each
 * company), so opening the list never marks it read for anyone else. It is kept by note id, not by date: two notes from
 * one day stay apart, a note added late with an older date is still new, and a corrected note, which keeps its id, isn't.
 * Nothing here sends anything. Developer notes are never in it.
 */
import { v } from "convex/values";

import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { accessContextFor, agentAccessFor } from "./lib/billing/entitlements";
import { companyMutation, companyQuery } from "./lib/builders";
import { CHANGELOG } from "./lib/docs/changelog";
import { agentOfArea, AREA_LABEL, CATEGORY_LABEL, newestFirst } from "./lib/docs/releaseNotes";
import { preferencesOf } from "./lib/notify/preferences";

const SHOWN = 3;
const KEPT = 500;

export const feed = companyQuery({
  args: {},
  handler: async (ctx) => {
    const access = await accessContextFor(ctx, ctx.company);
    // An agent's note is for companies whose plan has that agent. Everything else is for everyone.
    const relevant = newestFirst(CHANGELOG).filter((entry) => {
      if (entry.audience !== "product") return false;
      const agent = agentOfArea(entry.area);
      return agent === null || agentAccessFor(ctx.company, agent, true, access).executable;
    });
    // Selestial Support inside a company has no reading history there, and never leaves one.
    const seen = ctx.support ? undefined : (await preferencesOf(ctx, ctx.companyId, ctx.member._id))?.releaseNotesSeen;
    const known = seen ? new Set(seen) : null;
    const fresh = known ? relevant.filter((entry) => !known.has(entry.id)) : [];
    // What they haven't seen comes first, so a note added late isn't lost behind newer ones; then it reads newest first.
    const shown = newestFirst([...fresh, ...relevant.filter((entry) => !fresh.includes(entry))].slice(0, SHOWN));
    return {
      reading: ctx.support ? ("off" as const) : known ? ("on" as const) : ("not_started" as const),
      unread: fresh.length,
      items: shown.map((entry) => ({ id: entry.id, date: entry.date, title: entry.title, body: entry.body, who: entry.who ?? null, steps: entry.steps ?? [], category: entry.category ? CATEGORY_LABEL[entry.category] : null, area: entry.area ? AREA_LABEL[entry.area] : null, isNew: fresh.includes(entry) })),
    };
  },
});

async function store(ctx: MutationCtx & { companyId: Id<"companies">; member: { _id: Id<"members"> } }, ids: readonly string[]) {
  const now = Date.now();
  const row = await preferencesOf(ctx, ctx.companyId, ctx.member._id);
  if (row) await ctx.db.patch(row._id, { releaseNotesSeen: [...ids], updatedAt: now });
  else await ctx.db.insert("notificationPreferences", { companyId: ctx.companyId, memberId: ctx.member._id, email: [], releaseNotesSeen: [...ids], updatedAt: now });
}

/** Their first visit: the archive is not news. Asking again changes nothing. */
export const begin = companyMutation({
  anyArea: true,
  args: {},
  handler: async (ctx) => {
    const row = await preferencesOf(ctx, ctx.companyId, ctx.member._id);
    if (row?.releaseNotesSeen) return null;
    await store(ctx, CHANGELOG.map((entry) => entry.id));
    return null;
  },
});

export const seen = companyMutation({
  anyArea: true,
  args: { ids: v.array(v.string()) },
  handler: async (ctx, args) => {
    const real = new Set(CHANGELOG.map((entry) => entry.id));
    const shown = args.ids.slice(0, SHOWN).filter((id) => real.has(id));
    const before = (await preferencesOf(ctx, ctx.companyId, ctx.member._id))?.releaseNotesSeen;
    if (before && shown.every((id) => before.includes(id))) return null;
    await store(ctx, [...new Set([...(before ?? real), ...shown])].slice(-KEPT));
    return null;
  },
});
