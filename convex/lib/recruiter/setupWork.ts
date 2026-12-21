/**
 * What the Recruiter setup workspace does to real records. The workspace's own controls (convex/recruiterSetup.ts)
 * and Company Chat's setup tools (lib/chat/recruiterSetupTools.ts) both come through these functions, so a
 * change made either way is the same change: checked the same, versioned the same, recorded the same.
 *
 * Preparing (drafts, wording, timing) is done as asked. Publishing is a separate, explicit function. No
 * function here sends anything, sets pay, or raises what Recruiter may do on its own.
 */
import { emailStatus } from "../email/managed";
import { threadOfRun } from "../../agents/chat/feed";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { insertForm, publishDefinition, writeDraft } from "../../applicationForms";
import { userError } from "../errors";
import { recordEvent, type Actor } from "../events";
import { bookingSettingsOf, slugify } from "../booking/settings";
import { siteOrigin } from "../dispatch/links";
import { noticeIfReady } from "./roleSets";
import type { MemberAccess } from "../builders";
import type { Role } from "../roles";
import { businessSettingsOf } from "../settings/business";
import { WEEKDAYS, type FormDefinition } from "./formDefinition";
import { classicForm } from "./formTemplates";
import { companyForms, formForNeed } from "./forms";
import { assertJobRelated } from "./fairness";
import type { Criterion } from "./schema";
import { routeApplication } from "./invitations";
import { recruiterSettings } from "./settings";
import { applyFormOps, availabilityImpact, checkedFollowUps, checkedWindow, checkedWording, criteriaConflicts, conflictWords, describeRoleChange, roleBlockers, ROLE_KINDS, snapshotOf, toFriendly, type FormOp, type RoleKind, type Wording } from "./setup";
import { customInvitationEmail, designedFollowUpEmail, interviewInvitationEmail, invitationEmail } from "./words";
import { playbookReminderDesign, workflowWording } from "./reminderRule";
import { canonical } from "../services/store";

export type SetupCtx = MutationCtx & { company: Doc<"companies">; member: Doc<"members">; role: Role };
/** Where a change came from: the workspace's controls, Company Chat (or the setup chat), or Recruiter's own agent chat. */
export type Via = { via: "chat" | "controls" | "agent" | "plan"; conversationId?: Id<"conversations">; runId?: Id<"chatRuns">; agentRunId?: Id<"agentRuns">; planId?: Id<"configurationPlans"> };
type Source = "owner" | "company" | "imported";

const actorOf = (ctx: SetupCtx): Actor => ({ kind: "member", memberId: ctx.member._id });
const asMember = (ctx: SetupCtx) => ({ ...ctx, companyId: ctx.company._id, identity: undefined, support: null }) as unknown as MutationCtx & MemberAccess;

export const STALE_SETUP = "This was changed after you asked, so nothing was changed, to keep your newer edits. Ask again and Recruiter will work from what's on your screen now.";

// ── The workspace and what it points at ─────────────────────────────────────────────────────────

/** This member's setup workspace. Opening it twice finds the first. */
export async function ensureSetup(ctx: SetupCtx): Promise<Doc<"recruiterSetups">> {
  const found = await ctx.db
    .query("recruiterSetups")
    .withIndex("by_company_member", (q) => q.eq("companyId", ctx.company._id).eq("createdBy", ctx.member._id))
    .first();
  if (found) return found;
  const now = Date.now();
  const id = await ctx.db.insert("recruiterSetups", { companyId: ctx.company._id, createdBy: ctx.member._id, createdAt: now, updatedAt: now });
  return (await ctx.db.get(id))!;
}

export async function activeOf(ctx: QueryCtx, setup: Doc<"recruiterSetups">) {
  const need = setup.needId ? await ctx.db.get(setup.needId) : null;
  const liveNeed = need && need.companyId === setup.companyId ? need : null;
  const formId = liveNeed?.formId ?? setup.formId;
  const form = formId ? await ctx.db.get(formId) : null;
  return { need: liveNeed, form: form && form.companyId === setup.companyId ? form : null };
}

/** One number that rises whenever the role, the application draft or the setup's own words change, wherever the change came from. */
export function workspaceRevision(setup: Pick<Doc<"recruiterSetups">, "rev">, need: Doc<"hiringNeeds"> | null, form: Doc<"applicationForms"> | null): number {
  return (setup.rev ?? 0) + (need?.rev ?? 0) + (form?.draftRevision ?? 0);
}

/** For a chat answer: whether what the person had on screen when they asked is still what's there. Null: go ahead. */
export async function staleChat(ctx: SetupCtx & { conversationId: Id<"conversations">; runId: Id<"chatRuns"> }, setup: Doc<"recruiterSetups">): Promise<string | null> {
  const run = await ctx.db.get(ctx.runId);
  const message = run ? await ctx.db.get(run.userMessageId) : null;
  const asked = message?.draftRevision;
  if (asked === undefined) return null;
  const { need, form } = await activeOf(ctx, setup);
  const now = workspaceRevision(setup, need, form);
  if (now === asked) return null;
  // This answer's own earlier changes moved it: that is still the person's request.
  const mine = await ctx.db.query("recruiterSetupChanges").withIndex("by_run", (q) => q.eq("runId", ctx.runId)).order("desc").first();
  if (mine && mine.toRev === now) return null;
  return STALE_SETUP;
}

async function bump(ctx: SetupCtx, setup: Doc<"recruiterSetups">, patch: Partial<Doc<"recruiterSetups">> = {}) {
  await ctx.db.patch(setup._id, { ...patch, rev: (setup.rev ?? 0) + 1, updatedAt: Date.now() });
}

async function record(ctx: SetupCtx, setup: Doc<"recruiterSetups">, via: Via, input: { kind: Doc<"recruiterSetupChanges">["kind"]; summary: string[]; impact?: string[]; needId?: Id<"hiringNeeds">; formId?: Id<"applicationForms">; before?: string; fromRev: number }) {
  const fresh = (await ctx.db.get(setup._id))!;
  const { need, form } = await activeOf(ctx, fresh);
  const toRev = workspaceRevision(fresh, need, form);
  if (via.agentRunId && need && (input.kind === "role" || input.kind === "application" || input.kind === "publish")) {
    const run = await ctx.db.get(via.agentRunId);
    const id = run && threadOfRun(run);
    const thread = id && await ctx.db.get(id);
    if (thread && thread.companyId === setup.companyId && thread.memberId === setup.createdBy && thread.agent === "recruiter") {
      await ctx.db.patch(thread._id, { recruiting: { needId: need._id, formId: form?._id } });
    }
  }
  return ctx.db.insert("recruiterSetupChanges", { companyId: ctx.company._id, setupId: setup._id, kind: input.kind, via: via.via, actor: ctx.member._id, needId: input.needId, formId: input.formId, summary: input.summary, impact: input.impact ?? [], before: input.before, fromRev: input.fromRev, toRev, conversationId: via.conversationId, runId: via.runId, ...(via.agentRunId ? { agentRunId: via.agentRunId } : {}), ...(via.planId ? { planId: via.planId } : {}), at: Date.now() });
}

// ── The role ────────────────────────────────────────────────────────────────────────────────────

export type RoleInput = {
  kind?: RoleKind;
  title?: string;
  openings?: number;
  location?: string;
  coverageAreas?: string[];
  engagement?: "contractor" | "employee";
  requiredAvailability?: string;
  responsibilities?: string;
  experience?: string;
  equipment?: string;
  requiredSkills?: string[];
  /** A preferred minimum, in years. Never a fixed requirement: only the Owner makes one in Recruiter's Playbook. Null removes it. */
  preferredExperienceYears?: number | null;
  /** Days the person should be able to work. A preference for screening, not a fixed requirement. Null removes it. */
  availableDays?: string[] | null;
  source?: Source;
  sourceNote?: string;
  acceptSuggestions?: ("responsibilities" | "requiredSkills" | "experience")[];
};

export type RoleResult = { ok: true; need: Doc<"hiringNeeds">; summary: string[]; impact: string[]; created: boolean; changeId: Id<"recruiterSetupChanges"> | null } | { ok: false; why: string; conflict?: boolean };

const short = (value: string, label: string, max: number) => {
  const trimmed = value.trim();
  if (trimmed.length > max) throw userError(`${label} is too long.`);
  assertJobRelated(trimmed, label);
  return trimmed;
};

/**
 * Creates or changes the role this workspace is working on. It stays a draft: nobody is matched to it and
 * nothing is sent for it until it is published. A role that is already open changes only with `published`,
 * which a person's explicit confirmation sets. `baseRev` is the role's revision the person was looking at.
 */
export async function saveRole(ctx: SetupCtx, setup: Doc<"recruiterSetups">, input: RoleInput, via: Via, options: { baseRev?: number; published?: boolean } = {}): Promise<RoleResult> {
  let need = setup.needId ? await ctx.db.get(setup.needId) : null;
  if (need && need.companyId !== ctx.company._id) need = null;
  const source: Source = input.source ?? "owner";
  try {
    if (need && options.baseRev !== undefined && (need.rev ?? 0) !== options.baseRev) return { ok: false, conflict: true, why: "This role was changed after you opened it. Your edits weren't saved, so nothing of the newer version was lost." };
    if (need && need.status !== "draft" && !options.published) return { ok: false, why: `"${need.title}" is ${need.status === "open" ? "open for applicants" : need.status}. Changing it needs your explicit confirmation, with the effect shown first.` };
    const before = need;
    const fromRev = workspaceRevision(setup, need, (await activeOf(ctx, setup)).form);
    const kind = input.kind ? ROLE_KINDS[input.kind] : null;
    const provenance = [...(need?.provenance ?? [])];
    const mark = (field: string, from: Source | "suggested" = source, note?: string) => {
      const at = provenance.findIndex((row) => row.field === field);
      const row = { field, source: from, ...(note ? { note } : {}) };
      if (at >= 0) provenance[at] = row;
      else provenance.push(row);
    };
    const patch: Partial<Doc<"hiringNeeds">> = {};
    const text = (field: "title" | "location" | "requiredAvailability" | "responsibilities", label: string, max: number) => {
      const value = input[field];
      if (value === undefined) return;
      const clean = short(value, label, max);
      if (!clean) throw userError(`${label} can't be empty.`);
      patch[field] = clean;
      mark(field);
    };
    text("title", "The role title", 120);
    text("location", "The location", 200);
    text("requiredAvailability", "The availability", 1000);
    text("responsibilities", "The responsibilities", 4000);
    if (input.experience !== undefined) { patch.experience = short(input.experience, "The experience", 1000) || undefined; mark("experience"); }
    if (input.equipment !== undefined) { patch.equipment = short(input.equipment, "The equipment", 1000) || undefined; mark("equipment"); }
    if (input.openings !== undefined) {
      if (!Number.isInteger(input.openings) || input.openings < 1 || input.openings > 500) throw userError("The number of openings must be a whole number, one or more.");
      patch.openings = input.openings;
      mark("openings");
    }
    if (input.engagement) { patch.engagement = input.engagement; mark("engagement"); }
    if (input.coverageAreas) patch.coverageAreas = [...new Set(input.coverageAreas.map((code) => code.trim().toUpperCase()).filter(Boolean))].slice(0, 50);
    if (input.requiredSkills) { patch.requiredSkills = [...new Set(input.requiredSkills.map((skill) => short(skill, "A skill", 60).toLowerCase()).filter(Boolean))].slice(0, 30); mark("requiredSkills"); }
    if (input.sourceNote && source === "imported") for (const key of Object.keys(patch)) mark(key, "imported", input.sourceNote);

    // Preferences for screening. Never a fixed requirement: a fixed one can end an application, and that is the Owner's alone.
    let criteria: Criterion[] = [...(need?.criteria ?? [])];
    if (input.preferredExperienceYears !== undefined) {
      criteria = criteria.filter((row) => row.key !== "experience");
      if (input.preferredExperienceYears !== null) {
        if (!Number.isFinite(input.preferredExperienceYears) || input.preferredExperienceYears < 0 || input.preferredExperienceYears > 50) throw userError("Years of experience must be between 0 and 50.");
        criteria.push({ key: "experience", label: `${input.preferredExperienceYears > 0 ? `${input.preferredExperienceYears}+ year${input.preferredExperienceYears === 1 ? "" : "s"} of` : "Some"} cleaning experience`, field: "experienceYears", test: { kind: "at_least", value: input.preferredExperienceYears }, fixed: false });
      }
    }
    if (input.availableDays !== undefined) {
      criteria = criteria.filter((row) => row.key !== "days");
      if (input.availableDays !== null) {
        const days = WEEKDAYS.filter((day) => input.availableDays!.map((d) => d.toLowerCase()).includes(day.toLowerCase()));
        if (days.length === 0) throw userError("Name the days of the week the person should be able to work.");
        criteria.push({ key: "days", label: `Can work ${days.length === 7 ? "any day" : days.join(", ")}`, field: "availableDays", test: { kind: "includes_any", values: [...days] }, fixed: false });
      }
    }
    if (JSON.stringify(criteria) !== JSON.stringify(need?.criteria ?? [])) patch.criteria = criteria;

    // Suggestions are offered, never applied. Accepting one is the person's act.
    let suggestions = [...(need?.suggestions ?? [])];
    if (kind && !need) {
      if (kind.suggestion) suggestions.push({ field: "responsibilities", text: kind.suggestion, note: `Recruiter's suggestion for a ${kind.label.toLowerCase()}. Accept it to use it.` });
      if (kind.skills.length) suggestions.push({ field: "requiredSkills", text: kind.skills.join(", "), note: "Recruiter's suggestion" });
      if (!input.title && kind.title) { patch.title = kind.title; mark("title", "owner", `From your choice: ${kind.label}`); }
    }
    for (const field of input.acceptSuggestions ?? []) {
      const found = suggestions.find((row) => row.field === field);
      if (!found) continue;
      if (field === "responsibilities") patch.responsibilities = found.text;
      else if (field === "experience") patch.experience = found.text;
      else patch.requiredSkills = found.text.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
      mark(field, "suggested", "Recruiter's suggestion, accepted");
      suggestions = suggestions.filter((row) => row.field !== field);
    }
    // Words the person wrote supersede a suggestion for the same part.
    suggestions = suggestions.filter((row) => !((row.field === "responsibilities" && patch.responsibilities !== undefined) || (row.field === "experience" && patch.experience !== undefined) || (row.field === "requiredSkills" && patch.requiredSkills !== undefined)));

    if (!need && Object.keys(patch).length === 0 && !kind) return { ok: false, why: "There's nothing to save yet. Tell Recruiter which role you're hiring for." };
    const now = Date.now();
    let created = false;
    if (!need) {
      const id = await ctx.db.insert("hiringNeeds", {
        companyId: ctx.company._id,
        title: "", titleAliases: [], responsibilities: "", serviceTypes: [], location: "", coverageAreas: [], requiredAvailability: "", requiredSkills: [], engagement: "contractor", openings: 1, questions: [], criteria: [],
        ...patch,
        status: "draft", rev: 1, provenance, suggestions: suggestions.length ? suggestions : undefined, createdBy: ctx.member._id, createdAt: now,
      });
      need = (await ctx.db.get(id))!;
      created = true;
      await recordEvent(ctx, { companyId: ctx.company._id, type: "hiring_need.drafted", actor: actorOf(ctx), subject: { table: "hiringNeeds", id }, data: { via: via.via, from: "setup" } });
      await ctx.db.patch(setup._id, { needId: id, sourceNote: input.sourceNote ?? setup.sourceNote });
    } else {
      await ctx.db.patch(need._id, { ...patch, rev: (need.rev ?? 0) + 1, provenance, suggestions: suggestions.length ? suggestions : undefined });
      need = (await ctx.db.get(need._id))!;
      await recordEvent(ctx, { companyId: ctx.company._id, type: "hiring_need.changed", actor: actorOf(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { via: via.via, from: "setup" } });
    }
    const fresh = (await ctx.db.get(setup._id))!;
    await bump(ctx, fresh);

    const summary = created ? describeRoleChange(null, need) : describeRoleChange(before, need);
    const settings = recruiterSettings(ctx.company);
    const impact = availabilityImpact(need.requiredAvailability, wordingOf(ctx.company, need), settings.sendDays);
    const form = (await activeOf(ctx, (await ctx.db.get(setup._id))!)).form;
    if (form) impact.push(...conflictWords(criteriaConflicts(form.draft, need)));
    if (summary.length === 0) return { ok: true, need, summary: ["Nothing changed"], impact, created, changeId: null };
    const changeId = await record(ctx, (await ctx.db.get(setup._id))!, via, { kind: "role", summary, impact, needId: need._id, before: before ? snapshotOf(before) : undefined, fromRev });
    return { ok: true, need, summary, impact, created, changeId };
  } catch (error) {
    return { ok: false, why: (error as { data?: { message?: string } }).data?.message ?? (error instanceof Error ? error.message : "The role could not be saved.") };
  }
}

/** Puts a role back to what it was before one change, only when nothing has changed it since. Honest about what it can't undo. */
export async function undoChange(ctx: SetupCtx, setup: Doc<"recruiterSetups">, changeId: Id<"recruiterSetupChanges">): Promise<{ ok: boolean; why: string }> {
  const change = await ctx.db.get(changeId);
  if (!change || change.companyId !== ctx.company._id || change.setupId !== setup._id) return { ok: false, why: "That change isn't here." };
  if (change.undoneAt) return { ok: false, why: "That change was already undone." };
  if (change.kind !== "role" || !change.before || !change.needId) return { ok: false, why: change.kind === "publish" ? "Publishing can't be undone here. You can pause the role or stop sharing the link." : "Only a role's draft changes can be undone from here." };
  const need = await ctx.db.get(change.needId);
  if (!need || need.companyId !== ctx.company._id) return { ok: false, why: "The role is gone." };
  if (need.status !== "draft") return { ok: false, why: "The role has been published since, so this can't be undone from here. Change it and confirm the effect instead." };
  const { form } = await activeOf(ctx, setup);
  if (workspaceRevision(setup, need, form) !== change.toRev) return { ok: false, why: "The role was edited again after this change, so undoing it would erase newer work. Nothing was changed." };
  const before = JSON.parse(change.before) as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(before)) patch[key] = value === null ? undefined : value;
  await ctx.db.patch(need._id, { ...patch, rev: (need.rev ?? 0) + 1 });
  await ctx.db.patch(change._id, { undoneAt: Date.now() });
  await bump(ctx, (await ctx.db.get(setup._id))!);
  await recordEvent(ctx, { companyId: ctx.company._id, type: "hiring_need.changed", actor: actorOf(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { via: "undo", from: "setup" } });
  return { ok: true, why: "The role is back to how it was. Nothing was sent or published by the change, so there was nothing to recall." };
}

// ── The application ─────────────────────────────────────────────────────────────────────────────

export type AppResult = { ok: true; formId: Id<"applicationForms">; revision: number; done: string[]; refused: string[]; conflicts: string[]; created: boolean; changeId: Id<"recruiterSetupChanges"> | null } | { ok: false; why: string; conflict?: boolean };

/** The role's application draft: made the first time, then changed by the owner's requests. Published versions and applicants are never touched. */
export async function saveApplication(ctx: SetupCtx, setup: Doc<"recruiterSetups">, ops: FormOp[], via: Via, options: { expectedRevision?: number } = {}): Promise<AppResult> {
  const { need, form: current } = await activeOf(ctx, setup);
  if (!need) return { ok: false, why: "Start the hiring role first. The application is built from it." };
  const fromRev = workspaceRevision(setup, need, current);
  try {
    let form = current;
    let created = false;
    if (!form) {
      const base = classicForm();
      base.copy.intro = "It takes about five minutes. Your answers are saved as you go, so you can come back to finish.";
      const formId = await insertForm(asMember(ctx), { name: `${need.title || "New role"} application`.slice(0, 80), template: "classic", draft: base });
      await ctx.db.patch(setup._id, { formId });
      form = (await ctx.db.get(formId))!;
      created = true;
    }
    if (options.expectedRevision !== undefined && form.draftRevision !== options.expectedRevision) return { ok: false, conflict: true, why: "Someone saved this application after you opened it. Nothing was overwritten." };
    const { definition, done, refused } = applyFormOps(form.draft, ops);
    if (done.length === 0 && !created) return { ok: true, formId: form._id, revision: form.draftRevision, done: [], refused, conflicts: [], created, changeId: null };
    const saved = done.length ? await writeDraft(asMember(ctx), form, definition, form.draftRevision) : { ok: true as const, revision: form.draftRevision, unchanged: true };
    if (!saved.ok) return { ok: false, conflict: true, why: "Someone saved this application at the same moment. Nothing was overwritten." };
    await bump(ctx, (await ctx.db.get(setup._id))!);
    const conflicts = conflictWords(criteriaConflicts(definition, need));
    const summary = created ? ["Started the application", ...done] : done;
    const changeId = await record(ctx, (await ctx.db.get(setup._id))!, via, { kind: "application", summary, impact: conflicts, needId: need._id, formId: form._id, fromRev });
    return { ok: true, formId: form._id, revision: saved.revision, done, refused, conflicts, created, changeId };
  } catch (error) {
    return { ok: false, why: (error as { data?: { message?: string } }).data?.message ?? (error instanceof Error ? error.message : "The application could not be saved.") };
  }
}

// ── Messages and timing ─────────────────────────────────────────────────────────────────────────

type Words = Wording;
export type TemplateKey = "followUp" | "interviewInvite" | "invitation";

/** The wording a company's prepared messages use now, for checking what a change touches. */
export function wordingOf(company: Doc<"companies">, need: Doc<"hiringNeeds"> | null, form?: Doc<"applicationForms"> | null): { label: string; text: string }[] {
  const t = company.recruiter?.templates;
  const out: { label: string; text: string }[] = [];
  if (t?.followUp) out.push({ label: "The reminder", text: `${t.followUp.subject} ${t.followUp.body}` });
  if (t?.interviewInvite) out.push({ label: "The interview invitation", text: `${t.interviewInvite.subject} ${t.interviewInvite.body}` });
  const inv = form?.draft.invitation;
  if (inv?.body) out.push({ label: "The application invitation", text: `${inv.subject} ${inv.body}` });
  void need;
  return out;
}

/** Saves the owner's words for a message. Invitation words belong to the application form's draft; reminder and interview words are Recruiter's settings. */
export async function saveTemplate(ctx: SetupCtx, setup: Doc<"recruiterSetups">, key: TemplateKey, words: Wording | null, via: Via): Promise<{ ok: true; changeId: Id<"recruiterSetupChanges"> | null; impact: string[] } | { ok: false; why: string }> {
  const { need, form } = await activeOf(ctx, setup);
  const fromRev = workspaceRevision(setup, need, form);
  // While a published workflow words the reminder, that is the one place to change it, where it is tested first.
  const wording = key === "followUp" ? workflowWording(ctx.company) : null;
  if (wording) return { ok: false, why: `The reminder's wording is part of your published workflow (revision ${wording.revision}). Change it in Workflows › Remind applicants to finish, where it is tested before it goes.` };
  try {
    const label = key === "followUp" ? "reminder" : key === "interviewInvite" ? "interview invitation" : "application invitation";
    const checked = words ? checkedWording(words, label) : null;
    if (key === "invitation") {
      if (!form) return { ok: false, why: "Prepare the application first. The invitation is part of it." };
      const definition = structuredClone(form.draft) as FormDefinition;
      definition.invitation = checked ?? { subject: "", body: "" };
      const saved = await writeDraft(asMember(ctx), form, definition, form.draftRevision);
      if (!saved.ok) return { ok: false, why: "The application was saved by someone else at the same moment. Nothing was overwritten." };
    } else {
      const own = ctx.company.recruiter ?? {};
      const templates = { ...(own.templates ?? {}) };
      if (checked) templates[key] = checked;
      else delete templates[key];
      await ctx.db.patch(ctx.company._id, { recruiter: { ...own, templates } });
      await recordEvent(ctx, { companyId: ctx.company._id, type: "company.recruiter_settings_changed", actor: actorOf(ctx), subject: { table: "companies", id: ctx.company._id }, data: { templates: key, via: via.via } });
    }
    await bump(ctx, (await ctx.db.get(setup._id))!);
    const impact = need ? availabilityImpact(need.requiredAvailability, [], recruiterSettings(ctx.company).sendDays) : [];
    const changeId = await record(ctx, (await ctx.db.get(setup._id))!, via, { kind: "messages", summary: [checked ? `Updated the ${label}` : `The ${label} goes back to Recruiter's standard wording`], impact, needId: need?._id, formId: form?._id, fromRev });
    return { ok: true, changeId, impact };
  } catch (error) {
    return { ok: false, why: (error as { data?: { message?: string } }).data?.message ?? (error instanceof Error ? error.message : "The message could not be saved.") };
  }
}

/** Reminder timing. Hours after the invitation for each reminder, and how many Recruiter may send. Sending permission is separate and unchanged. */
export async function savePreferences(ctx: SetupCtx, setup: Doc<"recruiterSetups">, input: { followUpHours?: number[]; maxFollowUps?: number; sendFromMinute?: number; sendUntilMinute?: number; sendDays?: number[] }, via: Via): Promise<{ ok: true; summary: string[]; changeId: Id<"recruiterSetupChanges"> } | { ok: false; why: string }> {
  const { need, form } = await activeOf(ctx, setup);
  const fromRev = workspaceRevision(setup, need, form);
  try {
    const current = recruiterSettings(ctx.company);
    const hours = input.followUpHours ?? current.followUpHours;
    const max = input.maxFollowUps ?? (input.followUpHours ? Math.min(current.maxFollowUps, hours.length) : current.maxFollowUps);
    const checked = checkedFollowUps(hours, max);
    const window = input.sendFromMinute !== undefined || input.sendUntilMinute !== undefined || input.sendDays !== undefined ? checkedWindow(input, current) : null;
    await ctx.db.patch(ctx.company._id, { recruiter: { ...(ctx.company.recruiter ?? {}), ...checked, ...(window ?? {}) } });
    await recordEvent(ctx, { companyId: ctx.company._id, type: "company.recruiter_settings_changed", actor: actorOf(ctx), subject: { table: "companies", id: ctx.company._id }, data: { followUps: checked.maxFollowUps, via: via.via } });
    await bump(ctx, (await ctx.db.get(setup._id))!);
    const summary = [checked.maxFollowUps === 0 ? "Recruiter won't send reminders" : `Up to ${checked.maxFollowUps} reminder${checked.maxFollowUps === 1 ? "" : "s"}, ${checked.followUpHours.slice(0, checked.maxFollowUps).map((h) => `${h} h`).join(", ")} after the invitation`];
    if (window) summary.push(`Sends ${Math.floor(window.sendFromMinute / 60)}:00 to ${Math.floor(window.sendUntilMinute / 60)}:00 on ${window.sendDays.length} day${window.sendDays.length === 1 ? "" : "s"} a week`);
    const changeId = await record(ctx, (await ctx.db.get(setup._id))!, via, { kind: "preferences", summary, needId: need?._id, formId: form?._id, fromRev });
    return { ok: true, summary, changeId };
  } catch (error) {
    return { ok: false, why: (error as { data?: { message?: string } }).data?.message ?? (error instanceof Error ? error.message : "That couldn't be saved.") };
  }
}

// ── Readiness ───────────────────────────────────────────────────────────────────────────────────

export type Status = "not_started" | "draft" | "needs_info" | "ready" | "published" | "paused" | "optional";
export type Item = { key: "role" | "application" | "messages" | "email" | "inbox" | "permissions"; label: string; status: Status; words: string; blockers: string[]; href: string | null };

const SEND_ACTIONS = ["recruiter.send_invitation", "recruiter.follow_up", "recruiter.run_interview"] as const;

export async function publicLink(ctx: QueryCtx, company: Doc<"companies">, need: Doc<"hiringNeeds"> | null): Promise<{ url: string | null; why: string | null }> {
  const settings = await bookingSettingsOf(ctx, company);
  if (!settings.handle) return { url: null, why: "Your application address isn't set yet. Choose it in Recruiter setup, or in Booking rules." };
  if (!need) return { url: null, why: "No role yet." };
  if (!need.publicApply || need.status !== "open") return { url: null, why: "The link works once you publish." };
  return { url: `${siteOrigin()}/apply/${settings.handle}/${need.slug ?? slugify(need.title)}`, why: null };
}

/** Each asset and its real status. Gmail and texting never block sharing a published application. */
export async function readiness(ctx: QueryCtx, company: Doc<"companies">, setup: Doc<"recruiterSetups">): Promise<{ items: Item[]; canPublish: boolean; blockers: string[]; open: string[] }> {
  const { need, form } = await activeOf(ctx, setup);
  const items: Item[] = [];
  const open: string[] = [];
  const blockers: string[] = [];
  // Role
  if (!need) items.push({ key: "role", label: "Hiring role", status: "not_started", words: "Not started", blockers: [], href: null });
  else {
    const missing = roleBlockers(need);
    const status: Status = need.status === "open" ? "published" : need.status === "paused" || need.status === "closed" ? "paused" : missing.length ? "needs_info" : "ready";
    items.push({ key: "role", label: "Hiring role", status, words: status === "published" ? "Open for applicants" : status === "paused" ? (need.status === "closed" ? "Closed" : "Paused") : missing.length ? "Needs information" : "Ready to review", blockers: missing, href: "/app/agents/recruiter/hiring-setup" });
    if (need.status === "draft") blockers.push(...missing);
    if (!need.compensation) open.push("Pay isn't set. Applicants can still apply, but no offer can go out until you approve pay.");
  }
  // Application
  if (!form) items.push({ key: "application", label: "Application", status: "not_started", words: "Not started", blockers: [], href: null });
  else {
    const conflicts = need ? conflictWords(criteriaConflicts(form.draft, need)) : [];
    const published = form.publishedVersion !== undefined;
    const status: Status = conflicts.length ? "needs_info" : published && !form.draftDiffers ? "published" : published ? "draft" : "ready";
    items.push({ key: "application", label: "Application", status, words: conflicts.length ? "A requirement can't be checked" : published ? (form.draftDiffers ? "Published, with unpublished changes" : "Published") : "Ready to review", blockers: conflicts, href: `/app/agents/recruiter/forms/${form._id}` });
    blockers.push(...conflicts);
  }
  // Messages
  const t = company.recruiter?.templates;
  const own = [t?.followUp, t?.interviewInvite, form?.draft.invitation.body ? form.draft.invitation : undefined].filter(Boolean).length;
  items.push({ key: "messages", label: "Recruiting messages", status: need ? "ready" : "not_started", words: need ? (own ? `${own} in your words, the rest standard` : "Using Recruiter's standard wording") : "Not started", blockers: [], href: null });
  // Inbox
  const inboxes = await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", company._id)).take(20);
  const live = inboxes.find((row) => row.status === "connected");
  // Hiring email: the company's own address on Selestial, so Recruiter can write to applicants without Gmail.
  const mail = await emailStatus(ctx, company);
  const gmailSends = inboxes.some((row) => row.provider === "gmail" && row.canSend && row.status === "connected");
  if (mail.state !== "off" || !gmailSends) {
    items.push({
      key: "email",
      label: "Hiring email",
      status: mail.state === "ready" ? "published" : gmailSends ? "optional" : "needs_info",
      words: mail.state === "ready" ? `Ready: ${mail.hiring!.fromName} <${mail.hiring!.address}>` : gmailSends ? `Recruiter emails from Gmail (${live?.address ?? "connected"})` : (mail.why ?? "Not set up"),
      blockers: [],
      href: "/app/settings/messaging#email",
    });
    if (mail.state !== "ready" && !gmailSends) open.push(`Hiring email isn't ready: ${mail.why ?? "not set up"} Recruiter can't email applicants until it is; the application link still works.`);
  }
  const broken = inboxes.find((row) => row.status !== "connected" && row.status !== "disconnected");
  items.push({ key: "inbox", label: "Inbox connection", status: live ? "published" : "optional", words: live ? `Connected: ${live.address}` : broken ? "Needs attention. Reconnect Gmail" : "Not connected. Optional: the application link works without it", blockers: [], href: "/app/agents/recruiter/hiring-setup#inbox" });
  if (!live) open.push("Gmail isn't connected. Recruiter can't read applications that arrive by email, but you can still share the application link.");
  // Permissions
  const levels: string[] = [];
  for (const action of SEND_ACTIONS) {
    const row = await ctx.db.query("permissions").withIndex("by_company_action", (q) => q.eq("companyId", company._id).eq("action", action)).unique();
    levels.push(row?.level ?? "propose");
  }
  const allReview = levels.every((level) => level === "propose" || level === "off");
  items.push({ key: "permissions", label: "Automation permissions", status: allReview ? "ready" : "published", words: allReview ? "Recruiter asks you first for every message" : "Some messages go out on their own, as you chose", blockers: [], href: null });
  const canPublish = Boolean(need) && Boolean(form) && blockers.length === 0 && need!.status === "draft";
  return { items, canPublish, blockers, open };
}

// ── Publishing ──────────────────────────────────────────────────────────────────────────────────

/**
 * The deliberate step: publishes the application draft as a new version, points the role at it, lets the
 * public page take applications for the role, and opens the role. Applicants already in progress keep
 * the version they began on. Only the Owner. Nothing is emailed by this.
 */
export async function publishSetup(ctx: SetupCtx, setup: Doc<"recruiterSetups">, via: Via, options: { expectedRevision?: number } = {}): Promise<{ ok: true; version: number; slug: string; changeId: Id<"recruiterSetupChanges"> } | { ok: false; why: string; conflict?: boolean }> {
  if (ctx.role !== "owner") return { ok: false, why: "Only the Owner publishes." };
  const { need, form } = await activeOf(ctx, setup);
  if (!need || !form) return { ok: false, why: "Prepare the role and the application first." };
  const fromRev = workspaceRevision(setup, need, form);
  if (options.expectedRevision !== undefined && options.expectedRevision !== fromRev) return { ok: false, conflict: true, why: "Something changed after you reviewed it. Review the latest, then publish." };
  const ready = await readiness(ctx, ctx.company, setup);
  if (ready.blockers.length) return { ok: false, why: `Not ready to publish: ${ready.blockers.join(" ")}` };
  try {
    const published = form.publishedVersion !== undefined && !form.draftDiffers ? { version: form.publishedVersion } : await publishDefinition(asMember(ctx), form, form.draft, "Published from Recruiter setup.");
    await ctx.db.patch(need._id, { formId: form._id });
    const settings = await bookingSettingsOf(ctx, ctx.company);
    const base = slugify(need.slug ?? need.title).slice(0, 36) || "role";
    const taken = await ctx.db.query("hiringNeeds").withIndex("by_company_slug", (q) => q.eq("companyId", ctx.company._id).eq("slug", base)).first();
    const slug = !taken || taken._id === need._id ? base : `${base.slice(0, 30)}-${String(need._id).slice(-4)}`;
    void settings;
    await ctx.db.patch(need._id, { publicApply: true, slug, status: "open", rev: (need.rev ?? 0) + 1 });
    await recordEvent(ctx, { companyId: ctx.company._id, type: "hiring_need.opened", actor: actorOf(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { via: via.via, from: "setup" } });
    await recordEvent(ctx, { companyId: ctx.company._id, type: "hiring_need.public_apply_on", actor: actorOf(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { slug } });
    await bump(ctx, (await ctx.db.get(setup._id))!);
    // A role of the role list: the Owner is told once every role in it is live (lib/recruiter/roleSets.ts).
    if (need.roleKey) await noticeIfReady(ctx, ctx.company._id);
    const changeId = await record(ctx, (await ctx.db.get(setup._id))!, via, { kind: "publish", summary: [`Published the application (version ${published.version})`, `Opened "${need.title}" for applicants`], needId: need._id, formId: form._id, fromRev });
    return { ok: true, version: published.version, slug, changeId };
  } catch (error) {
    return { ok: false, why: (error as { data?: { message?: string } }).data?.message ?? (error instanceof Error ? error.message : "It could not be published.") };
  }
}

// ── Previews of what Recruiter would send ───────────────────────────────────────────────────────

export type MessagePreview = { key: TemplateKey; title: string; subject: string; body: string; /** The wording as the owner edits it: variables by name, no footer. */ template: { subject: string; body: string }; own: boolean; sender: string; replyTo: string; trigger: string; timing: string; stops: string; permissionAction: string; /** A published workflow words this message: where to change it instead. */ workflow?: string | null };

const SAMPLE = { name: "Jordan Sample" };

/** What each message says now, with a labeled sample recipient. Variables are shown by name, never as template syntax. Nothing here is sent. */
export async function messagePreviews(ctx: QueryCtx, company: Doc<"companies">, need: Doc<"hiringNeeds"> | null, form: Doc<"applicationForms"> | null): Promise<MessagePreview[]> {
  const settings = recruiterSettings(company);
  const resolved = need ? await formForNeed(ctx, need) : null;
  const role = need?.title || "this role";
  const parts = { company: company.name, fromName: settings.fromName, name: SAMPLE.name, role, templates: company.recruiter?.templates };
  const own = form?.draft.invitation.body ? form.draft.invitation : resolved?.definition.invitation.body ? resolved.definition.invitation : null;
  const invite = own ? customInvitationEmail(parts, own) : invitationEmail({ ...parts, source: "direct" });
  // The reminder as it goes now: a published workflow's wording, or the Playbook's (AI's part shown as left out).
  const wording = workflowWording(company);
  const follow = designedFollowUpEmail(parts, wording?.design ?? playbookReminderDesign(company));
  const interview = interviewInvitationEmail(parts);
  const link = (text: string) => text.replace(/\{link\}/g, "[Application link]");
  const reply = settings.replyTo ?? "your hiring inbox once Gmail is connected";
  const sender = `${settings.fromName} (${company.name})`;
  const gaps = settings.followUpHours.slice(0, settings.maxFollowUps);
  const mine = company.recruiter?.templates;
  const bare = (words: Words, own: Words | undefined | null): Words => {
    if (own) return { subject: toFriendly(own.subject), body: toFriendly(own.body) };
    const cut = words.body.lastIndexOf(`\n\n${settings.fromName}\n\nThis message was sent by`);
    const swap = (text: string) => toFriendly(text.replace(/\{link\}/g, "{link}").split("Jordan").join("{first_name}").split(role).join("{role}").split(company.name).join("{company}"));
    return { subject: swap(words.subject), body: swap(cut >= 0 ? words.body.slice(0, cut) : words.body) };
  };
  const rows: Omit<MessagePreview, "template">[] = [
    { key: "invitation", title: "Application invitation", subject: link(invite.subject), body: link(invite.body), own: Boolean(own), sender, replyTo: reply, trigger: "An applicant is found who hasn't filled in the application", timing: `Within sending hours (${hoursClock(settings.sendFromMinute)}–${hoursClock(settings.sendUntilMinute)}, ${days(settings.sendDays)})`, stops: "The applicant finishes the application, replies to stop, or the link expires", permissionAction: "recruiter.send_invitation" },
    { key: "followUp", title: "Unfinished-application reminder", subject: link(follow.subject), body: link(follow.body), own: Boolean(company.recruiter?.templates?.followUp), sender, replyTo: reply, trigger: "The invitation was sent and the application isn't finished", timing: gaps.length ? `${gaps.length === 1 ? "One reminder" : `Up to ${gaps.length} reminders`}, ${gaps.map(hoursPhrase).join(" and ")} after the invitation` : "No reminders", stops: "The applicant finishes, replies to stop, or the reminders run out", permissionAction: "recruiter.follow_up" },
    { key: "interviewInvite", title: "Interview invitation", subject: link(interview.subject), body: link(interview.body), own: Boolean(company.recruiter?.templates?.interviewInvite), sender, replyTo: reply, trigger: "You move an applicant to an interview", timing: "When you approve it, within sending hours", stops: "The applicant books a time or replies to stop", permissionAction: "recruiter.run_interview" },
  ];
  const originals: Record<TemplateKey, Words> = { invitation: invite, followUp: follow, interviewInvite: interview };
  const owns: Record<TemplateKey, Words | undefined | null> = { invitation: own, followUp: mine?.followUp, interviewInvite: mine?.interviewInvite };
  const workflow = wording ? `Part of your published workflow (revision ${wording.revision}). Change it in Workflows › Remind applicants to finish.` : null;
  return rows.map((row) => ({ ...row, subject: friendly(row.subject), body: friendly(row.body), template: bare(originals[row.key], owns[row.key]), ...(row.key === "followUp" ? { workflow } : {}) }));
}

const friendly = (text: string) => toFriendly(text);
const hoursClock = (minute: number) => `${Math.floor(minute / 60) % 12 || 12}:${String(minute % 60).padStart(2, "0")} ${minute >= 720 ? "pm" : "am"}`;
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const days = (list: number[]) => (list.length === 7 ? "every day" : list.map((d) => DAY_NAMES[d]).join(", "));
const hoursPhrase = (hours: number) => (hours % 24 === 0 ? `${hours / 24} day${hours === 24 ? "" : "s"}` : `${hours} hours`);

export { canonical, applyFormOps, companyForms, businessSettingsOf };

/** Pauses or resumes a published role. Resuming lets Recruiter pick the waiting applications back up, as everywhere else. */
export async function setRoleOpen(ctx: SetupCtx, need: Doc<"hiringNeeds">, to: "paused" | "open", via: string): Promise<void> {
  if (need.status === to) return;
  await ctx.db.patch(need._id, { status: to, rev: (need.rev ?? 0) + 1 });
  await recordEvent(ctx, { companyId: ctx.company._id, type: `hiring_need.${to === "open" ? "opened" : "paused"}`, actor: actorOf(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { via, from: need.status } });
  if (to === "open") {
    const waiting = await ctx.db.query("applications").withIndex("by_company_need", (q) => q.eq("companyId", ctx.company._id).eq("needId", need._id)).take(500);
    for (const application of waiting) await routeApplication(ctx, application._id);
  }
}
