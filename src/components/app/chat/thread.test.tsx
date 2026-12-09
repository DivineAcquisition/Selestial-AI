/**
 * A new chat opened from "Ask Selestial" shows the prepared message in the composer and the page's own starters.
 * Nothing is sent: the person reads it and sends it themselves. Outside the workspace, Ask Selestial renders nothing.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const sent: unknown[] = [];
vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: () => async (args: unknown) => (sent.push(args), { conversationId: "x" }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/clients", useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { ChatContextValue } = await import("./chat-context");
const { ChatThread } = await import("./thread");
const { AskAbout } = await import("@/components/app/agentic");

type Store = NonNullable<React.ContextType<typeof ChatContextValue>>;
const store = (over: Partial<Store>): Store =>
  ({
    conversationId: null,
    setConversationId: () => undefined,
    panelOpen: true,
    openPanel: () => undefined,
    closePanel: () => undefined,
    artifactId: null,
    openArtifact: () => undefined,
    page: { path: "/app/clients", label: "Clients" },
    offered: [],
    offer: () => () => undefined,
    describe: () => undefined,
    launcher: { current: null },
    ask: () => undefined,
    prompt: null,
    clearPrompt: () => undefined,
    ...over,
  }) as Store;

const render = (node: React.ReactNode, value: Store | null) =>
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role: "owner" }}>
      <ChatContextValue.Provider value={value}>{node}</ChatContextValue.Provider>
    </CompanyProvider>,
  );

describe("Ask Selestial and page starters", () => {
  it("puts the prepared message in a new chat's composer and offers the page's starters, sending nothing", () => {
    const html = render(<ChatThread conversationId={null} onStarted={() => undefined} />, store({ prompt: { text: "Which clients need my attention this week, and why?", n: 1 } }));
    expect(html).toContain("Which clients need my attention this week, and why?");
    expect(html).toContain("For Clients");
    expect(sent).toEqual([]);
  });

  it("an existing conversation ignores a prepared message", () => {
    const html = render(<ChatThread conversationId="k1" onStarted={() => undefined} />, store({ conversationId: "k1", prompt: { text: "A prepared message", n: 1 } }));
    expect(html).not.toContain("A prepared message");
  });

  it("Ask Selestial is a named button inside the workspace and nothing outside it", () => {
    expect(render(<AskAbout prompt="Help" />, store({}))).toContain("Ask Selestial AI</button>");
    expect(render(<AskAbout prompt="Help" />, null)).toBe("");
  });
});
