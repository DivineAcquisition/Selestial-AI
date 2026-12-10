/**
 * FirstApplicantReceived: the first genuine application a company receives.
 *
 * Genuine means an applicant actually arrived, not that someone opened a form or the company typed a name:
 *   - a job-board, email, or API application, at the moment it is accepted as a new application
 *   - a public-page application only once the applicant submits the form (starting it is not applying)
 *   - an inquiry only once it becomes a submitted application
 *   - never an application whose email is a member of the company (the owner trying their own link)
 *   - never a duplicate of an application already on file (those never reach here as new applications)
 *
 * Once per company. Nothing about the applicant is sent: no name, email, phone, or answer. The event says
 * only that this company received one, and that the product was Recruiter.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { queueMetaEvent } from "../../metaConversions";
import { journeyOf } from "./journey";
import { mayRecordMetaEvent } from "./metaGate";

const INBOUND: ReadonlySet<string> = new Set(["indeed", "ziprecruiter", "direct", "other", "api"]);

export async function noteFirstGenuineApplicant(ctx: MutationCtx, applicationId: Id<"applications">): Promise<void> {
  const application = await ctx.db.get(applicationId);
  if (!application || (application.intake === "inquiry" && application.submittedAt === undefined)) return;
  const submitted = application.submittedAt !== undefined;
  if (!submitted && (application.source === "manual" || application.source === "website" || !INBOUND.has(application.source))) return;
  const applicant = await ctx.db.get(application.applicantId);
  if (applicant?.email) {
    const member = await ctx.db
      .query("members")
      .withIndex("by_company_email", (q) => q.eq("companyId", application.companyId).eq("email", applicant.email!))
      .first();
    if (member && member.status === "active") return;
  }
  const existing = await journeyOf(ctx, application.companyId);
  if (existing?.firstApplicantAt !== undefined) return;
  const now = Date.now();
  const at = application.submittedAt ?? application.appliedAt;
  if (existing) await ctx.db.patch(existing._id, { firstApplicantAt: at, updatedAt: now });
  else await ctx.db.insert("acquisitionJourneys", { companyId: application.companyId, adsAllowed: false, firstApplicantAt: at, updatedAt: now });
  if (!mayRecordMetaEvent()) return;
  await queueMetaEvent(ctx, {
    eventName: "FirstApplicantReceived",
    eventId: `applicant_${application.companyId}`,
    companyId: application.companyId,
    occurredAt: at,
    sourcePath: application.source === "website" ? "/apply" : "/app/agents/recruiter/applicants",
    product: "recruiter",
  });
}
