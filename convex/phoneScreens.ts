/**
 * The guided phone call (docs/recruiter/15-screening-and-hiring-path.md, "On the phone"). It opens with only what is
 * still open about one applicant, keeps the caller's notes as they go, and ends in a decision a person makes. What is
 * learned is recorded as said on the phone, beside what the applicant submitted and never over it.
 */
import { v } from "convex/values";

import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { areaBuilders, type MemberAccess } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isActive } from "./lib/recruiter/applications";
import { afterLearning } from "./lib/recruiter/match/clarify";
import { CALL_NOTE, guideFor, scenariosFor } from "./lib/recruiter/match/guide";
import { basisFor, recordEvidence, sameAnswer, settleConflict } from "./lib/recruiter/match/store";
import { answerValidator, type Answer } from "./lib/recruiter/schema";
import { optionalText } from "./lib/text";

const { managerMutation, managerQuery } = areaBuilders("recruiting");

const answersValidator = v.record(v.string(), v.object({ value: v.optional(answerValidator), note: v.optional(v.string()) }));
const readingValidator = v.union(v.literal("covers_it"), v.literal("partly"), v.literal("not_covered"), v.literal("not_asked"));
const scenariosValidator = v.array(v.object({ key: v.string(), question: v.string(), answer: v.string(), actions: v.array(v.string()), reading: readingValidator }));
type Notes = { answers: typeof answersValidator.type; scenarios: typeof scenariosValidator.type; summary?: string };

/** The call for one applicant: what to ask, a draft to carry on with, and earlier calls. */
export const forApplication = managerQuery({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const applicant = await ctx.db.get(application.applicantId);
    const need = application.needId ? await ctx.db.get(application.needId) : null;
    const calls = await ctx.db.query("phoneScreens").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id)).order("desc").take(20);
    const names = new Map<string, string>();
    for (const call of calls) for (const id of [call.startedBy, call.savedBy]) if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.name ?? "A former member");
    const as = (call: Doc<"phoneScreens">) => ({ screenId: call._id, status: call.status, rev: call.rev, answers: call.answers, scenarios: call.scenarios, outcome: call.outcome ?? null, summary: call.summary ?? "", startedBy: names.get(call.startedBy)!, startedAt: call.startedAt, savedBy: names.get(call.savedBy)!, savedAt: call.savedAt, completedAt: call.completedAt ?? null });
    return {
      name: application.redactedAt ? null : (applicant?.name ?? null),
      phone: application.redactedAt ? null : (applicant?.phone ?? null),
      role: need?.title ?? null,
      active: isActive(application) && need !== null,
      note: CALL_NOTE,
      guide: need && !application.redactedAt ? await guideFor(ctx, application, need) : null,
      scenarios: need ? scenariosFor(need) : [],
      draft: calls.filter((call) => call.status === "draft").map(as)[0] ?? null,
      earlier: calls.filter((call) => call.status === "complete").map(as),
    };
  },
});

/** Opens the call, or the draft someone already started, so two people never keep two sets of notes. */
export const start = managerMutation({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (!isActive(application) || !application.needId || application.redactedAt) throw userError("This application isn't open for a call.");
    const open = (await ctx.db.query("phoneScreens").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id)).order("desc").take(20)).find((call) => call.status === "draft");
    if (open) return open._id;
    const now = Date.now();
    const interview = (await ctx.db.query("interviews").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id)).take(50)).find((row) => row.status === "confirmed");
    const id = await ctx.db.insert("phoneScreens", { companyId: ctx.companyId, applicationId: application._id, needId: application.needId, ...(interview ? { interviewId: interview._id } : {}), status: "draft", rev: 1, answers: {}, scenarios: [], startedBy: ctx.member._id, startedAt: now, savedBy: ctx.member._id, savedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "phone_screen.started", actor: byMember(ctx), subject: { table: "applications", id: application._id } });
    return id;
  },
});

function tidy(input: Notes): Notes {
  if (Object.keys(input.answers).length > 60 || input.scenarios.length > 6) throw userError("There's too much in these notes to save.");
  return {
    answers: Object.fromEntries(Object.entries(input.answers).map(([key, row]) => [key.slice(0, 120), { ...(row.value !== undefined ? { value: row.value } : {}), ...(row.note?.trim() ? { note: row.note.trim().slice(0, 500) } : {}) }])),
    scenarios: input.scenarios.map((row) => ({ key: row.key.slice(0, 40), question: row.question.slice(0, 500), answer: row.answer.slice(0, 2000), actions: row.actions.slice(0, 8).map((action) => action.slice(0, 200)), reading: row.reading })),
    summary: input.summary?.slice(0, 2000),
  };
}

const notes = { answers: answersValidator, scenarios: scenariosValidator, summary: v.optional(v.string()) };

/** Keeps the notes as they are typed. A copy saved by someone else, or in another tab, is never written over. */
export const save = managerMutation({
  args: { screenId: v.id("phoneScreens"), rev: v.number(), ...notes },
  handler: async (ctx, args): Promise<{ ok: true; rev: number } | { ok: false; why: string; rev: number }> => {
    const call = await owned(ctx, args.screenId);
    if (call.status !== "draft") return { ok: false, why: "This call was finished already.", rev: call.rev };
    if (call.rev !== args.rev) return { ok: false, why: "These notes were changed somewhere else. Open the latest before you go on. What you typed is still here.", rev: call.rev };
    await ctx.db.patch(call._id, { ...tidy(args), rev: call.rev + 1, savedBy: ctx.member._id, savedAt: Date.now() });
    return { ok: true, rev: call.rev + 1 };
  },
});

export const discard = managerMutation({
  args: { screenId: v.id("phoneScreens") },
  handler: async (ctx, args) => {
    const call = await owned(ctx, args.screenId);
    if (call.status !== "draft") throw userError("A finished call is part of the record.");
    await ctx.db.delete(call._id);
    return null;
  },
});

/** Records each answer as said on the phone. One that settles a disagreement says which side stands. */
async function record(ctx: MutationCtx & MemberAccess, application: Doc<"applications">, answers: Notes["answers"]): Promise<number> {
  let recorded = 0;
  for (const [key, { value, note }] of Object.entries(answers)) {
    if (value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) continue;
    if (key.startsWith("check:")) {
      if (value !== "met" && value !== "unmet") continue;
      const done = await recordEvidence(ctx, (await ctx.db.get(application._id))!, { kind: "check", key: key.slice(6), outcome: value }, { source: "phone", by: ctx.member._id, note });
      if (!done.ok) throw userError(done.why);
      recorded += 1;
      continue;
    }
    const basis = await basisFor(ctx, application);
    // A role without approved rules keeps the answer in the call's notes, where the person deciding reads it.
    if ("why" in basis) continue;
    const conflict = basis.known.conflicts[key];
    const answer = value as Answer;
    if (conflict && sameAnswer(conflict.submitted, answer)) {
      await settleConflict(ctx, application, key, "submitted", ctx.member._id, note?.trim() || "Confirmed on the phone.");
    } else {
      const done = await recordEvidence(ctx, application, { kind: "answer", key, value: answer }, { source: "phone", by: ctx.member._id, note });
      if (!done.ok) throw userError(done.why);
      if (done.conflict) await settleConflict(ctx, application, key, "recorded", ctx.member._id, note?.trim() || "They said so on the phone.");
    }
    recorded += 1;
  }
  return recorded;
}

/**
 * Ends the call: records what was learned, reads the approved rules again, and carries out the decision the caller made,
 * all or none of it. The scenarios stay as the caller's own reading. Nothing here turns anyone down.
 */
export const complete = managerMutation({
  args: {
    screenId: v.id("phoneScreens"), rev: v.number(), ...notes,
    outcome: v.union(v.literal("interview"), v.literal("offer"), v.literal("hold"), v.literal("waitlist"), v.literal("ask"), v.literal("undecided")),
    reason: v.optional(v.string()), dueAt: v.optional(v.number()), missing: v.optional(v.string()), assigneeId: v.optional(v.id("members")), mayReconnect: v.optional(v.boolean()),
    scope: v.optional(v.union(v.literal("role"), v.literal("capacity"), v.literal("area"))), area: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ recorded: number; next: string }> => {
    const call = await owned(ctx, args.screenId);
    const application = await owned(ctx, call.applicationId);
    if (call.status !== "draft") throw userError("This call was finished already.");
    if (call.rev !== args.rev) throw userError("These notes were changed somewhere else. Open the latest first.");
    if (!isActive(application)) throw userError("This application has ended.");
    if ((args.outcome === "hold" || args.outcome === "waitlist") && !args.reason?.trim()) throw userError("Write a short reason. It's kept on the application.");
    const now = Date.now();
    const kept = tidy(args);
    await ctx.db.patch(call._id, { ...kept, status: "complete", outcome: args.outcome, rev: call.rev + 1, savedBy: ctx.member._id, savedAt: now, completedAt: now });
    const recorded = await record(ctx, application, kept.answers);
    if (recorded) await afterLearning(ctx, application._id, byMember(ctx), ctx.member._id, "Learned on a phone call.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "phone_screen.completed", actor: byMember(ctx), subject: { table: "applications", id: application._id }, data: { answers: recorded, outcome: args.outcome } });
    const reason = optionalText(args.reason, "The reason", 1000);
    if (args.outcome === "ask") {
      const asked: { detail: string } = await ctx.runMutation(api.screeningRules.ask, { companyId: ctx.companyId, applicationId: application._id });
      return { recorded, next: asked.detail };
    }
    if (args.outcome === "undecided") return { recorded, next: "Saved. Nothing else changed." };
    await ctx.runMutation(api.applications.decide, {
      companyId: ctx.companyId, applicationId: application._id, decision: args.outcome === "waitlist" ? "hold" : args.outcome, ...(reason ? { reason } : {}),
      ...(args.outcome === "hold" || args.outcome === "waitlist"
        ? { hold: { ...(args.dueAt !== undefined ? { dueAt: args.dueAt } : {}), ...(args.missing ? { missing: args.missing } : {}), ...(args.assigneeId ? { assigneeId: args.assigneeId } : {}), ...(args.outcome === "waitlist" ? { waitlist: { scope: args.scope ?? "role", mayReconnect: args.mayReconnect === true, ...(args.area ? { area: args.area } : {}) } } : {}) } }
        : {}),
    });
    return { recorded, next: { interview: "Interview it is. Offer times next.", offer: "Draft the offer next.", hold: "On hold until the day you chose.", waitlist: "On the waitlist." }[args.outcome] };
  },
});
