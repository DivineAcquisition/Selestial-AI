/**
 * The Recruiter setup workspace: one place to explain who you need and watch the role, the application,
 * the messages and the controls take shape (docs/recruiter/10-setup-workspace.md).
 *
 * It holds no hiring data of its own. The role is a hiring need, the application is an application form,
 * the wording and timing are Recruiter's settings: edit any of them in their usual screens and this
 * workspace shows it; change them here and those screens show it. The chat beside it (Company Chat, with
 * origin "recruiter_setup") reaches the same functions through lib/chat/recruiterSetupTools.ts.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { owned } from "./lib/access";
import { agentVerdict } from "./lib/billing/access";
import { areaBuilders, type MemberAccess } from "./lib/builders";
import { userError } from "./lib/errors";
import { authorityFor } from "./lib/authority";
import { capabilityOf } from "./lib/controls/capabilities";
import { actionDef } from "./lib/permissionCatalog";
import { businessSettingsOf } from "./lib/settings/business";
import { fieldsFor, sectionsFor } from "./lib/recruiter/form";
import { criteriaConflicts, conflictWords, LEVEL_NAMES, payWords, ROLE_KIND_KEYS, ROLE_KINDS, roleParts, VARIABLES } from "./lib/recruiter/setup";
import { liveWordingRefusal as wordingIsLive } from "./lib/actions/recruiterSetup";
import { activeOf, ensureSetup, messagePreviews, publicLink, publishSetup, readiness, saveApplication, savePreferences, saveRole, saveTemplate, setRoleOpen, undoChange, workspaceRevision, type SetupCtx } from "./lib/recruiter/setupWork";
import { recruiterSettings } from "./lib/recruiter/settings";
import { literals } from "./lib/statuses";

/** Recruiting area (convex/lib/areas.ts): every company function here is refused to a member whose areas leave it out. */
const { companyQuery, managerMutation, ownerMutation } = areaBuilders("recruiting");

/**
 * Who does what here (the Owner's decision of December 10, 2026): Owners and Managers with Recruiting access prepare
 * the drafts (the role and the application, invitation wording included, which is part of the application draft).
 * Pay, publishing, pausing, and Recruiter's live reminder and interview wording and timing stay the Owner's.
 */

const asSetup = (ctx: MemberAccess): SetupCtx => ctx as unknown as SetupCtx;
const VIA = { via: "controls" as const };

/** Recruiter's plan access, checked on the server for everything the workspace does. */
function assertRecruiter(company: Doc<"companies">) {
  const verdict = agentVerdict(company, "recruiter");
  if (!verdict.ok) throw userError(verdict.message);
}

const CONTROL_ACTIONS = [
  { action: "recruiter.send_invitation", words: "Send the application invitation" },
  { action: "recruiter.follow_up", words: "Send unfinished-application reminders" },
  { action: "recruiter.run_interview", words: "Send interview invitations" },
  { action: "recruiter.send_offer", words: "Send a hiring offer" },
] as const;
const DECLINE = { action: "recruiter.decline_fixed_requirement", words: "Decline an applicant who doesn't meet a fixed requirement you published" };

const LEVELS_BY_CEILING = ["off", "propose", "execute_and_report", "execute"] as const;

/** Everything the workspace shows, from the real records. Pay is the Owner's to see. */
export const workspace = companyQuery({
  args: {},
  handler: async (ctx) => {
    const company = ctx.company;
    const verdict = agentVerdict(company, "recruiter");
    const owner = ctx.role === "owner";
    const setup = await ctx.db.query("recruiterSetups").withIndex("by_company_member", (q) => q.eq("companyId", ctx.companyId).eq("createdBy", ctx.member._id)).first();
    const profile = await ctx.db.query("pricingProfiles").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).first();
    const business = businessSettingsOf(company);
    const known = { companyName: company.name, serviceArea: profile?.context?.serviceAreas?.trim() || null, postalCodes: business.serviceAreas ?? [] };

    // Roles this person could continue instead of starting again.
    const existing: { needId: Id<"hiringNeeds">; title: string; status: string }[] = [];
    for (const status of ["draft", "open", "paused"] as const) {
      for (const row of await ctx.db.query("hiringNeeds").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(20)) existing.push({ needId: row._id, title: row.title || "Untitled role", status: row.status });
    }
    const base = { access: verdict.ok ? ({ ok: true } as const) : ({ ok: false, message: verdict.message } as const), role: ctx.role, known, existing, owner };
    if (!setup) return { ...base, setup: null };

    const { need, form } = await activeOf(ctx, setup);
    const settings = recruiterSettings(company);
    const ready = await readiness(ctx, company, setup);
    const link = await publicLink(ctx, company, need);
    const conflicts = need && form ? conflictWords(criteriaConflicts(form.draft, need)) : [];
    const messages = await messagePreviews(ctx, company, need, form);
    const changes = await ctx.db.query("recruiterSetupChanges").withIndex("by_company_setup_at", (q) => q.eq("companyId", ctx.companyId).eq("setupId", setup._id)).order("desc").take(12);
    const revision = workspaceRevision(setup, need, form);

    // What Recruiter may do, per action, and only the modes that action really supports.
    const controls = [];
    for (const row of [...CONTROL_ACTIONS, DECLINE]) {
      const def = actionDef(row.action);
      const authority = await authorityFor(ctx, ctx.companyId, row.action);
      const capability = capabilityOf(row.action);
      if (!def) continue;
      const ceiling = LEVELS_BY_CEILING.indexOf(def.ceiling);
      controls.push({
        action: row.action,
        words: row.words,
        level: authority.kind === "level" ? authority.level : authority.kind === "paused" ? "off" : "propose",
        paused: authority.kind === "paused",
        modes: LEVELS_BY_CEILING.slice(0, ceiling + 1).map((level) => ({ level, label: LEVEL_NAMES[level] })),
        implemented: capability.implemented,
        unavailable: capability.unavailable ?? null,
        note: capability.note ?? null,
        fixedRequirementDecline: row.action === DECLINE.action,
      });
    }

    const applicants = need ? (await ctx.db.query("applications").withIndex("by_company_need", (q) => q.eq("companyId", ctx.companyId).eq("needId", need._id)).take(500)).length : 0;
    const sections = form && need ? sectionsFor(form.draft, need) : [];
    const fields = form && need ? fieldsFor(form.draft, need, company.name) : [];
    return {
      ...base,
      setup: {
        setupId: setup._id,
        conversationId: setup.conversationId ?? null,
        sourceNote: setup.sourceNote ?? null,
        revision,
        updatedAt: setup.updatedAt,
        role: need
          ? { needId: need._id, rev: need.rev ?? 0, title: need.title, status: need.status, payApproved: Boolean(need.compensation), payWords: payWords(need, owner), parts: roleParts(need, owner), fromSetup: need.provenance !== undefined, suggestions: need.suggestions ?? [], openings: need.openings, savedAt: setup.updatedAt, applicants }
          : null,
        application: form
          ? { formId: form._id, name: form.name, draftRevision: form.draftRevision, savedAt: form.draftSavedAt, savedBy: form.draftSavedBy, publishedVersion: form.publishedVersion ?? null, hasUnpublished: form.draftDiffers, display: form.draft.display, title: form.draft.copy.title, sections: sections.map((section) => ({ ...section, fields: fields.filter((field) => field.section === section.id) })), conflicts }
          : null,
        messages: { previews: messages, variables: VARIABLES, settings: { followUpHours: settings.followUpHours, maxFollowUps: settings.maxFollowUps, sendFromMinute: settings.sendFromMinute, sendUntilMinute: settings.sendUntilMinute, sendDays: settings.sendDays, fromName: settings.fromName, replyTo: settings.replyTo } },
        controls,
        readiness: ready,
        link,
        changes: changes.map((row) => ({ changeId: row._id, kind: row.kind, via: row.via, summary: row.summary, impact: row.impact, at: row.at, undone: row.undoneAt !== undefined, canUndo: row.kind === "role" && row.before !== undefined && row.undoneAt === undefined && row.toRev === revision })),
      },
    };
  },
});

/** Opens this member's workspace, or finds it. Opening it twice makes one. */
export const open = managerMutation({
  args: { needId: v.optional(v.id("hiringNeeds")), freshFrom: v.optional(v.id("hiringNeeds")), expectedRevision: v.optional(v.number()) },
  handler: async (ctx, args) => {
    assertRecruiter(ctx.company);
    const setup = await ensureSetup(asSetup(ctx));
    if (args.freshFrom || args.needId) {
      const { need, form } = await activeOf(ctx, setup);
      const revision = workspaceRevision(setup, need, form);
      if ((args.freshFrom && args.freshFrom !== need?._id) || (args.expectedRevision !== undefined && args.expectedRevision !== revision)) {
        throw userError("The selected role changed. Review the current application first.");
      }
      // A draft form is normally attached at publish time. Keep it with the old draft across a switch.
      if (need?.status === "draft" && form && !need.formId) await ctx.db.patch(need._id, { formId: form._id });
      const next = args.needId ? await owned(ctx, args.needId) : null;
      if (next?._id !== setup.needId) {
        await ctx.db.patch(setup._id, { needId: next?._id, formId: next?.formId, sourceNote: undefined, rev: revision + 1, updatedAt: Date.now() });
      }
    }
    return { setupId: setup._id };
  },
});

const roleArgs = {
  kind: v.optional(literals(ROLE_KIND_KEYS)),
  title: v.optional(v.string()),
  openings: v.optional(v.number()),
  location: v.optional(v.string()),
  coverageAreas: v.optional(v.array(v.string())),
  engagement: v.optional(v.union(v.literal("contractor"), v.literal("employee"))),
  requiredAvailability: v.optional(v.string()),
  responsibilities: v.optional(v.string()),
  experience: v.optional(v.string()),
  equipment: v.optional(v.string()),
  requiredSkills: v.optional(v.array(v.string())),
  preferredExperienceYears: v.optional(v.union(v.number(), v.null())),
  availableDays: v.optional(v.union(v.array(v.string()), v.null())),
  source: v.optional(v.union(v.literal("owner"), v.literal("company"), v.literal("imported"))),
  sourceNote: v.optional(v.string()),
  acceptSuggestions: v.optional(v.array(literals(["responsibilities", "requiredSkills", "experience"] as const))),
};

/**
 * Saves the role: an answer from a card, a field edited in the preview, or an accepted suggestion. It is a
 * draft until published. `baseRev` is the revision the screen was showing; a newer edit is never overwritten.
 */
export const saveRoleDraft = managerMutation({
  args: { ...roleArgs, baseRev: v.optional(v.number()), confirmPublished: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    assertRecruiter(ctx.company);
    const setup = await ensureSetup(asSetup(ctx));
    const { baseRev, confirmPublished, ...input } = args;
    // Changing a role that is already open is the Owner's; a Manager prepares drafts.
    if (confirmPublished && ctx.role !== "owner") return { ok: false as const, why: "Only the Owner changes a role that is open for applicants.", conflict: false };
    const result = await saveRole(asSetup(ctx), setup, input, VIA, { baseRev, published: confirmPublished });
    if (!result.ok) return { ok: false as const, why: result.why, conflict: result.conflict === true };
    return { ok: true as const, needId: result.need._id, rev: result.need.rev ?? 0, summary: result.summary, impact: result.impact, created: result.created };
  },
});

/** Pay is the Owner's own decision; this is the same approval as Recruiter's Playbook, with the role it belongs to. */
export const setPay = ownerMutation({
  args: { pay: v.union(v.object({ kind: v.literal("hourly"), hourlyCents: v.number() }), v.object({ kind: v.literal("share"), shareBps: v.number() })), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    assertRecruiter(ctx.company);
    const setup = await ensureSetup(asSetup(ctx));
    const { need } = await activeOf(ctx, setup);
    if (!need) throw userError("Start the role first.");
    if (args.pay.kind === "share" && (!Number.isInteger(args.pay.shareBps) || args.pay.shareBps <= 0 || args.pay.shareBps > 10_000)) throw userError("The share must be between 0 and 100 percent.");
    if (args.pay.kind === "hourly" && (!Number.isSafeInteger(args.pay.hourlyCents) || args.pay.hourlyCents <= 0)) throw userError("Enter the hourly rate.");
    if ((args.pay.kind === "share") !== (need.engagement === "contractor")) throw userError(need.engagement === "contractor" ? "A contractor role is paid a share of the job." : "An employee role is paid by the hour.");
    await ctx.db.patch(need._id, { compensation: { pay: args.pay, note: args.note?.trim().slice(0, 500) || undefined, approvedBy: ctx.member._id, approvedAt: Date.now() }, rev: (need.rev ?? 0) + 1 });
    return null;
  },
});

export const editApplication = managerMutation({
  args: {
    formId: v.optional(v.id("applicationForms")),
    expectedRevision: v.optional(v.number()),
    ops: v.array(
      v.union(
        v.object({ op: v.literal("add_question"), label: v.string(), kind: literals(["text", "long_text", "number", "yes_no", "choice", "multi", "date"] as const), options: v.optional(v.array(v.string())), required: v.optional(v.boolean()), help: v.optional(v.string()) }),
        v.object({ op: v.literal("remove_question"), match: v.string() }),
        v.object({ op: v.literal("set_required"), match: v.string(), required: v.boolean() }),
        v.object({ op: v.literal("rename_question"), match: v.string(), label: v.string() }),
        v.object({ op: v.literal("shorten") }),
        v.object({ op: v.literal("move_question"), match: v.string(), direction: v.union(v.literal("up"), v.literal("down")) }),
      ),
    ),
  },
  handler: async (ctx, args) => {
    assertRecruiter(ctx.company);
    const setup = await ensureSetup(asSetup(ctx));
    if (args.formId && (await activeOf(ctx, setup)).form?._id !== args.formId) {
      return { ok: false as const, conflict: true, why: "The selected application changed. Reopen it before editing." };
    }
    const result = await saveApplication(asSetup(ctx), setup, args.ops, VIA, { expectedRevision: args.expectedRevision });
    if (!result.ok) return { ok: false as const, why: result.why, conflict: result.conflict === true };
    return { ok: true as const, done: result.done, refused: result.refused, conflicts: result.conflicts, revision: result.revision };
  },
});

export const saveMessage = managerMutation({
  args: { key: literals(["invitation", "followUp", "interviewInvite"] as const), subject: v.optional(v.string()), body: v.optional(v.string()), reset: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    assertRecruiter(ctx.company);
    const live = wordingIsLive(args.key, ctx.role);
    if (live) return { ok: false as const, why: live };
    const setup = await ensureSetup(asSetup(ctx));
    const words = args.reset ? null : { subject: args.subject ?? "", body: args.body ?? "" };
    const result = await saveTemplate(asSetup(ctx), setup, args.key, words, VIA);
    return result.ok ? { ok: true as const, impact: result.impact } : { ok: false as const, why: result.why };
  },
});

export const saveTiming = ownerMutation({
  args: { followUpHours: v.optional(v.array(v.number())), maxFollowUps: v.optional(v.number()), sendFromMinute: v.optional(v.number()), sendUntilMinute: v.optional(v.number()), sendDays: v.optional(v.array(v.number())) },
  handler: async (ctx, args) => {
    assertRecruiter(ctx.company);
    const result = await savePreferences(asSetup(ctx), await ensureSetup(asSetup(ctx)), args, VIA);
    return result.ok ? { ok: true as const, summary: result.summary } : { ok: false as const, why: result.why };
  },
});

/** The explicit publish. `expectedRevision` is what the Owner reviewed; if anything moved since, nothing is published. */
export const publish = ownerMutation({
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => {
    assertRecruiter(ctx.company);
    const result = await publishSetup(asSetup(ctx), await ensureSetup(asSetup(ctx)), VIA, { expectedRevision: args.expectedRevision });
    return result.ok ? { ok: true as const, version: result.version, slug: result.slug } : { ok: false as const, why: result.why, conflict: result.conflict === true };
  },
});

export const undo = managerMutation({
  args: { changeId: v.id("recruiterSetupChanges") },
  handler: async (ctx, args) => {
    assertRecruiter(ctx.company);
    return undoChange(asSetup(ctx), await ensureSetup(asSetup(ctx)), args.changeId);
  },
});

/** Pauses or resumes the role. Pausing stops Recruiter from matching or inviting for it; people already applying keep their links. */
export const setRoleStatus = ownerMutation({
  args: { status: v.union(v.literal("paused"), v.literal("open")) },
  handler: async (ctx, args) => {
    assertRecruiter(ctx.company);
    const setup = await ensureSetup(asSetup(ctx));
    const { need } = await activeOf(ctx, setup);
    if (!need) throw userError("There's no role to change.");
    if (need.status === "draft") throw userError("This role isn't published yet.");
    if (need.status === "closed") throw userError("This role is closed. Open a new one instead.");
    await setRoleOpen(asSetup(ctx), need, args.status, "controls");
    return null;
  },
});

export const kinds = companyQuery({ args: {}, handler: async () => ROLE_KIND_KEYS.map((key) => ({ key, label: ROLE_KINDS[key].label })) });
