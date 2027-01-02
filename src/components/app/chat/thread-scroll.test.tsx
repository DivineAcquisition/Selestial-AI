/** In a side panel, a chat follows its newest message, and only that: bringing back earlier ones leaves the reader where they are. */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const answers: Record<string, unknown> = {};
/** What each effect ran for. React runs one again only when these change. */
const effects: { run: () => void; on?: unknown[] }[] = [];
vi.mock("react", async (real) => {
  const React = (await real()) as typeof import("react");
  const useEffect = (run: () => void, on?: unknown[]) => void effects.push({ run, on });
  return { ...React, default: { ...React, useEffect }, useEffect };
});
vi.mock("convex/react", () => ({ useQuery: (ref: Parameters<typeof getFunctionName>[0]) => answers[getFunctionName(ref)], useMutation: () => async () => undefined }));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/services", useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { ChatContextValue } = await import("./chat-context");
const { ConversationBody } = await import("./thread");

/** What the effect that scrolls to the end runs for, with these messages on the screen. */
function scrollsFor(from: number, to: number, last = "") {
  effects.length = 0;
  const message = (i: number) => ({ messageId: `m${i}`, role: "user", status: "complete", answeredBy: null, text: `line ${i}`, parts: [{ kind: "text", text: `line ${i}${i === to ? last : ""}` }], contextRefs: [], attachments: [], createdAt: i });
  answers["chat:thread"] = {
    conversation: { conversationId: "c1", title: "t", state: "completed", pinned: false, shelf: "active", updatedAt: 1, createdAt: 1 },
    modelKey: "x",
    run: null,
    messages: Array.from({ length: to - from + 1 }, (_, i) => message(from + i)),
    earlier: "more",
    steps: {},
    artifacts: {},
    agreements: {},
  };
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role: "owner" }}>
      <ChatContextValue.Provider value={{ openPlan: () => undefined } as never}>
        <ConversationBody conversationId="c1" compact onChoice={() => undefined} />
      </ChatContextValue.Provider>
    </CompanyProvider>,
  );
  const scrolls = effects.filter((effect) => String(effect.run).includes("scrollIntoView"));
  expect(scrolls).toHaveLength(1);
  return scrolls[0]!.on;
}

it("stays put when earlier messages are brought back, and follows a new or growing one", () => {
  const now = scrollsFor(40, 60);
  expect(scrollsFor(10, 60)).toEqual(now);
  expect(scrollsFor(40, 61)).not.toEqual(now);
  expect(scrollsFor(40, 60, " and more")).not.toEqual(now);
});
