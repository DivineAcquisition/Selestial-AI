/**
 * The Setup & Migration Plan attached to an opportunity (docs/growth/00-architecture.md, "Setup & Migration Plan").
 *
 * Versioned. A draft can be edited; "in review" waits for a person with growth.publish; "agreed" is fixed (a change
 * makes a new version and supersedes it). Only an agreed plan is presented as committed, and it is bounded: it
 * lists what is in and what is out. After purchase, lib/prospects/records.ts createIntake attaches the agreed plan to
 * the customer's own intake as context: their existing onboarding and migration records do the work, and the Owner
 * still reviews and approves everything there.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { staffMutation, staffQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { audit, growthEvent } from "./lib/growth/records";
import { activity } from "./lib/prospects/records";

const list = v.array(v.string());
const sections = {
  currentPlatform: v.string(),
  records: list,
  workflows: list,
  exports: list,
  access: list,
  priorityAgents: list,
  configuration: list,
  exclusions: list,
  ownerResponsibilities: list,
  milestones: v.array(v.object({ title: v.string(), weeksAfterStart: v.optional(v.number()) })),
  completionCriteria: list,
};

const clean = (items: string[]) => items.map((i) => i.trim().slice(0, 200)).filter(Boolean).slice(0, 30);

async function latest(ctx: { db: MutationCtx["db"] }, prospectId: Doc<"prospects">["_id"]) {
  return ctx.db
    .query("growthScopes")
    .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
    .order("desc")
    .first();
}

export const get = staffQuery({
  capability: "growth.read",
  args: { prospectId: v.id("prospects") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("growthScopes")
      .withIndex("by_prospect", (q) => q.eq("prospectId", args.prospectId))
      .order("desc")
      .take(10);
    const p = await ctx.db.get(args.prospectId);
    const names = new Map<string, string>();
    for (const r of rows) for (const h of r.history) if (h.staffId && !names.has(h.staffId)) names.set(h.staffId, ((await ctx.db.get(h.staffId))?.name as string | undefined) ?? "Staff");
    const current = rows[0] ?? null;
    return {
      prospect: p ? { id: p._id, title: p.company ?? p.name ?? p.email ?? "Unnamed", stage: p.stage, implementation: p.implementation ?? "none", profile: p.profile ?? {}, focus: p.triage?.focus ?? null } : null,
      current: current ? { id: current._id, version: current.version, state: current.state, currentPlatform: current.currentPlatform, records: current.records, workflows: current.workflows, exports: current.exports, access: current.access, priorityAgents: current.priorityAgents, configuration: current.configuration, exclusions: current.exclusions, ownerResponsibilities: current.ownerResponsibilities, milestones: current.milestones, completionCriteria: current.completionCriteria, draftedBy: current.draftedBy, handedOffAt: current.handedOffAt ?? null, agreedAt: current.agreedAt ?? null, history: current.history.map((h) => ({ ...h, by: h.staffId ? (names.get(h.staffId) ?? "Staff") : "System" })) } : null,
      versions: rows.map((r) => ({ id: r._id, version: r.version, state: r.state, updatedAt: r.updatedAt })),
    };
  },
});

/** Starts a draft from what is on record (profile, triage, brief). Every line is editable before review. */
export const start = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects") },
  handler: async (ctx, args) => {
    const p = await ctx.db.get(args.prospectId);
    if (!p || p.mergedInto) throw userError("That contact no longer exists.");
    const prev = await latest(ctx, p._id);
    if (prev && (prev.state === "draft" || prev.state === "in_review")) return prev._id;
    const now = Date.now();
    const profile = p.profile ?? {};
    const brief = await ctx.db
      .query("prospectBriefs")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .first();
    const base = prev
      ? { currentPlatform: prev.currentPlatform, records: prev.records, workflows: prev.workflows, exports: prev.exports, access: prev.access, priorityAgents: prev.priorityAgents, configuration: prev.configuration, exclusions: prev.exclusions, ownerResponsibilities: prev.ownerResponsibilities, milestones: prev.milestones, completionCriteria: prev.completionCriteria }
      : {
          currentPlatform: profile.currentSoftware ?? "",
          records: ["Customers and their service addresses", "Upcoming scheduled visits", "Recurring service plans"],
          workflows: profile.bottleneck ? [profile.bottleneck] : [],
          exports: profile.currentSoftware ? [`Customer and schedule export from ${profile.currentSoftware}`] : [],
          access: [],
          priorityAgents: p.triage?.focus ? [p.triage.focus] : (p.recommendedAgents ?? []),
          configuration: [...(brief?.setup ?? [])].slice(0, 8),
          exclusions: ["Historical invoices and payments older than the current year", "Custom reports from the old system", "Anything not listed above"],
          ownerResponsibilities: ["Provide the exports listed above", "Review imported records before agents use them", "Approve what agents may send on the business's behalf"],
          milestones: [{ title: "Exports received", weeksAfterStart: 1 }, { title: "Records imported and reviewed", weeksAfterStart: 2 }, { title: "First agent working on the focus area", weeksAfterStart: 3 }],
          completionCriteria: ["The listed records are in Selestial and reviewed by the owner", "The focus agent has produced its first useful result"],
        };
    const id = await ctx.db.insert("growthScopes", { prospectId: p._id, version: (prev?.version ?? 0) + 1, state: "draft", ...base, draftedBy: "staff", history: [{ at: now, staffId: ctx.staff._id, action: prev ? `Started version ${(prev.version ?? 0) + 1} from version ${prev.version}` : "Started from the recorded profile" }], createdAt: now, updatedAt: now });
    if (prev?.state === "agreed") await ctx.db.patch(prev._id, { state: "superseded", history: [...prev.history, { at: now, staffId: ctx.staff._id, action: "Superseded by a new version" }], updatedAt: now });
    if (p.stage !== "customer_paid") await ctx.db.patch(p._id, { implementation: "scoping", updatedAt: now });
    await growthEvent(ctx, { key: `scope_drafted:${id}`, kind: "scope_drafted", phase: "preparation", prospectId: p._id, ref: { table: "growthScopes", id }, words: "Setup & Migration Plan drafted" });
    return id;
  },
});

export const save = staffMutation({
  capability: "growth.edit",
  args: { scopeId: v.id("growthScopes"), ...sections },
  handler: async (ctx, args) => {
    const s = await ctx.db.get(args.scopeId);
    if (!s) throw userError("That plan no longer exists.");
    if (s.state !== "draft") throw userError(s.state === "in_review" ? "This plan is in review. Send it back to draft to change it." : "An agreed plan can't change. Start a new version.");
    const now = Date.now();
    await ctx.db.patch(s._id, {
      currentPlatform: args.currentPlatform.trim().slice(0, 120),
      records: clean(args.records),
      workflows: clean(args.workflows),
      exports: clean(args.exports),
      access: clean(args.access),
      priorityAgents: clean(args.priorityAgents),
      configuration: clean(args.configuration),
      exclusions: clean(args.exclusions),
      ownerResponsibilities: clean(args.ownerResponsibilities),
      milestones: args.milestones.map((m) => ({ title: m.title.trim().slice(0, 120), ...(m.weeksAfterStart !== undefined && m.weeksAfterStart >= 0 ? { weeksAfterStart: Math.round(m.weeksAfterStart) } : {}) })).filter((m) => m.title).slice(0, 12),
      completionCriteria: clean(args.completionCriteria),
      history: [...s.history, { at: now, staffId: ctx.staff._id, action: "Edited" }].slice(-50),
      updatedAt: now,
    });
    return null;
  },
});

export const submit = staffMutation({
  capability: "growth.edit",
  args: { scopeId: v.id("growthScopes"), back: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const s = await ctx.db.get(args.scopeId);
    if (!s) throw userError("That plan no longer exists.");
    const now = Date.now();
    if (args.back) {
      if (s.state !== "in_review") throw userError("Only a plan in review can go back to draft.");
      await ctx.db.patch(s._id, { state: "draft", history: [...s.history, { at: now, staffId: ctx.staff._id, action: "Sent back to draft" }], updatedAt: now });
      return null;
    }
    if (s.state !== "draft") throw userError("Only a draft can be sent for review.");
    if (!s.records.length || !s.exclusions.length || !s.completionCriteria.length) throw userError("List what's included, what's excluded and how completion is judged before review.");
    await ctx.db.patch(s._id, { state: "in_review", history: [...s.history, { at: now, staffId: ctx.staff._id, action: "Sent for review" }], updatedAt: now });
    const p = await ctx.db.get(s.prospectId);
    if (p && p.stage !== "customer_paid") await ctx.db.patch(p._id, { implementation: "scope_review", updatedAt: now });
    return null;
  },
});

/** A person with growth.publish agrees the plan. This is a scope commitment: audited. */
export const agree = staffMutation({
  capability: "growth.publish",
  args: { scopeId: v.id("growthScopes"), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const s = await ctx.db.get(args.scopeId);
    if (!s || s.state !== "in_review") throw userError("Only a plan in review can be agreed.");
    const now = Date.now();
    await ctx.db.patch(s._id, { state: "agreed", agreedBy: ctx.staff._id, agreedAt: now, history: [...s.history, { at: now, staffId: ctx.staff._id, action: "Agreed", ...(args.note?.trim() ? { note: args.note.trim().slice(0, 300) } : {}) }], updatedAt: now });
    const p = await ctx.db.get(s.prospectId);
    if (p && p.stage !== "customer_paid") await ctx.db.patch(p._id, { implementation: "scope_agreed", updatedAt: now });
    // Already paid (agreed late): it still reaches the customer's intake.
    if (p?.stage === "customer_paid" && p.accountCompanyId) {
      const intake = await ctx.db
        .query("companyIntakes")
        .withIndex("by_company", (q) => q.eq("companyId", p.accountCompanyId!))
        .first();
      if (intake && !intake.scopeId) {
        await ctx.db.patch(intake._id, { scopeId: s._id, updatedAt: now });
        await ctx.db.patch(s._id, { handedOffAt: now });
      }
    }
    await growthEvent(ctx, { key: `scope_agreed:${s._id}`, kind: "scope_agreed", phase: "preparation", prospectId: s.prospectId, ref: { table: "growthScopes", id: s._id }, words: `Setup & Migration Plan v${s.version} agreed` });
    await activity(ctx, s.prospectId, "scope", `Setup & Migration Plan v${s.version} agreed`, { kind: "staff", staffId: ctx.staff._id });
    await audit(ctx, ctx.staff._id, "scope_agreed", `v${s.version}: ${s.records.length} record types, ${s.exclusions.length} exclusions`, s.prospectId);
    return null;
  },
});

export const setImplementation = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), status: v.union(v.literal("blocked"), v.literal("none"), v.literal("scoping")), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const p = await ctx.db.get(args.prospectId);
    if (!p) throw userError("That contact no longer exists.");
    await ctx.db.patch(p._id, { implementation: args.status, updatedAt: Date.now() });
    await activity(ctx, p._id, "implementation", args.status === "blocked" ? `Implementation blocked${args.reason ? `: ${args.reason.slice(0, 200)}` : ""}` : `Implementation: ${args.status}`, { kind: "staff", staffId: ctx.staff._id });
    return null;
  },
});
