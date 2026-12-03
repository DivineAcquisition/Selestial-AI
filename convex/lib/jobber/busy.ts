/**
 * Jobber visits as time a cleaner is already committed, so Selestial never books a cleaner where Jobber has
 * them (docs/integrations/jobber/phase-3.md). Only visits Selestial is keeping in sync count: a record
 * deleted in Jobber, or a snapshot kept after disconnecting, is not current enough to block anyone.
 *
 * A Jobber team member counts as a cleaner only once a person confirmed the match (jobberSync.linkTeamMember).
 * An all-day visit has no time, so it holds the whole day.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Jobber visits with a start but no end are treated as two hours long. */
const DEFAULT_LENGTH = 2 * HOUR;

export type JobberVisit = { record: Doc<"jobberRecords">; startsAt: number; endsAt: number; cleanerIds: Id<"cleaners">[] };

export function visitSpan(record: Pick<Doc<"jobberRecords">, "startsAt" | "endsAt" | "allDay">): { startsAt: number; endsAt: number } | null {
  if (record.startsAt === undefined) return null;
  if (record.allDay) return { startsAt: record.startsAt, endsAt: Math.max(record.endsAt ?? 0, record.startsAt + DAY) };
  return { startsAt: record.startsAt, endsAt: record.endsAt && record.endsAt > record.startsAt ? record.endsAt : record.startsAt + DEFAULT_LENGTH };
}

/** Scheduled Jobber visits overlapping [from, to), with the cleaners a person linked to their team members. */
export async function jobberVisitsAround(ctx: { db: QueryCtx["db"] }, companyId: Id<"companies">, from: number, to: number, limit = 400): Promise<{ visits: JobberVisit[]; limited: boolean }> {
  const rows = await ctx.db
    .query("jobberRecords")
    .withIndex("by_company_kind_start", (q) => q.eq("companyId", companyId).eq("kind", "visit").gte("startsAt", from - DAY).lt("startsAt", to))
    .take(limit);
  const users = new Map<string, Id<"cleaners"> | null>();
  const visits: JobberVisit[] = [];
  for (const record of rows) {
    if (record.removedAt || record.detachedAt || record.unscheduled || record.completedAt !== undefined) continue;
    const span = visitSpan(record);
    if (!span || span.endsAt <= from) continue;
    const cleanerIds: Id<"cleaners">[] = [];
    for (const userId of record.assignedUserIds ?? []) {
      if (!users.has(userId)) {
        const user = await ctx.db
          .query("jobberRecords")
          .withIndex("by_company_kind_jobber", (q) => q.eq("companyId", companyId).eq("kind", "user").eq("jobberId", userId))
          .first();
        users.set(userId, user && !user.detachedAt ? (user.cleanerId ?? null) : null);
      }
      const cleanerId = users.get(userId);
      if (cleanerId) cleanerIds.push(cleanerId);
    }
    visits.push({ record, ...span, cleanerIds });
  }
  return { visits, limited: rows.length === limit };
}

/** The spans one cleaner is on Jobber visits. */
export function cleanerJobberSpans(visits: JobberVisit[], cleanerId: Id<"cleaners">): { startsAt: number; endsAt: number; kind: "jobber_visit" }[] {
  return visits.filter((v) => v.cleanerIds.includes(cleanerId)).map((v) => ({ startsAt: v.startsAt, endsAt: v.endsAt, kind: "jobber_visit" as const }));
}
