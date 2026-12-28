/**
 * Support metrics for Selestial's support staff (docs/support/00-architecture.md, Phase 4). Measurements only:
 * no targets, nothing framed as on time or late, and none of it reaches a company. The arithmetic is in
 * lib/support/metrics.ts.
 *
 * Reads only counts and times. No request's words, no company's name, no person.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { staffQuery } from "./lib/builders";
import { notFound } from "./lib/errors";
import { KIND_LABELS } from "./lib/operations/catalog";
import { dayOf, monthOf } from "./lib/support/assistant";
import { capabilitiesOf } from "./lib/support/catalog";
import { assistantMetrics, areaGroup, emailAgentMetrics, requestMetrics, topRows } from "./lib/support/metrics";
import { AREA_INFO, type Area } from "./lib/support/requestCatalog";

const DAY = 24 * 60 * 60 * 1000;
/** Enough for a support team of Selestial's size; the page says when a period has more than this. */
const READ_LIMIT = 5000;

const AREA_WORDS: Record<string, string> = { agents: "Agents", communications: "Texts and email", connections: "Connections", billing: "Billing", platform: "Platform" };

export const overview = staffQuery({
  args: { days: v.union(v.literal(7), v.literal(30), v.literal(90)) },
  handler: async (ctx, args) => {
    // Staff who work support requests: the support role, and admins.
    if (!capabilitiesOf(ctx.staff).has("support.requests")) notFound();
    const now = Date.now();
    const since = now - args.days * DAY;

    const requests = await ctx.db
      .query("supportRequests")
      .withIndex("by_stage_created", (q) => q.eq("stage", "team").gte("createdAt", since))
      .take(READ_LIMIT);
    const stats = await ctx.db
      .query("supportAssistantStats")
      .withIndex("by_day", (q) => q.gte("day", dayOf(since)))
      .take(READ_LIMIT * 4);
    const months = [monthOf(now), monthOf(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() - 1, 1)), monthOf(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() - 2, 1))];
    const spend = [];
    for (const month of months) {
      const row = await ctx.db
        .query("supportAssistantSpend")
        .withIndex("by_month", (q) => q.eq("month", month))
        .unique();
      spend.push({ month, micros: row?.micros ?? 0, runs: row?.runs ?? 0 });
    }

    const open = await ctx.db
      .query("incidents")
      .withIndex("by_resolved_seen", (q) => q.eq("resolvedAt", 0))
      .take(READ_LIMIT);
    const closed = await ctx.db
      .query("incidents")
      .withIndex("by_resolved_seen", (q) => q.gte("resolvedAt", since))
      .take(READ_LIMIT);
    // Incidents seen in the period: open now, or resolved within it. Shared outages count once, not per company.
    const incidents = [...open, ...closed].filter((row) => row.lastSeenAt >= since && row.parentId === undefined);

    const cases = await ctx.db
      .query("supportEmailCases")
      .withIndex("by_created", (q) => q.gte("createdAt", since))
      .take(READ_LIMIT);
    const byId = new Map(requests.map((row) => [row._id, row]));
    const emailed = [];
    for (const row of cases) {
      const request = byId.get(row.requestId) ?? (await ctx.db.get(row.requestId));
      if (request) emailed.push({ row, request });
    }

    const metrics = requestMetrics(requests, now);
    const isOpen = (row: Doc<"supportRequests">) => row.state !== "resolved";
    const areaLabel = (key: string) => AREA_INFO[key as Area]?.label ?? key;
    return {
      days: args.days,
      since,
      readAt: now,
      partial: requests.length >= READ_LIMIT,
      requests: metrics,
      assistant: { ...assistantMetrics(stats), spend },
      emailAgent: emailAgentMetrics(emailed),
      problems: {
        byAgent: topRows(requests.filter((row) => areaGroup(row.area) === "agent"), (row) => row.area, areaLabel, isOpen),
        byIntegration: topRows(requests.filter((row) => areaGroup(row.area) === "integration"), (row) => row.area, areaLabel, isOpen),
        byAccount: topRows(requests.filter((row) => areaGroup(row.area) === "account"), (row) => row.area, areaLabel, isOpen),
        incidentsByKind: topRows(incidents, (row) => row.kind, (key) => KIND_LABELS[key as Doc<"incidents">["kind"]] ?? key, (row) => row.resolvedAt === 0),
        incidentsByArea: topRows(incidents, (row) => row.area, (key) => AREA_WORDS[key] ?? key, (row) => row.resolvedAt === 0),
        incidentsByProvider: topRows(incidents.filter((row) => row.provider), (row) => row.provider!, (key) => key, (row) => row.resolvedAt === 0),
      },
    };
  },
});
