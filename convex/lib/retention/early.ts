/**
 * A customer who writes about a visit before anyone has closed it. Reports are tied to the most recent *completed* visit,
 * so this one opens a recovery case that names no visit. When Quality then acts on that visit, or the customer writes
 * again after it is closed, the case found "by visit" is none, and a second one opens: two owners for one problem.
 *
 * `earlyReport` finds that first case, and ties it to the visit, when there is one reading only: a single open case with
 * no visit, from the customer's own report, where this was the visit they had most recently had at that moment. Anything
 * less certain is left as it is, for a person.
 *
 * Only while the company's agents work together (agents/collab/settings.ts): for every other company nothing changes.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { collaborationOn } from "../../agents/collab/settings";
import type { Actor } from "../events";
import { dayName } from "../time";
import { addEntry, DAY } from "./cases";

type Case = Doc<"retentionCases">;
/** The same reach a report about a completed visit has (continuity.ts, clientCare/workflows.ts). */
const REACH = 21 * DAY;
const FROM_THE_CUSTOMER: readonly Case["origin"][] = ["conversation", "customer_link", "feedback", "staff"];

/** Whether this was the visit the customer had most recently had when they wrote. Correction visits and cancelled ones aren't it. */
async function lastVisitThen(ctx: MutationCtx, job: Doc<"jobs">, row: Case): Promise<boolean> {
  if (row.propertyId && row.propertyId !== job.propertyId) return false;
  if (row.createdAt < job.startsAt || row.createdAt - job.endsAt > REACH) return false;
  const before = await ctx.db
    .query("jobs")
    .withIndex("by_company_customer_start", (q) => q.eq("companyId", job.companyId).eq("customerId", job.customerId).gte("startsAt", job.startsAt).lte("startsAt", row.createdAt))
    .take(50);
  return !before.some((other) => other._id !== job._id && other.status !== "cancelled" && !other.recovery && (!row.propertyId || other.propertyId === row.propertyId));
}

/** The open case an early report about this visit is in, tied to the visit if it wasn't yet. */
export async function earlyReport(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, actor: Actor): Promise<{ row: Case; tied: boolean } | null> {
  if (!(await collaborationOn(ctx, company._id))) return null;
  const rows = await ctx.db
    .query("retentionCases")
    .withIndex("by_company_customer", (q) => q.eq("companyId", company._id).eq("customerId", job.customerId).gte("createdAt", job.startsAt))
    .take(50);
  // Named by the customer and the day, as a report without a visit is (recovery.ts `openRecovery`).
  const open = rows.filter((row) => row.kind === "recovery" && row.status !== "closed" && FROM_THE_CUSTOMER.includes(row.origin) && row.key.startsWith(`recovery:${job.customerId}:`));
  const known = open.find((row) => row.jobId === job._id);
  if (known) return { row: known, tied: false };
  const loose = open.filter((row) => row.jobId === undefined);
  if (loose.length !== 1 || !(await lastVisitThen(ctx, job, loose[0]))) return null;
  const [row] = loose;
  await ctx.db.patch(row._id, { jobId: job._id, propertyId: row.propertyId ?? job.propertyId, revision: row.revision + 1, updatedAt: Date.now() });
  await addEntry(ctx, row, {
    kind: "evidence",
    basis: "hypothesis",
    text: `The customer wrote before the visit on ${dayName(job.startsAt, company.timezone)} was closed, so their report named no visit. It was the last visit they had had, so this case is about it.`,
    source: { table: "jobs", id: job._id, label: "The visit this is about", at: job.startsAt },
    actor,
  });
  return { row: (await ctx.db.get(row._id))!, tied: true };
}
