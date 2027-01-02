/**
 * The next two weeks of visits as a Google Sheet, for Settings › Connected apps and for Chat. Every visit in the window is
 * in it or nothing is queued: a sheet that leaves some out looks exactly like one that doesn't.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { localParts } from "../availability";
import { stableHash } from "../chat/fields";
import { userError } from "../errors";
import { enqueue } from "./jobs";

const WINDOW = 14 * 86_400_000;
/** What one export holds: all of it is read in one step, where a call may look up some 4,000 clients by name. */
export const MAX_EXPORT_VISITS = 3500;
/** The rows travel in the job's own record, which holds a little over a million characters. */
const MAX_ROWS_CHARS = 800_000;

export async function queueScheduleExport(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; connectionId: Id<"googleConnections">; folderId: Id<"googleResources">; memberId: Id<"members"> },
): Promise<Awaited<ReturnType<typeof enqueue>> & { visits: number }> {
  const now = Date.now();
  const { _id: companyId, timezone: tz } = input.company;
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_start", (q) => q.eq("companyId", companyId).gte("startsAt", now).lt("startsAt", now + WINDOW))
    .take(MAX_EXPORT_VISITS + 1);
  const tooMany = (what: string) => userError(`The next two weeks have ${what}, which is more than one export holds. Nothing was exported, so no visit is missing from a sheet.`, "limit");
  if (jobs.length > MAX_EXPORT_VISITS) throw tooMany(`more than ${MAX_EXPORT_VISITS.toLocaleString("en-US")} visits`);
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  const names = new Map(await Promise.all([...new Set(jobs.map((job) => job.customerId))].map(async (id) => [id, (await ctx.db.get(id))?.name ?? ""] as const)));
  const rows: (string | number)[][] = [["Date", "Start", "End", "Service", "Status", "Customer"]];
  for (const job of jobs) {
    rows.push([localParts(job.startsAt, tz).day, clock.format(job.startsAt), clock.format(job.endsAt), job.serviceType, job.status, names.get(job.customerId)!]);
  }
  if (JSON.stringify(rows).length > MAX_ROWS_CHARS) throw tooMany(`${jobs.length.toLocaleString("en-US")} visits with long names`);
  const day = localParts(now, tz).day;
  // The key is what the sheet says, so a visit that moved makes a new sheet and asking twice doesn't. One that failed is
  // queued again: its worker looks for the file under this key before it makes one.
  const queued = await enqueue(ctx, { companyId, connectionId: input.connectionId, kind: "sheet_export", key: `sheet_export:schedule:${day}:${stableHash(rows)}`, payload: { resourceId: input.folderId, title: `Schedule from ${day}`, rows }, requestedBy: input.memberId, again: true });
  return { ...queued, visits: jobs.length };
}
