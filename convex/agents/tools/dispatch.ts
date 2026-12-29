/**
 * Dispatch's runtime tools. Reads come from Dispatch's own tool layer (lib/dispatch/tools.ts runTool). An offer is
 * placed by Dispatch's own executor (placeOffer) after the hard rules (eligibility, schedule, pay) are checked in
 * code: the model may choose the cleaner, but a cleaner who fails a hard rule can never be offered a visit by naming
 * them, and the pay is the pay rules' figure.
 *
 * Which permission an offer is under depends on where the visit stands (a first offer, a replacement after a no,
 * backup cover after a call-out, or a new cleaner after a reassignment), so there is one tool per permission and
 * each refuses when the visit is in a different state.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { jobCoverageRequests, openCoverageRequest } from "../../lib/dispatch/coverage";
import { DISPATCH_RULES } from "../../lib/dispatch/eligibility";
import { jobAssignments } from "../../lib/dispatch/facts";
import { respondByFor } from "../../lib/dispatch/coverRule";
import { exactWindow, lateCover, offerProblem, placeOffer } from "../../lib/dispatch/offers";
import { money } from "../../lib/dispatch/pay";
import { dispatchPolicy } from "../../lib/dispatch/policy";
import { forVisit } from "../../lib/dispatch/residential";
import { dispatchSettings } from "../../lib/dispatch/settings";
import { runTool, type ToolName } from "../../lib/dispatch/tools";
import { candidatesFor, currentCoverAction, jobApprovals, RUN_BACKUP, whenWords } from "../../lib/dispatch/workflow";
import { staffing } from "../../lib/dispatch/crew";
import { stableHash } from "../../lib/chat/fields";
import type { Actor } from "../../lib/events";
import { coverOwnedBy } from "../../lib/workflows/ownership";
import { defineTool, type AgentTool, type Review, type ToolCtx } from "../runtime/tool";
import { idField, isRunEntity, own, refuse, sendProblem, workflowHas } from "./common";

const DISPATCH: Actor = { kind: "agent", agent: "dispatch" };
const MINUTE = 60_000;
const jobInput = { type: "object" as const, properties: { jobId: idField("job") } };

function readTool(name: string, existing: ToolName, description: string, input: AgentTool["input"] = jobInput): AgentTool {
  return defineTool({
    name,
    agent: "dispatch",
    description,
    risk: "read",
    input,
    async execute(ctx, args) {
      const result = await runTool(ctx, ctx.company, existing, { jobId: args.jobId as Id<"jobs"> | undefined, assignmentId: args.assignmentId as Id<"assignments"> | undefined });
      return result.outcome === "refused" ? { ok: false, why: String(result.result.why) } : { ok: true, summary: existing.replace(/_/g, " "), result: result.result };
    },
  });
}

type Planned = { job: Doc<"jobs">; cleaner: Doc<"cleaners">; payCents: number; respondBy: number; windowMinutes: number; reasons: string[] };

/** Everything an offer must pass, read again from the records. */
async function planOffer(ctx: ToolCtx, action: string, jobId: unknown, cleanerId: unknown): Promise<{ ok: true; planned: Planned } | { ok: false; why: string }> {
  const job = await own(ctx, "jobs", jobId);
  if (!job || job.status === "cancelled" || job.status === "completed") return { ok: false, why: "There is no open visit with that id." };
  const assignments = await jobAssignments(ctx, job);
  const current = await currentCoverAction(ctx, job, assignments);
  if (current !== action) return { ok: false, why: `This visit needs a different kind of offer now (${current}). Use the matching tool.` };
  const owned = action === RUN_BACKUP ? workflowHas(ctx, coverOwnedBy(ctx.company, await jobCoverageRequests(ctx, job)), "is finding cover for this visit, cleaner by cleaner") : null;
  if (owned) return { ok: false, why: owned };
  const found = await candidatesFor(ctx, ctx.company, job);
  const candidate = found.candidates.find((row) => row.cleanerId === cleanerId);
  const cleaner = found.cleaners.find((row) => row._id === cleanerId);
  if (!candidate || !cleaner || !candidate.pay.ok) {
    const why = found.excluded.find((row) => row.cleanerId === cleanerId);
    return { ok: false, why: why ? `${why.name} ${why.reason}. A hard requirement cannot be set aside.` : "That cleaner is not eligible for this visit." };
  }
  const staff = staffing(job, assignments);
  const pending = (await jobApprovals(ctx, job)).filter((row) => row.status === "pending");
  if (staff.offersOut + pending.length >= staff.open) return { ok: false, why: "Every open place on this visit already has an offer or a proposal." };
  const rules = await forVisit(ctx, ctx.company, job);
  const windowMinutes = action === RUN_BACKUP ? dispatchPolicy(rules).backupOfferWindowMinutes : dispatchSettings(rules).offerWindowMinutes;
  const afterStart = action === RUN_BACKUP && lateCover(job);
  const respondBy = respondByFor(Date.now(), windowMinutes, job, afterStart);
  const problem = await offerProblem(ctx, { company: ctx.company, job, cleaner, respondBy, payCents: candidate.pay.payCents, rules: DISPATCH_RULES, afterStart });
  if (problem) return { ok: false, why: problem };
  return { ok: true, planned: { job, cleaner, payCents: candidate.pay.payCents, respondBy, windowMinutes, reasons: candidate.reasons } };
}

function offerTool(name: string, action: string, description: string): AgentTool {
  return defineTool({
    name,
    agent: "dispatch",
    description: `${description} Name the cleaner from find_eligible_cleaners; they get a text with a link to accept or decline.`,
    risk: "external_send",
    action,
    input: { type: "object", properties: { jobId: idField("visit"), cleanerId: idField("cleaner") } },
    async review(ctx, input): Promise<Review> {
      const plan = await planOffer(ctx, action, input.jobId, input.cleanerId);
      if (!plan.ok) return refuse("Offer", plan.why);
      const { job, cleaner, payCents, windowMinutes } = plan.planned;
      const problem = await sendProblem(ctx, { channel: "sms", to: cleaner.phone, recipient: { kind: "cleaner", id: cleaner._id }, category: "operational", words: [] });
      if (problem) return refuse("Offer", problem);
      return {
        summary: `Offer the visit on ${whenWords(job.startsAt, ctx.company.timezone)} to ${cleaner.name} at ${money(payCents)}, with ${windowMinutes} minutes to answer`,
        recipient: cleaner.phone,
        // The cleaner is chosen from the eligible list for the visit this run is about.
        recipientOnRecord: isRunEntity(ctx.run, "jobs", job._id),
        // A visit within a day: the owner hears at once if it waits for them.
        urgent: job.startsAt - Date.now() < 24 * 60 * MINUTE,
        // The offer the person read: this time, at this pay, with this long to answer.
        bindsTo: stableHash([job.startsAt, job.endsAt, job.arrivalWindowMinutes ?? 0, job.serviceType, payCents, windowMinutes]),
      };
    },
    async execute(ctx, input) {
      const plan = await planOffer(ctx, action, input.jobId, input.cleanerId);
      if (!plan.ok) return { ok: false, why: plan.why };
      const { job, cleaner, payCents, respondBy, windowMinutes } = plan.planned;
      const backup = action === RUN_BACKUP;
      const request = backup ? (await ctx.db.query("coverageRequests").withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id)).collect()).find((row) => row.status === "open" || row.status === "unresolved") : undefined;
      const assignmentId = await placeOffer(ctx, { company: ctx.company, job, cleaner, respondBy, payCents, rules: DISPATCH_RULES }, DISPATCH, { action, via: "agent_runtime" }, { kind: backup ? "backup" : action === "dispatch.request_acceptance" ? "initial" : "replacement", coverageRequestId: request?._id, windowMinutes: exactWindow(windowMinutes, (await forVisit(ctx, ctx.company, job)) !== ctx.company) });
      return { ok: true, summary: `Offered the visit to ${cleaner.name}.`, result: { assignmentId, respondBy } };
    },
  });
}

export const DISPATCH_TOOLS: AgentTool[] = [
  readTool("inspect_visit", "inspect_job", "Read a visit: status, time, skills it needs, who is on it, offers out, open coverage requests."),
  readTool("find_eligible_cleaners", "find_eligible_cleaners", "Rank the cleaners eligible for a visit, with the reasons, and list who is excluded by a hard rule and why."),
  readTool("read_offer_responses", "inspect_offer_responses", "Read the offers made for a visit and how each cleaner answered."),

  offerTool("offer_visit", "dispatch.request_acceptance", "Send the first offer for a visit nobody has been asked about yet."),
  offerTool("offer_replacement", "dispatch.send_replacement_offer", "Offer a visit to the next cleaner after one said no or did not answer."),
  offerTool("offer_backup_cover", "dispatch.run_backup_coverage", "Find cover after a cleaner dropped out or did not arrive (open the coverage request first)."),
  offerTool("offer_after_reassignment", "dispatch.reassign_confirmed_visit", "Offer a visit to a new cleaner after a person released the confirmed one."),

  defineTool({
    name: "open_coverage_request",
    agent: "dispatch",
    description: "Record that a cleaner dropped out of, or did not arrive for, a visit they had accepted, so backup cover can be offered. Use the cancelled assignment's id.",
    risk: "internal_write",
    input: { type: "object", properties: { assignmentId: idField("assignment"), detail: { type: "string", max: 500, optional: true } } },
    async execute(ctx, input) {
      const assignment = await own(ctx, "assignments", input.assignmentId);
      if (!assignment) return { ok: false, why: "There is no such assignment." };
      const job = await ctx.db.get(assignment.jobId);
      if (!job) return { ok: false, why: "The visit no longer exists." };
      const lost = assignment.status === "cancelled" && (assignment.endCause === "dropped" || assignment.endCause === "no_show" || assignment.endCause === "released") && assignment.respondedAt !== undefined;
      if (!lost) return { ok: false, why: "This cleaner is still on the visit, or never accepted it. Taking a confirmed cleaner off a visit is a person's decision: use propose_reassignment." };
      const requestId = await openCoverageRequest(ctx, { job, from: assignment, cause: assignment.endCause === "no_show" ? "no_show" : assignment.endCause === "released" ? "released" : "drop", detail: input.detail as string | undefined, actor: DISPATCH });
      return { ok: true, summary: "Coverage request opened.", result: { coverageRequestId: requestId } };
    },
  }),

  defineTool({
    name: "propose_reassignment",
    agent: "dispatch",
    description: "Suggest taking a confirmed cleaner off a visit, with the reason. A person decides; nothing changes until they release the cleaner.",
    risk: "internal_write",
    input: { type: "object", properties: { assignmentId: idField("assignment"), reason: { type: "string", max: 600 } } },
    async execute(ctx, input) {
      const result = await runTool(ctx, ctx.company, "propose_reassignment", { assignmentId: input.assignmentId as Id<"assignments">, text: String(input.reason) });
      return result.outcome === "refused" ? { ok: false, why: String(result.result.why) } : { ok: true, summary: "A person was asked to decide on the reassignment.", result: result.result };
    },
  }),

  defineTool({
    name: "escalate_visit",
    agent: "dispatch",
    description: "Tell the owner about a visit problem you cannot resolve (nobody eligible, nobody answered, a conflict).",
    risk: "internal_write",
    input: { type: "object", properties: { jobId: idField("visit"), issue: { type: "string", max: 1000 } } },
    async execute(ctx, input) {
      const result = await runTool(ctx, ctx.company, "escalate_dispatch_issue", { jobId: input.jobId as Id<"jobs">, text: String(input.issue) });
      return result.outcome === "refused" ? { ok: false, why: String(result.result.why) } : { ok: true, summary: "The owner was told.", result: result.result };
    },
  }),
];
