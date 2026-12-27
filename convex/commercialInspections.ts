/**
 * Site inspections: a person looks at the work that was due on one visit and records what they found, task by task.
 *
 * It belongs to Quality and adds no second system. What must be inspected comes from the company's standards (company,
 * service, client, property, visit); an inspection satisfies that requirement on the visit's own review; and an issue goes
 * to the visit's Quality case, with a person to put it right and a date. A second report about the same visit joins that case.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { entitledBuilders } from "./lib/builders";
import { OPEN_STATUSES } from "./lib/clientCare/requestStatus";
import { commercialVerdict } from "./lib/commercial/access";
import { itemsOf } from "./lib/commercial/contracts";
import { siteTimezone } from "./lib/commercial/facilities";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { addEntry, moveCase, openCase } from "./lib/quality/cases";
import { markChecked } from "./lib/quality/checks";
import { currentReview } from "./lib/quality/workflow";
import { runsBuildings } from "./lib/roles";
import { optionalText } from "./lib/text";

const { companyQuery, managerMutation } = entitledBuilders({ feature: "commercial_quality" });

const DAY = 86_400_000;
export const OUTCOMES = ["pass", "issue", "unavailable", "not_applicable"] as const;
const outcomeValidator = v.union(v.literal("pass"), v.literal("issue"), v.literal("unavailable"), v.literal("not_applicable"));

type Ctx = QueryCtx | MutationCtx;
const inspectionOf = (ctx: Ctx, job: Pick<Doc<"jobs">, "_id" | "companyId">) =>
  ctx.db
    .query("siteInspections")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .first();

const latestReview = (ctx: Ctx, job: Pick<Doc<"jobs">, "_id" | "companyId">) =>
  ctx.db
    .query("qualityReviews")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .order("desc")
    .first();

const requirementKind = (review: Doc<"qualityReviews">, id: string) => review.standard.requirements.find((row) => row.requirement.id === id)?.requirement.kind;
const inspectionDue = (review: Doc<"qualityReviews"> | null) => Boolean(review?.results.some((row) => row.outcome === "unverifiable" && requirementKind(review, row.requirementId) === "inspection"));

/** Recent visits to a building that can be inspected, which of them the standard asks for, and what was found. */
export const forProperty = companyQuery({
  supervisor: true,
  args: { propertyId: v.id("properties"), asOf: v.number() },
  handler: async (ctx, args) => {
    const property = await owned(ctx, args.propertyId);
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_quality");
    if (!verdict.ok) return { allowed: false as const, why: verdict.words };
    const jobs = await ctx.db
      .query("jobs")
      .withIndex("by_company_property_start", (q) => q.eq("companyId", ctx.companyId).eq("propertyId", property._id).gte("startsAt", args.asOf - 45 * DAY).lte("startsAt", args.asOf))
      .order("desc")
      .take(40);
    const visits = [];
    for (const job of jobs) {
      if (job.status === "cancelled" || (job.status === "scheduled" && job.endsAt > args.asOf)) continue;
      const inspection = await inspectionOf(ctx, job);
      const found = inspection?.caseId ? await ctx.db.get(inspection.caseId) : null;
      const owner = inspection?.corrective ? await ctx.db.get(inspection.corrective.ownerId) : null;
      visits.push({
        jobId: job._id,
        startsAt: job.startsAt,
        status: job.status,
        due: !inspection || inspection.status === "draft" ? inspectionDue(await latestReview(ctx, job)) : false,
        inspection: inspection
          ? {
              status: inspection.status,
              at: inspection.completedAt ?? inspection.updatedAt,
              passed: inspection.items.filter((row) => row.outcome === "pass").length,
              issues: inspection.items.filter((row) => row.outcome === "issue").map((row) => ({ label: row.label, note: row.note ?? null })),
              corrective: inspection.corrective ? { owner: owner?.name ?? "Someone", dueAt: inspection.corrective.dueAt, caseId: inspection.caseId ?? null, open: found ? found.stage !== "closed" : false } : null,
            }
          : null,
      });
    }
    return { allowed: true as const, canManage: runsBuildings(ctx.role), timezone: siteTimezone(property, ctx.company), visits: visits.slice(0, 12) };
  },
});

/** One visit to inspect: only the work that was due on it, with what the crew marked. */
export const forJob = companyQuery({
  supervisor: true,
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_quality");
    if (!verdict.ok) return null;
    const inspection = await inspectionOf(ctx, job);
    const items = (await itemsOf(ctx, ctx.companyId, job._id)).sort((a, b) => a.order - b.order);
    const crew = new Map(items.map((item) => [item._id as string, item]));
    const rows = inspection?.status === "complete" ? inspection.items : items.map((item) => ({ itemId: item._id, label: item.label, ...(item.section ? { section: item.section } : {}), ...(inspection?.items.find((row) => row.itemId === item._id) ?? {}) }));
    const photos = await ctx.db
      .query("evidence")
      .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
      .take(200);
    const members = runsBuildings(ctx.role) ? await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(200) : [];
    return {
      jobId: job._id,
      status: inspection?.status ?? null,
      revision: inspection?.revision ?? 0,
      note: inspection?.note ?? null,
      corrective: inspection?.corrective ?? null,
      caseId: inspection?.caseId ?? null,
      canManage: runsBuildings(ctx.role),
      items: rows.map((row) => {
        const item = crew.get(row.itemId);
        return { itemId: row.itemId, label: row.label, section: row.section ?? null, outcome: ("outcome" in row ? row.outcome : undefined) ?? null, note: ("note" in row ? row.note : undefined) ?? null, crew: item ? (item.state === "done" ? "Marked done" : item.state === "skipped" ? `Skipped: ${item.skipReason ?? "no reason given"}` : "Not marked") : "No longer on the checklist", photos: photos.filter((photo) => photo.checklistItemId === row.itemId).length };
      }),
      members: members.filter((row) => row.status === "active").map((row) => ({ id: row._id, name: row.name })),
    };
  },
});

/**
 * Saves an inspection, or finishes it. Finishing needs an answer for every task, words for each issue, and someone to put
 * the issues right by a date. A finished inspection is a record and is not edited.
 */
export const save = managerMutation({
  supervisor: true,
  fullPlan: true,
  args: {
    jobId: v.id("jobs"),
    revision: v.number(),
    items: v.array(v.object({ itemId: v.id("checklistItems"), outcome: v.optional(outcomeValidator), note: v.optional(v.string()) })),
    note: v.optional(v.string()),
    corrective: v.optional(v.object({ ownerId: v.id("members"), dueAt: v.number() })),
    finish: v.boolean(),
  },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    const now = Date.now();
    if (job.status === "cancelled") throw userError("This visit was cancelled, so there is nothing to inspect.");
    if (job.startsAt > now) throw userError("Inspect a visit once it has started.");
    const existing = await inspectionOf(ctx, job);
    if (existing?.status === "complete") throw userError("This inspection is finished. Inspect a later visit to record what changed.");
    if ((existing?.revision ?? 0) !== args.revision) throw userError("Someone else saved this inspection after you opened it. Reload to see their answers.");
    // The rows are the visit's own checklist, whatever the screen sent.
    const checklist = (await itemsOf(ctx, ctx.companyId, job._id)).sort((a, b) => a.order - b.order);
    if (!checklist.length) throw userError("This visit has no checklist, so there is nothing to inspect it against.");
    const given = new Map(args.items.map((row) => [row.itemId as string, row]));
    const items = checklist.map((item) => {
      const row = given.get(item._id);
      const note = optionalText(row?.note, "A note", 500);
      return { itemId: item._id, ...(item.scopeTaskId ? { scopeTaskId: item.scopeTaskId } : {}), label: item.label, ...(item.section ? { section: item.section } : {}), ...(row?.outcome ? { outcome: row.outcome } : {}), ...(note ? { note } : {}) };
    });
    const issues = items.filter((row) => row.outcome === "issue");
    if (args.corrective) {
      if ((await owned(ctx, args.corrective.ownerId)).status !== "active") throw userError("Choose someone who is active in your company.");
      if (args.finish && (args.corrective.dueAt <= now || args.corrective.dueAt > now + 60 * DAY)) throw userError("Choose a day in the next 60 days for the fix.");
    }
    if (args.finish) {
      const open = items.filter((row) => !row.outcome).length;
      if (open) throw userError(`${open} ${open === 1 ? "task has" : "tasks have"} no answer yet. Use "Couldn't check" or "Doesn't apply" where that's true.`);
      const bare = issues.find((row) => !row.note || row.note.length < 3);
      if (bare) throw userError(`Say what is wrong with "${bare.label}".`);
      if (issues.length && !args.corrective) throw userError("Choose who puts the issues right, and by when.");
    }
    const note = optionalText(args.note, "The note", 1000);
    const fields = { items, note, corrective: args.corrective, revision: args.revision + 1, updatedAt: now, by: ctx.member._id };
    const id = existing?._id ?? (await ctx.db.insert("siteInspections", { companyId: ctx.companyId, propertyId: job.propertyId, jobId: job._id, status: "draft", createdAt: now, ...fields }));
    if (existing) await ctx.db.patch(id, fields);
    if (!args.finish) return { revision: args.revision + 1, caseId: null };

    const caseId = issues.length ? await followIssues(ctx, job, id, issues, args.corrective!) : null;
    await ctx.db.patch(id, { status: "complete", completedAt: now, corrective: issues.length ? args.corrective : undefined, ...(caseId ? { caseId } : {}) });
    const review = await currentReview(ctx, job);
    if (review && review.status !== "superseded") await markChecked(ctx, review, (row) => requirementKind(review, row.requirementId) === "inspection", `Site inspection: ${items.filter((row) => row.outcome === "pass").length} passed, ${issues.length} with an issue.`);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "site_inspection.completed", actor: byMember(ctx), subject: { table: "jobs", id: job._id }, data: { inspectionId: id, issues: issues.length, ...(caseId ? { caseId } : {}) } });
    return { revision: args.revision + 1, caseId };
  },
});

/** One Quality case for the visit, with the person and the date, joined to any complaint Care already has about it. */
async function followIssues(ctx: MutationCtx & { companyId: Id<"companies">; member: Doc<"members"> }, job: Doc<"jobs">, inspectionId: Id<"siteInspections">, issues: { label: string; note?: string }[], corrective: { ownerId: Id<"members">; dueAt: number }): Promise<Id<"qualityCases">> {
  const property = await ctx.db.get(job.propertyId);
  const place = property?.label?.trim() || property?.address.line1 || "a site";
  const actor = byMember(ctx);
  const found = issues.map((row) => `${row.label}: ${row.note}`).join("; ");
  const { row, created } = await openCase(ctx, {
    companyId: ctx.companyId,
    key: `inspection:${inspectionId}`,
    origin: "owner_report",
    title: `Inspection issues at ${place}`,
    happened: `An inspection found ${issues.length} ${issues.length === 1 ? "issue" : "issues"}. ${found}`,
    doing: "Waiting for the person named to put it right.",
    needs: "Put each issue right, then close this case with what was done.",
    stage: "needs_decision",
    job,
    reportWords: found,
    areas: issues.map((item) => item.label),
    dueAt: corrective.dueAt,
    actor,
  });
  await addEntry(ctx, row, { kind: "evidence", basis: "fact", text: `Site inspection. ${found}`, actor });
  // A case already open about this visit keeps its own owner, and the earlier of the two dates.
  const moved = row.stage === "closed" ? row : await moveCase(ctx, row, { ...(created || !row.ownerId ? { ownerId: corrective.ownerId } : {}), dueAt: created ? corrective.dueAt : Math.min(row.dueAt, corrective.dueAt) }, actor);
  const requests = await ctx.db
    .query("careRequests")
    .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", job.customerId))
    .order("desc")
    .take(100);
  for (const request of requests) {
    if (request.qualityCaseId || request.category !== "complaint" || !OPEN_STATUSES.includes(request.status)) continue;
    if (request.jobId ? request.jobId === job._id : request.propertyId === job.propertyId) await ctx.db.patch(request._id, { qualityCaseId: moved._id, updatedAt: Date.now() });
  }
  return moved._id;
}
