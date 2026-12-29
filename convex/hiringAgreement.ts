/**
 * A role's working agreement, signed ahead by the Owner (lib/recruiter/match/agreement.ts;
 * docs/recruiter/15-screening-and-hiring-path.md, "Working agreements").
 *
 * Only the Owner reads the text and signs ahead, as themselves. A Manager may stop it. What each new worker gets, and
 * when the company's signature is added, follows the records; the schedule here only finds what an event missed.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { termsValidator } from "./lib/agreements/schema";
import { areaBuilders } from "./lib/builders";
import { syncHandoffRequirement } from "./lib/cleaners/handoff";
import { companyDefinitions } from "./lib/cleaners/records";
import { applyPolicy, permissionRows, snapshotOf } from "./lib/controls/policy";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { actionDef, rank } from "./lib/permissionCatalog";
import { RECRUITER } from "./lib/recruiter/applications";
import { endStanding, hasAgreement, proposeStanding, SIGN_AHEAD, SIGN_AHEAD_CONSENT, sendStanding, standingAvailable, standingFor, standingProblem } from "./lib/recruiter/match/agreement";
import { recheckRole } from "./lib/recruiter/match/route";
import { text } from "./lib/text";

const { companyQuery, managerMutation, ownerMutation, ownerQuery } = areaBuilders("recruiting");

/** Whether onboarding has a new worker of this role's kind sign an agreement at all. */
async function asksForOne(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, need: Doc<"hiringNeeds">): Promise<boolean> {
  return (await companyDefinitions(ctx, company)).some((row) => row.kind === "agreement" && row.appliesTo.includes(need.engagement));
}

/** Where a role's agreement stands. The text and its answers are the Owner's (a restricted document), so nobody else gets them here. */
export const forRole = companyQuery({
  args: { needId: v.id("hiringNeeds") },
  handler: async (ctx, args) => {
    const need = await owned(ctx, args.needId);
    const row = await standingFor(ctx, need);
    const owner = ctx.role === "owner";
    return {
      available: standingAvailable(),
      asked: await asksForOne(ctx, ctx.company, need),
      canApprove: owner,
      canStop: owner || ctx.role === "manager",
      consent: SIGN_AHEAD_CONSENT,
      standing: row
        ? {
            version: row.version, title: row.title, signer: row.signer.name, approvedAt: row.approvedAt, problem: await standingProblem(ctx, ctx.company, need, row, "prepare", Date.now()),
            markdown: owner ? row.markdown : null, terms: owner ? row.terms : null,
          }
        : null,
    };
  },
});

/** The exact agreement with the answers given so far, what is missing, and the hash approving it would bind. Changes nothing. */
export const preview = ownerQuery({
  args: { needId: v.id("hiringNeeds"), answers: termsValidator },
  handler: async (ctx, args) => {
    const { binding, type, ...shown } = await proposeStanding(ctx, ctx.company, ctx.member, await owned(ctx, args.needId), args.answers);
    return { ...shown, kind: type?.label ?? null, signer: binding?.signer ?? { memberId: ctx.member._id, name: ctx.member.name, email: ctx.member.email } };
  },
});

/** The Owner signs ahead: exactly the text shown, by typing their own name against the words of the consent. */
export const approve = ownerMutation({
  args: { needId: v.id("hiringNeeds"), answers: termsValidator, hash: v.string(), typedName: v.string(), agreed: v.boolean() },
  handler: async (ctx, args) => {
    if (!standingAvailable()) throw userError("Signing ahead isn't available on Selestial yet.", "not_allowed");
    const need = await owned(ctx, args.needId);
    if (!args.agreed) throw userError("Check the box to agree before signing.");
    const typedName = text(args.typedName, "Your full name", 120);
    if (typedName.replace(/[^\p{L}]/gu, "").length < 2) throw userError("Type your full name to sign.");
    const before = await standingFor(ctx, need);
    if (before?.hash === args.hash) return { version: before.version };
    const proposed = await proposeStanding(ctx, ctx.company, ctx.member, need, args.answers);
    if (proposed.problems.length) throw userError(proposed.problems[0]);
    if (!proposed.binding || proposed.hash !== args.hash) throw userError("The agreement or the role changed after you opened this, so nothing was signed. Read the latest, then sign that.");
    const now = Date.now();
    const latest = await ctx.db.query("standingAgreements").withIndex("by_company_need_version", (q) => q.eq("companyId", ctx.companyId).eq("needId", need._id)).order("desc").first();
    if (before) await endStanding(ctx, before, "replaced", ctx.member._id, "A newer one took its place.");
    const version = (latest?.version ?? 0) + 1;
    const standingId = await ctx.db.insert("standingAgreements", { companyId: ctx.companyId, needId: need._id, version, status: "active", ...proposed.binding, markdown: proposed.markdown, typedName, consent: SIGN_AHEAD_CONSENT, hash: args.hash, approvedAt: now, from: before?.from ?? now });
    const row = (await permissionRows(ctx, ctx.companyId)).get(SIGN_AHEAD);
    const snap = snapshotOf(actionDef(SIGN_AHEAD)!, row);
    if (rank(snap.level) <= rank("propose")) await applyPolicy(ctx, ctx.company, { kind: "permission", summary: `Working agreement signed ahead for ${need.title}`, permissions: [{ ...snap, level: "execute_and_report", until: undefined }], by: ctx.member._id, actor: byMember(ctx) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "standing_agreement.approved", actor: byMember(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { standingId, version, docType: proposed.binding.docType, textHash: proposed.binding.textHash } });
    await ctx.scheduler.runAfter(0, internal.hiringAgreement.fill, { standingId });
    await recheckRole(ctx, need);
    return { version };
  },
});

/** Stops it at once. Copies already sent stay with the people who have them, and the Owner signs those by hand. */
export const stop = managerMutation({
  args: { needId: v.id("hiringNeeds"), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const need = await owned(ctx, args.needId);
    const row = await standingFor(ctx, need);
    if (!row) return null;
    await endStanding(ctx, row, "ended", ctx.member._id, args.reason?.trim().slice(0, 300) || "Stopped.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "standing_agreement.ended", actor: byMember(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { standingId: row._id, version: row.version } });
    await recheckRole(ctx, need);
    return null;
  },
});

// ── What the server does by itself ───────────────────────────────────────────────────────────────

/** One new worker's agreement, if the Owner signed one ahead for their role. Safe to run any number of times. */
export const send = internalMutation({
  args: { handoffId: v.id("onboardingHandoffs") },
  handler: async (ctx, args) => {
    const handoff = await ctx.db.get(args.handoffId);
    const company = handoff ? await ctx.db.get(handoff.companyId) : null;
    if (!handoff || !company || handoff.status !== "open") return null;
    return (await sendStanding(ctx, company, handoff)).state;
  },
});

/** Everyone who accepted since this was approved and has no agreement yet, each in a change of their own. */
export const fill = internalMutation({
  args: { standingId: v.id("standingAgreements"), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.standingId);
    if (!row || row.status !== "active") return null;
    const page = await ctx.db.query("onboardingHandoffs").withIndex("by_company_status", (q) => q.eq("companyId", row.companyId).eq("status", "open")).paginate({ numItems: 100, cursor: args.cursor ?? null });
    for (const handoff of page.page) if (handoff.needId === row.needId && handoff.createdAt >= row.from && !(await hasAgreement(ctx, { _id: handoff.cleanerId, companyId: row.companyId }, row.docType))) await ctx.scheduler.runAfter(0, internal.hiringAgreement.send, { handoffId: handoff._id });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.hiringAgreement.fill, { standingId: row._id, cursor: page.continueCursor });
    return null;
  },
});

/** Finds anyone an event missed. */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("standingAgreements").withIndex("by_status", (q) => q.eq("status", "active")).paginate({ numItems: 200, cursor: args.cursor ?? null });
    for (const row of page.page) await ctx.scheduler.runAfter(0, internal.hiringAgreement.fill, { standingId: row._id });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.hiringAgreement.sweep, { cursor: page.continueCursor });
    return null;
  },
});

/** An agreement signed ahead is complete: the new worker's checklist says so, and whatever waited for it goes on. */
export const signed = internalMutation({
  args: { agreementId: v.id("agreements") },
  handler: async (ctx, args) => {
    const agreement = await ctx.db.get(args.agreementId);
    const record = agreement?.parties.find((party) => party.record?.table === "cleaners")?.record;
    const cleanerId = record ? ctx.db.normalizeId("cleaners", record.id) : null;
    const cleaner = cleanerId ? await ctx.db.get(cleanerId) : null;
    if (!agreement || agreement.workflow !== "signed" || !cleaner || cleaner.companyId !== agreement.companyId) return null;
    const company = (await ctx.db.get(agreement.companyId))!;
    const def = (await companyDefinitions(ctx, company)).find((row) => row.kind === "agreement");
    if (def) await syncHandoffRequirement(ctx, cleaner, def.key, true, RECRUITER, "Signed by them, and for the company under the approval its Owner gave ahead.");
    return null;
  },
});
