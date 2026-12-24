"use client";

import { useConvexConnectionState, useQuery } from "convex/react";
import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { AgentChatLauncher, useAgentChat } from "@/components/app/agent-chat/panel";
import { AgentDock } from "@/components/app/agent-dock";
import { useAgentNews } from "@/components/app/agent-news";
import { isLocked, useEntitlements } from "@/components/app/billing/entitlements";
import { useChat } from "@/components/app/chat/chat-context";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import type { TeamDepartment } from "@/components/app/overview/team-at-work";
import { useNow } from "@/components/app/use-now";

import { api } from "../../../convex/_generated/api";
import type { Agent } from "../../../convex/lib/statuses";

type Props = {
  departments?: TeamDepartment[];
  /** The number the header and Approvals show, from the same query. */
  decisionCount?: number;
  /** No notices: the screen is being recorded. */
  quiet?: boolean;
};

/** A read that fails takes the dock's words away, never the page or the way into agent chat. */
class DockGuard extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** The team dock with the live record behind it. */
export function TeamDock(props: Props) {
  const { timezone } = useCompany();
  return (
    <DockGuard fallback={<AgentDock status="unavailable" now={0} timezone={timezone} open={false} onOpenChange={() => undefined} onOpen={() => undefined} />}>
      <LiveDock {...props} />
    </DockGuard>
  );
}

function LiveDock({ departments, decisionCount, quiet = false }: Props) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const detail = useDetail();
  const [open, setOpen] = useState(false);
  const { isWebSocketConnected } = useConvexConnectionState();
  const entitlements = useEntitlements();
  const activity = useQuery(api.details.activity, now ? { companyId, asOf: now, limit: 6 } : "skip");
  // The count is always live; the decisions themselves are read only while someone is looking at them.
  const decisions = useQuery(api.overview.decisions, now && open ? { companyId, asOf: now } : "skip");
  // The chat panels take the same corner; one floating thing at a time.
  const { panelOpen } = useChat();
  const agentChat = useAgentChat();
  const covered = panelOpen || agentChat.open;
  const [connected, setConnected] = useState(true);
  useEffect(() => {
    // The same wait as the connection notice: a blink of the network is not an outage.
    const timer = window.setTimeout(() => setConnected(isWebSocketConnected), isWebSocketConnected ? 0 : 3000);
    return () => window.clearTimeout(timer);
  }, [isWebSocketConnected]);

  const access = entitlements?.agents;
  const includes = useCallback((agent: string) => access !== undefined && !access.some((row) => row.agent === agent && isLocked(row)), [access]);
  const news = useAgentNews({ events: access ? activity : undefined, live: isWebSocketConnected, quiet: quiet || open || covered, includes });

  // Agent chat closes itself; the focus it leaves behind goes back to the button that opens it.
  const chatWasOpen = useRef(agentChat.open);
  useEffect(() => {
    if (chatWasOpen.current && !covered && (document.activeElement === document.body || !document.activeElement)) document.querySelector<HTMLElement>("[data-agent-chat-launcher]")?.focus();
    chatWasOpen.current = agentChat.open;
  }, [agentChat.open, covered]);

  if (covered) {
    // Chat was opened over the console: it stays put away when chat closes.
    if (open) setOpen(false);
    return null;
  }
  // Nothing is said about the team until the plan is known, so a locked agent never appears as working.
  const loading = !departments || !entitlements;
  return (
    <AgentDock
      departments={loading ? undefined : departments}
      access={access}
      activity={activity}
      decisionCount={decisionCount}
      decisions={decisions}
      now={now}
      timezone={timezone}
      status={!connected ? (loading ? "unavailable" : "reconnecting") : loading ? "loading" : "live"}
      open={open}
      onOpenChange={setOpen}
      onOpen={detail}
      launcher={agentChat.support ? null : <AgentChatLauncher />}
      onChat={agentChat.support ? undefined : (agent) => agentChat.openChat(agent as Agent, null)}
      news={news}
    />
  );
}
