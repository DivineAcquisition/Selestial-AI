/**
 * Making, changing, testing, publishing and stopping a company's own workflows (docs/workflows/16-workspace-build.md).
 * The screen (convex/workflowStudio.ts) and AI in chat (lib/actions/customWorkflows.ts) call the same functions, so AI
 * meets every check a person does: the draft it changes must be the version it read, a locked step stays locked, a
 * test must pass on exactly what is published, and what publishing takes over is said first.
 *
 * Who may call each one is the caller's to check (lib/workflows/powers.ts). Publishing only decides where new records
 * go; every step still runs under its agent's own permission at the moment it runs.
 */
import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { memberMayUse, type Area } from "../../areas";
import { authorityFor } from "../../authority";
import type { MemberAccess } from "../../builders";
import { notFound, userError } from "../../errors";
import { byMember, recordEvent } from "../../events";
import { emailProvider } from "../../messaging/email";
import { textingProvider } from "../../quo/route";
import { businessSettingsOf } from "../../settings/business";
import { aiWriting, type WritingAgent } from "../messageWriter";
import { mayWorkflow } from "../powers";
import { mayRunCustom } from "./access";
import { actionOf, AGENT_LABELS, RECORD_TYPES, triggerOf } from "./catalog";
import { checkDefinition, claimsOf, publishable, reachable, type Problem } from "./check";
import { agentsOf, changesBetween, groupWords, publicationOf, sameWork, type Change, type Publication } from "./describe";
import { applyEdits, EMPTY, lockedPart, startFrom, type Edit } from "./edit";
import { aiPart } from "./effects";
import { revisionOf } from "./runs";
import type { WorkflowState } from "./schema";
import { testWorkflow, type TestResult } from "./simulate";
import { definitionKey, LIMITS, NO_LAYOUT, stepById, type Definition, type Layout } from "./types";
import { customerFacingName } from "../../booking/settings";

type Reader = QueryCtx & MemberAccess;
type Writer = MutationCtx & MemberAccess;
type Workflow = Doc<"customWorkflows">;
export type Via = "person" | "ai";

const MOST = 100;
/** Built-in workflows and Playbook work a claim takes over, as the company's own row says they are published. */
const BUILT_IN: Record<string, { name: string; live: (company: Doc<"companies">) => boolean }> = {
  "application.reminders": { name: "Remind applicants to finish", live: (company) => company.applicationReminderRule !== undefined },
  "quote.follow_up": { name: "Follow up a sent quote", live: (company) => company.quoteRule !== undefined },
  "cover.search": { name: "Cover a cleaner callout", live: (company) => company.coverRule !== undefined },
};

// ── Who may open it ────────────────────────────────────────────────────────────────────────────────

/** Recruiter's records belong to Recruiting; everything else here is Operations. */
const areaOf = (agent: string): Area => (agent === "recruiter" ? "recruiting" : "operations");
export const mayOpen = (ctx: Pick<MemberAccess, "member" | "role">, def: Definition): boolean => agentsOf(def).every((agent) => memberMayUse(ctx.member, ctx.role, areaOf(agent)));

export async function workflowFor(ctx: Reader | Writer, id: string): Promise<Workflow> {
  const known = ctx.db.normalizeId("customWorkflows", id);
  const row = known ? await ctx.db.get(known) : null;
  if (!row || row.companyId !== ctx.companyId || row.state === "deleted") return notFound();
  if (!mayOpen(ctx, row.draft)) throw userError("This workflow works on records outside the areas you work in. Ask the Owner if you need it.", "not_allowed");
  return row;
}

// ── Drafts ─────────────────────────────────────────────────────────────────────────────────────────

export async function listFor(ctx: Reader | Writer): Promise<Workflow[]> {
  const rows = await ctx.db
    .query("customWorkflows")
    .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId))
    .order("desc")
    .take(MOST * 2);
  return rows.filter((row) => row.state !== "deleted" && mayOpen(ctx, row.draft));
}

/** A name nothing else in the company uses, so two workflows are never taken for each other. */
async function freeName(ctx: Writer, wanted: string, except?: Id<"customWorkflows">): Promise<string> {
  const base = wanted.trim().slice(0, LIMITS.name) || "New workflow";
  const taken = new Set((await ctx.db.query("customWorkflows").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).take(MOST * 2)).filter((row) => row.state !== "deleted" && row._id !== except).map((row) => row.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i += 1) {
    const next = `${base.slice(0, LIMITS.name - 5)} (${i})`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

/** Always a new row: making a workflow never touches another one. */
export async function createDraft(ctx: Writer, input: { name?: string; definition?: Definition; triggerKey?: string; layout?: Layout; origin: Workflow["origin"]; templateKey?: string; via?: Via }): Promise<Workflow> {
  const now = Date.now();
  const mine = await ctx.db.query("customWorkflows").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).take(MOST * 4);
  if (mine.filter((row) => row.state !== "deleted").length >= MOST) throw userError(`You can keep up to ${MOST} workflows. Delete one you don't use first.`);
  if (input.triggerKey && !triggerOf(input.triggerKey)) throw userError("That isn't something that can start a workflow.");
  const start: Definition = input.triggerKey ? startFrom(input.triggerKey) : EMPTY;
  const wanted = input.definition ?? start;
  // A whole definition goes through the same door as every other change.
  const made = applyEdits({ name: "Workflow", definition: EMPTY }, [{ op: "replace", definition: wanted }]);
  if (!made.ok) throw userError(made.problem);
  const definition = made.draft.definition;
  if (!mayOpen(ctx, definition)) throw userError("This workflow works on records outside the areas you work in. Ask the Owner if you need it.", "not_allowed");
  const name = await freeName(ctx, input.name ?? "New workflow");
  const id = await ctx.db.insert("customWorkflows", {
    companyId: ctx.companyId,
    name,
    state: "draft",
    draft: definition,
    draftVersion: 1,
    draftKey: definitionKey(definition),
    layout: input.layout ?? NO_LAYOUT,
    layoutVersion: 1,
    origin: input.origin,
    ...(input.templateKey ? { templateKey: input.templateKey } : {}),
    createdBy: ctx.member._id,
    createdAt: now,
    updatedBy: ctx.member._id,
    updatedAt: now,
    updatedVia: input.via ?? "person",
  });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "custom_workflow.created", actor: byMember(ctx), subject: { table: "customWorkflows", id }, data: { origin: input.origin, via: input.via ?? "person" } });
  return (await ctx.db.get(id))!;
}

export type Saved = { ok: true; version: number; changed: string[] } | { ok: false; code: "conflict"; version: number; words: string } | { ok: false; code: "refused"; words: string; at: number };

/**
 * Applies changes to the draft someone read. If it has been changed since, nothing is applied and the newer version is
 * named, so nobody's work is overwritten without them seeing it.
 */
export async function editDraft(ctx: Writer, workflow: Workflow, input: { version: number; edits: readonly Edit[]; via?: Via }): Promise<Saved> {
  if (workflow.draftVersion !== input.version) {
    const who = await ctx.db.get(workflow.updatedBy);
    return { ok: false, code: "conflict", version: workflow.draftVersion, words: `${who?.name ?? "Someone"}${workflow.updatedVia === "ai" ? ", with AI," : ""} changed this draft while you were editing it.` };
  }
  // Steps the Owner locked: only someone who can publish may change what is in them, by hand or by asking AI.
  const locked = mayWorkflow(ctx.member, ctx.role, "publish") ? [] : (workflow.locked ?? []);
  const edited = applyEdits({ name: workflow.name, definition: workflow.draft }, input.edits, locked);
  if (!edited.ok) return { ok: false, code: "refused", words: edited.problem, at: edited.at };
  const { draft } = edited;
  if (!mayOpen(ctx, draft.definition)) return { ok: false, code: "refused", words: "That step works on records outside the areas you work in.", at: 0 };
  const key = definitionKey(draft.definition);
  const name = draft.name === workflow.name ? workflow.name : await freeName(ctx, draft.name, workflow._id);
  if (key === workflow.draftKey && name === workflow.name) return { ok: true, version: workflow.draftVersion, changed: [] };
  const version = workflow.draftVersion + 1;
  const kept = (workflow.locked ?? []).filter((id) => stepById(draft.definition, id));
  await ctx.db.patch(workflow._id, { draft: draft.definition, draftKey: key, draftVersion: version, name, locked: kept.length ? kept : undefined, updatedBy: ctx.member._id, updatedAt: Date.now(), updatedVia: input.via ?? "person" });
  return { ok: true, version, changed: edited.changed };
}

/** Where the steps sit on the canvas. It changes nothing a test or a revision depends on. */
export async function saveLayout(ctx: Writer, workflow: Workflow, layout: Layout): Promise<number> {
  const ids = new Set(["trigger", ...workflow.draft.steps.map((step) => step.id)]);
  const positions = Object.fromEntries(Object.entries(layout.positions).filter(([id, at]) => ids.has(id) && Number.isFinite(at.x) && Number.isFinite(at.y)).map(([id, at]) => [id, { x: Math.round(at.x), y: Math.round(at.y) }]));
  const version = workflow.layoutVersion + 1;
  await ctx.db.patch(workflow._id, { layout: { positions, collapsed: layout.collapsed.filter((id) => ids.has(id)).slice(0, LIMITS.steps) }, layoutVersion: version });
  return version;
}

export async function setLocks(ctx: Writer, workflow: Workflow, stepIds: readonly string[]): Promise<void> {
  const known = [...new Set(stepIds)].filter((id) => stepById(workflow.draft, id));
  await ctx.db.patch(workflow._id, { locked: known.length ? known : undefined, updatedAt: Date.now() });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "custom_workflow.locks_changed", actor: byMember(ctx), subject: { table: "customWorkflows", id: workflow._id }, data: { locked: known.length } });
}

// ── What publishing would mean ─────────────────────────────────────────────────────────────────────

/** Something between this draft and it doing its work: `blocks` stops publishing, the rest is said. */
export type Prerequisite = { blocks: boolean; words: string; href: string | null };

/** Every agent, connection and permission the draft's steps rely on, as they stand now. */
export async function prerequisitesOf(ctx: Reader | Writer, def: Definition): Promise<Prerequisite[]> {
  const out: Prerequisite[] = [];
  const add = (blocks: boolean, words: string, href: string | null) => {
    if (!out.some((row) => row.words === words)) out.push({ blocks, words, href });
  };
  const access = mayRunCustom(ctx.company);
  if (!access.ok) add(true, access.words, access.code === "plan" ? "/app/settings/billing" : null);
  const reached = reachable(def);
  let email: boolean | null = null;
  let texts: boolean | null = null;
  for (const step of def.steps) {
    if (step.kind !== "action" || !reached.has(step.id) || step.control === "manual") continue;
    const action = actionOf(step.action);
    if (!action) continue;
    if (action.permission && action.agent) {
      const name = AGENT_LABELS[action.agent];
      const authority = await authorityFor(ctx, ctx.companyId, action.permission, Date.now(), { revision: 1 });
      const controls = `/app/settings/agents?agent=${action.agent}`;
      if (authority.kind === "unavailable") add(true, authority.why, "/app/settings/billing");
      else if (authority.kind === "paused") add(false, `${name} is paused, so its steps wait until you resume it.`, controls);
      else if (authority.kind !== "level") add(true, `“${action.label}” is a person's decision, so it can't be a step.`, null);
      else if (authority.level === "off") add(true, `${name} isn't allowed to do “${action.label}”. Turn it on in Agent Controls, or choose “I do this myself” for the step.`, controls);
      else if (authority.level === "propose" && step.control !== "approval") add(false, `${name} asks you before each “${action.label}”, as Agent Controls says.`, controls);
    }
    if (action.message) {
      const chosen = step.inputs?.channel;
      const channels = chosen === "email" || chosen === "sms" ? [chosen] : [...action.message.channels];
      email ??= emailProvider() !== null && emailProvider() !== undefined;
      if (channels.includes("sms")) texts ??= Boolean(await textingProvider(ctx, ctx.companyId, null));
      if (!channels.some((channel) => (channel === "email" ? email : texts))) add(true, `${channels.length > 1 ? "Email and texting aren't" : channels[0] === "email" ? "Email isn't" : "Texting isn't"} set up yet, so “${action.label}” couldn't send anything.`, "/app/settings/connections");
      const ai = aiPart(step) ? aiWriting(action.agent as WritingAgent) : null;
      if (ai && !ai.ready) add(false, `${ai.why} Until it can, “${action.label}” goes in the standard words.`, null);
    }
  }
  return out;
}

export type Overlap = { blocks: boolean; words: string; workflowId: Id<"customWorkflows"> | null };

/** What already does this work: another workflow of the company's, a built-in one, or the Playbook. */
export async function overlapsOf(ctx: Reader | Writer, workflow: Pick<Workflow, "_id">, def: Definition): Promise<Overlap[]> {
  const out: Overlap[] = [];
  const record = triggerOf(def.trigger.key)?.record;
  if (!record) return out;
  const filter = (one: Definition) => JSON.stringify(one.trigger.only ?? null);
  const live = await ctx.db.query("customWorkflows").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).take(MOST * 4);
  for (const other of live) {
    if (other._id === workflow._id || other.state !== "live" || !other.liveRevision) continue;
    const revision = await revisionOf(ctx, other._id, other.liveRevision);
    if (!revision || !sameWork(def, revision.definition).length) continue;
    const same = revision.definition.trigger.key === def.trigger.key && filter(revision.definition) === filter(def);
    out.push(
      same
        ? { blocks: true, workflowId: other._id, words: `“${other.name}” already does this for the same ${RECORD_TYPES[record].plural}. Pause or stop it first, or choose which ${RECORD_TYPES[record].plural} each one is for.` }
        : { blocks: false, workflowId: other._id, words: `“${other.name}” does the same work${revision.definition.trigger.only ? ` for ${RECORD_TYPES[record].plural} where ${groupWords(revision.definition.trigger.only, record).toLowerCase()}` : ""}. When both could start, the one with more conditions goes first, and the other leaves that ${RECORD_TYPES[record].label.toLowerCase()} alone.` },
    );
  }
  for (const claim of claimsOf(def)) {
    const built = BUILT_IN[claim];
    if (built?.live(ctx.company)) out.push({ blocks: false, workflowId: null, words: `“${built.name}” is live too. This workflow has the ${RECORD_TYPES[record].plural} it starts for, and “${built.name}” keeps every other one.` });
  }
  return out;
}

export type Review = {
  problems: Problem[];
  publication: Publication | null;
  prerequisites: Prerequisite[];
  overlaps: Overlap[];
  changes: Change[];
  firstPublish: boolean;
  /** Records inside now, which finish on the revision they started on. */
  inside: number;
  aiCredits: { steps: number; each: number | null } | null;
  /** The latest test of exactly this draft, or null. */
  test: { id: Id<"customWorkflowTests">; passed: boolean; at: number } | null;
  ready: boolean;
  /** The one thing to do next when it isn't. */
  next: string | null;
};

export async function latestTest(ctx: Reader | Writer, workflow: Workflow): Promise<Doc<"customWorkflowTests"> | null> {
  const recent = await ctx.db.query("customWorkflowTests").withIndex("by_workflow_at", (q) => q.eq("workflowId", workflow._id)).order("desc").take(20);
  return recent.find((row) => row.key === workflow.draftKey) ?? null;
}

export async function openRuns(ctx: Reader | Writer, workflowId: Id<"customWorkflows">): Promise<{ active: number; held: number; needsPerson: number; more: boolean }> {
  const count = async (status: "active" | "held" | "needs_person") => (await ctx.db.query("customWorkflowRuns").withIndex("by_workflow_status", (q) => q.eq("workflowId", workflowId).eq("status", status)).take(501)).length;
  const [active, held, needsPerson] = await Promise.all([count("active"), count("held"), count("needs_person")]);
  return { active: Math.min(active, 500), held: Math.min(held, 500), needsPerson: Math.min(needsPerson, 500), more: active > 500 || held > 500 || needsPerson > 500 };
}

export async function reviewOf(ctx: Reader | Writer, workflow: Workflow): Promise<Review> {
  const def = workflow.draft;
  const problems = checkDefinition(def, workflow.name);
  const [prerequisites, overlaps, test, open] = await Promise.all([prerequisitesOf(ctx, def), overlapsOf(ctx, workflow, def), latestTest(ctx, workflow), openRuns(ctx, workflow._id)]);
  const live = workflow.liveRevision ? await revisionOf(ctx, workflow._id, workflow.liveRevision) : null;
  const written = def.steps.filter((step) => step.kind === "action" && aiPart(step) && actionOf(step.action)?.message);
  const price = written.length ? aiWriting(((written[0].kind === "action" ? actionOf(written[0].action)?.agent : null) ?? "sales") as WritingAgent) : null;
  const wrong = problems.find((row) => row.level === "error");
  const blocked = prerequisites.find((row) => row.blocks) ?? overlaps.find((row) => row.blocks);
  const next = wrong
    ? wrong.words
    : workflow.state === "held"
      ? "It's on hold. Resume or stop it before publishing a new version."
      : workflow.liveKey === workflow.draftKey && workflow.state === "live"
        ? "Nothing has changed since you published."
        : !test
          ? "Run the test on this version."
          : !test.passed
            ? "The test found something to fix."
            : blocked
              ? blocked.words
              : null;
  return {
    problems,
    publication: publicationOf(def),
    prerequisites,
    overlaps,
    changes: changesBetween(live?.definition ?? null, def),
    firstPublish: !live,
    inside: open.active + open.held + open.needsPerson,
    aiCredits: written.length ? { steps: written.length, each: price?.credits ?? null } : null,
    test: test ? { id: test._id, passed: test.passed, at: test.at } : null,
    ready: next === null,
    next,
  };
}

// ── Testing ────────────────────────────────────────────────────────────────────────────────────────

/** Runs the whole test on the draft someone read, with made-up records and a clock of its own. Nothing is sent, booked or charged. */
export async function testDraft(ctx: Writer, workflow: Workflow, version: number): Promise<{ ok: true; testId: Id<"customWorkflowTests">; result: TestResult; at: number } | { ok: false; words: string }> {
  if (workflow.draftVersion !== version) return { ok: false, words: "The draft changed since you opened it. Look at the newer version, then test it." };
  const result = testWorkflow(workflow.draft, workflow.name, { timezone: ctx.company.timezone, hours: businessSettingsOf(ctx.company).hours, company: await customerFacingName(ctx, ctx.company) });
  const at = Date.now();
  const testId = await ctx.db.insert("customWorkflowTests", {
    companyId: ctx.companyId,
    workflowId: workflow._id,
    key: workflow.draftKey,
    draftVersion: version,
    passed: result.passed,
    cases: result.cases.slice(0, 80).map((row) => ({ id: row.id, title: row.title.slice(0, 200), kind: row.kind, outcome: row.outcome, words: row.words.slice(0, 300), passed: row.passed, broken: row.broken.slice(0, 5), messages: row.messages.length, approvals: row.approvals })),
    problems: result.problems.slice(0, 20),
    mostMessages: result.mostMessages,
    by: ctx.member._id,
    at,
  });
  return { ok: true, testId, result, at };
}

// ── Publishing and stopping ────────────────────────────────────────────────────────────────────────

export type Published = { ok: true; revision: number } | { ok: false; words: string };

export async function publishDraft(ctx: Writer, workflow: Workflow, input: { version: number; via?: Via; note?: string }): Promise<Published> {
  if (workflow.draftVersion !== input.version) return { ok: false, words: "The draft changed since you reviewed it. Look at the newer version before you publish." };
  const review = await reviewOf(ctx, workflow);
  if (!publishable(review.problems) || !review.ready) return { ok: false, words: review.next ?? "It isn't ready to publish." };
  const now = Date.now();
  const past = await ctx.db.query("customWorkflowRevisions").withIndex("by_workflow_revision", (q) => q.eq("workflowId", workflow._id)).order("desc").take(50);
  const revision = (past[0]?.revision ?? 0) + 1;
  const same = past.find((row) => row.key === workflow.draftKey);
  await ctx.db.insert("customWorkflowRevisions", {
    companyId: ctx.companyId,
    workflowId: workflow._id,
    revision,
    name: workflow.name,
    definition: workflow.draft,
    key: workflow.draftKey,
    layout: workflow.layout,
    changes: review.changes.slice(0, 60).map((row) => ({ label: row.label.slice(0, 120), before: row.before.slice(0, 1500), after: row.after.slice(0, 1500) })),
    ...(input.note?.trim() ? { note: input.note.trim().slice(0, 300) } : {}),
    testId: review.test!.id,
    publishedBy: ctx.member._id,
    publishedVia: input.via ?? "person",
    publishedAt: now,
    // The same work as an earlier revision: said, so going back reads as going back.
    ...(same ? { restoredFrom: same.revision } : {}),
  });
  await ctx.db.patch(workflow._id, { state: "live", liveTrigger: workflow.draft.trigger.key, liveRevision: revision, liveKey: workflow.draftKey, liveSince: workflow.state === "live" ? (workflow.liveSince ?? now) : now, updatedAt: now });
  if (!ctx.company.customWorkflows) await ctx.db.patch(ctx.companyId, { customWorkflows: true });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "custom_workflow.published", actor: byMember(ctx), subject: { table: "customWorkflows", id: workflow._id }, data: { revision, via: input.via ?? "person", trigger: workflow.draft.trigger.key } });
  return { ok: true, revision };
}

export type Control = "pause" | "hold" | "stop" | "resume" | "delete";
const FROM: Record<Control, readonly WorkflowState[]> = { pause: ["live"], hold: ["live", "paused"], stop: ["live", "paused", "held"], resume: ["paused", "held", "stopped"], delete: ["draft", "live", "paused", "held", "stopped"] };
const TO: Record<Control, WorkflowState> = { pause: "paused", hold: "held", stop: "stopped", resume: "live", delete: "deleted" };

/**
 * pause   new records follow the Playbook; those inside carry on
 * hold    pause, and those inside stand still until it is resumed; a message about to go doesn't
 * stop    pause, and those inside are ended where they are
 * resume  new records start it again; those on hold go on from where they stood. Nobody it finished with starts again
 * delete  stop, and hide it. Its history is kept
 */
export async function controlWorkflow(ctx: Writer, workflow: Workflow, control: Control): Promise<{ ok: boolean; words: string }> {
  if (!FROM[control].includes(workflow.state)) return { ok: false, words: workflow.state === "draft" ? "It has never been published, so there is nothing to change." : `It is already ${workflow.state === "held" ? "on hold" : workflow.state}.` };
  if (control === "resume") {
    const access = mayRunCustom(ctx.company);
    if (!access.ok) return { ok: false, words: access.words };
    const live = workflow.liveRevision ? await revisionOf(ctx, workflow._id, workflow.liveRevision) : null;
    if (!live) return { ok: false, words: "Publish it first." };
    const clash = (await overlapsOf(ctx, workflow, live.definition)).find((row) => row.blocks);
    if (clash) return { ok: false, words: clash.words };
  }
  const now = Date.now();
  const open = await openRuns(ctx, workflow._id);
  const inside = open.active + open.held + open.needsPerson;
  await ctx.db.patch(workflow._id, { state: TO[control], updatedAt: now, ...(control === "resume" && workflow.state === "stopped" ? { liveSince: now } : {}) });
  await recordEvent(ctx, { companyId: ctx.companyId, type: `custom_workflow.${control === "delete" ? "deleted" : control === "stop" ? "stopped" : control === "hold" ? "held" : control === "pause" ? "paused" : "resumed"}`, actor: byMember(ctx), subject: { table: "customWorkflows", id: workflow._id }, data: { inside, from: workflow.state } });
  const by = ctx.member.name;
  if (control === "hold") await ctx.scheduler.runAfter(0, internal.workflowRuns.applyToRuns, { workflowId: workflow._id, change: "hold", words: `${by} put the workflow on hold.` });
  if (control === "stop" || control === "delete") await ctx.scheduler.runAfter(0, internal.workflowRuns.applyToRuns, { workflowId: workflow._id, change: "stop", words: `${by} ${control === "delete" ? "deleted" : "stopped"} the workflow.`, by: ctx.member._id });
  if (control === "resume" && workflow.state === "held") await ctx.scheduler.runAfter(0, internal.workflowRuns.applyToRuns, { workflowId: workflow._id, change: "resume", words: "" });
  const kept = `${inside}${open.more ? "+" : ""} ${inside === 1 ? "record" : "records"}`;
  const words = {
    pause: `New ones follow the Playbook now. ${inside ? `${kept} inside will finish.` : "Nothing was inside."}`,
    hold: `On hold. ${inside ? `${kept} inside won't move until you resume.` : "Nothing was inside."} New ones follow the Playbook.`,
    stop: `Stopped. ${inside ? `${kept} inside ended where they were.` : "Nothing was inside."} New ones follow the Playbook.`,
    resume: `Live again for new ones.${open.held ? ` ${open.held} on hold go on from where they stood.` : ""}`,
    delete: `Deleted. ${inside ? `${kept} inside ended. ` : ""}Its history is kept.`,
  }[control];
  return { ok: true, words };
}

/** Puts an earlier revision back into the draft. Nothing live changes until it is tested and published again. */
export async function restoreRevision(ctx: Writer, workflow: Workflow, input: { revision: number; version: number }): Promise<Saved> {
  const row = await revisionOf(ctx, workflow._id, input.revision);
  if (!row) return notFound();
  const locked = (workflow.locked ?? []).filter((id) => {
    const now = stepById(workflow.draft, id);
    const then = stepById(row.definition, id);
    return !now || !then || lockedPart(now) !== lockedPart(then);
  });
  if (locked.length && !mayWorkflow(ctx.member, ctx.role, "publish")) return { ok: false, code: "refused", at: 0, words: "That revision changes a step the Owner locked." };
  const saved = await editDraft(ctx, workflow, { version: input.version, edits: [{ op: "replace", definition: row.definition }] });
  if (saved.ok) await ctx.db.patch(workflow._id, { layout: row.layout, layoutVersion: workflow.layoutVersion + 1 });
  return saved;
}
