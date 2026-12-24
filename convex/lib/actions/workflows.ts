/**
 * Selestial Workflows from chat (docs/workflows/07-chat-authoring.md): read and explain a workflow, prepare its
 * draft with a scoped edit, run its free Test run, and explain a Sales follow-up decision from the records. Company
 * Chat and the Dispatch, Sales and Recruiter chats reach these through the shared adapters, so a draft prepared in
 * chat is checked, saved, tested and reviewed exactly like one made on the Workflows screen (lib/workflows/authoring.ts).
 *
 * Agents run the whole builder for people: they also publish, pause, resume and delete a workflow. Those change
 * what runs, so each is carried out only once the person approves its exact preview, bound to the draft version or
 * revision it acts on (the chat approval card, lib/chat/steps.ts); publishing also needs a passing Test run of exactly
 * the draft. No sentence in a chat, the model's or anyone's, is an approval.
 *
 * A scoped edit names only the settings it changes and the draft version it was made on: every other setting, and
 * every earlier edit, is kept, and a draft someone else saved in between is never overwritten (the person reads it
 * again and asks again on top of it).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { CALLOUT_AUTHORING } from "../../workflows";
import { COMPLAINT_AUTHORING } from "../../workflowsCare";
import { RETURN_OFFER_AUTHORING } from "../../workflowsRetention";
import { APPLICATION_AUTHORING } from "../../workflowsRecruiter";
import { QUOTE_AUTHORING } from "../../workflowsSales";
import { runningTestOf, stopTest } from "../../workflowsTests";
import { memberMayUse, outsideAreaWords } from "../areas";
import { agentVerdict, verifiedPlan } from "../billing/access";
import { isFullPlan } from "../billing/catalog";
import { RECRUITER_ONLY_WORDS } from "../builders";
import { stableHash, type Field } from "../chat/fields";
import { workflowsOn } from "../dispatch/coverRule";
import { FOLLOW_UP_STATUSES, type FollowUpPurpose } from "../sales/agentSchema";
import { actionDef } from "../permissionCatalog";
import { AGENT_NAMES } from "../texting/businessState";
import type { WorkflowAuthoring } from "../workflows/authoring";
import { holdWorkflow, resumeRunning, stopWorkflow } from "../workflows/running";
import { deleteWorkflow, draftOf, latestRuns, pauseOf, pauseWorkflow, writeDraft, type Change } from "../workflows/store";
import { asMemberAccess, defineAction, errorWords, type ActionCtx, type ActionPreview, type AppAction, type Described } from "./contract";

// Each workflow's settings type differs; the actions only pass a workflow's settings back to its own functions.
type AnyAuthoring = WorkflowAuthoring<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Every workflow chat can read and draft, in the order the overview lists them. */
export const AUTHORING: readonly AnyAuthoring[] = [CALLOUT_AUTHORING, QUOTE_AUTHORING, APPLICATION_AUTHORING, COMPLAINT_AUTHORING, RETURN_OFFER_AUTHORING];

const BY_NAME: ReadonlyMap<string, AnyAuthoring> = new Map(AUTHORING.map((entry) => [entry.name, entry]));

const NEW_WORK_WORDS = "New work follows the agent's Playbook as if nothing were published.";
const PLAYBOOK_WORDS = `${NEW_WORK_WORDS.slice(0, -1)}; work already started keeps the revision it started under.`;

const NOTHING_LIVE_WORDS = "Nothing anyone receives changes until the Owner publishes it, after a passing Test run of exactly this draft: in the Workflows section, or by approving the exact change here.";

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
    "Only the Owner publishes: in the Workflows section, or by approving the exact change in chat.",
  ];
  const pause = pauseOf(company, entry.def.key);
  const flight = await entry.def.inFlight(ctx, company._id);
  return {
    workflow: entry.name,
    title: entry.contract.title,
    agent: entry.agentName,
    draftVersion: draft?.version ?? 0,
    paused: pause ? `${pause.stopped ? "Stopped: the work it had started was ended." : pause.held ? "On hold: the work it had started waits until it is resumed." : "Paused: the work it had started finishes on its revision."} ${NEW_WORK_WORDS}` : null,
    underWay: pause?.held && flight.count ? `${flight.what} ${pause.stopped ? "being ended" : "on hold"}.` : flight.words,
    oneSettingTest: await testWords(ctx, company._id, entry),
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

/** The one-setting test running on this workflow, for chat: what it compares, and the id stopping it needs. */
async function testWords(ctx: ActionCtx, companyId: Id<"companies">, entry: AnyAuthoring) {
  const test = await runningTestOf(ctx, companyId, entry.def.key);
  if (!test) return null;
  return {
    testId: test._id,
    revision: test.revision,
    compares: `${test.label}: ${test.before} (what is live) against ${test.after} (the change), on half of new work each.`,
    startedAt: new Date(test.startedAt).toISOString(),
    control: `An Owner or Manager can stop it here, from its exact preview, or in the Workflows section. Starting a test and making its change the draft are the Owner's, in the Workflows section only.`,
  };
}

const WORKFLOW_NAMES = AUTHORING.map((entry) => entry.name);

export const READ_WORKFLOW = defineAction({
  id: "workflows.read",
  tool: "read_workflow",
  domain: "workflows",
  label: "Reading Workflows",
  description:
    "The five built-in Selestial Workflows (a company's own ones have their own tools): the operating rules owners publish for their agents (Dispatch › Cover a cleaner callout, Sales › Follow up a sent quote, Recruiter › Remind applicants to finish, Customer Care › Handle a client's complaint, Retention › Invite former customers back). Without a workflow: every workflow, who each can message, whether it has a draft, and what always stops it, for questions like which workflows can contact a customer (and how Retention's win-back waits on an open complaint). With a workflow: what is live and the draft, setting by setting, what the draft changes, its last Test run, what to know before publishing, and the draft version to pass to an edit. Read before you explain or change a workflow.",
  input: { type: "object", properties: { workflow: { type: "string", optional: true, enum: WORKFLOW_NAMES, description: "callout_cover, quote_follow_up, application_reminders, complaint_handling or return_offers. Leave out for the overview." } } },
  minimumRole: "office",
  entitlement: null,
  agents: ["dispatch", "sales", "recruiter", "customer-care", "retention"],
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
        paused: pauseOf(company, entry.def.key) !== null,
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
          "Quality, Marketing and Prospector have no built-in workflow: their messages follow each agent's own Playbook and permissions. A workflow the company makes itself can include them: workflow_building_blocks says how. Customer Care's complaint updates are a workflow (complaint_handling); Care's other answers follow Care Setup. Retention's return offers are a workflow (return_offers); its other work follows Retention's Playbook.",
        winBackAndComplaints:
          "Retention's win-back message (a return offer) already waits while a complaint is open, for every company: it can't be prepared for a customer with an open concern, and one waiting for approval is held, not sent, if a concern opens before it goes. That hold is built in, not a setting, so there is nothing to change or publish for it. A held offer goes back to prepared and can be submitted again once the complaint is resolved.",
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
    description: `Change the draft of ${entry.agentName}'s workflow “${title}”: name only the settings the person asked to change; every other setting and every earlier edit stays as it is. Read it first with read_workflow and pass its draftVersion as revision. Saves a draft and runs the free Test run; nothing anyone receives changes until it is published (publish_${entry.name}, which the Owner approves). Use only values the person gave, and ask one short question when a detail that matters is unclear.`,
    input: editInput(entry),
    minimumRole: "manager",
    power: "draft",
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

// ── Running the builder for people: publish, pause, hold, stop, resume, delete (docs/workflows/08-running-work.md) ──────────

type Control = "publish" | "pause" | "hold" | "stop" | "resume" | "delete";

const CONTROL_WORDS: Record<Control, { verb: string; label: string; role: "owner" | "manager" }> = {
  publish: { verb: "Publish", label: "Publishing", role: "owner" },
  pause: { verb: "Pause", label: "Pausing", role: "manager" },
  hold: { verb: "Hold", label: "Putting on hold", role: "manager" },
  stop: { verb: "Stop", label: "Stopping", role: "manager" },
  resume: { verb: "Resume", label: "Resuming", role: "owner" },
  delete: { verb: "Delete", label: "Deleting", role: "owner" },
};


function controlEffects(entry: AnyAuthoring): Described["effects"] {
  return { becomesPublic: false, sendsMessages: false, spendsMoney: false, affects: [`What ${entry.agentName} does for new work under “${entry.contract.title}”`, entry.contract.reaches.words], irreversible: [] };
}

/** Why a control can't be used now, or the preview of exactly what it does. Read again before it is carried out. */
async function controlPreview(ctx: ActionCtx, entry: AnyAuthoring, control: Control, input: Record<string, unknown>): Promise<{ ok: true; preview: ActionPreview } | { ok: false; why: string }> {
  const { company, draft, live } = await current(ctx, entry);
  const title = entry.contract.title;
  const pause = pauseOf(company, entry.def.key);
  const on = workflowsOn(company);
  // What is already under way finishes on its revision whatever this control does: the person sees it first.
  const flight = await entry.def.inFlight(ctx, company._id);
  if (control === "publish") {
    const version = input.draftVersion as number;
    if (!draft) return { ok: false, why: "There is no draft to publish. Prepare one first." };
    if (draft.version !== version) return { ok: false, why: `The draft is now version ${draft.version}. Read it again and publish what the person reviewed.` };
    if (!on) return { ok: false, why: "Workflows aren't switched on for this company yet. The draft and its Test run are kept; Selestial switches publishing on when the rollout starts." };
    if (draft.basedOn.fingerprint !== entry.def.fingerprint(live.settings)) return { ok: false, why: "What is live changed since this draft started. Bring the draft up to date in the Workflows section, test it, then publish." };
    const print = entry.def.fingerprint(draft.settings);
    const run = (await latestRuns(ctx, company._id, entry.def.key, 10)).find((row) => row.draftId === draft._id && row.draftVersion === draft.version && row.fingerprint === print);
    if (!run) return { ok: false, why: "This draft hasn't been tested since it last changed. Run its Test run first (draft the same workflow with test true)." };
    if (!run.passed) return { ok: false, why: "The last Test run of this draft didn't pass. Fix what it found and test again." };
    const changes = entry.def.changes(live.settings, draft.settings);
    if (!changes.length) return { ok: false, why: "This draft is the same as what is live, so there is nothing to publish." };
    return {
      ok: true,
      preview: {
        summary: `Publish draft version ${draft.version} of “${title}”`,
        lines: [...lines(changes), "Its Test run passed.", `Who it can message: ${entry.contract.reaches.words}`, "It applies to new work from the moment you approve; work already started keeps the revision it started under.", flight.words],
        effects: controlEffects(entry),
        bindsTo: stableHash({ draft: draft._id, version: draft.version, print, run: run._id, live: live.revision }),
      },
    };
  }
  const revision = input.revision as number;
  if (live.revision === 0) return { ok: false, why: `“${title}” isn't published, so ${entry.agentName} already follows its Playbook. There is nothing to ${control}.` };
  if (live.revision !== revision) return { ok: false, why: `Revision ${live.revision} is published now. Read the workflow again before you ${control} it.` };
  if (control === "pause" && pause) return { ok: false, why: `This workflow is already ${pause.stopped ? "stopped" : pause.held ? "on hold" : "paused"}.` };
  if (control === "hold" && (pause?.held || pause?.stopped)) return { ok: false, why: pause.stopped ? "This workflow is stopped, so there is nothing under way to hold." : "This workflow is already on hold." };
  if (control === "stop" && pause?.stopped) return { ok: false, why: "This workflow is already stopped." };
  if (control === "resume" && !pause) return { ok: false, why: "This workflow isn't paused, on hold or stopped." };
  if (control === "delete" && pause?.held) return { ok: false, why: "This workflow is on hold. Resume it to let the work on hold carry on, or stop it to end that work. Then delete it." };
  if (control === "resume" && !on) return { ok: false, why: "Workflows aren't switched on for this company yet, so a resumed workflow would still not run." };
  const what =
    control === "pause"
      ? [`Pause “${title}” (revision ${revision}).`, PLAYBOOK_WORDS, "Resuming later brings back this same revision."]
      : control === "hold"
        ? [`Put “${title}” (revision ${revision}) on hold.`, NEW_WORK_WORDS, "Work already started waits where it is, and a message already prepared doesn't go, until it is resumed."]
        : control === "stop"
          ? [`Stop “${title}” (revision ${revision}).`, NEW_WORK_WORDS, "Work already started ends now and can't be restarted. What still needs doing comes to a person."]
      : control === "resume"
        ? [`Resume “${title}”: revision ${revision}, already published, applies to new work again.`, ...(pause?.held ? ["The work on hold carries on. Each step is checked again first, and the time on hold doesn't count toward its waits."] : pause?.stopped ? ["Work that was ended stays ended."] : []), "Nothing new is published."]
        : [`Delete “${title}” (revision ${revision}).`, PLAYBOOK_WORDS, ...(draft ? [`Its draft (version ${draft.version}) is discarded too.`] : []), "Every published revision stays in the history and can be restored as a draft, tested and published again."];
  const flightWords = control === "hold" && flight.count ? `${flight.what} would wait.` : control === "stop" && flight.count ? `${flight.what} would end now.` : control === "resume" && pause?.held && flight.count ? `${flight.what} would carry on.` : pause?.held && flight.count ? `${flight.what} on hold.` : flight.words;
  const verb = control === "hold" ? `Put “${title}” on hold` : `${CONTROL_WORDS[control].verb} “${title}”`;
  return { ok: true, preview: { summary: verb, lines: [...what, flightWords], effects: controlEffects(entry), bindsTo: stableHash({ control, revision, paused: pause?.at ?? null, draft: draft?.version ?? null }) } };
}

/** One control of one workflow, for Company Chat and that workflow's agent: approved from its exact preview. */
function controlAction(entry: AnyAuthoring, control: Control, catalogAction: string): AppAction {
  const words = CONTROL_WORDS[control];
  const title = entry.contract.title;
  const input: Extract<Field, { type: "object" }> =
    control === "publish"
      ? { type: "object", properties: { draftVersion: { type: "number", integer: true, min: 1, description: "The draft version the person reviewed (read_workflow's draftVersion)." }, note: { type: "string", max: 500, optional: true, description: "A note kept with the revision." } } }
      : { type: "object", properties: { revision: { type: "number", integer: true, min: 1, description: "The published revision read_workflow returned (live.revision)." } } };
  const descriptions: Record<Control, string> = {
    publish: `Publish the reviewed draft of ${entry.agentName}'s workflow “${title}”. It needs a passing Test run of exactly that draft version; the Owner approves the exact change before it applies to new work.`,
    pause: `Pause ${entry.agentName}'s published workflow “${title}”. ${PLAYBOOK_WORDS} Approved from its exact preview.`,
    hold: `Put ${entry.agentName}'s published workflow “${title}” on hold. ${NEW_WORK_WORDS} Work already started waits, and nothing it prepared goes, until it is resumed. For "stop everything for now". Approved from its exact preview.`,
    stop: `Stop ${entry.agentName}'s published workflow “${title}” and end the work already started under it. It can't be restarted; what still needs doing comes to a person. Approved from its exact preview.`,
    resume: `Resume ${entry.agentName}'s paused, held or stopped workflow “${title}”: the revision already published applies to new work again. The Owner approves it from its exact preview.`,
    delete: `Delete ${entry.agentName}'s published workflow “${title}”. ${PLAYBOOK_WORDS} The revisions stay in the history. The Owner approves it from its exact preview.`,
  };
  return defineAction({
    id: `workflows.${entry.name}.${control}`,
    tool: `${control}_${entry.name}`,
    domain: "workflows",
    label: `${words.label} “${title}”`,
    description: descriptions[control],
    input,
    minimumRole: words.role,
    power: control === "pause" || control === "hold" || control === "stop" ? "control" : control,
    entitlement: entry.contract.agent,
    ...(entry.area ? { area: entry.area } : {}),
    ...(entry.fullPlan ? { fullPlan: true } : {}),
    agents: [entry.contract.agent],
    catalogAction,
    companyChat: true,
    connections: [],
    risk: "live",
    approval: "exact_preview",
    idempotency: "request_and_input",
    reversal:
      control === "publish"
        ? "Restore the previous revision as a draft and publish it, or pause or delete the workflow. Work already started keeps its revision."
        : control === "pause"
          ? "Resume it: the same revision applies again."
          : control === "hold"
            ? "Resume it: new work and the work on hold carry on."
            : control === "stop"
              ? "Resume it for new work. Work that was ended stays ended."
          : control === "resume"
            ? "Pause it again."
            : "Restore a revision from the history as a draft, test it and publish it.",
    scope: () => entry.name,
    revision: async (ctx) => {
      const { company, draft, live } = await current(ctx, entry);
      return stableHash({ live: live.revision, paused: pauseOf(company, entry.def.key)?.at ?? null, draft: draft?.version ?? null });
    },
    preview: (ctx, input) => controlPreview(ctx, entry, control, input),
    execute: async (ctx, input) => {
      const checked = await controlPreview(ctx, entry, control, input);
      if (!checked.ok) return { ok: false, why: checked.why };
      const company = (await ctx.db.get(ctx.company._id))!;
      const member = asMemberAccess({ ...ctx, company } as ActionCtx);
      try {
        const done =
          control === "publish"
            ? await entry.publish(member, input.draftVersion as number, input.note as string | undefined)
            : control === "pause"
              ? await pauseWorkflow(member, entry.def, input.revision as number)
              : control === "hold"
                ? await holdWorkflow(member, entry.def, input.revision as number)
                : control === "stop"
                  ? await stopWorkflow(member, entry.def, input.revision as number)
              : control === "resume"
                ? await resumeRunning(member, entry.def, input.revision as number, workflowsOn(company))
                : await deleteWorkflow(member, entry.def, input.revision as number, { [entry.rule]: undefined });
        const said: Record<Control, string> = {
          publish: `Published revision ${done.revision} of “${title}”`,
          pause: `Paused “${title}”`,
          hold: `Put “${title}” on hold`,
          stop: `Stopped “${title}”`,
          resume: `Resumed “${title}” at revision ${done.revision}`,
          delete: `Deleted “${title}”`,
        };
        return { ok: true, summary: said[control], data: { workflow: entry.name, title, revision: done.revision, ...(control === "publish" ? {} : { next: control === "resume" ? "New work follows the published revision again." : control === "hold" ? `${NEW_WORK_WORDS} Work already started waits until it is resumed.` : control === "stop" ? `${NEW_WORK_WORDS} Work already started was ended; what still needs doing is with a person.` : PLAYBOOK_WORDS }) }, link: { href: entry.href, label: `Open ${entry.agentName}'s Workflows` } };
      } catch (error) {
        return { ok: false, why: errorWords(error, `The workflow could not be ${{ publish: "published", pause: "paused", hold: "put on hold", stop: "stopped", resume: "resumed", delete: "deleted" }[control]}.`) };
      }
    },
    verify: async (ctx) => {
      const company = (await ctx.db.get(ctx.company._id))!;
      const live = entry.def.live(company);
      const paused = pauseOf(company, entry.def.key) !== null;
      const state = pauseOf(company, entry.def.key);
      const ok = control === "pause" ? paused : control === "hold" ? state?.held === true : control === "stop" ? Boolean(state?.stopped) : control === "resume" ? !paused && live.revision > 0 : control === "delete" ? live.revision === 0 && !paused : live.revision > 0;
      return { ok, detail: ok ? "The workflow's state reads as expected." : "The workflow's state isn't what this reported." };
    },
  });
}

/** Why the running test can't be stopped now, or the preview of stopping exactly it. Read again before it is carried out. */
async function stopTestPreview(ctx: ActionCtx, entry: AnyAuthoring, input: Record<string, unknown>): Promise<{ ok: true; preview: ActionPreview; test: Doc<"workflowTests"> } | { ok: false; why: string }> {
  const test = await runningTestOf(ctx, ctx.company._id, entry.def.key);
  if (!test) return { ok: false, why: `No one-setting test is running on “${entry.contract.title}”, so there is nothing to stop.` };
  if (test._id !== input.testId) return { ok: false, why: "The test running now isn't the one you read. Read the workflow again and stop the one it shows." };
  return {
    ok: true,
    test,
    preview: {
      summary: `Stop the one-setting test on “${entry.contract.title}”`,
      lines: [
        `It compares ${test.label}: ${test.before} (what is live) against ${test.after} (the change).`,
        `New work follows what is live (revision ${test.revision}) for everyone from the moment you approve.`,
        "Work already on either side finishes on it, as it started.",
        "Its results so far are kept with the test. Nothing is published, and the change doesn't become the draft.",
      ],
      effects: { becomesPublic: false, sendsMessages: false, spendsMoney: false, affects: [`Which rule new work under “${entry.contract.title}” follows`], irreversible: ["A stopped test can't be restarted; the Owner can start a new one."] },
      bindsTo: stableHash({ test: test._id, status: test.status }),
    },
  };
}

/**
 * Stops the workflow's running one-setting test, for Company Chat and that workflow's agent, approved from its exact
 * preview. Stopping only narrows what runs back to what is live, so it is a chat control; starting a test and making
 * its change the draft stay Owner-only buttons in the Workflows section (docs/workflows/15-one-setting-tests.md).
 */
function stopTestAction(entry: AnyAuthoring, catalogAction: string): AppAction {
  const title = entry.contract.title;
  return defineAction({
    id: `workflows.${entry.name}.stop_test`,
    tool: `stop_test_${entry.name}`,
    domain: "workflows",
    label: `Stopping the test on “${title}”`,
    description: `Stop the one-setting test running on ${entry.agentName}'s workflow “${title}”: new work follows what is live again, and work already on a side finishes on it. Pass the testId read_workflow returned (oneSettingTest.testId). Approved from its exact preview. Starting a test or making its change the draft can't be done from chat.`,
    input: { type: "object", properties: { testId: { type: "string", max: 64, description: "The running test's id (read_workflow's oneSettingTest.testId)." } } },
    minimumRole: "manager",
    power: "control",
    entitlement: entry.contract.agent,
    ...(entry.area ? { area: entry.area } : {}),
    agents: [entry.contract.agent],
    catalogAction,
    companyChat: true,
    connections: [],
    risk: "live",
    approval: "exact_preview",
    idempotency: "request_and_input",
    reversal: "The Owner can start a new test of the same change in the Workflows section.",
    scope: () => entry.name,
    revision: async (ctx) => {
      const test = await runningTestOf(ctx, ctx.company._id, entry.def.key);
      return stableHash({ test: test?._id ?? null });
    },
    preview: async (ctx, input) => {
      const checked = await stopTestPreview(ctx, entry, input);
      return checked.ok ? { ok: true, preview: checked.preview } : checked;
    },
    execute: async (ctx, input) => {
      const checked = await stopTestPreview(ctx, entry, input);
      if (!checked.ok) return { ok: false, why: checked.why };
      try {
        await stopTest(ctx, checked.test, ctx.member._id);
      } catch (error) {
        return { ok: false, why: errorWords(error, "The test could not be stopped.") };
      }
      return { ok: true, summary: `Stopped the test on “${title}”`, data: { workflow: entry.name, title, next: "New work follows what is live. The results so far stay on the Workflows section's Test one change panel." }, link: { href: entry.href, label: `Open ${entry.agentName}'s Workflows` } };
    },
    verify: async (ctx, input) => {
      const test = await ctx.db.get(input.testId as Id<"workflowTests">);
      const ok = test !== null && test.status === "ended";
      return { ok, detail: ok ? "The test reads as ended." : "The test still reads as running." };
    },
  });
}

const CONTROLS: readonly Control[] = ["publish", "pause", "hold", "stop", "resume", "delete"];
const controlsOf = (entry: AnyAuthoring, catalogAction: string) => [...CONTROLS.map((control) => controlAction(entry, control, catalogAction)), stopTestAction(entry, catalogAction)];

export const DRAFT_CALLOUT_COVER = editAction(CALLOUT_AUTHORING, "dispatch.configure");
export const DRAFT_QUOTE_FOLLOW_UP = editAction(QUOTE_AUTHORING, "sales.configure");
export const DRAFT_APPLICATION_REMINDERS = editAction(APPLICATION_AUTHORING, "recruiter.prepare_setup");
export const DRAFT_COMPLAINT_HANDLING = editAction(COMPLAINT_AUTHORING, "care.configure");
export const DRAFT_RETURN_OFFERS = editAction(RETURN_OFFER_AUTHORING, "retention.app_action");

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

export const WORKFLOW_CONTROLS: readonly AppAction[] = [...controlsOf(CALLOUT_AUTHORING, "dispatch.configure"), ...controlsOf(QUOTE_AUTHORING, "sales.configure"), ...controlsOf(APPLICATION_AUTHORING, "recruiter.prepare_setup"), ...controlsOf(COMPLAINT_AUTHORING, "care.configure"), ...controlsOf(RETURN_OFFER_AUTHORING, "retention.app_action")];

export const WORKFLOW_ACTIONS: readonly AppAction[] = [READ_WORKFLOW, DRAFT_CALLOUT_COVER, DRAFT_QUOTE_FOLLOW_UP, DRAFT_APPLICATION_REMINDERS, DRAFT_COMPLAINT_HANDLING, DRAFT_RETURN_OFFERS, ...WORKFLOW_CONTROLS, EXPLAIN_FOLLOW_UP];
