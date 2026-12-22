/**
 * A company's own workflows, from any chat (docs/workflows/14-workspace-build.md, "AI"): what a workflow can be made
 * of, reading one, building or changing one, and stopping one. The workspace, the editor's Ask Selestial bar, Company
 * Chat and all eight agents' chats use these, on the same draft and through the same functions a person's clicks use
 * (lib/workflows/custom/store.ts).
 *
 * Building and publishing in one request (the Owner's decision, December 22, 2026): someone allowed to publish may
 * ask AI to build a workflow and publish it, and no second approval is asked for. Everything else still stands. The
 * checks and the whole test run first, on exactly what is published; anything they find leaves it a draft and is
 * said. The request must be in the person's own words: a customer's message, a file or a website that says “publish”
 * publishes nothing, and neither does an agent working on its own.
 */
import type { Doc } from "../../_generated/dataModel";
import type { Field } from "../chat/fields";
import { stableHash } from "../chat/fields";
import { clock, dayName } from "../time";
import { AGENTS } from "../statuses";
import { MESSAGE_SPECS } from "../workflows/messageDesign";
import { mayWorkflow, POWER_WORDS, type WorkflowPower } from "../workflows/powers";
import { askedFrom, editsFrom, WORKFLOW_FORM, type Asked } from "../workflows/custom/asked";
import { actionFits, ACTIONS, AGENT_LABELS, RECORD_TYPES, RECORDS, stopsOf, TRIGGERS, triggerOf, type RecordKind } from "../workflows/custom/catalog";
import { publishable } from "../workflows/custom/check";
import { agentsOf, stepWords } from "../workflows/custom/describe";
import { EMPTY } from "../workflows/custom/edit";
import * as store from "../workflows/custom/store";
import { TEMPLATES, templateOf } from "../workflows/custom/templates";
import { asMemberAccess, defineAction, errorWords, type ActionCtx, type ActionPreview, type AppAction } from "./contract";

type Workflow = Doc<"customWorkflows">;

const hrefOf = (workflow: Pick<Workflow, "_id">) => `/app/workflows/${workflow._id}`;
const openLink = (workflow: Workflow) => ({ href: hrefOf(workflow), label: `Open ${workflow.name}` });
const STATE_WORDS: Record<Workflow["state"], string> = { draft: "Draft, never published", live: "Live", paused: "Paused: new records follow the Playbook, those inside carry on", held: "On hold: nobody inside moves", stopped: "Stopped", deleted: "Deleted" };

/** The one the person means: by id, or by name when only one has it. */
async function find(ctx: ActionCtx, wanted: string): Promise<{ ok: true; workflow: Workflow } | { ok: false; why: string }> {
  const member = asMemberAccess(ctx);
  const known = ctx.db.normalizeId("customWorkflows", wanted);
  if (known) {
    try {
      return { ok: true, workflow: await store.workflowFor(member, known) };
    } catch (error) {
      return { ok: false, why: errorWords(error, "We couldn't find that workflow.") };
    }
  }
  const all = await store.listFor(member);
  const said = wanted.trim().toLowerCase();
  const same = all.filter((row) => row.name.toLowerCase() === said);
  const near = same.length ? same : all.filter((row) => row.name.toLowerCase().includes(said));
  if (near.length === 1) return { ok: true, workflow: near[0] };
  return { ok: false, why: near.length ? `More than one workflow matches “${wanted}”: ${near.slice(0, 5).map((row) => row.name).join(", ")}. Ask which one.` : `There is no workflow called “${wanted}”.` };
}

// ── What a workflow can be made of ───────────────────────────────────────────

export const WORKFLOW_BLOCKS = defineAction({
  id: "workflows.custom.blocks",
  tool: "workflow_building_blocks",
  domain: "workflows",
  label: "Reading what workflows can do",
  description:
    "What the company's own workflows can be made of. Call it without a record first: what can start one, and the ready templates. Then with the record that trigger is about: the facts it can check, the reasons it always stops, every action with its settings and message fields, and what isn't possible and why. Use only what this returns.",
  input: { type: "object", properties: { record: { type: "string", enum: RECORDS, optional: true, description: "The kind of record, from the trigger." } } },
  minimumRole: "office",
  entitlement: null,
  agents: AGENTS,
  companyChat: true,
  connections: [],
  risk: "read",
  approval: "none",
  idempotency: "request_and_input",
  reversal: "Reading changes nothing.",
  execute: async (_ctx, input) => {
    const record = input.record as RecordKind | undefined;
    if (!record) {
      return {
        ok: true,
        summary: "Read what can start a workflow",
        data: {
          triggers: TRIGGERS.map((row) => ({ trigger: row.key, when: row.label, record: row.record })),
          templates: TEMPLATES.map((row) => (row.status === "ready" ? { template: row.key, name: row.name, does: row.description } : { name: row.name, notYet: row.needs })),
        },
      };
    }
    const type = RECORD_TYPES[record];
    const actions = ACTIONS.map((action) => ({ action, fits: action.status === "supported" ? actionFits(action, record) : ({ ok: false, why: action.why ?? "Not available." } as const) }));
    return {
      ok: true,
      summary: `Read what a workflow about ${type.plural} can do`,
      data: {
        record,
        facts: type.facts.map((fact) => ({ fact: fact.key, means: fact.label, type: fact.type, ...(fact.choices ? { choices: fact.choices.map((one) => one.value) } : {}) })),
        alwaysStopsWhen: stopsOf(record, "always").map((fact) => fact.label),
        extraStops: stopsOf(record, "offered").map((fact) => fact.key),
        actions: actions.filter((row) => row.fits.ok).map(({ action }) => ({
          action: action.key,
          does: `${action.label}. ${action.detail}`,
          by: action.agent ? AGENT_LABELS[action.agent] : "Selestial",
          ...(action.inputs.length ? { settings: action.inputs.map((one) => ({ key: one.key, is: one.label, required: one.required, ...(one.type === "choice" ? { choices: one.choices.map((choice) => choice.value) } : one.type === "number" ? { min: one.min, max: one.max } : {}) })) } : {}),
          ...(action.message ? { goesTo: action.message.to, fields: MESSAGE_SPECS[action.message.kind].fields.map((field) => `${field.token}${field.required ? " (required)" : ""}`) } : {}),
        })),
        notPossible: actions.flatMap(({ action, fits }) => (fits.ok || (action.status === "supported" && !action.records.includes(record)) ? [] : [`${action.label}: ${fits.why}`])),
        anyoneCanTake: "For a person's job, use team.open_task or team.hand_off. For work no action covers, team.ask_agent gives an agent a task under its own permissions.",
      },
    };
  },
});

// ── Reading one ───────────────────────────────────────────────────────────────

/** A workflow as AI reads it: in the form it writes, with what stands between it and publishing. */
async function detail(ctx: ActionCtx, workflow: Workflow) {
  const member = asMemberAccess(ctx);
  const review = await store.reviewOf(member, workflow);
  const record = triggerOf(workflow.draft.trigger.key)?.record;
  return {
    workflow: workflow._id,
    name: workflow.name,
    status: STATE_WORDS[workflow.state],
    version: workflow.draftVersion,
    ...(workflow.liveRevision ? { publishedRevision: workflow.liveRevision, draftDiffersFromPublished: workflow.liveKey !== workflow.draftKey } : {}),
    draft: askedFrom(workflow.draft),
    ...(workflow.locked?.length ? { locked: workflow.locked.map((id) => ({ step: id, words: "The Owner locked this step. Only someone who can publish may change what is in it." })) } : {}),
    steps: record ? workflow.draft.steps.map((step) => `${step.id}: ${stepWords(step, record).title}`) : [],
    recordsInside: review.inside,
    ...reviewWords(review),
  };
}

function reviewWords(review: store.Review) {
  return {
    readyToPublish: review.ready,
    ...(review.next ? { next: review.next } : {}),
    problems: review.problems.map((row) => `${row.stepId ? `${row.stepId}: ` : ""}${row.words}`),
    beforeItWorks: review.prerequisites.map((row) => row.words),
    overlaps: review.overlaps.map((row) => row.words),
    ...(review.publication ? { publishing: review.publication } : {}),
    ...(review.aiCredits ? { aiWrites: `${review.aiCredits.steps} step${review.aiCredits.steps === 1 ? "" : "s"}${review.aiCredits.each ? `, ${review.aiCredits.each} credits each` : ""}` } : {}),
  };
}

export const READ_CUSTOM = defineAction({
  id: "workflows.custom.read",
  tool: "read_custom_workflow",
  domain: "workflows",
  label: "Reading your workflows",
  description:
    "The workflows this company made itself (the Workflows page). Without a workflow: every one, its state, what starts it and which agents it uses. With one: its draft in the form build_workflow takes, its version, problems, what publishing it would do and what it overlaps with. Always read one before changing it. For the five workflows Selestial built, use read_workflow.",
  input: { type: "object", properties: { workflow: { type: "string", max: 80, optional: true, description: "Its id or its name. The id is the last part of a /app/workflows/… page." } } },
  minimumRole: "office",
  entitlement: null,
  agents: AGENTS,
  companyChat: true,
  connections: [],
  risk: "read",
  approval: "none",
  idempotency: "request_and_input",
  reversal: "Reading changes nothing.",
  execute: async (ctx, input) => {
    if (input.workflow) {
      const found = await find(ctx, input.workflow as string);
      if (!found.ok) return { ok: false, why: found.why };
      return { ok: true, summary: `Read “${found.workflow.name}”`, data: await detail(ctx, found.workflow), link: openLink(found.workflow) };
    }
    const all = await store.listFor(asMemberAccess(ctx));
    return {
      ok: true,
      summary: `Read ${all.length} workflow${all.length === 1 ? "" : "s"}`,
      data: {
        workflows: all.slice(0, 60).map((row) => ({ workflow: row._id, name: row.name, status: STATE_WORDS[row.state], startsWhen: triggerOf(row.draft.trigger.key)?.label ?? "Nothing chosen yet", agents: agentsOf(row.draft).map((agent) => AGENT_LABELS[agent] ?? agent), steps: row.draft.steps.length })),
        ...(all.length ? {} : { words: "This company hasn't made any workflows yet." }),
      },
      link: { href: "/app/workflows", label: "Open Workflows" },
    };
  },
});

// ── Building one ──────────────────────────────────────────────────────────────

/** The person's own latest messages here, newest first. Never what a record, a file or an agent says. */
async function personSaid(ctx: ActionCtx): Promise<string[]> {
  const { origin } = ctx;
  if (origin.kind === "company_chat") {
    const rows = await ctx.db.query("chatMessages").withIndex("by_company_conversation_seq", (q) => q.eq("companyId", ctx.company._id).eq("conversationId", origin.conversationId)).order("desc").take(12);
    return rows.filter((row) => row.role === "user").map((row) => row.text ?? "");
  }
  if (origin.kind === "agent_chat") {
    const run = await ctx.db.get(origin.agentRunId);
    // Selestial AI handing a task over writes the message itself, and outside content in the run is never a request.
    if (run?.requestedBy?.via !== "person" || run.untrusted?.length) return [];
    const thread = run.trigger.ref?.table === "agentThreads" ? ctx.db.normalizeId("agentThreads", run.trigger.ref.id) : null;
    if (!thread) return [];
    const rows = await ctx.db.query("agentThreadMessages").withIndex("by_thread_created", (q) => q.eq("threadId", thread)).order("desc").take(12);
    return rows.filter((row) => row.role === "user" && row.memberId === ctx.member._id && !row.text.startsWith("Selestial AI: ")).map((row) => row.text);
  }
  return [];
}

// Whole words, in English and Spanish, with accents counted as letters.
const words = (pattern: string) => new RegExp(`(?<!\\p{L})(?:${pattern})(?!\\p{L})`, "iu");
const PUBLISH = words("publish(?:ed|ing)?|live|launch|activate|enable|(?:turn|switch) (?:it |this |that |them )?on|start (?:using|running) (?:it|this|that)|publ[ií]c(?:a|ar|alo|ala)|act[ií]v(?:a|ar|alo|ala)");
const NOT_YET = words("(?:don['’]?t|do not|not|never|without|before (?:you|it|we)|no)(?!\\p{L})[^.!?\\n]{0,30}(?<!\\p{L})(?:publish(?:ed|ing)?|live|launch|activate|enable|on|publ[ií]\\p{L}*|act[ií]v\\p{L}*)");
const YES = /^\s*(yes|yep|yeah|yup|sure|ok(ay)?|do it|go( ahead)?|please do|sounds good|perfect|s[ií]|dale|claro)(?!\p{L})/iu;

/** Whether the person asked, in their own words, for it to be published. The latest thing they said about it decides. */
export function askedToPublish(said: readonly string[]): boolean {
  const about = said.find((text) => PUBLISH.test(text));
  if (!about) return false;
  if (!NOT_YET.test(about)) return true;
  // “Don't publish it yet”, and then “yes” to being asked.
  return about !== said[0] && YES.test(said[0] ?? "");
}

export const BUILD_WORKFLOW: AppAction = defineAction({
  id: "workflows.custom.build",
  tool: "build_workflow",
  domain: "workflows",
  label: "Building the workflow",
  description:
    "Build a new workflow of the company's own, or change one, then test it with made-up records (nothing is sent), and publish it when the person asked for that. New: give a name and either a template, or a trigger and every step; it never replaces another workflow. Change: give the workflow and the version you read; use changes for small ones, so everything else stays. " +
    "Read workflow_building_blocks first and use only what it lists. Every workflow that writes to someone needs an end: at most so many messages, waits between them, reasons to stop, and a last day. “Until they book” means a few tries, then a person. Ask about something only when it changes who is contacted, how often, or what they are told; otherwise choose sensibly and say what you chose. " +
    "Set publish true only when the person asked for it to be live. It needs no other approval from them, and if the test or a check fails it stays a draft and this says why. Tell the person what was built in plain words, what you assumed, and whether it is live.",
  input: {
    type: "object",
    properties: {
      workflow: { type: "string", max: 80, optional: true, description: "The one to change: its id or name. Leave out for a new one." },
      version: { type: "number", integer: true, min: 1, optional: true, description: "Required when changing one: the version read_custom_workflow returned." },
      template: { type: "string", enum: TEMPLATES.flatMap((row) => (row.status === "ready" ? [row.key] : [])), optional: true, description: "New only: start from this template. changes and settings then apply on top of it." },
      ...WORKFLOW_FORM,
      publish: { type: "boolean", optional: true, description: "Publish it once its test passes. Only when the person asked for it to be live." },
    } as Record<string, Field>,
  },
  minimumRole: "office",
  power: "draft",
  entitlement: null,
  agents: AGENTS,
  catalogActionFor: (agent) => `${agent}.app_action`,
  companyChat: true,
  inPlans: false,
  connections: [],
  risk: "draft",
  approval: "none",
  takesEffect: (input) => input.publish === true,
  idempotency: "request_and_input",
  reversal: "Change it again, restore an earlier revision, or pause, hold or stop it on the Workflows page. Work already started keeps its revision.",
  execute: async (ctx, input) => {
    const member = asMemberAccess(ctx);
    const { workflow: wanted, version, template: templateKey, publish, ...form } = input as Asked & { workflow?: string; version?: number; template?: string; publish?: boolean };
    const asks = Object.keys(form).length > 0;
    let workflow: Workflow;
    let saved: string;

    if (wanted) {
      const found = await find(ctx, wanted);
      if (!found.ok) return { ok: false, why: found.why };
      workflow = found.workflow;
      if (templateKey) return { ok: false, why: "A template starts a new workflow. Leave the workflow out, or give the steps." };
      if (version === undefined) return { ok: false, why: "Read it first (read_custom_workflow) and give the version you read." };
      if (!asks && !publish) return { ok: false, why: "Say what to change, or ask for it to be published." };
      saved = `“${workflow.name}” is unchanged`;
      if (asks) {
        const made = editsFrom(form, workflow.draft);
        if (!made.ok) return { ok: false, why: made.words };
        const result = await store.editDraft(member, workflow, { version, edits: made.edits, via: "ai" });
        if (!result.ok) return result.code === "conflict" ? { ok: false, conflict: true, why: `${result.words} It is version ${result.version} now. Read it again and make the change on top of it.`, data: { version: result.version } } : { ok: false, why: result.words };
        workflow = (await ctx.db.get(workflow._id))!;
        if (result.changed.length || result.version !== version) saved = `Changed “${workflow.name}”`;
      } else if (workflow.draftVersion !== version) return { ok: false, conflict: true, why: `It is version ${workflow.draftVersion} now. Read it again, tell the person what changed, and publish that if they still want to.`, data: { version: workflow.draftVersion } };
    } else {
      const template = templateKey ? templateOf(templateKey) : undefined;
      if (templateKey && template?.status !== "ready") return { ok: false, why: "That template isn't ready to use." };
      const start = template?.status === "ready" ? template.definition : EMPTY;
      if (!template && !(form.trigger && form.steps)) return { ok: false, why: "A new workflow needs a trigger and its steps, or a template." };
      const made = editsFrom({ ...form, name: undefined }, start);
      if (!made.ok) return { ok: false, why: made.words };
      try {
        workflow = await store.createDraft(member, { name: form.name ?? template?.name ?? "New workflow", definition: start, origin: "ai", ...(templateKey ? { templateKey } : {}), via: "ai" });
      } catch (error) {
        return { ok: false, why: errorWords(error, "The workflow couldn't be made.") };
      }
      if (made.edits.length) {
        const result = await store.editDraft(member, workflow, { version: workflow.draftVersion, edits: made.edits, via: "ai" });
        if (!result.ok) {
          // Nothing half-made is left behind for a request that couldn't be carried out.
          await ctx.db.delete(workflow._id);
          return { ok: false, why: result.words };
        }
        workflow = (await ctx.db.get(workflow._id))!;
      }
      saved = `Built “${workflow.name}”`;
      // Asked for on the Workflows page: the chat now belongs to the workflow it made, and carries on beside it.
      if (ctx.origin.kind === "company_chat") {
        const conversation = await ctx.db.get(ctx.origin.conversationId);
        if (conversation?.origin?.kind === "workflow" && !conversation.origin.workflowId) await ctx.db.patch(conversation._id, { origin: { kind: "workflow", workflowId: workflow._id } });
      }
    }

    let review = await store.reviewOf(member, workflow);
    const testable = publishable(review.problems) && mayWorkflow(ctx.member, ctx.role, "test");
    const tested = testable ? await store.testDraft(member, workflow, workflow.draftVersion) : null;
    if (tested?.ok) review = await store.reviewOf(member, workflow);

    let live: { published: boolean; why?: string; revision?: number } = { published: false };
    if (publish) {
      if (!mayWorkflow(ctx.member, ctx.role, "publish")) live = { published: false, why: POWER_WORDS.publish.refused };
      else if (!askedToPublish(await personSaid(ctx))) live = { published: false, why: "The person hasn't asked for it to be live in their own words. Tell them it is ready, and publish it when they say so." };
      else {
        const done = await store.publishDraft(member, workflow, { version: workflow.draftVersion, via: "ai" });
        live = done.ok ? { published: true, revision: done.revision } : { published: false, why: done.words };
      }
    }
    const test = tested?.ok ? tested.result : null;
    const said = live.published ? `${saved} and published it` : test ? `${saved}. Its test ${test.passed ? "passed" : "found something to fix"}` : `${saved}. It isn't finished yet`;
    return {
      ok: true,
      summary: said,
      data: {
        workflow: workflow._id,
        name: workflow.name,
        version: workflow.draftVersion,
        ...live,
        ...(test ? { test: { passed: test.passed, cases: test.cases.length, failed: test.cases.filter((row) => !row.passed).slice(0, 6).map((row) => `${row.title}: ${row.words}`), mostMessagesToOneRecord: test.mostMessages, notes: test.notes.slice(0, 5) } } : {}),
        ...(live.published ? { goodToKnow: [...review.prerequisites, ...review.overlaps].map((row) => row.words) } : reviewWords(review)),
        steps: stepsOf(workflow),
      },
      link: openLink(workflow),
    };
  },
});

/** The steps in the order a person reads them, in the words the canvas uses. */
function stepsOf(workflow: Workflow): string[] {
  const record = triggerOf(workflow.draft.trigger.key)?.record;
  return record ? workflow.draft.steps.map((step) => { const words = stepWords(step, record); return `${step.id}: ${words.title}${words.detail ? `. ${words.detail}` : ""}`.slice(0, 220); }) : [];
}

// ── Stopping, resuming, deleting ──────────────────────────────────────────────

const CONTROLS = ["pause", "hold", "stop", "resume", "delete"] as const;
const NEEDS: Record<store.Control, WorkflowPower> = { pause: "control", hold: "control", stop: "control", resume: "resume", delete: "delete" };
const VERB: Record<store.Control, string> = { pause: "Pause", hold: "Put on hold", stop: "Stop", resume: "Resume", delete: "Delete" };

async function controlPreview(ctx: ActionCtx, input: Record<string, unknown>): Promise<{ ok: true; preview: ActionPreview; workflow: Workflow } | { ok: false; why: string }> {
  const control = input.control as store.Control;
  if (!mayWorkflow(ctx.member, ctx.role, NEEDS[control])) return { ok: false, why: POWER_WORDS[NEEDS[control]].refused };
  const found = await find(ctx, input.workflow as string);
  if (!found.ok) return found;
  const { workflow } = found;
  const open = await store.openRuns(asMemberAccess(ctx), workflow._id);
  const inside = open.active + open.held + open.needsPerson;
  const records = `${inside}${open.more ? "+" : ""} ${inside === 1 ? "record" : "records"}`;
  const words: Record<store.Control, string[]> = {
    pause: ["New records follow the Playbook instead.", inside ? `${records} inside will finish, messages included.` : "Nothing is inside now."],
    hold: ["New records follow the Playbook instead.", inside ? `${records} inside stand still, and no message goes, until someone resumes it.` : "Nothing is inside now."],
    stop: ["New records follow the Playbook instead.", inside ? `${records} inside end where they are. That can't be undone; a person follows up with them.` : "Nothing is inside now."],
    resume: [`Revision ${workflow.liveRevision ?? 0} starts for new records again.`, ...(open.held ? [`${open.held} on hold go on from where they stood.`] : [])],
    delete: [inside ? `${records} inside end where they are. That can't be undone.` : "Nothing is inside now.", "It leaves your list. Its history is kept."],
  };
  return {
    ok: true,
    workflow,
    preview: {
      summary: `${VERB[control]} “${workflow.name}”`,
      lines: words[control],
      effects: { becomesPublic: false, sendsMessages: control === "resume", spendsMoney: false, affects: [workflow.name], irreversible: inside && (control === "stop" || control === "delete") ? [`${records} inside end`] : [] },
      bindsTo: stableHash({ id: workflow._id, control, state: workflow.state, live: workflow.liveRevision ?? null }),
    },
  };
}

export const CONTROL_WORKFLOW = defineAction({
  id: "workflows.custom.control",
  tool: "control_workflow",
  domain: "workflows",
  label: "Changing whether it runs",
  description:
    "Pause, hold, stop, resume or delete one of the company's own workflows. pause: new records follow the Playbook, those inside finish. hold: those inside also stand still and nothing is sent until it is resumed; use it when something is wrong. stop: those inside end. The person approves the exact change first.",
  input: { type: "object", properties: { workflow: { type: "string", max: 80, description: "Its id or name." }, control: { type: "string", enum: CONTROLS } } },
  minimumRole: "office",
  entitlement: null,
  agents: AGENTS,
  catalogActionFor: (agent) => `${agent}.app_action`,
  companyChat: true,
  inPlans: false,
  connections: [],
  risk: "live",
  approval: "exact_preview",
  idempotency: "request_and_input",
  reversal: "A pause or a hold is undone by resuming. Records a stop or a delete ended stay ended.",
  preview: controlPreview,
  execute: async (ctx, input) => {
    const checked = await controlPreview(ctx, input);
    if (!checked.ok) return { ok: false, why: checked.why };
    const done = await store.controlWorkflow(asMemberAccess(ctx), checked.workflow, input.control as store.Control);
    if (!done.ok) return { ok: false, why: done.words };
    return { ok: true, summary: `${checked.workflow.name}: ${done.words}`, data: { workflow: checked.workflow._id, now: done.words }, link: input.control === "delete" ? { href: "/app/workflows", label: "Open Workflows" } : openLink(checked.workflow) };
  },
});

// ── Why did it, or didn't it ──────────────────────────────────────────────────

export const EXPLAIN_RUN = defineAction({
  id: "workflows.custom.explain",
  tool: "explain_workflow_run",
  domain: "workflows",
  label: "Reading the workflow's history",
  description: "What one of the company's own workflows did for one customer, applicant, visit or other record, step by step, with times and reasons: why a message went, didn't go, or what it is waiting for. Answer only from what this returns.",
  input: { type: "object", properties: { record: { type: "string", max: 120, description: "The person's or record's name, or part of it." }, workflow: { type: "string", max: 80, optional: true, description: "The workflow's id or name, when they named one." } } },
  minimumRole: "office",
  entitlement: null,
  agents: AGENTS,
  companyChat: true,
  connections: [],
  risk: "read",
  approval: "none",
  idempotency: "request_and_input",
  reversal: "Reading changes nothing.",
  execute: async (ctx, input) => {
    const only = input.workflow ? await find(ctx, input.workflow as string) : null;
    if (only && !only.ok) return { ok: false, why: only.why };
    const member = asMemberAccess(ctx);
    const said = (input.record as string).toLowerCase();
    const rows = only?.ok
      ? await ctx.db.query("customWorkflowRuns").withIndex("by_workflow_started", (q) => q.eq("workflowId", only.workflow._id)).order("desc").take(400)
      : await ctx.db.query("customWorkflowRuns").withIndex("by_company_started", (q) => q.eq("companyId", ctx.company._id)).order("desc").take(400);
    const matches = rows.filter((row) => row.record.label.toLowerCase().includes(said));
    const when = (at: number) => `${dayName(at, ctx.company.timezone)} ${clock(at, ctx.company.timezone)}`;
    const found = [];
    for (const run of matches.slice(0, 5)) {
      const workflow = await ctx.db.get(run.workflowId);
      if (!workflow || !store.mayOpen(member, workflow.draft)) continue;
      const steps = await ctx.db.query("customWorkflowSteps").withIndex("by_run_at", (q) => q.eq("runId", run._id)).take(80);
      found.push({ run, workflow, story: { record: run.record.label, workflow: workflow.name, revision: run.revision, started: when(run.startedAt), now: run.words, ...(run.nextAt && run.status === "active" ? { nextLook: when(run.nextAt) } : {}), happened: steps.map((step) => `${when(step.at)}: ${step.words}`) } });
    }
    if (!found.length) return { ok: true, summary: `No workflow history for “${input.record}”`, data: { evidence: "none", words: `None of the last ${rows.length} records in ${only?.ok ? `“${only.workflow.name}”` : "your workflows"} matches “${input.record}”. A record only starts when its trigger happens after publishing.` } };
    return { ok: true, summary: `Read what happened for ${found[0].run.record.label}`, data: { runs: found.map((row) => row.story) }, link: { href: `/app/workflows?view=runs&run=${found[0].run._id}`, label: "Open its history" } };
  },
});

export const CUSTOM_WORKFLOW_ACTIONS: readonly AppAction[] = [WORKFLOW_BLOCKS, READ_CUSTOM, BUILD_WORKFLOW, CONTROL_WORKFLOW, EXPLAIN_RUN];
