/**
 * The next two weeks of visits as a Google Sheet, for Settings › Connected apps and for Chat. Every visit in the window is
 * in it or nothing is queued: a sheet that leaves some out looks exactly like one that doesn't.
 *
 * A schedule too long for one sheet goes into several, in order, all read at one moment, so a visit moved while they are
 * being made is neither missing nor in two of them. Whoever asked is emailed the list of them once every one is there.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { noticeInApp } from "../activation/notices";
import { localParts } from "../availability";
import { stableHash } from "../chat/fields";
import { userError } from "../errors";
import { enqueue } from "./jobs";

const WINDOW = 14 * 86_400_000;
/** What one sheet holds: one step may look up some 4,000 clients by name. */
export const MAX_SHEET_VISITS = 3500;
/** What one ask holds, all read in one step: 750 visits a day, every day. */
export const MAX_EXPORT_VISITS = 3 * MAX_SHEET_VISITS;
/** The rows travel in the job's own record, which holds a little over a million characters. */
const MAX_ROWS_CHARS = 800_000;

type Row = (string | number)[];
/** One visit on its way to a sheet of several: its client is looked up as that sheet is made. */
export type PlainVisit = { startsAt: number; endsAt: number; service: string; status: string; customerId: string };
const HEADER: Row = ["Date", "Start", "End", "Service", "Status", "Customer"];

/** The visits as the sheet says them, on the company's own clock. */
export async function scheduleRows(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, visits: readonly PlainVisit[]): Promise<Row[]> {
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: company.timezone, hour: "numeric", minute: "2-digit" });
  const names = new Map(
    await Promise.all(
      [...new Set(visits.map((visit) => visit.customerId))].map(async (key) => {
        const id = ctx.db.normalizeId("customers", key);
        const customer = id ? await ctx.db.get(id) : null;
        return [key, customer && customer.companyId === company._id ? customer.name : ""] as const;
      }),
    ),
  );
  return [HEADER, ...visits.map((visit) => [localParts(visit.startsAt, company.timezone).day, clock.format(visit.startsAt), clock.format(visit.endsAt), visit.service, visit.status, names.get(visit.customerId)!])];
}

/** The visits in as few sheets as hold them, in order. */
function inSheets(visits: PlainVisit[]): PlainVisit[][] {
  const out: PlainVisit[][] = [[]];
  let size = 0;
  for (const visit of visits) {
    const chars = JSON.stringify(visit).length + 1;
    if (out.at(-1)!.length === MAX_SHEET_VISITS || (size + chars > MAX_ROWS_CHARS && out.at(-1)!.length)) {
      out.push([]);
      size = 0;
    }
    out.at(-1)!.push(visit);
    size += chars;
  }
  return out;
}

const partKey = (set: string, part: number, of: number) => `${set}:part:${part}of${of}`;
/** Which sheet of which set a job is, or null for a schedule that fits in one. */
function partOf(key: string): { set: string; of: number } | null {
  const found = /^(sheet_export:schedule:.+):part:\d+of(\d+)$/.exec(key);
  return found ? { set: found[1], of: Number(found[2]) } : null;
}

export async function queueScheduleExport(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; connectionId: Id<"googleConnections">; folderId: Id<"googleResources">; memberId: Id<"members"> },
): Promise<Awaited<ReturnType<typeof enqueue>> & { visits: number; sheets: number }> {
  const now = Date.now();
  const { _id: companyId, timezone: tz } = input.company;
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_start", (q) => q.eq("companyId", companyId).gte("startsAt", now).lt("startsAt", now + WINDOW))
    .take(MAX_EXPORT_VISITS + 1);
  if (jobs.length > MAX_EXPORT_VISITS) throw userError(`The next two weeks have more than ${MAX_EXPORT_VISITS.toLocaleString("en-US")} visits, which is more than one export holds. Nothing was exported, so no visit is missing from a sheet.`, "limit");
  const visits: PlainVisit[] = jobs.map((job) => ({ startsAt: job.startsAt, endsAt: job.endsAt, service: job.serviceType, status: job.status, customerId: job.customerId }));
  const day = localParts(now, tz).day;
  const title = `Schedule from ${day}`;
  const common = { companyId, connectionId: input.connectionId, kind: "sheet_export" as const, requestedBy: input.memberId, again: true };
  // The key is what the sheet says, so a visit that moved makes a new sheet and asking twice doesn't. One that failed is
  // queued again: its worker looks for the file under this key before it makes one.
  if (visits.length <= MAX_SHEET_VISITS) {
    const rows = await scheduleRows(ctx, input.company, visits);
    if (JSON.stringify(rows).length <= MAX_ROWS_CHARS) {
      const queued = await enqueue(ctx, { ...common, key: `sheet_export:schedule:${day}:${stableHash(rows)}`, payload: { resourceId: input.folderId, title, rows } });
      return { ...queued, visits: visits.length, sheets: 1 };
    }
  }
  const sheets = inSheets(visits);
  const set = `sheet_export:schedule:${day}:${stableHash(visits)}`;
  const queued = [];
  for (const [index, part] of sheets.entries())
    queued.push(await enqueue(ctx, { ...common, key: partKey(set, index + 1, sheets.length), payload: { resourceId: input.folderId, title: sheets.length > 1 ? `${title} (${index + 1} of ${sheets.length})` : title, visits: part } }));
  const waiting = queued.find((row) => row.status !== "done") ?? queued[0];
  return { jobId: waiting.jobId, status: waiting.status, repeated: queued.every((row) => row.repeated), visits: visits.length, sheets: sheets.length };
}

/** The sheets of one set that are made, in order, or null while any isn't. */
export async function sheetsMade(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, set: string, of: number): Promise<{ title: string; link: string | null }[] | null> {
  const out = [];
  for (let part = 1; part <= of; part += 1) {
    const job = await ctx.db
      .query("googleJobs")
      .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", partKey(set, part, of)))
      .first();
    if (job?.status !== "done") return null;
    const link = (JSON.parse(job.result ?? "{}") as { webViewLink?: string }).webViewLink;
    out.push({ title: (JSON.parse(job.payload) as { title: string }).title, link: link && /^https:\/\//.test(link) ? link : null });
  }
  return out;
}

/** One sheet of several was made, or won't be. The last one made tells whoever asked, here and by email. */
export async function scheduleSheetEnded(ctx: MutationCtx, job: Doc<"googleJobs">, outcome: "done" | "stopped"): Promise<void> {
  const part = job.kind === "sheet_export" ? partOf(job.key) : null;
  if (!part) return;
  const { companyId, requestedBy } = job;
  const only = requestedBy ? [requestedBy] : undefined;
  if (outcome === "stopped") {
    await noticeInApp(ctx, { companyId, kind: "failed", headline: "Part of your schedule export wasn't made", summary: `The schedule goes into ${part.of} sheets, and at least one couldn't be made. Export it again under Settings › Connected apps: the sheets already made are kept, not made twice.`, key: `schedule-export-stopped:${job._id}:${Date.now()}`, only });
    return;
  }
  if (!(await sheetsMade(ctx, companyId, part.set, part.of))) return;
  await noticeInApp(ctx, { companyId, kind: "task_completed", headline: "Your schedule export is ready", summary: `All ${part.of} sheets are in your reports folder in Google Drive.`, key: `schedule-export:${part.set}`, only });
  if (requestedBy) await ctx.scheduler.runAfter(0, internal.googleDrive.emailSchedule, { companyId, memberId: requestedBy, set: part.set, of: part.of, attempt: 1 });
}
