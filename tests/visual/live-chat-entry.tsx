/** The page tests/visual/live-chat.mjs drives: the app's frame with the corner buttons, Help & Support and live chat. */
import { createRoot } from "react-dom/client";

import { AgentChatLauncher, AgentChatProvider } from "@/components/app/agent-chat/panel";
import { AgentDock } from "@/components/app/agent-dock";
import { ChatProvider } from "@/components/app/chat/chat-context";
import { CompanyProvider } from "@/components/app/company";
import { HelpProvider } from "@/components/app/help/context";
import { HelpHome } from "@/components/app/help/hub";
import { LiveChatLauncher, LiveChatPanel, LiveChatProvider, useLiveChat } from "@/components/app/live-chat/live-chat";
import { AppShell } from "@/components/app/shell";
import { forgetLiveChat } from "@/lib/live-chat/config";

const role = (new URLSearchParams(window.location.search).get("role") ?? "owner") as "owner" | "manager";

function Dock() {
  return useLiveChat()?.open ? null : (
    <AgentDock>
      <LiveChatLauncher />
      <AgentChatLauncher />
    </AgentDock>
  );
}

createRoot(document.getElementById("root")!).render(
  <CompanyProvider company={{ companyId: "company_visual" as never, name: "Harbor Clean Co.", timezone: "America/Chicago", role, userId: "user_visual" }}>
    <ChatProvider userId="user_visual" companyId={"company_visual" as never}>
      <HelpProvider>
        <AgentChatProvider>
          <LiveChatProvider enabled={role === "owner"}>
            <AppShell company="Harbor Clean Co." sidebar={() => null} panel={<LiveChatPanel />} dock={<Dock />}>
              <div className="max-w-md">
                <HelpHome overview={undefined} onPick={() => undefined} />
                <button type="button" onClick={() => forgetLiveChat()}>
                  Forget
                </button>
              </div>
            </AppShell>
          </LiveChatProvider>
        </AgentChatProvider>
      </HelpProvider>
    </ChatProvider>
  </CompanyProvider>,
);
