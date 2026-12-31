/**
 * The app frame and its sidebar, full and collapsed, with badges, two companies and one agent outside the plan
 * (./check-sidebar.mjs). Every company here is fictional.
 */
import { useState } from "react";

import { usePathname } from "next/navigation";

import type { AgentAccess } from "@/components/app/billing/entitlements";
import { ChatProvider } from "@/components/app/chat/chat-context";
import { AppShell } from "@/components/app/shell";
import { Sidebar, SidebarStateProvider } from "@/components/app/sidebar";
import type { SidebarFacts } from "@/lib/app/badges";
import { AGENTS } from "@/lib/app/navigation";

const BUSINESSES = [
  { companyId: "a", name: "Alpha Cleaning" },
  { companyId: "b", name: "Brightside Cleaning of Greater Springfield" },
];
const facts: SidebarFacts = {
  decisions: 4,
  dispatch: { paused: false, withYou: 0, inProgress: 1, waiting: 0, unfilled: 2, unfilledWithinDay: 2, awaitingAnswer: 0 },
  sales: { paused: false, withYou: 1, running: 0, waiting: 0 },
  retention: { paused: false, serious: 0, withYou: 0, overdue: 0, underway: 1, waiting: 0 },
};
const access = AGENTS.map((agent) =>
  agent.id === "marketing"
    ? { agent: agent.id, name: agent.label, label: "Upgrade", plan: { id: "expand", name: "Expand" }, state: "upgrade", executable: false }
    : { agent: agent.id, name: agent.label, label: "Active", plan: null, state: "active", executable: true },
) as unknown as AgentAccess[];

export function prepareSidebar() {
  history.replaceState(null, "", "/app");
  document.addEventListener("click", (event) => {
    const link = (event.target as Element).closest("a");
    if (!link || event.defaultPrevented || link.origin !== location.origin) return;
    event.preventDefault();
    history.pushState(null, "", link.href);
  });
}

export function SidebarDemo() {
  const path = usePathname();
  const [companyId, setCompanyId] = useState("a");
  const company = BUSINESSES.find((row) => row.companyId === companyId)!.name;
  return (
    <ChatProvider companyId={companyId} userId="u">
      <SidebarStateProvider userId="u" companyId={companyId}>
        <AppShell company={company} decisionCount={4} sidebar={(close) => <Sidebar company={company} companyId={companyId} businesses={BUSINESSES} onSwitchBusiness={setCompanyId} role="owner" facts={facts} agentAccess={access} onNavigate={close} />}>
          <h1 className="font-heading type-page text-strong">{company}</h1>
          <p data-testid="path">{path}</p>
          <label className="mt-4 grid gap-1 text-sm">
            Note
            <input className="rounded-lg border border-field px-3 py-2" />
          </label>
          <div data-testid="bar" className="fixed right-app-content bottom-(--app-nav-bar) left-app-content z-floating border-t border-border bg-card p-3 text-sm">A bar along the bottom starts where the sidebar ends.</div>
        </AppShell>
      </SidebarStateProvider>
    </ChatProvider>
  );
}
