/**
 * The Workflows page and editor in the real app frame, over a small stand-in for the server that keeps drafts, versions
 * and runs in this tab. It uses the same checks, edits and test the real server does (convex/lib/workflows/custom), so
 * what a check or a screenshot shows is how the product answers; only the storing and the chat's own words are made up.
 * Every person and company here is fictional.
 */
import { useSyncExternalStore } from "react";

import { ChatProvider } from "@/components/app/chat/chat-context";
import { AppShell } from "@/components/app/shell";
import { Sidebar, SidebarStateProvider } from "@/components/app/sidebar";
import { WorkflowsHub } from "@/components/app/workflows/hub/hub";
import { WorkflowScreen } from "@/components/app/workflows/studio/screen";

import { ACTIONS, AGENT_LABELS, RECORD_TYPES, triggerOf } from "../../convex/lib/workflows/custom/catalog";
import { checkDefinition } from "../../convex/lib/workflows/custom/check";
import { agentsOf, changesBetween, publicationOf } from "../../convex/lib/workflows/custom/describe";
import { applyEdits, EMPTY, type Edit } from "../../convex/lib/workflows/custom/edit";
import { COMMERCIAL_FOLLOW_UP, RECRUITER_REMINDER } from "../../convex/lib/workflows/custom/fixtures";
import { draftingOf, resultsOf, type RunFacts } from "../../convex/lib/workflows/custom/results";
import { testWorkflow } from "../../convex/lib/workflows/custom/simulate";
import { templateOf } from "../../convex/lib/workflows/custom/templates";
import { definitionKey, type Definition, type Layout } from "../../convex/lib/workflows/custom/types";

type State = "draft" | "live" | "paused" | "held" | "stopped" | "deleted";
type Revision = { revision: number; name: string; definition: Definition; key: string; at: number; via: "person" | "ai"; note: string | null; changes: ReturnType<typeof changesBetween> };
type Row = { id: string; name: string; state: State; draft: Definition; version: number; layout: Layout; layoutVersion: number; locked: string[]; live: number | null; revisions: Revision[]; test: { key: string; passed: boolean; at: number } | null; via: "person" | "ai"; by: string; at: number; runs: { active: number; held: number; needsPerson: number; more: boolean } };
type Message = { messageId: string; role: "user" | "assistant"; status: string; answeredBy: null; text: string | null; parts: { kind: "text"; text: string }[]; contextRefs: []; attachments: []; createdAt: number };
type Chat = { id: string; workflowId: string | null; messages: Message[]; running: boolean };
type Win = Window & { __answers: Record<string, unknown>; __afterCall?: Record<string, (answers: Record<string, unknown>, args: never) => unknown>; __notify?: () => void; __studio?: unknown };

const POWERS = ["view", "draft", "test", "publish", "control", "resume", "delete"];
const NOW = Date.UTC(2027, 2, 4, 15, 20);
const HOUR = 3_600_000;
const NO_RUNS = { active: 0, held: 0, needsPerson: 0, more: false };

const rows: Row[] = [];
const chats: Chat[] = [];
let count = 0;
function add(name: string, draft: Definition, more: Partial<Row> = {}): Row {
  const row: Row = { id: `wf${(count += 1)}`, name, state: "draft", draft, version: 1, layout: { positions: {}, collapsed: [] } as unknown as Layout, layoutVersion: 0, locked: [], live: null, revisions: [], test: null, via: "person", by: "Morgan Hale", at: NOW - count * HOUR, runs: NO_RUNS, ...more };
  rows.push(row);
  return row;
}
function publish(row: Row, via: "person" | "ai" = "person", at = NOW) {
  const before = row.revisions[0]?.definition ?? null;
  row.revisions.unshift({ revision: (row.revisions[0]?.revision ?? 0) + 1, name: row.name, definition: row.draft, key: definitionKey(row.draft), at, via, note: null, changes: changesBetween(before, row.draft) });
  row.live = row.revisions[0].revision;
  row.state = "live";
}
const find = (id: string) => rows.find((row) => row.id === id && row.state !== "deleted");

/** Each screen's sample: `?company=new` has none of its own yet; `?role=` is the harness's. */
function seed(kind: string) {
  if (kind === "new") return;
  const recruiter = add("Remind unfinished applicants", RECRUITER_REMINDER, { runs: { active: 3, held: 0, needsPerson: 1, more: false } });
  recruiter.test = { key: definitionKey(recruiter.draft), passed: true, at: NOW - 30 * HOUR };
  publish(recruiter, "person", NOW - 29 * HOUR);
  const quote = add("Follow up commercial quotes", COMMERCIAL_FOLLOW_UP, { runs: { active: 2, held: 0, needsPerson: 0, more: false }, by: "Morgan Hale" });
  quote.test = { key: definitionKey(quote.draft), passed: true, at: NOW - 60 * HOUR };
  publish(quote, "ai", NOW - 59 * HOUR);
  const changed = applyEdits({ name: quote.name, definition: quote.draft }, [{ op: "edit_step", stepId: "wait2", wait: { amount: 4, unit: "business_days" } }]);
  if (changed.ok) Object.assign(quote, { draft: changed.draft.definition, version: 2 });
  add("Untitled workflow", EMPTY);
  // Published before a step that asks an agent could wait for it: it says nothing about it, and goes on straight away.
  const walkthrough = templateOf("schedule_walkthrough");
  if (walkthrough?.status === "ready") add("Offer walkthroughs", { ...walkthrough.definition, steps: walkthrough.definition.steps.map((step) => (step.kind === "action" && step.action === "team.ask_agent" ? { ...step, inputs: { agent: step.inputs!.agent, note: step.inputs!.note } } : step)) });
}

const agentsFor = (row: Row) => agentsOf(row.draft).map((key) => ({ key, name: AGENT_LABELS[key] ?? key }));
const testOf = (row: Row) => (row.test && row.test.key === definitionKey(row.draft) ? row.test : null);

/** 10:02 AM in Chicago, so the 24-hour wait ends at 10:02 the next day, five minutes after the application came in. */
const RUN_AT = Date.UTC(2027, 2, 3, 16, 2);
const runRow = () => {
  const row = rows[0];
  return { id: "run1", workflowId: row?.id, workflow: row?.name, revision: 1, record: { kind: "application", label: "Riley Example, weekend cleaner" }, agent: { key: "recruiter", name: "Recruiter" }, status: "stopped", doing: null, words: "Skipped at 10:02 am because the application was submitted at 9:57 am.", startedAt: RUN_AT, updatedAt: RUN_AT + 25 * HOUR, endedAt: RUN_AT + 24 * HOUR, nextAt: null };
};
/** Marketing works on it and has asked Dispatch something first. */
const agentRow = () => ({ ...runRow(), id: "run3", record: { kind: "client", label: "Dana Example" }, status: "active", doing: "agent", words: "Marketing is waiting for an answer to go on.", endedAt: null, nextAt: RUN_AT + 3 * 24 * HOUR });
const waitingRow = () => ({ ...runRow(), id: "run2", record: { kind: "application", label: "Jamie Sample, office cleaner" }, status: "needs_person", words: "The email address couldn't be reached. Nothing was sent again.", endedAt: null });

function sync() {
  const answers = (window as unknown as Win).__answers;
  const shown = rows.filter((row) => row.state !== "deleted");
  answers["workflowStudio:list"] = {
    workflows: shown.map((row) => {
      const trigger = triggerOf(row.draft.trigger.key);
      return { id: row.id, name: row.name, state: row.state, trigger: trigger ? { key: trigger.key, label: trigger.label, record: RECORD_TYPES[trigger.record].label } : null, agents: agentsFor(row), steps: row.draft.steps.length, revision: row.live, unpublished: row.live !== null && row.revisions[0].key !== definitionKey(row.draft), runs: row.runs, lastRunAt: row.runs.active ? NOW - HOUR : null, updatedAt: row.at, updatedVia: row.via };
    }),
    powers: POWERS,
    runs: null,
  };
  answers["workflowStudio:availability"] = ACTIONS.map((action) => ({ key: action.key, state: action.status !== "supported" ? "unavailable" : "ready", why: action.status !== "supported" ? (action.why ?? null) : null, href: null }));
  answers["workflowStudio:attention"] = rows.length ? [{ key: "d1", kind: "decision", workflowId: rows[0].id, workflow: rows[0].name, words: waitingRow().words, who: "Anyone who can pause, hold and stop workflows", records: 1, more: false, runs: [{ id: "run2", label: waitingRow().record.label }], next: { label: "Decide", href: "/app/workflows?view=runs&run=run2" } }] : [];
  answers["workflowStudio:runs"] = { rows: rows.length ? [waitingRow(), agentRow(), runRow()] : [], next: null };
  const step = (id: string, stepId: string | null, words: string, at: number, exit: string | null = null) => ({ id, stepId, kind: "arrived", words, exit, at, by: null, message: null, approval: null, task: null, agentRun: null, conversation: null as string | null });
  const run = new URLSearchParams(location.search).get("run");
  const base = run === "run2" ? waitingRow() : run === "run3" ? agentRow() : runRow();
  if (rows.length)
    answers["workflowStudio:run"] = {
      ...base,
      workflowState: "live",
      at: run === "run2" ? "remind" : "wait",
      heldAlone: false,
      href: "/app/agents/recruiter/applicants",
      definition: RECRUITER_REMINDER,
      layout: null,
      steps:
        run === "run2"
          ? [step("s1", "wait", "Waiting 24 hours.", RUN_AT), step("s2", "ready", "They can still finish: the job is open and the link works.", RUN_AT + 24 * HOUR, "yes"), { ...step("s3", "remind", "The reminder couldn't be sent.", RUN_AT + 24 * HOUR), message: { id: "m1", status: "failed", words: "Failed", problem: "The address doesn't exist", channel: "email", at: null } }]
          : run === "run3"
            ? [{ ...step("s1", null, "Marketing is working on it.", RUN_AT), agentRun: "ar1", conversation: "conversation1" }]
            : [step("s1", "wait", "Waiting 24 hours.", RUN_AT), step("s2", "wait", "The application was submitted at 9:57 am, so the reminder was skipped.", RUN_AT + 24 * HOUR)],
      can: run === "run2" ? { decide: true, skip: true, hold: false, resume: false, end: true } : { decide: false, skip: false, hold: false, resume: false, end: false },
    };
  const row = find(decodeURIComponent(location.pathname.split("/")[3] ?? ""));
  if (row) {
    const test = testOf(row);
    const live = row.revisions.find((one) => one.revision === row.live) ?? null;
    answers["workflowStudio:get"] = { id: row.id, name: row.name, state: row.state, draft: row.draft, version: row.version, key: definitionKey(row.draft), layout: row.layout, layoutVersion: row.layoutVersion, locked: row.locked, agents: agentsFor(row), live: live ? { revision: live.revision, publishedAt: live.at, same: live.key === definitionKey(row.draft) } : null, test: test ? { id: "t", passed: test.passed, at: test.at } : null, runs: row.runs, updated: { by: row.by, at: row.at, via: row.via, mine: row.via === "person" }, company: { name: "Alpha Cleaning", timezone: "America/Chicago" }, ai: Object.fromEntries(["recruiter", "sales", "customer-care", "retention"].map((agent) => [agent, { ready: true, credits: 1, why: null }])), powers: POWERS };
    answers["workflowStudio:assistant"] = { conversationId: chats.find((chat) => chat.workflowId === row.id)?.id ?? null };
    const problems = checkDefinition(row.draft, row.name);
    const wrong = problems.find((one) => one.level === "error");
    const next = wrong ? wrong.words : live && live.key === definitionKey(row.draft) ? "Nothing has changed since you published." : !test ? "Run the test on this version." : !test.passed ? "The test found something to fix." : null;
    answers["workflowStudio:review"] = { version: row.version, name: row.name, problems, publication: publicationOf(row.draft), prerequisites: [], overlaps: row.name === "Remind unfinished applicants" ? [{ blocks: false, words: "Recruiter's Playbook reminders stand aside for applicants in this workflow.", workflowId: null }] : [], changes: changesBetween(live?.definition ?? null, row.draft), firstPublish: !live, inside: row.runs.active, aiCredits: null, test: test ? { id: "t", passed: test.passed, at: test.at } : null, ready: next === null, next };
    answers["workflowStudio:revisions"] = row.revisions.map((one) => ({ revision: one.revision, name: one.name, live: one.revision === row.live, changes: one.changes, note: one.note, by: "Morgan Hale", via: one.via, at: one.at, restoredFrom: null, definition: one.definition }));
    answers["workflowStudio:results"] = resultsFor(row);
  }
  const chat = chats.find((one) => one.running) ?? chats.at(-1);
  answers["workflowStudio:madeIn"] = chat?.workflowId ?? null;
  answers["chat:thread"] = chat ? { conversation: { conversationId: chat.id }, modelKey: "m", run: { status: chat.running ? "running" : "completed", stopping: false, error: null, canRetry: false }, messages: chat.messages, steps: {}, artifacts: {}, agreements: {} } : undefined;
}

/** Made-up records that went through a published workflow, counted by the server's own code. */
function resultsFor(row: Row) {
  const kind = triggerOf(row.draft.trigger.key)?.record ?? "application";
  const ended = kind === "application" ? "They submitted the application" : "The proposal was accepted";
  const one = (n: number, status: RunFacts["status"], words: string, more: Partial<RunFacts> = {}): RunFacts => ({
    recordId: `r${n}`,
    revision: n > 4 ? row.revisions.length : 1,
    status,
    words,
    record: { kind, id: `r${n}`, label: `Record ${n}` },
    state: { messages: status === "completed" ? 1 : 0 },
    ...(status === "completed" ? { goal: n % 2 === 0, tally: { delivered: 1, waits: 1 } } : status === "stopped" ? { goal: true, tally: { waits: 1 } } : {}),
    ...more,
  });
  const rows = !row.revisions.length || row.runs === NO_RUNS ? [] : [
    one(1, "completed", "Finished"),
    one(2, "completed", "Finished"),
    one(3, "stopped", `${ended} at 9:57 am`),
    one(4, "stopped", `${ended} at 4:12 pm`),
    one(5, "completed", "Finished"),
    one(6, "completed", "Finished"),
    one(7, "active", "Waiting"),
    one(8, "needs_person", "The email was refused", { tally: { failed: 1 } }),
    one(9, "skipped", "Another workflow has this record"),
  ];
  return {
    more: false,
    all: resultsOf(rows),
    versions: [...new Set(rows.map((r) => r.revision))].sort((a, b) => b - a).map((revision) => ({ revision, results: resultsOf(rows.filter((r) => r.revision === revision)) })),
    drafting: draftingOf({ createdAt: NOW - 90 * HOUR }, [{ passed: false, at: NOW - 89.9 * HOUR }, { passed: true, at: NOW - 89.8 * HOUR }], row.revisions.length),
  };
}

const said = (chat: Chat, role: Message["role"], text: string) => chat.messages.push({ messageId: `${chat.id}-${chat.messages.length}`, role, status: "complete", answeredBy: null, text: role === "user" ? text : null, parts: role === "user" ? [] : [{ kind: "text", text }], contextRefs: [], attachments: [], createdAt: NOW });
const refresh = () => {
  sync();
  (window as unknown as Win).__notify?.();
};

type EditArgs = { workflowId: string; version: number; edits: Edit[] };
function change(row: Row, edits: Edit[], via: "person" | "ai", by = "Morgan Hale") {
  const made = applyEdits({ name: row.name, definition: row.draft }, edits);
  if (!made.ok) return { ok: false, code: "refused", at: 0, words: made.problem };
  Object.assign(row, { name: made.draft.name, draft: made.draft.definition, version: row.version + 1, via, by, at: NOW });
  return { ok: true, version: row.version, at: NOW };
}

export function prepareStudio() {
  const params = new URLSearchParams(location.search);
  seed(params.get("company") ?? "");
  const open = params.get("open");
  history.replaceState(null, "", open ? `/app/workflows/${open}` : `/app/workflows${params.get("view") ? `?view=${params.get("view")}` : ""}`);
  // Before the screens read the new address, so they find the answers for it.
  window.addEventListener("harness:locationchange", sync, true);
  window.addEventListener("popstate", sync, true);
  document.addEventListener("click", (event) => {
    const link = (event.target as Element).closest("a");
    if (!link || event.defaultPrevented || link.origin !== location.origin) return;
    event.preventDefault();
    history.pushState(null, "", link.href);
  });
  const win = window as unknown as Win;
  win.__studio = { rows, teammate: (id: string, edits: Edit[]) => (change(find(id)!, edits, "person", "Dana Office"), refresh()), quiet: (id: string, edits: Edit[]) => void change(find(id)!, edits, "person", "Dana Office") };
  win.__afterCall = {
    ...win.__afterCall,
    "workflowStudio:edit": (_, args: EditArgs) => {
      const row = find(args.workflowId)!;
      if (row.version !== args.version) {
        // The real server pushes the newer version to every open screen.
        setTimeout(refresh, 50);
        return { ok: false, code: "conflict", at: NOW, words: `${row.by} saved a newer version.` };
      }
      const answer = change(row, args.edits, "person");
      sync();
      return answer;
    },
    "workflowStudio:saveLayout": (_, args: { workflowId: string; layout: Layout }) => {
      const row = find(args.workflowId)!;
      Object.assign(row, { layout: args.layout, layoutVersion: row.layoutVersion + 1 });
      sync();
    },
    "workflowStudio:setLocked": (_, args: { workflowId: string; steps: string[] }) => {
      find(args.workflowId)!.locked = args.steps;
      sync();
    },
    "workflowStudio:test": (_, args: { workflowId: string }) => {
      const row = find(args.workflowId)!;
      const result = testWorkflow(row.draft, row.name, { company: "Alpha Cleaning" });
      row.test = { key: definitionKey(row.draft), passed: result.passed, at: NOW };
      sync();
      return { ok: true, testId: "t", result, at: NOW };
    },
    "workflowStudio:publish": (_, args: { workflowId: string }) => {
      const row = find(args.workflowId)!;
      publish(row);
      sync();
      return { ok: true, revision: row.live };
    },
    "workflowStudio:create": (_, args: { template?: string; copyOf?: string }) => {
      const template = args.template ? templateOf(args.template) : undefined;
      const from = args.copyOf ? find(args.copyOf) : undefined;
      const row = template?.status === "ready" ? add(template.name, template.definition) : from ? add(`${from.name} copy`, from.draft) : add("Untitled workflow", EMPTY);
      sync();
      return { id: row.id };
    },
    "workflowStudio:restore": (_, args: { workflowId: string; revision: number }) => {
      const row = find(args.workflowId)!;
      const answer = change(row, [{ op: "replace", definition: row.revisions.find((one) => one.revision === args.revision)!.definition }], "person");
      sync();
      return answer;
    },
    "workflowStudio:control": (_, args: { workflowId: string; change: "pause" | "hold" | "stop" }) => {
      const row = find(args.workflowId)!;
      row.state = args.change === "pause" ? "paused" : args.change === "hold" ? "held" : "stopped";
      if (args.change === "hold") row.runs = { ...NO_RUNS, held: row.runs.active };
      if (args.change === "stop") row.runs = NO_RUNS;
      sync();
      return { ok: true, words: args.change === "hold" ? "On hold. 3 records inside won't move until you resume. New ones follow the Playbook." : "Done." };
    },
    "workflowStudio:resume": (_, args: { workflowId: string }) => {
      find(args.workflowId)!.state = "live";
      sync();
      return { ok: true, words: "Live again for new ones." };
    },
    "workflowStudio:remove": (_, args: { workflowId: string }) => {
      find(args.workflowId)!.state = "deleted";
      sync();
      return { ok: true, words: "Deleted. Its history is kept." };
    },
    "workflowStudio:decide": () => ({ ok: true, words: "Trying that step again. Everything is checked first." }),
    "chat:send": (_, args: { conversationId?: string; text: string; origin?: { workflowId?: string } }) => {
      let chat = chats.find((one) => one.id === args.conversationId);
      if (!chat) chats.push((chat = { id: `chat${chats.length + 1}`, workflowId: args.origin?.workflowId ?? null, messages: [], running: false }));
      const mine = chat;
      said(mine, "user", args.text);
      mine.running = true;
      sync();
      setTimeout(() => {
        mine.running = false;
        const row = mine.workflowId ? find(mine.workflowId) : undefined;
        if (row) {
          const wait = row.draft.steps.find((step) => step.kind === "wait");
          if (wait) change(row, [{ op: "edit_step", stepId: wait.id, wait: { amount: 48, unit: "hours" } }], "ai");
          said(mine, "assistant", "I made the first wait 48 hours instead of 24. The draft passed its test. Nothing live has changed.");
        } else {
          const twice = applyEdits({ name: "", definition: RECRUITER_REMINDER }, [
            { op: "add_step", step: { id: "again", kind: "wait", wait: { amount: 48, unit: "hours" }, next: null }, after: "remind" },
            { op: "add_step", step: { id: "remind_2", kind: "action", action: "recruiter.email_application_reminder", title: "Second reminder", control: "automatic", next: null, onFailure: "person" }, after: "again" },
            { op: "edit_step", stepId: "ready", when: { match: "all", conditions: [{ fact: "role_open", op: "is", value: true }, { fact: "link_works", op: "is", value: true }, { fact: "email_works", op: "is", value: true }] } },
            { op: "edit_step", stepId: "done", note: "Both reminders went. The applicant decides what happens next." },
            { op: "settings", maxMessages: 2 },
          ] as Edit[]);
          if (!twice.ok) throw new Error(twice.problem);
          const made = add("Remind unfinished applicants", twice.draft.definition, { via: "ai", at: NOW });
          made.test = { key: definitionKey(made.draft), passed: true, at: NOW };
          mine.workflowId = made.id;
          said(mine, "assistant", "I built it as a draft. 24 hours after the link goes out, Selestial checks that the job is open and the link works, then sends a reminder, and a second one 48 hours later. It stops as soon as they finish or withdraw. It passed its test. Nothing is live until you publish it.");
        }
        refresh();
      }, 500);
      return { conversationId: mine.id };
    },
  };
  sync();
}

const subscribe = (listener: () => void) => {
  window.addEventListener("harness:locationchange", listener);
  return () => window.removeEventListener("harness:locationchange", listener);
};
export function StudioDemo() {
  const path = useSyncExternalStore(subscribe, () => location.pathname);
  const id = path.split("/")[3];
  return (
    <ChatProvider companyId="c" userId="u">
      <SidebarStateProvider userId="u" companyId="c">
        <AppShell company="Alpha Cleaning" sidebar={(close) => <Sidebar company="Alpha Cleaning" companyId="c" businesses={[]} onSwitchBusiness={() => undefined} role="owner" onNavigate={close} />}>
          {id ? <WorkflowScreen workflowId={decodeURIComponent(id)} /> : path === "/app/workflows" ? <WorkflowsHub /> : <p>Went to {path}</p>}
        </AppShell>
      </SidebarStateProvider>
    </ChatProvider>
  );
}
