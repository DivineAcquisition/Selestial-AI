/**
 * Telling cleaners that work they had taken is no longer theirs, when one change ends several visits at once: a plan
 * paused, ended, resumed or given another time (convex/servicePlans.ts, convex/plans.ts, lib/retention/planChanges.ts).
 *
 * Both plan systems go through here. One of them used to end the visits without a word, so a cleaner who had accepted
 * would have travelled to a house nobody expected them at; the other sent a text for every visit, eight at once for a
 * weekly client. Each cleaner gets one text that names every date, and says plainly not to go.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { sha256 } from "../agreements/hash";
import { atSiteClock } from "../commercial/facilities";
import { recordEvent, type Actor } from "../events";
import { queueMessage } from "../messaging/outbox";
import { clock } from "../time";
import { offerReached, tellCleanerEnded } from "./assignmentState";

/** An assignment as it was before it ended. */
export type Displaced = Doc<"assignments">;

/** The most dates one text names. More than this, and they go in a second one: a date is never left out. */
const DATES_PER_TEXT = 24;

const monthDay = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric" }).format(new Date(at));
const listed = (words: string[]) => (words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

/** "Tue, Mar 9 and Tue, Mar 16 at 1:00 PM; Fri, Mar 19 at 9:00 AM": dates that share a time are said together. */
export function datesTogether(visits: { startsAt: number; timezone: string; zone?: string }[]): string {
  const byTime = new Map<string, string[]>();
  for (const visit of [...visits].sort((a, b) => a.startsAt - b.startsAt)) {
    const time = `${clock(visit.startsAt, visit.timezone)}${visit.zone ? ` ${visit.zone}` : ""}`;
    byTime.set(time, [...(byTime.get(time) ?? []), monthDay(visit.startsAt, visit.timezone)]);
  }
  return [...byTime].map(([time, days]) => `${listed(days)} at ${time}`).join("; ");
}

export function endedTogetherSms(company: string, dates: string, count: number): string {
  return `${company}: you are no longer assigned to these ${count} jobs: ${dates}. Please don't travel to them. Their links are closed. If you're needed at a new time, you'll get a new offer for it.`;
}

/**
 * Tells everyone these endings displaced, once each. One ending is said as it always was. Several to one cleaner are one
 * text. An offer that never reached its cleaner is closed without a word: there is nothing to take back.
 */
export async function tellCrewTogether(ctx: MutationCtx, companyId: Id<"companies">, displaced: readonly Displaced[], actor: Actor): Promise<{ cleaners: number }> {
  const company = await ctx.db.get(companyId);
  if (!company) return { cleaners: 0 };
  const mine = new Map<Id<"cleaners">, { before: Displaced; job: Doc<"jobs"> }[]>();
  for (const before of displaced) {
    if (before.status !== "accepted" && before.status !== "offered") continue;
    const job = await ctx.db.get(before.jobId);
    if (!job || job.endsAt <= Date.now() || (before.status === "offered" && !(await offerReached(ctx, before)))) continue;
    mine.set(before.cleanerId, [...(mine.get(before.cleanerId) ?? []), { before, job }]);
  }
  for (const [cleanerId, rows] of mine) {
    if (rows.length === 1) {
      await tellCleanerEnded(ctx, rows[0].before, actor);
      continue;
    }
    const cleaner = await ctx.db.get(cleanerId);
    if (!cleaner) continue;
    rows.sort((a, b) => a.job.startsAt - b.job.startsAt);
    for (let at = 0; at < rows.length; at += DATES_PER_TEXT) {
      const part = rows.slice(at, at + DATES_PER_TEXT);
      const visits = await Promise.all(part.map(async ({ job }) => ({ startsAt: job.startsAt, ...(await clockOf(ctx, company, job)) })));
      const message = await queueMessage(ctx, {
        companyId,
        purpose: part.some(({ before }) => before.status === "accepted") ? "assignment_ended" : "offer_withdrawn",
        cleaner,
        jobId: part[0].job._id,
        assignmentId: part[0].before._id,
        body: endedTogetherSms(company.name, datesTogether(visits), part.length),
        dedupeKey: `ended-together:${sha256(part.map(({ before }) => before._id as string).sort().join("|")).slice(0, 32)}`,
        actor,
      });
      // Each visit's own record says the cleaner was told, though one text told them of several.
      for (const { before } of part) await recordEvent(ctx, { companyId, type: "assignment.end_told", actor, subject: { table: "assignments", id: before._id }, data: { jobId: before.jobId, cleanerId, messageId: message._id, together: part.length } });
    }
  }
  return { cleaners: mine.size };
}

async function clockOf(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">): Promise<{ timezone: string; zone?: string }> {
  const at = await atSiteClock(ctx, company, job);
  return { timezone: at.timezone, ...(at.zone ? { zone: at.zone } : {}) };
}

export type CrewAffected = { cleanerId: Id<"cleaners">; name: string; /** Visits they had accepted, and offers they know of. */ accepted: number; offered: number; dates: string };

/** Who loses work if these visits go, before anything is changed: every cleaner by name, with the dates they would be told. */
export async function crewAffected(ctx: Pick<QueryCtx, "db">, company: Doc<"companies">, jobs: readonly Doc<"jobs">[]): Promise<CrewAffected[]> {
  const byCleaner = new Map<Id<"cleaners">, { accepted: number; offered: number; visits: { startsAt: number; timezone: string }[] }>();
  for (const job of jobs) {
    const timezone = (await ctx.db.get(job.propertyId))?.timezone ?? company.timezone;
    const rows = await ctx.db
      .query("assignments")
      .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
      .take(50);
    for (const row of rows) {
      if (row.status !== "accepted" && !(row.status === "offered" && (await offerReached(ctx as never, row)))) continue;
      const mine = byCleaner.get(row.cleanerId) ?? { accepted: 0, offered: 0, visits: [] };
      mine[row.status as "accepted" | "offered"] += 1;
      mine.visits.push({ startsAt: job.startsAt, timezone });
      byCleaner.set(row.cleanerId, mine);
    }
  }
  return Promise.all([...byCleaner].map(async ([cleanerId, row]) => ({ cleanerId, name: (await ctx.db.get(cleanerId))?.name ?? "A cleaner", accepted: row.accepted, offered: row.offered, dates: datesTogether(row.visits) })));
}
