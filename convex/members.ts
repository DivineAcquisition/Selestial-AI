/**
 * People inside a company. The Owner invites a person by email (convex/invitations.ts); that person
 * joins through the invitation link, or from here by signing in with the same, verified email. Nothing
 * here trusts an email or a user id passed as an argument.
 */
import { v } from "convex/values";

import { owned } from "./lib/access";
import { featureOpen } from "./lib/billing/access";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { companyMutation, companyQuery, ownerMutation, signedInMutation, signedInQuery } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { invitationOfMember, invitationState, joinByInvitation, revokeInvitation } from "./lib/invitations";
import { grantableRoleValidator, roleOf } from "./lib/roles";
import { type Area, areaValidator, AREAS } from "./lib/areas";
import { powersOf, WORKFLOW_POWERS, workflowPowerValidator } from "./lib/workflows/powers";
import { requireRecentSignIn } from "./lib/recentSignIn";
import { ownerChanged } from "./singleSignOn";

export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("members")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .take(200);
    return rows
      // The Selestial Support member is not part of the team; its work is listed under Support access history.
      .filter((row) => row.status !== "removed" && row.status !== "support")
      .map((row) => ({ id: row._id, name: row.name, email: row.email, role: roleOf(row.role), status: row.status, areas: row.areas ?? null, limited: row.scope !== undefined, workflowPowers: [...powersOf(row, roleOf(row.role))], workflowPowersSet: row.workflowPowers !== undefined }));
  },
});

/** Invitations waiting for the signed-in person: pending and not expired. Only for a verified email. */
export const invitations = signedInQuery({
  args: {},
  handler: async (ctx) => {
    if (!ctx.emailVerified || !ctx.email) return [];
    const rows = await ctx.db
      .query("invitations")
      .withIndex("by_email_status", (q) => q.eq("email", ctx.email).eq("status", "pending").gt("expiresAt", Date.now()))
      .take(20);
    const out: { companyId: string; companyName: string; role: string }[] = [];
    for (const row of rows) {
      const company = await ctx.db.get(row.companyId);
      if (company) out.push({ companyId: company._id, companyName: company.name, role: roleOf(row.role) });
    }
    return out;
  },
});

/** Joining without the link: the signed-in person's verified email is the proof, as it is for the link. */
export const join = signedInMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    // No invitation, an expired one, a different email and an unverified email all look the same from outside.
    if (!ctx.emailVerified || !ctx.email) notFound();
    const rows = await ctx.db
      .query("members")
      .withIndex("by_company_email", (q) => q.eq("companyId", args.companyId).eq("email", ctx.email))
      .take(50);
    const now = Date.now();
    for (const row of rows.filter((candidate) => candidate.status === "invited")) {
      const invitation = await invitationOfMember(ctx, row);
      if (!invitation || invitationState(invitation, now) !== "pending") continue;
      const joined = await joinByInvitation(ctx, invitation, ctx.userId, ctx.issuer);
      if (joined) return joined.memberId;
    }
    notFound();
  },
});

/** Supervisors come with several branches (lib/billing/catalog.ts team_governance). One already there keeps working without it. */
async function supervisorsOpen(ctx: MutationCtx & { company: Doc<"companies"> }) {
  const open = await featureOpen(ctx, ctx.company, "team_governance");
  if (!open.ok) throw userError(open.words, "plan");
}

export const setRole = ownerMutation({
  args: { memberId: v.id("members"), role: grantableRoleValidator },
  handler: async (ctx, args) => {
    const target = await owned(ctx, args.memberId);
    if (target.status === "removed") notFound();
    if (roleOf(target.role) === "owner") throw userError("The Owner's role cannot be changed here.");
    // Raising someone to Manager widens what they reach, so it needs the Owner at the keyboard now. Lowering never asks.
    if (args.role === "manager" && roleOf(target.role) !== "manager") await requireRecentSignIn(ctx, "make someone a Manager");
    if (args.role === "supervisor" && roleOf(target.role) !== "supervisor") await supervisorsOpen(ctx);
    await ctx.db.patch(target._id, { role: args.role });
    if (target.status === "invited") {
      // The role a person joins with is the invitation's, so a change made before they join is made there too.
      const invitation = await invitationOfMember(ctx, target);
      if (invitation && invitation.status === "pending") await ctx.db.patch(invitation._id, { role: args.role });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "member.role_changed", actor: byMember(ctx), subject: { table: "members", id: target._id }, data: { role: args.role } });
    return null;
  },
});

export const remove = ownerMutation({
  args: { memberId: v.id("members") },
  handler: async (ctx, args) => {
    const target = await owned(ctx, args.memberId);
    if (target.status === "removed") notFound();
    if (roleOf(target.role) === "owner") throw userError("The Owner cannot be removed.");
    await ctx.db.patch(target._id, { status: "removed" });
    if (target.status === "invited") {
      // Removing someone who has not joined yet also ends their invitation, so its link opens nothing.
      const invitation = await invitationOfMember(ctx, target);
      if (invitation) await revokeInvitation(ctx, invitation, byMember(ctx));
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "member.removed", actor: byMember(ctx), subject: { table: "members", id: target._id } });
    return null;
  },
});

// ── Functional areas (convex/lib/areas.ts) ─────────────────────────────────────────────────────────

/**
 * Where a Manager or Office member works, chosen under Settings › Office team & access (lib/areas.ts JOBS). `null` puts
 * them back to every area their role reaches. Enforced on every call.
 */
export const setAreas = ownerMutation({
  args: { memberId: v.id("members"), areas: v.union(v.array(areaValidator), v.null()) },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("Only the Owner can change who works where.", "not_allowed");
    const target = await owned(ctx, args.memberId);
    if (target.status === "removed" || target.status === "support") notFound();
    if (roleOf(target.role) === "owner") throw userError("The Owner works in every area.");
    const areas = args.areas ? AREAS.filter((area) => args.areas!.includes(area)) : null;
    if (areas && areas.length === 0) throw userError("Choose at least one area, or remove the member.");
    if (areas?.includes("finance") && target.scope) throw userError("Revenue covers every branch, so someone limited to some branches can't have it. Give them every branch first.");
    // Giving someone more than they have now widens what they reach, so it needs the Owner at the keyboard. Taking away never asks.
    // No limit has never held Revenue (lib/finance/authority.ts), so naming it is always more.
    const reach = (set: readonly Area[] | null | undefined) => set ?? AREAS.filter((area) => area !== "finance");
    if (reach(areas).some((area) => !reach(target.areas).includes(area))) await requireRecentSignIn(ctx, "give someone more access");
    await ctx.db.patch(target._id, { areas: areas ?? undefined });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "member.areas_changed", actor: byMember(ctx), subject: { table: "members", id: target._id }, data: { areas: areas ? areas.join(",") : "all" } });
    return null;
  },
});

/** What one member may do with workflows (lib/workflows/powers.ts). `null` puts them back to what their role always could. */
export const setWorkflowPowers = ownerMutation({
  args: { memberId: v.id("members"), powers: v.union(v.array(workflowPowerValidator), v.null()) },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("Only the Owner can change who may work on workflows.", "not_allowed");
    const target = await owned(ctx, args.memberId);
    if (target.status === "removed" || target.status === "support") notFound();
    if (roleOf(target.role) === "owner") throw userError("The Owner can always do everything with workflows.");
    const powers = args.powers ? WORKFLOW_POWERS.filter((power) => args.powers!.includes(power)) : null;
    // Giving someone more than they have now widens what they reach, so it needs the Owner at the keyboard. Taking away never asks.
    const role = roleOf(target.role);
    const before = powersOf(target, role);
    if (powersOf({ workflowPowers: powers ?? undefined }, role).some((power) => !before.includes(power))) await requireRecentSignIn(ctx, "give someone more workflow access");
    await ctx.db.patch(target._id, { workflowPowers: powers ?? undefined });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "member.workflow_powers_changed", actor: byMember(ctx), subject: { table: "members", id: target._id }, data: { powers: powers ? powers.join(",") || "none" : "role" } });
    return null;
  },
});

// ── Handing the company to someone else ─────────────────────────────────────────────────────────────

const OWNERSHIP_OFFER_HOURS = 72;

/** The Owner offers the company to an active Manager. Nothing changes until that Manager accepts. */
export const offerOwnership = ownerMutation({
  args: { memberId: v.id("members") },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("Only the Owner can hand over the company.", "not_allowed");
    await requireRecentSignIn(ctx, "hand over the company");
    const target = await owned(ctx, args.memberId);
    if (target.status !== "active" || !target.userId || roleOf(target.role) !== "manager" || target.scope) throw userError("Ownership can be offered to an active Manager who has signed in. Make them a Manager first.");
    const now = Date.now();
    await ctx.db.patch(ctx.companyId, { ownershipOffer: { to: target._id, by: ctx.member._id, at: now, expiresAt: now + OWNERSHIP_OFFER_HOURS * 60 * 60 * 1000 } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "member.ownership_offered", actor: byMember(ctx), subject: { table: "members", id: target._id } });
    return null;
  },
});

export const cancelOwnershipOffer = ownerMutation({
  args: {},
  handler: async (ctx) => {
    if (ctx.support) throw userError("Only the Owner can do this.", "not_allowed");
    if (!ctx.company.ownershipOffer) return null;
    await ctx.db.patch(ctx.companyId, { ownershipOffer: undefined });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "member.ownership_offer_cancelled", actor: byMember(ctx), subject: { table: "members", id: ctx.company.ownershipOffer.to } });
    return null;
  },
});

/**
 * The Manager it was offered to accepts: they become the Owner, and the Owner who offered becomes a Manager,
 * in one step. Areas are cleared for the new Owner. Recorded, with both people.
 */
export const acceptOwnership = companyMutation({
  anyArea: true,
  args: {},
  handler: async (ctx) => {
    if (ctx.support) notFound();
    const offer = ctx.company.ownershipOffer;
    if (!offer || offer.to !== ctx.member._id) throw userError("There is no offer of ownership for you.", "not_found");
    if (offer.expiresAt < Date.now()) throw userError("This offer has expired. Ask the Owner to offer it again.", "gone");
    if (roleOf(ctx.member.role) !== "manager") throw userError("Only a Manager can accept ownership.");
    await requireRecentSignIn(ctx, "accept ownership");
    const previous = await ctx.db.get(offer.by);
    if (!previous || previous.companyId !== ctx.companyId || previous.status !== "active" || roleOf(previous.role) !== "owner") throw userError("The offer is no longer valid. Ask the Owner to offer it again.", "gone");
    await ctx.db.patch(previous._id, { role: "manager" });
    await ctx.db.patch(ctx.member._id, { role: "owner", areas: undefined, workflowPowers: undefined, scope: undefined });
    await ctx.db.patch(ctx.companyId, { ownershipOffer: undefined });
    await ownerChanged(ctx, ctx.companyId);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "member.ownership_transferred", actor: byMember(ctx), subject: { table: "members", id: ctx.member._id }, data: { from: previous._id } });
    return null;
  },
});
