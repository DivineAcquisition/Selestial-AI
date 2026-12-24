/**
 * Recruiter's role list: several roles set up together, each its own hiring need with its own draft application
 * and its own agreement draft (lib/recruiter/roleDefinition.ts holds the one definition every setup path uses).
 *
 * A company that needs three evening contractors for offices and one daytime employee for homes saves two roles
 * here. Saving the same list again updates those two and makes nothing more; a role already published is never
 * changed from here. Nothing is published, sent to applicants, approved or signed: each role opens from the setup
 * workspace ("Work on this role"), which checks it and publishes its application. Once every role's application is
 * live and its agreement drafted, the Owner is told once (lib/recruiter/roleSets.ts).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { insertForm } from "./applicationForms";
import { checkedNeed, draftNeed } from "./hiringNeeds";
import { agentVerdict } from "./lib/billing/access";
import { areaBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { notifyMembers } from "./lib/notify/route";
import { literals } from "./lib/statuses";
import { quickApplyForm } from "./lib/recruiter/formTemplates";
import { onboardingOf, prepareAgreementFor } from "./lib/recruiter/onboarding";
import { checkRoles, definitionOf, ENGAGEMENTS, needFieldsFor, PAY_BASES, ROLE_SHIFTS, type RoleDefinition } from "./lib/recruiter/roleDefinition";
import { noticeIfReady, noticeState, roleFacts, roleSetOf } from "./lib/recruiter/roleSets";
import { ensureSetup, type SetupCtx } from "./lib/recruiter/setupWork";

const { companyQuery, ownerMutation } = areaBuilders("recruiting");

const roleArg = v.object({
  key: v.string(),
  title: v.string(),
  engagement: literals(ENGAGEMENTS),
  openings: v.number(),
  serviceTypes: v.array(v.string()),
  location: v.string(),
  days: v.array(v.number()),
  shift: literals(ROLE_SHIFTS),
  payBasis: literals(PAY_BASES),
  requirements: v.array(v.string()),
});

function assertRecruiter(company: Doc<"companies">) {
  const verdict = agentVerdict(company, "recruiter");
  if (!verdict.ok) throw userError(verdict.message);
}

/** JSON with every object's keys in order: the database hands objects back with their keys sorted. */
const stable = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));

/** The parts of a role this list writes, for telling whether a save changed anything. */
const comparable = (need: Pick<Doc<"hiringNeeds">, "title" | "responsibilities" | "serviceTypes" | "location" | "requiredAvailability" | "requiredSkills" | "engagement" | "openings" | "questions" | "criteria" | "schedule" | "payBasis">) =>
  stable([need.title, need.responsibilities, need.serviceTypes, need.location, need.requiredAvailability, need.requiredSkills, need.engagement, need.openings, need.questions, need.criteria, need.schedule ?? null, need.payBasis ?? null]);

const LIST_QUESTIONS = new Set(["transport", "supplies", "evenings", "overnight", "same_day"]);
const LIST_CRITERIA = new Set(["transport_ok", "availability", "evenings_ok", "overnight_ok", "experience"]);

/**
 * A draft role updated from the list. The list owns what it asks for (title, kind of worker, openings, kinds of
 * cleaning, place, days and hours, must-haves) and the questions and screening it made; anything added to the role
 * elsewhere (other questions and requirements, coverage areas, reworded responsibilities) is kept.
 */
function mergedNeed(need: Doc<"hiringNeeds">, role: RoleDefinition, companyName: string) {
  const fields = needFieldsFor(role, companyName);
  const before = definitionOf(need);
  const wasGenerated = before.key && before.days && before.shift && before.payBasis ? needFieldsFor(before as RoleDefinition, companyName).responsibilities === need.responsibilities : false;
  return checkedNeed({
    ...need,
    title: fields.title,
    responsibilities: wasGenerated ? fields.responsibilities : need.responsibilities,
    serviceTypes: fields.serviceTypes,
    location: fields.location,
    requiredAvailability: fields.requiredAvailability,
    requiredSkills: fields.requiredSkills,
    engagement: fields.engagement,
    openings: fields.openings,
    questions: [...fields.questions, ...need.questions.filter((q) => !LIST_QUESTIONS.has(q.key))],
    criteria: [...fields.criteria, ...need.criteria.filter((c) => !LIST_CRITERIA.has(c.key))],
  });
}

/** The roles in the list and where each stands. Only the Owner sees how pay is worked out. */
export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    const owner = ctx.role === "owner";
    const set = await roleSetOf(ctx, ctx.companyId);
    if (!set) return { revision: 0, owner, roles: [], notice: null };
    const facts = await roleFacts(ctx, ctx.company, set);
    const roles = [];
    for (const fact of facts) {
      const need = (await ctx.db.get(fact.needId))!;
      roles.push({
        ...fact,
        payBasis: owner ? fact.payBasis : null,
        definition: {
          key: fact.key,
          title: need.title,
          engagement: need.engagement,
          openings: need.openings,
          serviceTypes: need.serviceTypes,
          location: need.location,
          days: need.schedule?.days ?? [],
          shift: need.schedule?.shift ?? null,
          payBasis: owner ? (need.payBasis ?? null) : null,
          requirements: need.requiredSkills,
        },
        editable: need.status === "draft",
      });
    }
    return { revision: set.revision, owner, roles, notice: await noticeState(ctx, set) };
  },
});

/**
 * Saves the list. Each role is checked first, all of them, and nothing is written if any is wrong. A role with a key
 * the list already has is that role: a draft is updated, an opened one is left exactly as it is. Each new role gets
 * its own application draft and its own agreement draft (an Independent Contractor Agreement or an Employee Offer
 * Letter, from the company's approved template when it has one). Pay amounts are never set here.
 */
export const save = ownerMutation({
  args: { revision: v.number(), roles: v.array(roleArg) },
  handler: async (ctx, args) => {
    assertRecruiter(ctx.company);
    const checked = checkRoles(args.roles);
    if (!checked.ok) throw userError(checked.problems.join(" "));
    const existing = await roleSetOf(ctx, ctx.companyId);
    if ((existing?.revision ?? 0) !== args.revision) throw userError("Your roles were changed in another tab or by someone else. Your screen now shows the latest; check it and save again.");

    const now = Date.now();
    const onboarding = await onboardingOf(ctx, ctx.companyId);
    const answers = onboarding?.answers ?? { later: [] };
    const entries = [...(existing?.roles ?? [])];
    const results: { key: string; needId: Id<"hiringNeeds">; outcome: "created" | "updated" | "unchanged" | "kept_published" }[] = [];

    for (const role of checked.roles) {
      const at = entries.findIndex((entry) => entry.key === role.key);
      const entry = at >= 0 ? entries[at] : null;
      const found = entry ? await ctx.db.get(entry.needId) : null;
      let need = found && found.companyId === ctx.companyId ? found : null;
      const fields = needFieldsFor(role, ctx.company.name);
      const extra = { roleKey: role.key, schedule: { days: role.days, shift: role.shift }, payBasis: role.payBasis };
      let outcome: (typeof results)[number]["outcome"];
      if (!need) {
        const needId = await draftNeed(ctx, ctx.companyId, ctx.member, fields, byMember(ctx));
        await ctx.db.patch(needId, extra);
        need = (await ctx.db.get(needId))!;
        outcome = "created";
      } else if (need.status !== "draft") {
        outcome = "kept_published";
      } else {
        const next = { ...mergedNeed(need, role, ctx.company.name), ...extra };
        if (comparable(next) === comparable(need)) outcome = "unchanged";
        else {
          // Approved pay that no longer fits the kind of worker is cleared, as on the role's own screen (convex/hiringNeeds.ts update).
          const pay = need.compensation?.pay;
          const payFits = !pay || (pay.kind === "share") === (next.engagement === "contractor");
          await ctx.db.patch(need._id, { ...next, ...(payFits ? {} : { compensation: undefined }), rev: (need.rev ?? 0) + 1 });
          await recordEvent(ctx, { companyId: ctx.companyId, type: "hiring_need.changed", actor: byMember(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { from: "role_list" } });
          need = (await ctx.db.get(need._id))!;
          outcome = "updated";
        }
      }

      // The role's own application draft, made once. A role that already names a form keeps it.
      let formId = entry?.formId;
      const form = formId ? await ctx.db.get(formId) : null;
      if (!need.formId && (!form || form.companyId !== ctx.companyId || form.archivedAt !== undefined)) {
        const draft = quickApplyForm();
        draft.copy.intro = "A few quick questions. It takes about three minutes, and your answers are saved as you go.";
        formId = await insertForm(ctx, { name: `${role.title} application`.slice(0, 80), template: "quick_apply", draft });
      }

      // The role's own agreement draft. An edited, reviewed or sent document is never touched (prepareAgreementFor).
      const agreement = need.status === "draft" || !entry?.agreementId ? await prepareAgreementFor(ctx, need, entry?.agreementId ?? null, answers) : { agreementId: entry.agreementId };

      const next = { key: role.key, needId: need._id, ...(formId ? { formId } : {}), ...(agreement.agreementId ? { agreementId: agreement.agreementId } : {}) };
      if (at >= 0) entries[at] = next;
      else entries.push(next);
      results.push({ key: role.key, needId: need._id, outcome });
    }

    let setId: Id<"hiringRoleSets">;
    if (existing) {
      setId = existing._id;
      await ctx.db.patch(existing._id, { roles: entries, revision: existing.revision + 1, updatedAt: now });
    } else {
      setId = await ctx.db.insert("hiringRoleSets", { companyId: ctx.companyId, roles: entries, revision: 1, createdBy: ctx.member._id, createdAt: now, updatedAt: now });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recruiter_roles.saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { roles: String(entries.length), created: String(results.filter((r) => r.outcome === "created").length) } });
    await noticeIfReady(ctx, ctx.companyId);
    // Setup work waiting for these roles (activation's role draft) is checked again now.
    await ctx.scheduler.runAfter(0, internal.activation.reevaluate, { companyId: ctx.companyId });
    return { revision: (existing?.revision ?? 0) + 1, setId, roles: results };
  },
});

/**
 * Points the setup workspace at one role of the list, with that role's own application draft, so its application,
 * messages and publishing are worked on there. The workspace's checks decide when it can be published.
 */
export const workOn = ownerMutation({
  args: { needId: v.id("hiringNeeds") },
  handler: async (ctx, args) => {
    assertRecruiter(ctx.company);
    const set = await roleSetOf(ctx, ctx.companyId);
    const entry = set?.roles.find((r) => r.needId === args.needId);
    const need = entry ? await ctx.db.get(entry.needId) : null;
    if (!set || !entry || !need || need.companyId !== ctx.companyId) throw userError("That role isn't in your role list.");
    const setup = await ensureSetup(ctx as unknown as SetupCtx);
    await ctx.db.patch(setup._id, { needId: need._id, formId: need.formId ?? entry.formId, updatedAt: Date.now() });
    return { setupId: setup._id };
  },
});

/**
 * Sends the roles' notice again after its email failed. Only the email is planned again, written from the roles as
 * they are now: no role, application or agreement is made or changed. Refused while an email is still going, once
 * one went, and while it isn't known whether the last one went.
 */
export const retryNotice = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const set = await roleSetOf(ctx, ctx.companyId);
    if (!set) throw userError("There is no role list yet.");
    const state = await noticeState(ctx, set);
    if (state.state === "not_sent_yet") throw userError("The notice goes once every role's application is live. Nothing to send again yet.");
    if (state.state === "sent") throw userError("The email already went. Nothing was sent again.");
    if (state.state === "going") throw userError("The email is still on its way. Nothing was sent again.");
    if (!state.canRetry) throw userError(state.problem ?? "The email can't be sent again yet.");
    const attempt = set.notice!.attempt + 1;
    const key = set.notice!.key;
    const planned = await notifyMembers(ctx, { companyId: ctx.companyId, event: "recruiter_ready", ref: set._id, key: `${key}:retry${attempt}`, also: [set.createdBy] });
    await ctx.db.patch(set._id, { notice: { key, attempt, messageIds: planned.planned.map((p) => p.messageId), at: Date.now() } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recruiter_roles.notice_retried", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { attempt: String(attempt) } });
    return { planned: planned.planned.length, skipped: planned.skipped.map((s) => s.why) };
  },
});
