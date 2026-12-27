/**
 * The Objectives browser checks' page: the real Today section, Recruiter page section, plan card, list and detail
 * page, mounted over the answers convex/objectivesScreens.test.ts wrote through the real backend, with
 * "convex/react" and "next/*" replaced by the interaction harness's stand-ins (tests/interaction/mocks). The chat
 * is a stand-in that records what would be put in its composer: nothing is sent. `?screen=` picks one. The Care
 * request answers from tests/fixtures/careScreens.json (convex/careScreens.test.ts).
 */
import { createRoot } from "react-dom/client";

import { ChatContextValue } from "@/components/app/chat/chat-context";
import { CompanyProvider } from "@/components/app/company";
import { ObjectiveDetail } from "@/components/app/objectives/detail";
import { ObjectivesList } from "@/components/app/objectives/list";
import { ObjectivePlanCard } from "@/components/app/objectives/plan-card";
import { TodayObjectives } from "@/components/app/objectives/today";
import { RequestWorkspaceBody } from "@/components/app/screens/care/request-workspace";

type HarnessWindow = Window & { __asked?: string[]; __objectiveId?: string };
const w = window as HarnessWindow;
const id = (w.__objectiveId ?? "") as never;

const SCREENS: Record<string, () => React.ReactNode> = {
  today: () => <TodayObjectives />,
  "agent-home": () => <TodayObjectives agent="recruiter" />,
  plan: () => <ObjectivePlanCard objectiveId={id} />,
  "plan-compact": () => <ObjectivePlanCard objectiveId={id} compact />,
  list: () => <ObjectivesList />,
  detail: () => <ObjectiveDetail objectiveId={id} />,
  // A Care request, where a person logs a call that Care's first-response objective counts.
  "care-request": () => <RequestWorkspaceBody requestId={"r" as never} />,
};

const params = new URLSearchParams(location.search);
const screen = params.get("screen") ?? "today";
const role = (params.get("role") ?? "owner") as "owner" | "manager" | "office";
const render = SCREENS[screen];
const host = document.getElementById("root");
if (!host || !render) throw new Error(`No screen called ${screen}`);
// Only what these screens use of the chat: putting a request in the composer for the person to read and send.
const chat = { ask: (text: string) => (w.__asked ??= []).push(text), openChat: (input: unknown) => (w.__asked ??= []).push(input as never) } as never;
createRoot(host).render(
  <CompanyProvider company={{ companyId: "c" as never, name: "Harbor Cleaning", timezone: "America/New_York", role }}>
    <ChatContextValue.Provider value={chat}>{render()}</ChatContextValue.Provider>
  </CompanyProvider>,
);
