/**
 * A person records the address to use for an applicant (applications.resolveContact, and Applicant Brief's
 * "Confirm how to reach them"). Recording an address is not permission to email: that is a separate record
 * (lib/compliance/permissions.ts), and every send still passes the existing checks.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { MemberAccess } from "../builders";
import { byMember, recordEvent } from "../events";
import { isRelayAddress } from "./mail";
import { settleTask } from "./applications";
import { refresh } from "./findings";
import { routeApplication } from "./invitations";

export async function resolveContactTo(ctx: MutationCtx & MemberAccess, application: Doc<"applications">, address: string, where: string): Promise<void> {
  const known = application.contact.evidence.some((entry) => entry.address === address);
  const evidence = known ? application.contact.evidence : [...application.contact.evidence, { address, kind: "direct" as const, where }];
  await ctx.db.patch(application._id, { contact: { status: "direct", address, evidence, resolvedBy: ctx.member._id } });
  const applicant = await ctx.db.get(application.applicantId);
  // A person entered the applicant's own address: it replaces a job board's forwarding address kept before.
  if (applicant && (!applicant.email || isRelayAddress(applicant.email))) await ctx.db.patch(applicant._id, { email: address });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "application.contact_resolved", actor: byMember(ctx), subject: { table: "applications", id: application._id }, data: { fromEvidence: known } });
  await settleTask(ctx, application, "contact", "A person recorded the address to use.", byMember(ctx));
  if (application.stage === "invited" || application.stage === "application_started") {
    await refresh(ctx, application._id);
    return;
  }
  await routeApplication(ctx, application._id);
}
