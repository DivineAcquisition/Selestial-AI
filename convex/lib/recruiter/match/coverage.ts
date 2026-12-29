/**
 * What Dispatch can tell Recruiter about where people are needed: how many upcoming visits still have no cleaner, by
 * weekday, time of day and kind of work. Counts only. No customer, address, price or cleaner leaves Dispatch's records.
 */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { localParts } from "../../availability";
import { coverageOf } from "../../dispatch/crew";
import { jobAssignments } from "../../dispatch/facts";
import { DAY } from "../settings";

const LOOK = 400;
const BLOCKS = [
  { until: 12 * 60, name: "morning (before noon)" },
  { until: 17 * 60, name: "afternoon (noon to 5pm)" },
  { until: 24 * 60, name: "evening (after 5pm)" },
] as const;
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export type Uncovered = { days: number; visits: number; needed: number; offersOut: number; more: boolean; slots: { day: string; time: string; work: string; visits: number; earliest: number; latest: number }[] };

export async function uncoveredShifts(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, days: number, now: number): Promise<Uncovered> {
  const jobs = await ctx.db.query("jobs").withIndex("by_company_status_start", (q) => q.eq("companyId", company._id).eq("status", "scheduled").gt("startsAt", now).lt("startsAt", now + days * DAY)).take(LOOK + 1);
  const slots = new Map<string, Uncovered["slots"][number]>();
  let needed = 0;
  let offersOut = 0;
  for (const job of jobs.slice(0, LOOK)) {
    const coverage = coverageOf(await jobAssignments(ctx, job), job);
    if (coverage === "covered") continue;
    needed += 1;
    if (coverage === "offered") offersOut += 1;
    const start = localParts(job.startsAt, company.timezone);
    const end = localParts(job.endsAt, company.timezone);
    const day = DAYS[start.weekday];
    const time = BLOCKS.find((block) => start.minute < block.until)!.name;
    const work = job.serviceType.replace(/_/g, " ");
    const key = `${day}|${time}|${work}`;
    const slot = slots.get(key) ?? { day, time, work, visits: 0, earliest: start.minute, latest: end.minute };
    slots.set(key, { ...slot, visits: slot.visits + 1, earliest: Math.min(slot.earliest, start.minute), latest: Math.max(slot.latest, end.minute) });
  }
  return { days, visits: Math.min(jobs.length, LOOK), needed, offersOut, more: jobs.length > LOOK, slots: [...slots.values()].sort((a, b) => b.visits - a.visits).slice(0, 25) };
}
