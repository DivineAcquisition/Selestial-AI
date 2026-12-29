/**
 * Agents' shared work on screen, state by state (convex/agentCollab.ts answers it): what each person is shown, and what is
 * never shown. The flows themselves run in a browser over the real functions (tests/collab/run.mjs).
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

import type { ConversationMessage, ConversationView } from "./words";

const NOW = Date.UTC(2027, 2, 1, 15);
let answers: Record<string, unknown> = {};
let asked: Record<string, unknown> = {};
let search = "";

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    asked[getFunctionName(ref)] = args;
    return args === "skip" ? undefined : answers[getFunctionName(ref)];
  },
  useMutation: () => async () => undefined,
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    asked[getFunctionName(ref)] = args;
    const page = answers[getFunctionName(ref)] as unknown[] | undefined;
    return { results: page ?? [], status: page ? "Exhausted" : "LoadingFirstPage", loadMore: () => undefined };
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/conversations", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => NOW }));

const { AgentConversations } = await import("./conversations");
const { ConversationDetail } = await import("./detail");
const { ConversationCard } = await import("./card");
const { ConversationsLine, ConversationsOnRecord } = await import("./on-record");
const { CollaborationSettings } = await import("./settings");
const { CollaborationSwitch } = await import("@/components/staff/collaboration-switch");
const { AgentMessages } = await import("@/components/app/agent-chat/messages");

const render = (node: React.ReactNode, role: "owner" | "manager" | "office" = "owner") => renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Harbor Home Cleaning", timezone: "America/New_York", role }}>{node}</CompanyProvider>);
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&rsquo;/g, "’")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const agent = (id: "sales" | "dispatch", name: string) => ({ kind: "agent" as const, agent: id, name });
const message = (over: Partial<ConversationMessage> = {}): ConversationMessage => ({ id: `m${Math.random()}` as never, seq: 1, kind: "answer", from: agent("dispatch", "Dispatch"), to: agent("sales", "Sales"), text: "Thursday is stronger.", at: NOW - 60_000, evidence: [], findings: [], unknowns: [], recommendation: null, actions: [], check: null, outdated: null, redacted: false, ...over });
const view = (over: Partial<ConversationView> = {}): ConversationView =>
  ({
    id: "conversation1" as never,
    subject: "Can we cover every Friday?",
    participants: ["sales", "dispatch"],
    status: "resolved",
    holder: { kind: "nobody", agent: null, name: null, you: false },
    dueAt: null,
    lastAt: NOW - 60_000,
    preview: null,
    restrictions: ["No contact yet"],
    record: null,
    mine: true,
    whose: null,
    origin: "chat",
    createdAt: NOW - 3_600_000,
    closedAt: NOW,
    outcome: "Thursday at 9 AM is the stronger option.",
    paused: false,
    off: null,
    records: [],
    requests: [],
    messages: [message()],
    earlier: false,
    waiting: [],
    approvals: [],
    milestones: [],
    follows: null,
    watches: [],
    delivery: null,
    chat: { href: "/app/chat/agent/t1" },
    may: { takePart: false, pause: false, cancel: false },
    limit: null,
    cost: null,
    ...over,
  }) as ConversationView;
const detail = (row: ConversationView | null | undefined, role: "owner" | "manager" | "office" = "owner") => {
  answers["agentCollab:get"] = row;
  return render(<ConversationDetail conversationId="conversation1" />, role);
};

beforeEach(() => {
  answers = {};
  asked = {};
  search = "";
});

describe("one conversation", () => {
  it("puts the outcome before the discussion, and says loading and closed doors plainly", () => {
    const html = text(detail(view()));
    expect(html.indexOf("Thursday at 9 AM is the stronger option.")).toBeLessThan(html.indexOf("Discussion"));
    expect(html).toContain("No contact yet");
    expect(detail(undefined)).toContain('aria-busy="true"');
    // Deleted, another company's and somebody's private chat read the same.
    expect(text(detail(null))).toContain("This conversation can’t be opened");
  });

  it("labels what a fact rests on, and withholds a record the reader can't open", () => {
    const html = detail(
      view({
        messages: [
          message({
            evidence: [
              { kind: "verified", label: "The booked visit", asOf: NOW, withheld: false, record: { table: "jobs", id: "j1", label: "Visit on Friday", href: "/app/agents/dispatch/dispatch-board?open=j1" } },
              { kind: "reported", label: "A record you can't open", asOf: NOW, withheld: true, record: null },
              { kind: "suggestion", label: "Dispatch's own note", asOf: NOW, withheld: false, record: null },
            ],
            findings: [{ metric: "fridaysFullyCovered", value: 6, outOf: 8, support: "verified" }],
            unknowns: ["No cleaner has accepted."],
          }),
        ],
      }),
    );
    for (const words of ["Checked record", "Reported", "Suggestion", "Fridays fully covered", "6 of 8", "Not confirmed: No cleaner has accepted."]) expect(text(html)).toContain(words);
    expect(html).toContain('href="/app/agents/dispatch/dispatch-board?open=j1"');
    expect(html.match(/dispatch-board/g)).toHaveLength(1);
  });

  it("keeps an answer that no longer holds, and says so; a removed one says only that", () => {
    const html = text(detail(view({ messages: [message({ outdated: { at: NOW, why: "The schedule changed after Dispatch checked it." } }), message({ text: "Removed at the person's request.", redacted: true })] })));
    expect(html).toContain("No longer holds. The schedule changed after Dispatch checked it.");
    expect(html).toContain("Removed at the person's request.");
  });

  it("offers nothing to press to someone who may only read, and the cost to the Owner alone", () => {
    const reading = detail(view({ status: "needs_you", holder: { kind: "person", agent: null, name: "Sam", you: false }, outcome: null, waiting: [{ requestId: "r1" as never, revision: 1, question: "One cleaner or two?", reason: "It depends on it.", field: "crew size", askedBy: "Sales", needs: "Dispatch", dueAt: NOW + 3_600_000, mayAnswer: false }] }), "manager");
    expect(text(reading)).toContain("The person who asked answers this.");
    for (const word of ["Send answer", "Pause", ">Cancel<", "Add a note"]) expect(reading).not.toContain(word);
    expect(text(detail(view()))).not.toContain("Model time");
    expect(text(detail(view({ cost: { dollars: 0.06, ofDollars: 3, runs: 5, questions: 1 } })))).toContain("Model time $0.06 of $3.00 · 5 agent runs · 1 question");
  });

  it("sends a decision to Approvals, and never offers to approve here", () => {
    const html = detail(view({ status: "needs_you", outcome: null, holder: { kind: "person", agent: null, name: "You", you: true }, may: { takePart: true, pause: true, cancel: true }, approvals: [{ id: "a1" as never, summary: "Text Imani the Thursday option", decideBy: NOW + 3_600_000, agent: "sales", href: "/app/approvals?open=a1" }] }));
    expect(html).toContain('href="/app/approvals?open=a1"');
    expect(html).not.toMatch(/>\s*Approve\s*</);
    expect(text(html)).toContain("One action waits for a decision in Approvals. Nothing happens until then.");
    expect(text(html)).toContain("It starts nothing, approves nothing and is never sent to a customer.");
  });

  it("never says a milestone is done for another one", () => {
    const html = text(detail(view({ status: "waiting", outcome: null, holder: { kind: "agent", agent: "sales", name: "Retention", you: false }, milestones: [{ key: "visit", label: "Corrective visit completed", state: "done", detail: "The crew reported it done.", at: NOW }, { key: "evidence", label: "Evidence reviewed", state: "waiting", detail: "Quality has not reviewed the correction yet.", at: null }, { key: "customer", label: "Customer confirmed", state: "waiting", detail: "They have not said yet.", at: null }] })));
    expect(html).toContain("Corrective visit completed · Done");
    expect(html).toContain("Evidence reviewed · Not yet");
    expect(html).toContain("Customer confirmed · Not yet");
  });
});

describe("the list, the card and the record", () => {
  const row = { ...view({ status: "needs_you", holder: { kind: "person", agent: null, name: "You", you: true }, dueAt: NOW - 3_600_000 }), record: { table: "customers", id: "c1", label: "Client Imani Brooks", href: "/app/clients?open=c1" } };

  it("asks for the view, the record and the search in the address, and says which list is empty", () => {
    answers = { "agentCollab:status": { on: true, why: null, rolledOut: true, show: true }, "agentCollab:counts": { needs_you: 2, waiting: 0, active: 0, resolved: 0, more: false }, "agentCollab:list": [] };
    search = "view=needs_you&record=customers:abc&q=friday";
    const html = text(render(<AgentConversations />));
    expect(asked["agentCollab:list"]).toMatchObject({ view: "needs_you", record: { table: "customers", id: "abc" }, search: "friday" });
    expect(html).toContain("Nothing matches");
    search = "view=needs_you";
    expect(text(render(<AgentConversations />))).toContain("Nothing needs you");
    search = "";
    answers["agentCollab:status"] = { on: false, why: "The Owner has switched off agents working together.", rolledOut: true, show: true };
    expect(text(render(<AgentConversations />))).toContain("Open questions are kept here and go on when it is switched on again.");
  });

  it("shows on a row who goes next, how late it is and its record", () => {
    answers = { "agentCollab:forRecord": [row] };
    const html = render(<ConversationsOnRecord table="customers" id="c1" />);
    for (const words of ["Needs you", "Next: you", "1 h overdue", "Client Imani Brooks"]) expect(text(html)).toContain(words);
    expect(html).toContain('href="/app/agents/conversations?open=conversation1"');
    answers["agentCollab:forRecord"] = [];
    expect(render(<ConversationsOnRecord table="customers" id="c1" />)).toBe("");
  });

  it("shows nothing at all for a company that doesn't have it", () => {
    answers = { "agentCollab:status": { on: false, why: "Selestial has switched off agents working together for this company.", rolledOut: false, show: false }, "agentCollabWork:settings": { rolledOut: false } };
    expect(render(<ConversationsLine />)).toBe("");
    expect(asked["agentCollab:counts"]).toBe("skip");
    expect(render(<CollaborationSettings />)).toBe("");
    answers = { "agentCollab:card": null };
    expect(render(<ConversationCard conversationId="x" />)).toBe("");
  });

  it("draws one card for one conversation in a chat, under the latest thing said about it", () => {
    answers = { "agentCollab:card": { ...row, parts: [], waiting: [], approvals: 0 } };
    const run = (id: string) => ({ id, status: "done", trigger: "manual", result: `Answer ${id}`, error: null, live: null, startedAt: NOW, finishedAt: NOW, steps: [], collabId: "conversation1" });
    const base = { via: null, images: [], files: [], held: [], context: null, contextRefs: [], createdAt: NOW, collabId: null };
    const html = render(<AgentMessages view={{ kind: "chat", agent: "sales", messages: [{ ...base, id: "1", role: "user", text: "Fridays?", run: { ...run("one"), status: "waiting_reply" } }, { ...base, id: "2", role: "agent", text: "Dispatch answered.", collabId: "conversation1", run: run("two") }] } as never} />);
    expect(html.match(/aria-label="Agent conversation"/g)).toHaveLength(1);
    expect(html.indexOf('aria-label="Agent conversation"')).toBeGreaterThan(html.indexOf("Answer two"));
  });
});

describe("the switches", () => {
  const settings = { rolledOut: true, stopped: false, platformStopped: false, why: null, budgetDollars: 3, maxBudgetDollars: 3, runs: 16, notify: "decisions", mayChange: true, agents: [{ agent: "sales", name: "Sales", ok: true, why: null }, { agent: "marketing", name: "Marketing", ok: false, why: "This agent is paused." }] };

  it("says what off keeps, who can't answer and why, and who may change it", () => {
    answers = { "agentCollabWork:settings": settings };
    const html = text(render(<CollaborationSettings />));
    expect(html).toContain("Open questions are kept and go on when it is back on, and approvals already waiting are decided as before.");
    expect(html).toContain("Marketing: This agent is paused.");
    expect(html).not.toContain("Sales:");
    answers = { "agentCollabWork:settings": { ...settings, mayChange: false } };
    expect(text(render(<CollaborationSettings />, "manager"))).toContain("Only the company’s Owner can change these.");
    render(<CollaborationSettings />, "office");
    expect(asked["agentCollabWork:settings"]).toBe("skip");
  });

  it("starts on in the staff console, with counts and never a word of what was asked", () => {
    answers = { "agentCollabWork:staffStatus": { enabled: true, stopped: false, paused: false, changedAt: null, by: null, note: null, conversations: 0, requests: 0, unanswered: 0, open: 0, states: {}, medianAnswerMs: null, rechecks: 0, retries: 0, needsPerson: 0, deliveries: { waiting: 0, blocked: 0, suppressed: 0, retried: 0 }, watching: 0, costMicros: null, costByAgent: null } };
    const html = text(render(<CollaborationSwitch companyId={"c" as never} />));
    expect(html).toContain("On, as for every company unless it is switched off here.");
    expect(html).toContain("Switch off");
    expect(html).not.toContain("Model cost");
  });
});
