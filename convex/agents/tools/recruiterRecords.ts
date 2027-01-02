/**
 * Recruiter keeping the applicant list in order (production, December 2026: asked to "match it" and to "delete the 189
 * applicants pending", Recruiter answered that it had no tool for either).
 *
 *  - assign_role: matches an application to a role when the job board's wording didn't. The same steps as a person's
 *    "Match to a role" (convex/applications.ts assignRole), then the application goes on to its next step.
 *  - close_applications: closes many applications at once without contacting anyone (a person's "Close"), and on
 *    request also erases the applicants' personal details (a person's "Remove data"). Always the Owner's approval
 *    first; erasing can't be undone.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { recordEvent } from "../../lib/events";
import { closeApplication, isActive, settleTask } from "../../lib/recruiter/applications";
import { routeApplication } from "../../lib/recruiter/invitations";
import { redactApplicant } from "../../lib/recruiter/retention";
import { CLOSURE_REASONS, STAGES, type ClosureReason, type Stage } from "../../lib/recruiter/schema";
import { defineTool, type AgentTool, type ToolCtx } from "../runtime/tool";
import { idField, own } from "./common";

const DAY = 86_400_000;
/** At most this many in one call; the result says when more are left. */
const BATCH = 200;
const OPEN_STAGES = STAGES.filter((stage) => stage !== "withdrawn" && stage !== "closed");
const actor = (ctx: ToolCtx) => ({ kind: "agent" as const, agent: ctx.run.agent });

type Selection = { applications: Doc<"applications">[]; more: boolean; why?: string };

/** The open applications the call names: listed ids still at a named stage, or every open one matching the filters. */
async function select(ctx: ToolCtx, input: Record<string, unknown>): Promise<Selection> {
  const ids = Array.isArray(input.applicationIds) ? (input.applicationIds as string[]) : [];
  if (ids.length) {
    const at = Array.isArray(input.stages) && input.stages.length ? (input.stages as Stage[]) : null;
    const found: Doc<"applications">[] = [];
    for (const id of ids) {
      const application = await own(ctx, "applications", id);
      if (!application) return { applications: [], more: false, why: `There is no application ${id}.` };
      if (isActive(application) && (!at || at.includes(application.stage))) found.push(application);
    }
    return { applications: found, more: false };
  }
  const stages = (Array.isArray(input.stages) && input.stages.length ? input.stages : OPEN_STAGES) as Stage[];
  if (input.stages === undefined && input.unmatchedOnly !== true && input.olderThanDays === undefined) {
    return { applications: [], more: false, why: "Name the applications (applicationIds), or narrow them with stages, unmatchedOnly or olderThanDays." };
  }
  const cutoff = typeof input.olderThanDays === "number" ? ctx.now - input.olderThanDays * DAY : null;
  const picked: Doc<"applications">[] = [];
  let more = false;
  for (const stage of stages) {
    const rows = await ctx.db
      .query("applications")
      .withIndex("by_company_stage", (q) => q.eq("companyId", ctx.run.companyId).eq("stage", stage))
      .take(2000);
    for (const row of rows) {
      if (!isActive(row)) continue;
      if (input.unmatchedOnly === true && row.needId) continue;
      if (cutoff !== null && row._creationTime > cutoff) continue;
      if (picked.length >= BATCH) {
        more = true;
        break;
      }
      picked.push(row);
    }
  }
  return { applications: picked, more };
}

async function anyScreened(ctx: ToolCtx, applications: Doc<"applications">[]): Promise<boolean> {
  for (const application of applications) if (await ctx.db.query("matchEvaluations").withIndex("by_company_application", (q) => q.eq("companyId", ctx.run.companyId).eq("applicationId", application._id)).first()) return true;
  return false;
}

const reasonWords = (reason: ClosureReason) => reason.replace(/_/g, " ");

export const RECRUITER_RECORD_TOOLS: AgentTool[] = [
  defineTool({
    name: "assign_role",
    agent: "recruiter",
    description: "Match an application to one of the company's roles when the job board's wording didn't match it, so the application can go on (the invitation can then be sent). Only before the applicant submits. Find role ids with look_up find_records kind hiringNeeds.",
    risk: "internal_write",
    input: { type: "object", properties: { applicationId: idField("application"), needId: idField("role (hiring need)") } },
    async execute(ctx, input) {
      const application = await own(ctx, "applications", input.applicationId);
      if (!application) return { ok: false, why: "There is no such application." };
      const need = await own(ctx, "hiringNeeds", input.needId);
      if (!need) return { ok: false, why: "There is no such role." };
      if (!isActive(application) || application.submittedAt) return { ok: false, why: "The role can be changed only before the application is submitted." };
      if (application.needId === need._id) return { ok: true, summary: `Already matched to ${need.title}` };
      const theirs = await ctx.db
        .query("applications")
        .withIndex("by_company_applicant", (q) => q.eq("companyId", ctx.run.companyId).eq("applicantId", application.applicantId))
        .take(50);
      if (theirs.some((other) => other._id !== application._id && other.needId === need._id && isActive(other))) return { ok: false, why: "This person already has an open application for that role." };
      await ctx.db.patch(application._id, { needId: need._id });
      await recordEvent(ctx, { companyId: ctx.run.companyId, type: "application.role_assigned", actor: actor(ctx), subject: { table: "applications", id: application._id } });
      await settleTask(ctx, application, "role", `Matched to ${need.title}.`, actor(ctx));
      await routeApplication(ctx, application._id);
      const after = (await ctx.db.get(application._id))!;
      return { ok: true, summary: `Matched the application to ${need.title}`, result: { stage: after.stage, nextAction: after.nextAction ?? null } };
    },
  }),
  defineTool({
    name: "close_applications",
    agent: "recruiter",
    description:
      "Close (clear out) applications without contacting anyone: the ones you list, or every open one matching stages / unmatchedOnly / olderThanDays, up to 200 a call. Set eraseDetails to also remove the applicants' personal details for good. The Owner approves first. Use it when asked to delete, clear or archive applicants. Never for turning several people down on a score or a requirement: show the list to review instead.",
    risk: "internal_write",
    action: "recruiter.close_applications",
    input: {
      type: "object",
      properties: {
        applicationIds: { type: "array", optional: true, maxItems: BATCH, items: idField("application") },
        stages: { type: "array", optional: true, maxItems: OPEN_STAGES.length, items: { type: "string", enum: OPEN_STAGES } },
        unmatchedOnly: { type: "boolean", optional: true, description: "Only applications not matched to a role." },
        olderThanDays: { type: "number", optional: true, min: 0, max: 3650 },
        reason: { type: "string", enum: CLOSURE_REASONS.filter((reason) => reason !== "hired") },
        eraseDetails: { type: "boolean", optional: true, description: "Also erase each applicant's personal details. Can't be undone." },
      },
    },
    async review(ctx, input) {
      const chosen = await select(ctx, input);
      if (chosen.why) return { summary: "Close applications", refuse: chosen.why };
      const count = chosen.applications.length;
      if (!count) return { summary: "Close applications", refuse: "No open application matches that." };
      // Clearing out old applications is one thing; turning several people down on how they screened is another, and has no bulk form.
      if (count > 1 && (input.reason === "requirement_not_met" || input.reason === "not_selected") && (await anyScreened(ctx, chosen.applications))) {
        return { summary: "Close applications", refuse: "Several people can't be turned down at once on how they screened. A person opens each application and decides. Offer the list to review (find_applicants) instead." };
      }
      const erase = input.eraseDetails === true;
      const names = await Promise.all(chosen.applications.slice(0, 5).map(async (row) => (await ctx.db.get(row.applicantId))?.name ?? "Unnamed"));
      return {
        summary: `Close ${count}${chosen.more ? "+" : ""} application${count === 1 ? "" : "s"} (${reasonWords(input.reason as ClosureReason)})${erase ? " and erase those applicants' personal details for good" : ""}. Nobody is contacted. Includes ${names.join(", ")}${count > 5 ? ` and ${count - 5} more` : ""}.`,
        // The Owner approves these ones, as they stand: someone who applies while it waits, or whose application has
        // moved on by then, is not closed, and never erased, on the strength of it.
        frozen: { ...input, applicationIds: chosen.applications.map((row) => row._id), stages: [...new Set(chosen.applications.map((row) => row.stage))] },
        propose: erase ? "Erasing applicants' details can't be undone, so the Owner decides." : "Closing applications in bulk is the Owner's decision.",
        ownerOnly: true,
      };
    },
    async execute(ctx, input) {
      const chosen = await select(ctx, input);
      if (chosen.why) return { ok: false, why: chosen.why };
      const reason = input.reason as ClosureReason;
      let closed = 0;
      let erased = 0;
      const applicants = new Set<Id<"applicants">>();
      for (const application of chosen.applications) {
        const fresh = await ctx.db.get(application._id);
        if (!fresh || !isActive(fresh)) continue;
        await closeApplication(ctx, fresh, reason, actor(ctx), { note: `Closed by Recruiter at the Owner's request.` });
        closed++;
        applicants.add(fresh.applicantId);
      }
      if (input.eraseDetails === true) {
        for (const applicantId of applicants) {
          const done = await redactApplicant(ctx, applicantId, actor(ctx));
          if (done.ok) erased++;
        }
      }
      return { ok: true, summary: `Closed ${closed} application${closed === 1 ? "" : "s"}${erased ? ` and erased ${erased} applicant${erased === 1 ? "'s" : "s'"} details` : ""}${chosen.more ? ". More match: ask again to close the rest" : ""}`, result: { closed, erased, more: chosen.more } };
    },
  }),
];
