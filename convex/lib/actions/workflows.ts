/**
 * Selestial Workflows from chat (docs/workflows/07-chat-authoring.md): read and explain a workflow, prepare its
 * draft with a scoped edit, run its free Test run, and explain a Sales follow-up decision from the records. Company
 * Chat and the Dispatch, Sales and Recruiter chats reach these through the shared adapters, so a draft prepared in
 * chat is checked, saved, tested and reviewed exactly like one made on the Workflows screen (lib/workflows/authoring.ts).
 *
 * What chat can't do: publish. A draft changes nothing anyone receives; publishing stays the Owner's control in the
 * Workflows section, bound to the reviewed draft version and a passing Test run of exactly it. No sentence in a chat,
 * the model's or anyone's, is an approval.
 *
 * A scoped edit names only the settings it changes and the draft version it was made on: every other setting, and
 * every earlier edit, is kept, and a draft someone else saved in between is never overwritten (the person reads it
 * again and asks again on top of it).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { CALLOUT_AUTHORING } from "../../workflows";
import { APPLICATION_AUTHORING } from "../../workflowsRecruiter";
import { QUOTE_AUTHORING } from "../../workflowsSales";
import { memberMayUse, outsideAreaWords } from "../areas";
import { agentVerdict, verifiedPlan } from "../billing/access";
import { isFullPlan } from "../billing/catalog";
import { RECRUITER_ONLY_WORDS } from "../builders";
import type { Field } from "../chat/fields";
import { workflowsOn } from "../dispatch/coverRule";
import { FOLLOW_UP_STATUSES, type FollowUpPurpose } from "../sales/agentSchema";
import { actionDef } from "../permissionCatalog";
import { AGENT_NAMES } from "../texting/businessState";
import type { WorkflowAuthoring } from "../workflows/authoring";
import { draftOf, latestRuns, writeDraft, type Change } from "../workflows/store";
import { asMemberAccess, defineAction, errorWords, type ActionCtx, type AppAction, type Described } from "./contract";

// Each workflow's settings type differs; the actions only pass a workflow's settings back to its own functions.
type AnyAuthoring = WorkflowAuthoring<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Every workflow chat can read and draft, in the order the overview lists them. */
export const AUTHORING: readonly AnyAuthoring[] = [CALLOUT_AUTHORING, QUOTE_AUTHORING, APPLICATION_AUTHORING];

const BY_NAME: ReadonlyMap<string, AnyAuthoring> = new Map(AUTHORING.map((entry) => [entry.name, entry]));

const NOTHING_LIVE_WORDS = "Nothing anyone receives changes until the Owner publishes it from the Workflows section, after a passing Test run of exactly this draft.";

/** Why this person can't use this workflow here (plan, agent, area), or null. The same reasons its screen gives. */
function unavailable(ctx: ActionCtx, entry: AnyAuthoring): string | null {
  if (entry.area && !memberMayUse(ctx.member, ctx.role, entry.area)) return outsideAreaWords(entry.area);
  if (entry.fullPlan) {
    const plan = verifiedPlan(ctx.company);
    if (plan && !isFullPlan(plan)) return RECRUITER_ONLY_WORDS;
  }
  const verdict = agentVerdict(ctx.company, entry.contract.agent);
  return verdict.ok ? null : verdict.message;
}

const lines = (changes: { label: string; before: string; after: string }[]) => changes.map((change) => `${change.label}: ${change.before} → ${change.after}`);

const COST_WORDS = { sms: "a text message each time", email: "an email each time" } as const;

/**
 * What a change touches, from the workflow's contract: the steps it changes (the ones the map marks Changed), who
 * each belongs to and the permission it runs under, hand-offs to other agents, what those steps can cost, who it
 * can message, and who approves it. For the person to read before the draft goes to review.
 */
function reviewOf(entry: AnyAuthoring, changes: Change[]) {
  const ids = [...new Set(changes.flatMap((change) => change.steps))];
  const steps = entry.contract.steps.filter((step) => ids.includes(step.id));
  const ownerWords = (owner: string) => (owner === "person" ? "a person" : owner === "selestial" ? "Selestial" : AGENT_NAMES[owner as keyof typeof AGENT_NAMES]);
  const handoffs = steps.filter((step) => step.owner !== entry.contract.agent && step.owner !== "person" && step.owner !== "selestial");
  const costly = steps.filter((step) => step.cost !== "none");
  return {
    changedSteps: steps.map((step) => `${step.id}: ${ownerWords(step.owner)}${step.authority ? `, under “${actionDef(step.authority)?.label ?? step.authority}”` : ""}`),
    recipients: entry.contract.reaches.words,
    handoffs: handoffs.length ? handoffs.map((step) => `${step.id}: handed to ${ownerWords(step.owner)}. ${step.evidence}.`) : ["None of the changed steps hands work to another agent."],
    costs: costly.length ? costly.map((step) => `${step.id}: ${COST_WORDS[step.cost as keyof typeof COST_WORDS]}, from the company's messaging`) : ["None of the changed steps costs anything."],
    authority: `Publishing: only the Owner, in the Workflows section, after a passing Test run of exactly this draft.${steps.some((step) => step.authority) ? " Once live, each step's permission still decides whether it acts, asks first or stays off." : ""}`,
  };
}

async function current(ctx: ActionCtx, entry: AnyAuthoring) {
  const company = (await ctx.db.get(ctx.company._id))!;
  const draft = await draftOf(ctx, company._id, entry.def.key);
  const live = entry.def.live(company);
  return { company, draft, live, settings: draft ? draft.settings : live.settings };
}

/** One workflow in full: what is live, the draft and what it changes, the last Test run, readiness and what's next. */
async function detail(ctx: ActionCtx, entry: AnyAuthoring) {
  const { company, draft, live, settings } = await current(ctx, entry);
  const [runs, notes] = await Promise.all([latestRuns(ctx, company._id, entry.def.key, 1), entry.notes(ctx, company, settings)]);
  const run = runs[0] ?? null;
  const liveFingerprint = entry.def.fingerprint(live.settings);
  const stale = draft !== null && draft.basedOn.fingerprint !== liveFingerprint;
  const testedDraft = run !== null && draft !== null && run.draftId === draft._id && run.draftVersion === draft.version;
  const switchedOn = workflowsOn(company);
  const readiness = [
    switchedOn ? "Workflows are switched on for this company, so the Owner can publish." : "Workflows aren't switched on for this company yet: drafts and Test runs work, and Selestial switches publishing on when the rollout starts.",
    draft === null ? "There is no draft: what is live is the starting point." : testedDraft ? (run!.passed ? "The last Test run of this exact draft passed." : "The last Test run of this exact draft did not pass: publishing needs a passing one.") : "This draft hasn't been tested since it last changed: publishing needs a passing Test run of exactly it.",
    ...(stale ? ["What is live changed since this draft started: bring the draft up to date in the Workflows section before publishing."] : []),
    "Only the Owner publishes, from the Workflows section.",
  ];
  return {
    workflow: entry.name,
    title: entry.contract.title,
    agent: entry.agentName,
    draftVersion: draft?.version ?? 0,
    reaches: entry.contract.reaches.words,
    live: { revision: live.revision, settings: entry.words(live.settings) },
    draft: draft
      ? { settings: entry.words(draft.settings), changesFromLive: lines(entry.def.changes(live.settings, draft.settings)), stale, preparedIn: draft.origin === "chat" ? "chat" : "the Workflows section" }
      : { note: "No draft yet. Edits start from what is live." },
    lastTestRun: run ? { passed: run.passed, of: testedDraft ? `draft version ${draft!.version}` : run.fingerprint === liveFingerprint ? "what is live" : "an earlier version", cases: run.cases.map((one) => `${one.passed ? "Passed" : "Didn't pass"}: ${one.title}. ${one.words}`) } : null,
    goodToKnow: notes,
    alwaysStops: entry.contract.stops,
    readiness,
  };
}

const WORKFLOW_NAMES = AUTHORING.map((entry) => entry.name);

export const READ_WORKFLOW = defineAction({
  id: "workflows.read",
  tool: "read_workflow",
  domain: "workflows",
  label: "Reading Workflows",
  description:
    "Selestial Workflows: the operating rules owners publish for their agents (Dispatch › Cover a cleaner callout, Sales › Follow up a sent quote, Recruiter › Remind applicants to finish). Without a workflow: every workflow, who each can message, whether it has a draft, and what always stops it, for questions like which workflows can contact a customer (and how Retention's win-back waits on an open complaint). With a workflow: what is live and the draft, setting by setting, what the draft changes, its last Test run, what to know before publishing, and the draft version to pass to an edit. Read before you explain or change a workflow.",
  input: { type: "object", properties: { workflow: { type: "string", optional: true, enum: WORKFLOW_NAMES, description: "callout_cover, quote_follow_up or application_reminders. Leave out for the overview." } } },
  minimumRole: "office",
  entitlement: null,
  agents: ["dispatch", "sales", "recruiter"],
  companyChat: true,
  connections: [],
  risk: "read",
  approval: "none",
  idempotency: "request_and_input",
  reversal: "Reading changes nothing.",
  execute: async (ctx, input) => {
    const name = input.workflow as string | undefined;
    if (name) {
      const entry = BY_NAME.get(name)!;
      const blocked = unavailable(ctx, entry);
      if (blocked) return { ok: false, why: blocked };
      return { ok: true, summary: `Read “${entry.contract.title}”`, data: await detail(ctx, entry), link: { href: entry.href, label: `Open ${entry.agentName}'s Workflows` } };
    }
    const company = (await ctx.db.get(ctx.company._id))!;
    const workflows = [];
    for (const entry of AUTHORING) {
      const blocked = unavailable(ctx, entry);
      if (blocked) {
        workflows.push({ workflow: entry.name, title: entry.contract.title, agent: entry.agentName, unavailable: blocked });
        continue;
      }
      const draft = await draftOf(ctx, company._id, entry.def.key);
      const live = entry.def.live(company);
      workflows.push({
        workflow: entry.name,
        title: entry.contract.title,
        agent: entry.agentName,
        messages: entry.contract.reaches.people,
        reaches: entry.contract.reaches.words,
        publishedRevision: live.revision || null,
        live: entry.words(live.settings).map((row) => `${row.label}: ${row.value}`),
        draft: draft ? { version: draft.version, changesFromLive: lines(entry.def.changes(live.settings, draft.settings)) } : null,
        alwaysStops: entry.contract.stops,
      });
    }
    return {
      ok: true,
      summary: `Read ${workflows.length} workflows`,
      data: {
        switchedOn: workflowsOn(company),
        workflows,
        notWorkflowsYet:
          "Retention, Care, Quality, Marketing and Prospector aren't Workflows yet: their messages follow each agent's own Playbook and permissions, not a workflow here.",
        winBackAndComplaints:
          "Retention's win-back message (a return offer) already waits while a complaint is open, for every company: it can't be prepared for a customer with an open concern, and one waiting for approval is held, not sent, if a concern opens before it goes. That hold is built in, not a setting, so there is nothing to change or publish for it.",
      },
    };
  },
});

/** The edit's input, as the model sees it: the draft version it read, the settings to change, and whether to test. */
function editInput(entry: AnyAuthoring): Extract<Field, { type: "object" }> {
  return {
    type: "object",
    properties: {
      revision: { type: "number", integer: true, min: 0, optional: true, description: "Required: the draft version read_workflow (or your previous edit) returned as draftVersion; 0 when there is no draft. A draft someone saved since is never overwritten." },
      ...entry.edit,
      test: { type: "boolean", optional: true, description: "Run the free Test run on the saved draft (default true). It sends, schedules and charges nothing." },
    },
  };
}

const editedKeys = (entry: AnyAuthoring, input: Record<string, unknown>) => Object.keys(entry.edit).filter((key) => input[key] !== undefined);

function draftEffects(entry: AnyAuthoring): Described["effects"] {
  return { becomesPublic: false, sendsMessages: false, spendsMoney: false, affects: [`The draft of “${entry.contract.title}” (nothing live)`], irreversible: [] };
}

/** The scoped edit of one workflow's draft, for Company Chat and that workflow's agent. */
function editAction(entry: AnyAuthoring, catalogAction: string): AppAction {
  const title = entry.contract.title;
  return defineAction({
    id: `workflows.${entry.name}.draft`,
    tool: `draft_${entry.name}`,
    domain: "workflows",
    label: `Preparing the “${title}” draft`,
    description: `Change the draft of ${entry.agentName}'s workflow “${title}”: name only the settings the person asked to change; every other setting and every earlier edit stays as it is. Read it first with read_workflow and pass its draftVersion as revision. Saves a draft and runs the free Test run; nothing anyone receives changes until the Owner reviews and publishes it in the Workflows section. Use only values the person gave, and ask one short question when a detail that matters is unclear.`,
    input: editInput(entry),
    minimumRole: "manager",
    entitlement: entry.contract.agent,
    ...(entry.area ? { area: entry.area } : {}),
    ...(entry.fullPlan ? { fullPlan: true } : {}),
    agents: [entry.contract.agent],
    catalogAction,
    companyChat: true,
    connections: [],
    risk: "draft",
    approval: "none",
    idempotency: "request_and_input",
    reversal: "Edit the draft again, restore an earlier revision, or discard the draft in the Workflows section. Nothing is live until the Owner publishes it.",
    scope: () => entry.name,
    revision: async (ctx) => (await draftOf(ctx, ctx.company._id, entry.def.key))?.version ?? 0,
    describe: async (ctx, input) => {
      const { settings } = await current(ctx, entry);
      let next = settings;
      try {
        next = entry.apply(settings, input);
      } catch (error) {
        return { summary: `Change the “${title}” draft`, lines: [errorWords(error, "This change can't be made as asked.")], effects: draftEffects(entry) };
      }
      const changes = lines(entry.def.changes(settings, next));
      return { summary: `Change the “${title}” draft`, lines: [...(changes.length ? changes : ["No setting changes."]), `Who it can message: ${entry.contract.reaches.words}`, NOTHING_LIVE_WORDS], effects: draftEffects(entry) };
    },
    execute: async (ctx, input) => {
      const { company, draft, live, settings } = await current(ctx, entry);
      const version = draft?.version ?? 0;
      // A plan's executor checks the draft version against the plan's own before every step (lib/plans/engine.ts).
      if (ctx.origin.kind !== "plan" && input.revision === undefined) return { ok: false, why: "Read the workflow first (read_workflow) and pass its draftVersion as revision, so a newer draft is never overwritten.", data: { draftVersion: version } };
      if (ctx.origin.kind !== "plan" && input.revision !== version) {
        const who = draft ? ((await ctx.db.get(draft.updatedBy))?.name ?? "Someone") : null;
        const why = draft
          ? `${who} saved this draft since it was read (it is now version ${version}). Read it again with read_workflow, show the person what changed, and make the change on top of it.`
          : "This draft was discarded since it was read. Read the workflow again and start from what is live.";
        return { ok: false, conflict: true, why, data: { draftVersion: version } };
      }
      const keys = editedKeys(entry, input);
      const test = input.test !== false;
      if (!keys.length && !test) return { ok: false, why: "Name at least one setting to change, or ask for a Test run." };
      const member = asMemberAccess({ ...ctx, company } as ActionCtx);
      let saved = draft;
      let thisEdit: string[] = [];
      let next = settings;
      if (keys.length) {
        try {
          next = entry.def.checked(entry.apply(settings, input));
        } catch (error) {
          return { ok: false, why: errorWords(error, "This change can't be made as asked.") };
        }
        thisEdit = lines(entry.def.changes(settings, next));
        if (!thisEdit.length) return { ok: false, why: "That is how the draft already reads, so nothing was saved." };
        try {
          await writeDraft(member, entry.def, next, { expectedVersion: draft?.version ?? null, origin: "chat" });
        } catch (error) {
          return { ok: false, conflict: true, why: errorWords(error, "The draft could not be saved.") };
        }
        saved = await draftOf(ctx, company._id, entry.def.key);
      }
      const tested = test ? await entry.test(member, next, saved) : null;
      const notes = await entry.notes(ctx, company, next);
      const vsLiveChanges = entry.def.changes(live.settings, next);
      const vsLive = lines(vsLiveChanges);
      const summary = keys.length
        ? `Saved draft version ${saved!.version} of “${title}”${tested ? (tested.passed ? "; its Test run passed" : "; its Test run did not pass") : ""}`
        : `Ran the Test run of ${saved ? `draft version ${saved.version}` : "what is live"}: ${tested!.passed ? "every case passed" : "not every case passed"}`;
      return {
        ok: true,
        summary,
        data: {
          workflow: entry.name,
          title,
          draftVersion: saved?.version ?? 0,
          ...(keys.length ? { thisEdit } : {}),
          changesFromLive: vsLive.length ? vsLive : ["None: the draft reads like what is live."],
          review: reviewOf(entry, vsLiveChanges),
          settings: entry.words(next).map((row) => `${row.label}: ${row.value}`),
          ...(tested ? { testRun: { passed: tested.passed, cases: tested.cases.map((one) => `${one.passed ? "Passed" : "Didn't pass"}: ${one.title}. ${one.outcome}${one.broken.length ? ` (${one.broken.join("; ")})` : ""}`) } } : {}),
          goodToKnow: notes,
          next: `${NOTHING_LIVE_WORDS} ${workflowsOn(company) ? "" : "Workflows aren't switched on for this company yet, so publishing waits for Selestial; the draft and its Test run are kept."}`.trim(),
        },
        link: { href: entry.href, label: `Review and publish in ${entry.agentName}'s Workflows` },
      };
    },
    verify: async (ctx, input, result) => {
      if (!editedKeys(entry, input).length) return { ok: true, detail: "Only a Test run; nothing was saved." };
      const draft = await draftOf(ctx, ctx.company._id, entry.def.key);
      const expected = (result.data as { draftVersion: number }).draftVersion;
      if (!draft || draft.version !== expected) return { ok: false, detail: "The saved draft isn't the version this edit reported." };
      return { ok: true, detail: `Draft version ${draft.version} is saved.` };
    },
  });
}

export const DRAFT_CALLOUT_COVER = editAction(CALLOUT_AUTHORING, "dispatch.configure");
export const DRAFT_QUOTE_FOLLOW_UP = editAction(QUOTE_AUTHORING, "sales.configure");
export const DRAFT_APPLICATION_REMINDERS = editAction(APPLICATION_AUTHORING, "recruiter.prepare_setup");

const PURPOSE_WORDS: Record<FollowUpPurpose, string> = {
  quote: "quote reminder",
  missing_info: "asking for missing details",
  requested_date: "follow-up on a date they asked for",
  agreement: "agreement reminder",
  deposit: "deposit reminder",
  deferred: "follow-up they asked for later",
};

const STATUS_WORDS: Record<Doc<"salesFollowUps">["status"], string> = {
  scheduled: "Planned",
  sent: "Sent",
  proposed: "Prepared, waiting for approval",
  skipped: "Skipped",
  cancelled: "Cancelled",
  stopped: "Stopped",
  failed: "Failed",
};

const when = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));

export const EXPLAIN_FOLLOW_UP = defineAction({
  id: "workflows.explain_follow_up",
  tool: "explain_sales_follow_up",
  domain: "workflows",
  label: "Reading Sales' follow-up decisions",
  description:
    "Why Sales did or didn't follow up with a customer, from Sales' own records: each planned follow-up, what happened to it and when, the reason recorded, the rule it ran under (a published workflow revision or the Playbook's timing) and a link to the record. Give the customer's name as the person said it. When nothing is recorded, say there is no evidence rather than guessing.",
  input: { type: "object", properties: { customer: { type: "string", max: 120, description: "The customer's name, or part of it." } } },
  minimumRole: "office",
  entitlement: "sales",
  fullPlan: true,
  agents: ["sales"],
  companyChat: true,
  connections: [],
  risk: "read",
  approval: "none",
  idempotency: "request_and_input",
  reversal: "Reading changes nothing.",
  execute: async (ctx, input) => {
    const wanted = String(input.customer).toLowerCase();
    const rows: Doc<"salesFollowUps">[] = [];
    for (const status of FOLLOW_UP_STATUSES) {
      rows.push(...(await ctx.db.query("salesFollowUps").withIndex("by_company_status_due", (q) => q.eq("companyId", ctx.company._id).eq("status", status)).order("desc").take(200)));
    }
    const names = new Map<Id<"customers">, string>();
    for (const row of rows) if (!names.has(row.customerId)) names.set(row.customerId, (await ctx.db.get(row.customerId))?.name ?? "");
    const matches = [...names].filter(([, name]) => name.toLowerCase().includes(wanted) || name.toLowerCase().split(/\s+/).includes(wanted));
    if (!matches.length) {
      return { ok: true, summary: `No follow-ups recorded for “${input.customer}”`, data: { evidence: "none", words: `Sales has no follow-up recorded for anyone called “${input.customer}”, so there is no decision to explain. If they are a customer, their quote may not have been sent, or follow-ups may not have been planned for it.` } };
    }
    if (matches.length > 1) {
      return { ok: true, summary: `${matches.length} customers match “${input.customer}”`, data: { evidence: "ambiguous", customers: matches.map(([, name]) => name), words: "More than one customer matches. Ask which one." } };
    }
    const [customerId, name] = matches[0];
    const theirs = rows.filter((row) => row.customerId === customerId).sort((a, b) => b.dueAt - a.dueAt).slice(0, 8);
    const timezone = ctx.company.timezone;
    const decisions = [];
    for (const row of theirs) {
      const runs = await ctx.db.query("salesRuns").withIndex("by_company_opportunity", (q) => q.eq("companyId", ctx.company._id).eq("opportunityId", row.opportunityId)).order("desc").take(50);
      const run = runs.find((one) => one.followUpId === row._id) ?? null;
      decisions.push({
        what: `${PURPOSE_WORDS[row.purpose]}, ${row.attempt} of ${row.maxAttempts}`,
        status: STATUS_WORDS[row.status],
        due: when(row.dueAt, timezone),
        decidedAt: row.doneAt ? when(row.doneAt, timezone) : null,
        reason: row.stopReason ?? null,
        whyPlanned: row.reason,
        rule: row.rule ? `“Follow up a sent quote”, published revision ${row.rule.revision}` : "Sales' Playbook timing (no published workflow)",
        ...(run?.result ? { salesRecorded: run.result } : {}),
        link: { href: `/app/agents/sales/pipeline?open=${row.opportunityId}`, label: `Open ${name}'s record` },
      });
    }
    return { ok: true, summary: `Read ${decisions.length} follow-up${decisions.length === 1 ? "" : "s"} for ${name}`, data: { customer: name, decisions }, link: decisions[0].link };
  },
});

export const WORKFLOW_ACTIONS: readonly AppAction[] = [READ_WORKFLOW, DRAFT_CALLOUT_COVER, DRAFT_QUOTE_FOLLOW_UP, DRAFT_APPLICATION_REMINDERS, EXPLAIN_FOLLOW_UP];
