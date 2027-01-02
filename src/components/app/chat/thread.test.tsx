/**
 * "Ask Selestial AI" anywhere in the app opens Chat with words waiting; it is a button inside the workspace and nothing
 * outside it. A handoff in a reply is one link to the agent's own conversation.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const answers: Record<string, unknown> = {};
const pushed: string[] = [];
vi.mock("convex/react", () => ({ useQuery: (ref: Parameters<typeof getFunctionName>[0]) => answers[getFunctionName(ref)], useMutation: () => async () => undefined }));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/chat/general123", useRouter: () => ({ push: (href: string) => pushed.push(href), replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { ChatContextValue } = await import("./chat-context");
const { ConversationBody } = await import("./thread");
const { AskAbout } = await import("@/components/app/agentic");

type Store = NonNullable<React.ContextType<typeof ChatContextValue>>;
const render = (node: React.ReactNode, value: Store | null) =>
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role: "owner" }}>
      <ChatContextValue.Provider value={value}>{node}</ChatContextValue.Provider>
    </CompanyProvider>,
  );

describe("a conversation with Selestial AI", () => {
  it("Ask Selestial is a named button inside the workspace and nothing outside it", () => {
    expect(render(<AskAbout prompt="Help" />, { ask: () => undefined } as unknown as Store)).toContain("Ask Selestial AI</button>");
    expect(render(<AskAbout prompt="Help" />, null)).toBe("");
  });

  it("shows work handed to an agent as one link to that conversation, with the way back in it", () => {
    const step = { stepId: "s1", tool: "hand_to_agent", agent: null, status: "done", summary: "Dispatch is on it.", preview: null, link: { href: "/app/agents/chat?agent=dispatch&thread=thread1234", label: "Open chat with Dispatch" }, record: null, result: JSON.stringify({ agent: "dispatch", name: "Dispatch", threadId: "thread1234" }), mine: true };
    answers["chat:thread"] = {
      conversation: { conversationId: "general123", title: "Friday", state: "completed", pinned: false, shelf: "active", updatedAt: 1, createdAt: 1 },
      modelKey: "x",
      run: { status: "completed", stopping: false, error: null, canRetry: false },
      messages: [{ messageId: "m1", role: "assistant", status: "complete", answeredBy: null, text: null, parts: [{ kind: "step", stepId: "s1" }, { kind: "text", text: "Dispatch is looking." }], contextRefs: [], attachments: [], createdAt: 1 }],
      steps: { s1: step },
      artifacts: {},
      agreements: {},
    };
    answers["agentChat:thread"] = { messages: [{ run: { status: "done", result: "Maria can take it." } }] };
    const html = render(<ConversationBody conversationId="general123" onChoice={() => undefined} hub />, { openPlan: () => undefined } as unknown as Store);
    expect(html.match(/href="[^"]*thread1234[^"]*"/g)).toEqual(['href="/app/chat/agent/thread1234?from=%2Fapp%2Fchat%2Fgeneral123"']);
    expect(html).toContain("Maria can take it.");
    expect(html).toContain("Selestial AI");
    expect(pushed).toEqual([]);
  });

  it("offers the earlier messages of a long chat, and says when it goes back further than can be shown", () => {
    const body = () => render(<ConversationBody conversationId="general123" onChoice={() => undefined} hub />, { openPlan: () => undefined } as unknown as Store);
    const thread = answers["chat:thread"] as object;
    expect(body()).not.toContain("Show earlier messages");
    answers["chat:thread"] = { ...thread, earlier: "more" };
    expect(body()).toContain("Show earlier messages</button>");
    answers["chat:thread"] = { ...thread, earlier: "older" };
    expect(body()).toContain("This chat goes further back than is shown here.");
    answers["chat:thread"] = thread;
  });
});
