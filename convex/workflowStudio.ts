/**
 * The company's own workflows: making, changing, testing, publishing and stopping them, and seeing what they did
 * (docs/workflows/14-workspace-build.md). Everything a change has to pass is in lib/workflows/custom/store.ts, which
 * AI in chat goes through as well; this file is the screens' way in, with who may use each one on every function
 * (lib/workflows/powers.ts, checked by `workflowBuilders`).
 *
 * Nothing here moves a record through a workflow. That is convex/workflowRuns.ts, which no browser can call.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { authorityFor } from "./lib/authority";
import { workflowBuilders, type MemberAccess } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { emailProvider } from "./lib/messaging/email";
import { textingProvider } from "./lib/quo/route";
import { mayWorkflow, powersOf } from "./lib/workflows/powers";
import { mayRunCustom } from "./lib/workflows/custom/access";
import { ACTIONS, AGENT_LABELS, RECORD_TYPES, triggerOf } from "./lib/workflows/custom/catalog";
import { agentsOf } from "./lib/workflows/custom/describe";
import { editValidator } from "./lib/workflows/custom/edit";
import { loadRecord } from "./lib/workflows/custom/records";
import { decideRun, hold as holdRun, resume as resumeRun } from "./lib/workflows/custom/runner";
import { note, revisionOf } from "./lib/workflows/custom/runs";
import { RUN_STATUSES } from "./lib/workflows/custom/schema";
import * as store from "./lib/workflows/custom/store";
import { templateOf } from "./lib/workflows/custom/templates";
import { layoutValidator, stepById } from "./lib/workflows/custom/types";
import { aiWriting, type WritingAgent } from "./lib/workflows/messageWriter";
import { literals } from "./lib/statuses";

const { workflowQuery, draftMutation, testMutation, publishMutation, controlMutation, resumeMutation, deleteMutation } = workflowBuilders();

type Reader = QueryCtx & MemberAccess;
type Run = Doc<"customWorkflowRuns">;
type Workflow = Doc<"customWorkflows">;

// ── The hub ────────────────────────────────────────────────────────────────────────────────────────

const agentsFor = (workflow: Workflow) => agentsOf(workflow.draft).map((key) => ({ key, name: AGENT_LABELS[key] ?? key }));

async function summary(ctx: Reader, workflow: Workflow) {
  const trigger = triggerOf(workflow.draft.trigger.key);
  const runs = workflow.liveRevision ? await store.openRuns(ctx, workflow._id) : { active: 0, held: 0, needsPerson: 0, more: false };
  return {
    id: workflow._id,
    name: workflow.name,
    state: workflow.state,
    trigger: trigger ? { key: trigger.key, label: trigger.label, record: RECORD_TYPES[trigger.record].label } : null,
    agents: agentsFor(workflow),
    steps: workflow.draft.steps.filter((step) => step.kind !== "end").length,
    revision: workflow.liveRevision ?? null,
    /** It has been published, and the draft has changes nobody has published. */
    unpublished: workflow.liveRevision !== undefined && workflow.liveKey !== workflow.draftKey,
    runs,
    lastRunAt: workflow.lastRunAt ?? null,
    updatedAt: workflow.updatedAt,
    updatedVia: workflow.updatedVia ?? "person",
  };
}

/** Every workflow the company made, and what this person may do. The built-in ones come from workflowsActivity.overview. */
export const list = workflowQuery({
  args: {},
  handler: async (ctx) => {
    const access = mayRunCustom(ctx.company);
    return {
      workflows: await Promise.all((await store.listFor(ctx)).map((row) => summary(ctx, row))),
      powers: [...powersOf(ctx.member, ctx.role)],
      /** Whether published ones run now. Drafts can always be made and tested. */
      runs: access.ok ? null : { code: access.code, words: access.words },
    };
  },
});

/** One workflow as the editor opens it. */
export const get = workflowQuery({
  args: { workflowId: v.string() },
  handler: async (ctx, args) => {
    const workflow = await store.workflowFor(ctx, args.workflowId);
    const [by, live, test, runs] = await Promise.all([
      ctx.db.get(workflow.updatedBy),
      workflow.liveRevision ? revisionOf(ctx, workflow._id, workflow.liveRevision) : null,
      store.latestTest(ctx, workflow),
      store.openRuns(ctx, workflow._id),
    ]);
    return {
      id: workflow._id,
      name: workflow.name,
      state: workflow.state,
      draft: workflow.draft,
      version: workflow.draftVersion,
      key: workflow.draftKey,
      layout: workflow.layout,
      layoutVersion: workflow.layoutVersion,
      locked: workflow.locked ?? [],
      agents: agentsFor(workflow),
      live: live ? { revision: live.revision, publishedAt: live.publishedAt, same: live.key === workflow.draftKey } : null,
      test: test ? { id: test._id, passed: test.passed, at: test.at } : null,
      runs,
      updated: { by: by?.name ?? "Someone", at: workflow.updatedAt, via: workflow.updatedVia ?? "person", mine: workflow.updatedBy === ctx.member._id },
      company: { name: ctx.company.name, timezone: ctx.company.timezone },
      /** Whether each agent's messages can be written by AI now, and what it costs. */
      ai: Object.fromEntries((["recruiter", "sales", "customer-care", "retention"] as const).map((agent) => [agent, aiWriting(agent)])) as Record<WritingAgent, ReturnType<typeof aiWriting>>,
      powers: [...powersOf(ctx.member, ctx.role)],
    };
  },
});

/**
 * The person's own conversation with Selestial beside this workflow, if they have one, so it carries on where they
 * left off, wherever the workflow was asked for. Conversations are private to the person who started them.
 */
export const assistant = workflowQuery({
  args: { workflowId: v.string() },
  handler: async (ctx, args) => {
    const workflow = await store.workflowFor(ctx, args.workflowId);
    const recent = await ctx.db
      .query("conversations")
      .withIndex("by_company_creator_shelf_updated", (q) => q.eq("companyId", ctx.companyId).eq("createdBy", ctx.member._id).eq("shelf", "active"))
      .order("desc")
      .take(100);
    return { conversationId: recent.find((row) => row.origin?.kind === "workflow" && row.origin.workflowId === workflow._id)?._id ?? null };
  },
});

/** The workflow a conversation from the Workflows page has made, once there is one, so the page can open it. */
export const madeIn = workflowQuery({
  args: { conversationId: v.string() },
  handler: async (ctx, args): Promise<Id<"customWorkflows"> | null> => {
    const known = ctx.db.normalizeId("conversations", args.conversationId);
    const row = known ? await ctx.db.get(known) : null;
    if (!row || row.companyId !== ctx.companyId || row.createdBy !== ctx.member._id || row.origin?.kind !== "workflow") return null;
    return row.origin.workflowId ?? null;
  },
});

/** What publishing this draft would mean, and what stands in the way. */
export const review = workflowQuery({
  args: { workflowId: v.string() },
  handler: async (ctx, args) => {
    const workflow = await store.workflowFor(ctx, args.workflowId);
    return { version: workflow.draftVersion, name: workflow.name, ...(await store.reviewOf(ctx, workflow)) };
  },
});

export type Availability = { key: string; state: "ready" | "asks" | "paused" | "off" | "connection" | "unavailable"; why: string | null; href: string | null };

/** Where each action a workflow could use stands for this company now: its agent, permission and connection. */
export const availability = workflowQuery({
  args: {},
  handler: async (ctx): Promise<Availability[]> => {
    const email = Boolean(emailProvider());
    const texts = Boolean(await textingProvider(ctx, ctx.companyId, null));
    const out: Availability[] = [];
    for (const action of ACTIONS) {
      if (action.status !== "supported") {
        out.push({ key: action.key, state: "unavailable", why: action.why ?? null, href: null });
        continue;
      }
      let row: Availability = { key: action.key, state: "ready", why: null, href: null };
      if (action.permission && action.agent) {
        const authority = await authorityFor(ctx, ctx.companyId, action.permission, Date.now(), { revision: 1 });
        const name = AGENT_LABELS[action.agent];
        const href = `/app/agents/${action.agent}/playbook`;
        if (authority.kind === "paused") row = { ...row, state: "paused", why: `${name} is paused. Its steps wait until you resume it.`, href };
        else if (authority.kind === "unavailable") row = { ...row, state: "unavailable", why: authority.why, href: "/app/settings/billing" };
        else if (authority.kind !== "level") row = { ...row, state: "unavailable", why: "Only a person does this." };
        else if (authority.level === "off") row = { ...row, state: "off", why: `Off for ${name} in Agent Controls.`, href };
        else if (authority.level === "propose") row = { ...row, state: "asks", why: `${name} asks you before each one.`, href };
      }
      if (action.message && (row.state === "ready" || row.state === "asks") && !action.message.channels.some((channel) => (channel === "email" ? email : texts))) {
        row = { ...row, state: "connection", why: `${action.message.channels.length > 1 ? "Email and texting aren't" : action.message.channels[0] === "email" ? "Email isn't" : "Texting isn't"} set up yet.`, href: "/app/settings/connections" };
      }
      out.push(row);
    }
    return out;
  },
});

// ── Drafts ─────────────────────────────────────────────────────────────────────────────────────────

export const create = draftMutation({
  args: { name: v.optional(v.string()), triggerKey: v.optional(v.string()), template: v.optional(v.string()), copyOf: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ id: Id<"customWorkflows"> }> => {
    if (args.template) {
      const template = templateOf(args.template);
      if (!template) return notFound();
      if (template.status !== "ready") throw userError(template.needs);
      return { id: (await store.createDraft(ctx, { name: args.name ?? template.name, definition: template.definition, origin: "template", templateKey: template.key }))._id };
    }
    if (args.copyOf) {
      const from = await store.workflowFor(ctx, args.copyOf);
      return { id: (await store.createDraft(ctx, { name: args.name ?? `${from.name} copy`, definition: from.draft, layout: from.layout, origin: "copy", templateKey: from.templateKey }))._id };
    }
    return { id: (await store.createDraft(ctx, { name: args.name, triggerKey: args.triggerKey, origin: "blank" }))._id };
  },
});

/** Changes the draft the screen read. A newer draft is never overwritten: the answer says so, and the screen shows both. */
export const edit = draftMutation({
  args: { workflowId: v.string(), version: v.number(), edits: v.array(editValidator) },
  handler: async (ctx, args) => {
    if (!args.edits.length || args.edits.length > 60) throw userError("Send between 1 and 60 changes at a time.");
    return store.editDraft(ctx, await store.workflowFor(ctx, args.workflowId), { version: args.version, edits: args.edits });
  },
});

export const saveLayout = draftMutation({
  args: { workflowId: v.string(), layout: layoutValidator },
  handler: async (ctx, args) => store.saveLayout(ctx, await store.workflowFor(ctx, args.workflowId), args.layout),
});

/** Which steps only someone who can publish may change. */
export const setLocked = publishMutation({
  args: { workflowId: v.string(), steps: v.array(v.string()) },
  handler: async (ctx, args) => {
    await store.setLocks(ctx, await store.workflowFor(ctx, args.workflowId), args.steps);
    return null;
  },
});

export const test = testMutation({
  args: { workflowId: v.string(), version: v.number() },
  handler: async (ctx, args) => store.testDraft(ctx, await store.workflowFor(ctx, args.workflowId), args.version),
});

// ── Publishing and stopping ────────────────────────────────────────────────────────────────────────

export const publish = publishMutation({
  args: { workflowId: v.string(), version: v.number(), note: v.optional(v.string()) },
  handler: async (ctx, args) => store.publishDraft(ctx, await store.workflowFor(ctx, args.workflowId), { version: args.version, note: args.note }),
});

export const control = controlMutation({
  args: { workflowId: v.string(), change: literals(["pause", "hold", "stop"] as const) },
  handler: async (ctx, args) => store.controlWorkflow(ctx, await store.workflowFor(ctx, args.workflowId), args.change),
});

export const resume = resumeMutation({
  args: { workflowId: v.string() },
  handler: async (ctx, args) => store.controlWorkflow(ctx, await store.workflowFor(ctx, args.workflowId), "resume"),
});

export const remove = deleteMutation({
  args: { workflowId: v.string() },
  handler: async (ctx, args) => store.controlWorkflow(ctx, await store.workflowFor(ctx, args.workflowId), "delete"),
});

// ── Revisions ──────────────────────────────────────────────────────────────────────────────────────

export const revisions = workflowQuery({
  args: { workflowId: v.string() },
  handler: async (ctx, args) => {
    const workflow = await store.workflowFor(ctx, args.workflowId);
    const rows = await ctx.db.query("customWorkflowRevisions").withIndex("by_workflow_revision", (q) => q.eq("workflowId", workflow._id)).order("desc").take(50);
    return Promise.all(
      rows.map(async (row) => ({
        revision: row.revision,
        name: row.name,
        live: workflow.liveRevision === row.revision && workflow.state !== "stopped",
        changes: row.changes,
        note: row.note ?? null,
        by: (await ctx.db.get(row.publishedBy))?.name ?? "Someone",
        via: row.publishedVia,
        at: row.publishedAt,
        restoredFrom: row.restoredFrom ?? null,
        definition: row.definition,
        ...(await countsFor(ctx, workflow._id, row.revision)),
      })),
    );
  },
});

/** How many records went through a revision, and how they came out. Counted from the runs themselves, up to a limit it admits to. */
const COUNTED = 500;
async function countsFor(ctx: Reader, workflowId: Id<"customWorkflows">, revision: number) {
  const rows = await ctx.db
    .query("customWorkflowRuns")
    .withIndex("by_workflow_started", (q) => q.eq("workflowId", workflowId))
    .order("desc")
    .filter((q) => q.eq(q.field("revision"), revision))
    .take(COUNTED + 1);
  const of = (status: Run["status"]) => rows.slice(0, COUNTED).filter((row) => row.status === status).length;
  return {
    counts: {
      started: rows.slice(0, COUNTED).filter((row) => row.status !== "skipped").length,
      inside: of("active") + of("held") + of("needs_person"),
      completed: of("completed"),
      stopped: of("stopped"),
      skipped: of("skipped"),
      messages: rows.slice(0, COUNTED).reduce((sum, row) => sum + row.state.messages, 0),
      more: rows.length > COUNTED,
    },
  };
}

/** Puts an earlier revision back as the draft. Nothing live changes until it is tested and published. */
export const restore = draftMutation({
  args: { workflowId: v.string(), version: v.number(), revision: v.number() },
  handler: async (ctx, args) => store.restoreRevision(ctx, await store.workflowFor(ctx, args.workflowId), { version: args.version, revision: args.revision }),
});

// ── What happened ──────────────────────────────────────────────────────────────────────────────────

/** Names each workflow once, and says which this person may see. */
function names(ctx: Reader) {
  const seen = new Map<Id<"customWorkflows">, Promise<Workflow | null>>();
  return (id: Id<"customWorkflows">): Promise<Workflow | null> => {
    const known = seen.get(id);
    if (known) return known;
    const read = ctx.db.get(id).then((row) => (row && row.companyId === ctx.companyId && store.mayOpen(ctx, row.draft) ? row : null));
    seen.set(id, read);
    return read;
  };
}

const rowFor = (run: Run, workflow: Workflow) => ({
  id: run._id,
  workflowId: run.workflowId,
  workflow: workflow.name,
  revision: run.revision,
  record: { kind: run.record.kind, label: run.record.label },
  agent: { key: run.agent, name: AGENT_LABELS[run.agent] ?? run.agent },
  status: run.status,
  doing: run.doing ?? null,
  words: run.words,
  startedAt: run.startedAt,
  updatedAt: run.updatedAt,
  endedAt: run.endedAt ?? null,
  nextAt: run.nextAt ?? null,
});

const PAGE = 30;
const READ = 400;

/** Records going through workflows, newest first. A page reads a bounded number, so a narrow filter may take a few. */
export const runs = workflowQuery({
  args: {
    workflowId: v.optional(v.string()),
    revision: v.optional(v.number()),
    agent: v.optional(v.string()),
    status: v.optional(literals(RUN_STATUSES)),
    record: v.optional(v.string()),
    from: v.optional(v.number()),
    until: v.optional(v.number()),
    before: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const only = args.workflowId ? ctx.db.normalizeId("customWorkflows", args.workflowId) : null;
    if (args.workflowId && !only) return { rows: [], next: null };
    const workflowOf = names(ctx);
    if (only && !(await workflowOf(only))) return { rows: [], next: null };
    const until = Math.min(args.before ?? Number.MAX_SAFE_INTEGER, args.until !== undefined ? args.until + 1 : Number.MAX_SAFE_INTEGER);
    const from = args.from ?? 0;
    const found = await (only
      ? ctx.db.query("customWorkflowRuns").withIndex("by_workflow_started", (q) => q.eq("workflowId", only).gte("startedAt", from).lt("startedAt", until))
      : ctx.db.query("customWorkflowRuns").withIndex("by_company_started", (q) => q.eq("companyId", ctx.companyId).gte("startedAt", from).lt("startedAt", until))
    )
      .order("desc")
      .take(READ);
    const wanted = args.record?.trim().toLowerCase();
    const rows: ReturnType<typeof rowFor>[] = [];
    let last: number | null = null;
    let read = 0;
    for (const run of found) {
      // Runs that started in the same moment stay on one page, so none falls between two.
      if (rows.length >= PAGE && run.startedAt !== last) break;
      read += 1;
      last = run.startedAt;
      if (args.status && run.status !== args.status) continue;
      if (args.agent && run.agent !== args.agent) continue;
      if (args.revision !== undefined && run.revision !== args.revision) continue;
      if (wanted && !run.record.label.toLowerCase().includes(wanted)) continue;
      const workflow = await workflowOf(run.workflowId);
      if (workflow) rows.push(rowFor(run, workflow));
    }
    return { rows, next: read < found.length || found.length === READ ? last : null };
  },
});

/** What a message really did. Handed to the provider is not delivered, and the words never say it was. */
const MESSAGE_WORDS: Record<Doc<"messages">["status"], string> = {
  queued: "Waiting to go",
  held: "Waiting to go",
  sending: "Being sent",
  sent: "Sent. Delivery isn't confirmed yet",
  delivered: "Delivered",
  failed: "Failed",
  unconfirmed: "May not have gone. Selestial couldn't confirm it",
  not_sent: "Not sent",
};

async function runFor(ctx: Reader | (MutationCtx & MemberAccess), id: string): Promise<{ run: Run; workflow: Workflow }> {
  const known = ctx.db.normalizeId("customWorkflowRuns", id);
  const run = known ? await ctx.db.get(known) : null;
  const workflow = run && run.companyId === ctx.companyId ? await ctx.db.get(run.workflowId) : null;
  if (!run || !workflow || !store.mayOpen(ctx, workflow.draft)) return notFound();
  return { run, workflow };
}

/** One record's way through: the steps as they were in its revision, and everything that happened, with its evidence. */
export const run = workflowQuery({
  args: { runId: v.string() },
  handler: async (ctx, args) => {
    const { run: row, workflow } = await runFor(ctx, args.runId);
    const revision = await revisionOf(ctx, row.workflowId, row.revision);
    const steps = await ctx.db.query("customWorkflowSteps").withIndex("by_run_at", (q) => q.eq("runId", row._id)).take(500);
    const record = await loadRecord(ctx, ctx.company, row.record.kind, row.record.id, row.startedAt);
    return {
      ...rowFor(row, workflow),
      workflowState: workflow.state,
      at: row.state.at,
      heldAlone: row.heldAlone === true,
      href: record?.path ?? null,
      definition: revision?.definition ?? null,
      layout: revision?.layout ?? null,
      steps: await Promise.all(
        steps.map(async (step) => {
          const message = step.messageId ? await ctx.db.get(step.messageId) : null;
          const approval = step.approvalId ? await ctx.db.get(step.approvalId) : null;
          return {
            id: step._id,
            stepId: step.stepId,
            kind: step.kind,
            words: step.words,
            exit: step.exit ?? null,
            at: step.at,
            by: step.by ? ((await ctx.db.get(step.by))?.name ?? "Someone") : null,
            message: message ? { id: message._id, status: message.status, words: MESSAGE_WORDS[message.status], problem: message.problem ?? null, channel: message.channel, at: message.deliveredAt ?? message.sentAt ?? null } : null,
            approval: approval ? { id: approval._id, status: approval.status } : null,
            task: step.taskId ?? null,
            agentRun: step.agentRunId ?? null,
          };
        }),
      ),
      /** What this person can do with it now. */
      can: {
        decide: row.status === "needs_person" && mayWorkflow(ctx.member, ctx.role, "control"),
        skip: row.status === "needs_person" && ["action", "wait"].includes(stepById(revision?.definition ?? { steps: [] }, row.state.at)?.kind ?? ""),
        hold: row.status === "active" && mayWorkflow(ctx.member, ctx.role, "control"),
        resume: row.status === "held" && workflow.state !== "held" && mayWorkflow(ctx.member, ctx.role, "resume"),
        end: ["active", "held", "needs_person"].includes(row.status) && mayWorkflow(ctx.member, ctx.role, "control"),
      },
    };
  },
});

/** Try the step again, skip it, hold this one record, or end the workflow for it. */
export const decide = controlMutation({
  args: { runId: v.string(), choice: literals(["retry", "skip", "hold", "end"] as const) },
  handler: async (ctx, args): Promise<{ ok: boolean; words: string }> => {
    const { run: row, workflow } = await runFor(ctx, args.runId);
    if (args.choice === "hold") {
      if (row.status !== "active") return { ok: false, words: "Only a record that is moving can be put on hold." };
      const words = `${ctx.member.name} put this one on hold.`;
      await note(ctx, row, { stepId: row.state.at, kind: "person", words, at: Date.now(), by: ctx.member._id });
      await holdRun(ctx, row, words, true);
      return { ok: true, words: "On hold for this record. Nothing goes until you resume it." };
    }
    if (args.choice !== "end" && workflow.state === "held") return { ok: false, words: "The workflow is on hold. Resume it first." };
    return decideRun(ctx, row, args.choice, ctx.member);
  },
});

export const resumeOne = resumeMutation({
  args: { runId: v.string() },
  handler: async (ctx, args): Promise<{ ok: boolean; words: string }> => {
    const { run: row, workflow } = await runFor(ctx, args.runId);
    if (row.status !== "held") return { ok: false, words: "It isn't on hold." };
    if (workflow.state === "held") return { ok: false, words: "The whole workflow is on hold. Resume the workflow first." };
    await note(ctx, row, { stepId: row.state.at, kind: "person", words: `${ctx.member.name} resumed it.`, at: Date.now(), by: ctx.member._id });
    await resumeRun(ctx, row);
    return { ok: true, words: "Going on from where it stood. Everything is checked again first." };
  },
});

// ── What needs a person ────────────────────────────────────────────────────────────────────────────

export type Need = {
  key: string;
  kind: "decision" | "approval" | "blocked" | "held" | "waiting_agent" | "conflict";
  workflowId: Id<"customWorkflows">;
  workflow: string;
  words: string;
  who: string;
  records: number;
  more: boolean;
  runs: { id: Id<"customWorkflowRuns">; label: string }[];
  next: { label: string; href: string };
};

export const attention = workflowQuery({
  args: {},
  handler: async (ctx): Promise<Need[]> => {
    const workflowOf = names(ctx);
    const out: Need[] = [];
    /** Records stopped for the same reason read as one thing to do. */
    const group = async (rows: Run[], limit: number, kind: Need["kind"], who: string, next: (run: Run) => Need["next"]) => {
      const groups = new Map<string, Run[]>();
      for (const row of rows.slice(0, limit)) groups.set(`${row.workflowId}:${row.words}`, [...(groups.get(`${row.workflowId}:${row.words}`) ?? []), row]);
      for (const [key, members] of groups) {
        const workflow = await workflowOf(members[0].workflowId);
        if (!workflow) continue;
        out.push({ key: `${kind}:${key}`, kind, workflowId: workflow._id, workflow: workflow.name, words: members[0].words, who, records: members.length, more: rows.length > limit, runs: members.slice(0, 5).map((row) => ({ id: row._id, label: row.record.label })), next: next(members[0]) });
      }
    };
    const LIMIT = 200;
    const byStatus = (status: Run["status"]) => ctx.db.query("customWorkflowRuns").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).order("desc").take(LIMIT + 1);

    await group(await byStatus("needs_person"), LIMIT, "decision", "Anyone who can pause, hold and stop workflows", (row) => ({ label: "Decide", href: `/app/workflows?view=runs&run=${row._id}` }));

    const active = await ctx.db.query("customWorkflowRuns").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "active")).order("desc").take(1000);
    // Each waiting approval is its own decision, made where every approval is made.
    for (const row of active.filter((one) => one.doing === "approval" || one.doing === "question").slice(0, 50)) {
      const workflow = await workflowOf(row.workflowId);
      if (workflow && row.pending?.approvalId) out.push({ key: `approval:${row._id}`, kind: "approval", workflowId: workflow._id, workflow: workflow.name, words: row.words, who: "Owners and Managers", records: 1, more: false, runs: [{ id: row._id, label: row.record.label }], next: { label: "Review it", href: `/app/approvals?open=approval:${row.pending.approvalId}` } });
    }
    await group(active.filter((row) => row.doing === "paused_agent"), LIMIT, "waiting_agent", "The Owner, in Agent Controls", (row) => ({ label: `Open ${AGENT_LABELS[row.agent] ?? "the agent"}`, href: `/app/agents/${row.agent}/playbook` }));

    for (const workflow of await store.listFor(ctx)) {
      if (workflow.state === "held") {
        const inside = await store.openRuns(ctx, workflow._id);
        out.push({ key: `held:${workflow._id}`, kind: "held", workflowId: workflow._id, workflow: workflow.name, words: "On hold. Records inside don't move until it is resumed or stopped.", who: "Anyone who can resume workflows", records: inside.held, more: inside.more, runs: [], next: { label: "Resume or stop", href: `/app/workflows/${workflow._id}` } });
      }
      if (workflow.state !== "live" || !workflow.liveRevision) continue;
      const live = await revisionOf(ctx, workflow._id, workflow.liveRevision);
      const blocked = live ? (await store.prerequisitesOf(ctx, live.definition)).filter((row) => row.blocks) : [];
      const inside = blocked.length ? await store.openRuns(ctx, workflow._id) : null;
      for (const row of blocked) out.push({ key: `blocked:${workflow._id}:${row.words}`, kind: "blocked", workflowId: workflow._id, workflow: workflow.name, words: row.words, who: "The Owner", records: inside!.active, more: inside!.more, runs: [], next: { label: "Fix it", href: row.href ?? `/app/workflows/${workflow._id}` } });
    }

    const week = Date.now() - 7 * 86_400_000;
    const skipped = await ctx.db.query("customWorkflowRuns").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "skipped").gt("updatedAt", week)).order("desc").take(LIMIT + 1);
    await group(skipped, LIMIT, "conflict", "Anyone who can edit workflows", (row) => ({ label: "Change which records it starts for", href: `/app/workflows/${row.workflowId}` }));
    return out;
  },
});

