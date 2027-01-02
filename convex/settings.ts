/**
 * Settings: the company's own rules, read and written in one place.
 *
 * Business settings (name, time zone, areas, hours, services) are one document with a revision: a save
 * must name the revision it started from, so a stale browser tab reloads instead of overwriting. The
 * other agent settings keep their own functions (permissions.ts, dispatch.ts, dispatchOps.ts,
 * recruiter.ts) and are not revision-protected here.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { companyQuery, ownerMutation, ownerQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { describeEvents } from "./lib/eventWords";
import { historyEntry, PLAYBOOK_AGENTS, PLAYBOOK_EVENTS, settingLabel, versionChanges } from "./lib/playbookHistory";
import { connectionList } from "./lib/settings/connections";
import { businessSettingsOf, hoursWindowValidator, hoursKey, normalizeBusiness, revisionOf, serviceValidator, validTimezone } from "./lib/settings/business";
import { text } from "./lib/text";
import { setupOf } from "./lib/marketing/records";

export const STALE = "These settings were changed somewhere else since you opened them. Reload to see the latest, then make your changes again.";

/** The business settings any member can read. Only the Owner changes them. */
export const business = companyQuery({
  args: {},
  handler: async (ctx) => {
    const settings = businessSettingsOf(ctx.company);
    return {
      revision: revisionOf(ctx.company),
      name: ctx.company.name,
      timezone: ctx.company.timezone,
      serviceAreas: settings.serviceAreas,
      hours: settings.hours,
      /** Always empty: services are in Services. A tab opened before December 31, 2026 still reads the field. */
      services: [] as never[],
      /** True once the Owner has saved any business rule. Before that, nothing is restricted. */
      configured: ctx.company.businessSettings !== undefined,
      canEdit: ctx.role === "owner",
    };
  },
});

/**
 * Saves the whole business draft or nothing. It names the revision it was read at; a different revision
 * means someone saved since, and the draft is refused. A draft that normalizes to what is already saved
 * writes nothing and does not move the revision.
 */
export const saveBusiness = ownerMutation({
  support: { capability: "records.edit", summary: "updated your business settings" },
  args: {
    expectedRevision: v.number(),
    name: v.string(),
    timezone: v.string(),
    /** Left out by the Settings page, whose coverage panel saves through convex/coverage.ts. Absent keeps the list. */
    serviceAreas: v.optional(v.array(v.string())),
    hours: v.array(hoursWindowValidator),
    /** Not read, and accepted only from a tab opened before December 31, 2026: services are in Services. */
    services: v.optional(v.array(serviceValidator)),
  },
  handler: async (ctx, args) => {
    const revision = revisionOf(ctx.company);
    if (args.expectedRevision !== revision) throw userError(STALE);
    const current = businessSettingsOf(ctx.company);
    // Every part is checked before anything is written.
    const name = text(args.name, "Company name", 160);
    const timezone = validTimezone(args.timezone);
    const next = normalizeBusiness(args, current);

    const sections: string[] = [];
    if (name !== ctx.company.name) sections.push("name");
    if (timezone !== ctx.company.timezone) sections.push("time zone");
    if (JSON.stringify(next.serviceAreas) !== JSON.stringify(current.serviceAreas)) sections.push("areas");
    if (hoursKey(next.hours) !== hoursKey(current.hours)) sections.push("hours");
    if (sections.length === 0) return { revision, changed: false };

    await ctx.db.patch(ctx.companyId, { name, timezone, businessSettings: { ...ctx.company.businessSettings, ...next }, settingsRevision: revision + 1 });
    await recordEvent(ctx, {
      companyId: ctx.companyId,
      type: "company.business_settings_changed",
      actor: byMember(ctx),
      subject: { table: "companies", id: ctx.companyId },
      data: { sections: sections.join(", "), revision: revision + 1 },
    });
    return { revision: revision + 1, changed: true };
  },
});

/** What this deployment is connected to. No credentials, and no claim that an outside service is reachable. */
export const connections = companyQuery({
  args: {},
  handler: async (ctx) => {
    const mailboxes = await ctx.db
      .query("mailboxConnections")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .take(20);
    // Evidence that sending really works: a recent message the provider confirmed as delivered.
    const recent = await ctx.db
      .query("messages")
      .withIndex("by_company_queued", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(300);
    const deliveredAt = (channel: "sms" | "email") => recent.find((row) => (row.channel ?? "sms") === channel && row.status === "delivered")?.deliveredAt ?? null;
    return {
      checkedLive: false as const,
      note: "This shows what the deployment is set up to use. It does not test any outside service.",
      connections: connectionList({ mailboxes: mailboxes.map((row) => ({ provider: row.provider, status: row.status })) }),
      delivered: { email: deliveredAt("email"), sms: deliveredAt("sms") },
    };
  },
});

/** The company's own history, newest first, in words. The Owner only. Events hold ids and small facts, never message text. */
/**
 * The latest saves of one agent's Playbook, newest first: who saved, when, and each setting before and
 * after. Saves made before versions were kept come from their events, with only who and which settings.
 */
export const playbookHistory = ownerQuery({
  args: { agent: v.union(...PLAYBOOK_AGENTS.map((agent) => v.literal(agent))) },
  handler: async (ctx, args) => {
    const LIMIT = 12;
    const versions = await ctx.db
      .query("playbookVersions")
      .withIndex("by_company_agent_at", (q) => q.eq("companyId", ctx.companyId).eq("agent", args.agent))
      .order("desc")
      .take(LIMIT);
    const names = new Map<string, string>();
    for (const version of versions) {
      if (!version.memberId || names.has(version.memberId)) continue;
      const member = await ctx.db.get(version.memberId);
      names.set(version.memberId, member && member.companyId === ctx.companyId ? member.name : "A team member");
    }
    const kept = versions.map((version) => ({
      id: version._id as string,
      at: version.at,
      who: version.memberId ? (names.get(version.memberId) ?? "A team member") : "Selestial",
      revision: typeof version.after?.revision === "number" ? (version.after.revision as number) : null,
      changed: [] as string[],
      proposal: null as string | null,
      ...versionChanges(args.agent, version),
    }));
    if (kept.length >= LIMIT) return kept;
    // Older saves, from before versions were kept: only what their events recorded.
    const oldest = kept.length ? kept[kept.length - 1].at : Infinity;
    const types = new Set(PLAYBOOK_EVENTS[args.agent]);
    // Marketing's saves are recorded against its setup record; every other Playbook's against the company.
    const subjectId: string | null = args.agent === "marketing" ? ((await setupOf(ctx, ctx.companyId))?._id ?? null) : ctx.companyId;
    if (subjectId === null) return kept;
    const recent = await ctx.db
      .query("events")
      .withIndex("by_company_subject_at", (q) => q.eq("companyId", ctx.companyId).eq("subjectId", subjectId).lt("at", oldest === Infinity ? Number.MAX_SAFE_INTEGER : oldest))
      .order("desc")
      .take(400);
    const saves = recent.filter((event) => types.has(event.type)).slice(0, LIMIT - kept.length);
    const who = new Map((await describeEvents(ctx, ctx.company, saves, Date.now())).map((row) => [row.id, row.actor.label]));
    return [
      ...kept,
      ...saves.map((event) => {
        const entry = historyEntry(event);
        return { id: event._id as string, at: event.at, who: who.get(event._id) ?? "A team member", ...entry, changed: entry.changed.map((key) => settingLabel(args.agent, key)), changes: null, more: 0 };
      }),
    ];
  },
});

export const activity = ownerQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("events")
      .withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .paginate(args.paginationOpts);
    const described = await describeEvents(ctx, ctx.company, result.page, Date.now());
    return {
      ...result,
      page: described.map((row) => ({ id: row.id, at: row.at, type: row.type, actor: row.actor.label, actorKind: row.actor.kind, text: row.text, described: row.described })),
    };
  },
});
