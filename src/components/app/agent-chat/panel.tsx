"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { useChat } from "@/components/app/chat/chat-context";
import { useCompany } from "@/components/app/company";
import { useLayoutVariable } from "@/components/app/layout";
import { ArrowLeft, ArrowUpRight, ChevronDown, Plus, X } from "@/components/icons";
import { BorderBeam } from "@/components/ui/border-beam";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { Agent } from "../../../../convex/lib/statuses";
import { Conversation } from "./conversation";
import { ACTIVITY_WORDS, AgentOrb, SelestialOrb } from "./orb";

type Target = { agent: Agent | null; threadId: Id<"agentThreads"> | null };
type Embedded = { agent: Agent; focus: (thread?: Id<"agentThreads"> | null) => void };
type AgentChat = {
  support: boolean;
  embedded: Embedded | null;
  register: (value: Embedded | null) => void;
  /**
   * Unsent words, by agent and conversation ("sales:<thread>" or "sales:new"). The provider is keyed by the signed-in
   * user and company (gate.tsx), so a draft never follows a person to another company and is gone after sign-out.
   * Never written to the address or to storage.
   */
  drafts: Map<string, string>;
  /** The conversation last open with each agent, wherever it was open (briefing or panel), so Ask returns to it. */
  lastThread: (agent: Agent) => Id<"agentThreads"> | null;
  rememberThread: (agent: Agent, threadId: Id<"agentThreads"> | null) => void;
  open: boolean;
  target: Target;
  /** No thread given: the agent's last conversation. `null`: a new one. */
  openChat: (agent?: Agent | null, threadId?: Id<"agentThreads"> | null) => void;
  close: () => void;
  setThread: (threadId: Id<"agentThreads"> | null) => void;
};

const Context = createContext<AgentChat>({ support: false, drafts: new Map(), lastThread: () => null, rememberThread: () => undefined, embedded: null, register: () => undefined, open: false, target: { agent: null, threadId: null }, openChat: () => undefined, close: () => undefined, setThread: () => undefined });

export function useAgentChat(): AgentChat {
  return useContext(Context);
}

const AGENT_PATHS: Record<string, Agent> = { sales: "sales", recruiter: "recruiter", dispatch: "dispatch", retention: "retention", quality: "quality", "customer-care": "customer-care", marketing: "marketing", prospector: "prospector" };

/** The agent whose pages these are, so the launcher opens on the right one (as billing/entitlements agentForPath). */
export function agentForPath(pathname: string): Agent | null {
  const id = /^\/app\/agents\/([a-z-]+)/.exec(pathname)?.[1];
  return id ? (AGENT_PATHS[id] ?? null) : null;
}

/** What page the person is on, in words, for the agent. */
export function usePageContext(): { path: string; label?: string } | null {
  const pathname = usePathname();
  const [label, setLabel] = useState<string | undefined>(undefined);
  useEffect(() => {
    // The page sets its title after rendering; read it a moment later.
    const timer = window.setTimeout(() => setLabel(document.title.split(" · ")[0]?.trim() || undefined), 300);
    return () => window.clearTimeout(timer);
  }, [pathname]);
  if (!pathname || pathname === "/app/agents/chat") return null;
  return { path: pathname, label };
}

const LAST = "selestial.agent-chat.last";

export function AgentChatProvider({ children, support = false }: { children: React.ReactNode; support?: boolean }) {
  const [embedded, register] = useState<Embedded | null>(null);
  const [drafts] = useState(() => new Map<string, string>());
  const threads = useRef(new Map<Agent, Id<"agentThreads"> | null>());
  const lastThread = useCallback((agent: Agent) => threads.current.get(agent) ?? null, []);
  const rememberThread = useCallback((agent: Agent, threadId: Id<"agentThreads"> | null) => void threads.current.set(agent, threadId), []);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Target>({ agent: null, threadId: null });
  const { panelOpen, closePanel } = useChat();
  // One conversation in front at a time: opening Selestial AI's panel puts the agent chat away, and the reverse.
  const [seenPanel, setSeenPanel] = useState(panelOpen);
  if (panelOpen !== seenPanel) {
    setSeenPanel(panelOpen);
    if (panelOpen) setOpen(false);
  }
  const openChat = useCallback((agent?: Agent | null, threadId?: Id<"agentThreads"> | null) => {
    if (embedded && (!agent || agent === embedded.agent)) {
      if (panelOpen) closePanel();
      embedded.focus(threadId);
      return;
    }
    setTarget((current) => {
      const next = agent ?? current.agent;
      // Opening an agent without naming a conversation returns to the one last open with it, never a silent new thread.
      const thread = threadId !== undefined ? threadId : next && next !== current.agent ? (threads.current.get(next) ?? null) : current.threadId;
      if (next) threads.current.set(next, thread);
      return { agent: next, threadId: thread };
    });
    setOpen(true);
    if (panelOpen) closePanel();
  }, [panelOpen, closePanel, embedded]);
  const close = useCallback(() => setOpen(false), []);
  const setThread = useCallback(
    (threadId: Id<"agentThreads"> | null) =>
      setTarget((current) => {
        if (current.agent) threads.current.set(current.agent, threadId);
        return { ...current, threadId };
      }),
    [],
  );
  useEffect(() => {
    if (target.agent) window.localStorage.setItem(LAST, target.agent);
  }, [target.agent]);
  const value = useMemo(() => ({ support, embedded, register, drafts, lastThread, rememberThread, open, target, openChat, close, setThread }), [support, embedded, drafts, lastThread, rememberThread, open, target, openChat, close, setThread]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** Opens agent chat on the agent whose page this is, else the last one talked to, else the first available. */
export function useLaunchAgentChat(): { launch: () => void; unread: number | undefined; working: boolean; hidden: boolean } {
  const { companyId, role } = useCompany();
  const { openChat, embedded } = useAgentChat();
  const pathname = usePathname();
  const unread = useQuery(api.agentChat.unread, role && !embedded ? { companyId } : "skip");
  const agents = useQuery(api.agentChat.agents, role && !embedded ? { companyId } : "skip");
  const here = agentForPath(pathname ?? "");
  const launch = () => {
    const remembered = typeof window === "undefined" ? null : (window.localStorage.getItem(LAST) as Agent | null);
    openChat(here ?? remembered ?? agents?.find((a) => a.available)?.agent ?? "sales");
  };
  return { launch, unread, working: !!agents?.some((a) => a.activity === "working"), hidden: !role || !!embedded };
}

/** The round button beside the team dock: the way into agent chat from any page. A dot when an agent spoke first. */
export function AgentChatLauncher() {
  const { launch, unread, working, hidden } = useLaunchAgentChat();
  if (hidden) return null;
  return (
    <button
      type="button"
      onClick={launch}
      aria-label={unread ? `Talk to your agents, ${unread} new` : "Talk to your agents"}
      title="Talk to your agents"
      className="group pointer-events-auto relative inline-flex size-(--app-dock-size) shrink-0 items-center justify-center overflow-hidden rounded-full border border-brand-500/40 bg-gradient-to-br from-brand-500 to-brand-800 text-white shadow-[0_12px_32px_-12px_rgba(81,38,199,0.8)] transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
    >
      {working ? <BorderBeam size={40} duration={3} colorFrom="#ffffff" colorTo="#b39eff" borderWidth={2} /> : null}
      <span className="absolute inset-0 bg-[radial-gradient(circle_at_30%_25%,rgba(255,255,255,0.35),transparent_55%)]" aria-hidden />
      <Spark className="relative size-5 transition-transform duration-500 group-hover:rotate-90" />
      {unread ? <span className="live-pulse absolute top-1 right-1 size-2.5 rounded-full border-2 border-brand-700 bg-warning" aria-hidden /> : null}
    </button>
  );
}

/** A four-point spark: the agent chat mark. */
export function Spark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M12 2c.6 4.6 2.4 6.9 7.4 8.2.5.1.5.8 0 .9C14.4 12.4 12.6 14.7 12 19.3c-.1.5-.8.5-.9 0-.6-4.6-2.4-6.9-7.4-8.2-.5-.1-.5-.8 0-.9C8.7 8.9 10.5 6.6 11.1 2c.1-.5.8-.5.9 0Z" />
      <path d="M19 15.5c.2 1.6.9 2.4 2.6 2.8.2 0 .2.3 0 .3-1.7.4-2.4 1.2-2.6 2.8 0 .2-.3.2-.3 0-.2-1.6-.9-2.4-2.6-2.8-.2 0-.2-.3 0-.3 1.7-.4 2.4-1.2 2.6-2.8 0-.2.3-.2.3 0Z" opacity=".7" />
    </svg>
  );
}

/** The agents as a row of orbs: pick who to talk to. */
export function AgentSwitcher({ current, onPick, onSelestial }: { current: Agent | null; onPick: (agent: Agent) => void; onSelestial?: () => void }) {
  const { companyId } = useCompany();
  const agents = useQuery(api.agentChat.agents, { companyId });
  return (
    <ul className="flex items-center gap-2" aria-label="Agents">
      {onSelestial ? (
        <li className="mr-1 border-r border-border pr-3">
          <button type="button" onClick={onSelestial} title="Selestial AI · directs your agents" className="relative flex items-center justify-center rounded-full p-0.5 leading-none opacity-80 transition-all hover:opacity-100">
            <SelestialOrb size="sm" />
            <span className="sr-only">Selestial AI</span>
          </button>
        </li>
      ) : null}
      {(agents ?? []).map((a) => (
        <li key={a.agent}>
          <button type="button" onClick={() => onPick(a.agent)} aria-pressed={current === a.agent} title={`${a.name} · ${a.available ? ACTIVITY_WORDS[a.activity] : "Not available"}`} className={cn("relative flex items-center justify-center rounded-full p-0.5 leading-none transition-all", current === a.agent ? "scale-105 ring-2 ring-brand-500 ring-offset-1 ring-offset-background" : "opacity-60 hover:opacity-100", !a.available && "grayscale")}>
            <AgentOrb agent={a.agent} activity={a.activity} size="sm" />
            <span className="sr-only">{a.name}</span>
            {a.unread ? <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-warning ring-2 ring-card" aria-hidden /> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Recent chats with this agent, and its feed. */
function ThreadMenu({ agent, threadId, feedId, onPick }: { agent: Agent; threadId: Id<"agentThreads"> | null; feedId: Id<"agentThreads"> | null; onPick: (id: Id<"agentThreads"> | null) => void }) {
  const { companyId } = useCompany();
  const [open, setOpen] = useState(false);
  const threads = useQuery(api.agentChat.threads, open ? { companyId, agent } : "skip");
  const current = threads?.find((t) => t.id === threadId);
  return (
    <div className="relative min-w-0">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex max-w-full items-center gap-1 rounded-lg px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-strong">
        <span className="truncate">{threadId === feedId && feedId ? "Updates" : (current?.title ?? (threadId ? "This chat" : "New chat"))}</span>
        <ChevronDown className="size-3 shrink-0" aria-hidden />
      </button>
      {open ? (
        <div className="live-enter absolute top-full left-0 z-popover mt-1 w-64 rounded-xl border border-border bg-card p-1.5 shadow-xl" onMouseLeave={() => setOpen(false)}>
          <button type="button" onClick={() => (onPick(null), setOpen(false))} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-strong hover:bg-muted">
            <Plus className="size-3.5" aria-hidden /> New chat
          </button>
          {feedId ? (
            <button type="button" onClick={() => (onPick(feedId), setOpen(false))} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-strong hover:bg-muted">
              <Spark className="size-3.5 text-brand-300" /> Updates from this agent
            </button>
          ) : null}
          {threads?.length ? <p className="px-2 pt-2 pb-1 text-xs font-semibold text-muted-foreground">Recent</p> : null}
          <ul className="max-h-60 overflow-y-auto">
            {(threads ?? []).map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => (onPick(t.id), setOpen(false))} className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted", t.id === threadId ? "text-strong" : "text-silver")}>
                  <span className="min-w-0 flex-1 truncate">{t.title}</span>
                  {t.unread ? <span className="size-1.5 shrink-0 rounded-full bg-brand-400" aria-hidden /> : null}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** The page's name for the way back, from its title ("Marketing · Selestial" → "Marketing"). */
function returnLabel(context: { label?: string } | null): string {
  return context?.label ? `Back to ${context.label}` : "Back to the page";
}

/**
 * The agent chat. On a phone it takes the whole screen (dynamic viewport height, inside the safe area) with a clear
 * way back to the page; from a small tablet up it sits beside the page, and on a wide screen the page makes room for
 * it (--app-panel-width) so the work stays in view. One conversation, one composer: the agent's briefing registers
 * itself (`embedded`) and the panel never opens over it.
 */
export function AgentChatPanel() {
  const { companyId, role } = useCompany();
  const { open, target, close, openChat, setThread, drafts } = useAgentChat();
  const { openPanel } = useChat();
  const agents = useQuery(api.agentChat.agents, open && role ? { companyId } : "skip");
  const context = usePageContext();
  const panel = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(null);
  const shown = open && !!target.agent && !!role;
  useLayoutVariable("--app-panel-width", panel, shown, (element) => (element.getBoundingClientRect().width >= window.innerWidth ? 0 : element.getBoundingClientRect().width));
  useEffect(() => {
    if (!shown) return;
    // Focus goes back to what opened the chat when it closes.
    opener.current = document.activeElement;
    const back = opener.current;
    return () => {
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, [shown]);
  if (!shown || !target.agent) return null;
  const row = agents?.find((a) => a.agent === target.agent);
  return (
    <section
      ref={panel}
      aria-label={`Chat with ${row?.name ?? "agent"}`}
      data-agent-chat-panel
      className="live-enter fixed inset-x-0 top-0 z-panel flex h-dvh flex-col overflow-hidden bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:inset-y-0 sm:right-0 sm:left-auto sm:h-auto sm:w-[28rem] sm:border-l sm:border-border sm:pt-0 sm:shadow-[-24px_0_60px_-30px_rgba(27,14,69,0.45)]"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if ((event.target as HTMLElement).closest("[role=menu],[role=listbox]")) return;
        close();
      }}
    >
      <button type="button" onClick={close} className="flex min-h-11 items-center gap-1.5 border-b border-border px-3 text-sm font-medium text-brand-300 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:hidden">
        <ArrowLeft className="size-4" aria-hidden /> {returnLabel(context)}
      </button>
      <header className="flex items-center gap-3 border-b border-border px-3.5 py-2.5">
        <AgentOrb agent={target.agent} activity={row?.activity ?? "idle"} size="md" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-strong">{row?.name ?? ""}</h2>
          <ThreadMenu agent={target.agent} threadId={target.threadId} feedId={row?.feedId ?? null} onPick={setThread} />
        </div>
        <Link href={`/app/agents/chat?agent=${target.agent}${target.threadId ? `&thread=${target.threadId}` : ""}`} onClick={close} aria-label="Open full screen" title="Open full screen" className="inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong sm:size-8">
          <ArrowUpRight className="size-4" aria-hidden />
        </Link>
        <button type="button" onClick={close} aria-label="Close agent chat" className="hidden size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong sm:inline-flex">
          <X className="size-4" aria-hidden />
        </button>
      </header>
      <div className="border-b border-border px-3.5 py-2">
        <AgentSwitcher current={target.agent} onPick={(agent) => openChat(agent)} onSelestial={() => openPanel()} />
      </div>
      <Conversation key={`${target.agent}:${target.threadId ?? "new"}`} agent={target.agent} name={row?.name ?? ""} threadId={target.threadId} onThread={setThread} context={context} about={row?.responsibility ?? null} why={row?.why ?? null} compact draftStore={{ drafts, draftKey: `${target.agent}:${target.threadId ?? "new"}` }} />
    </section>
  );
}
