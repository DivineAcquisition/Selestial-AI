/**
 * An Owner's request for developer access goes to Selestial's team as an ordinary Help & Support request
 * (docs/support/00-architecture.md), in the "Developer access and the API" area: the same queue, alerts, replies
 * by email and in My requests, and the same history. Staff then grant or decline it in the Developers page
 * (convex/developerStaff.ts), which is what actually changes access.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { initialPriority } from "../support/requestCatalog";
import { audit, eligibility, emailRequester, newReference, queueAlert, randomKey } from "../support/requests";

const WHO_BUILDS: Record<"own" | "partner" | "both", string> = {
  own: "Our own team or developer.",
  partner: "An integration partner or agency.",
  both: "Both our own developer and an integration partner.",
};

export async function openAccessRequest(
  ctx: MutationCtx,
  company: Doc<"companies">,
  member: Doc<"members">,
  input: { useCase: string; kind: "own" | "partner" | "both"; partnerName?: string },
): Promise<{ requestId: Id<"supportRequests">; reference: string } | null> {
  const footing = await eligibility(ctx, company);
  // A company that can't open Help & Support requests still has its access request on file for staff.
  if (!footing) return null;
  const now = Date.now();
  const description = [
    "Request for developer access to the Selestial API.",
    "",
    `What we'd like to connect: ${input.useCase}`,
    `Who will build it: ${WHO_BUILDS[input.kind]}${input.partnerName ? ` (${input.partnerName})` : ""}`,
  ].join("\n");
  const requestId = await ctx.db.insert("supportRequests", {
    companyId: company._id,
    reference: await newReference(ctx),
    stage: "team",
    requesterId: member._id,
    subject: "Developer access request",
    description,
    category: "question",
    area: "developer_access",
    blocking: false,
    state: "new",
    priority: initialPriority({ blocking: false, locked: footing === "locked", category: "question" }),
    source: "app",
    context: { page: "/app/settings/developers" },
    references: [],
    replyKey: randomKey(),
    ...(footing === "locked" ? { lockedWhenSent: true } : {}),
    createdAt: now,
    updatedAt: now,
    lastCustomerAt: now,
    reopenedCount: 0,
    awaitingStaff: true,
    customerSeenAt: now,
  });
  const request = (await ctx.db.get(requestId))!;
  await ctx.db.insert("supportMessages", { requestId, companyId: company._id, author: "customer", memberId: member._id, body: description, via: "app", attachmentIds: [], at: now });
  await audit(ctx, request, { kind: "member", memberId: member._id }, "created", { to: "new" });
  await queueAlert(ctx, { requestId, reason: "new", urgent: false });
  await emailRequester(ctx, request, "support_received", "created");
  return { requestId, reference: request.reference };
}
