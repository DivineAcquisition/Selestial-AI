/**
 * The Objectives browser checks' page: the real Today section, plan card, list and detail page, mounted over the
 * answers convex/objectivesScreens.test.ts wrote, with "convex/react" and "next/*" replaced by the interaction
 * harness's stand-ins (tests/interaction/mocks). The chat panel is a stand-in that records what would be put in
 * the composer: nothing is sent. `?screen=` picks one.
 */
import { createRoot } from "react-dom/client";

import { ChatContextValue } from "@/components/app/chat/chat-context";
import { CompanyProvider } from "@/components/app/company";
import { ObjectiveDetail } from "@/components/app/objectives/detail";
import { ObjectivesScreen } from "@/components/app/objectives/list";
import { ObjectiveCard } from "@/components/app/objectives/plan-card";
import { ObjectivesToday } from "@/components/app/objectives/today";

type HarnessWindow = Window & { __asked?: string[]; __objectiveId?: string; __revision?: number };
const w = window as HarnessWindow;
const id = w.__objectiveId ?? "";

const SCREENS: Record<string, () => React.ReactNode> = {
  today: () => <ObjectivesToday />,
  "agent-home": () => <ObjectivesToday agent="recruiter" />,
  plan: () => <ObjectiveCard objectiveId={id} revision={w.__revision ?? 1} />,
  list: () => <ObjectivesScreen />,
  detail: () => <ObjectiveDetail objectiveId={id as never} />,
};

const screen = new URLSearchParams(location.search).get("screen") ?? "today";
const render = SCREENS[screen];
const host = document.getElementById("root");
if (!host || !render) throw new Error(`No screen called ${screen}`);
// Only what these screens use of the chat: putting a request in the composer for the person to read and send.
const chat = { ask: (text: string) => (w.__asked ??= []).push(text) } as never;
createRoot(host).render(
  <CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role: "owner" }}>
    <ChatContextValue.Provider value={chat}>{render()}</ChatContextValue.Provider>
  </CompanyProvider>,
);
