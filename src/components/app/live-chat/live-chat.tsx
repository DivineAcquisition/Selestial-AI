"use client";

/**
 * Live chat with Selestial's team, for the Owner (docs/support/01-live-chat.md). Crisp carries the conversation in a
 * page of its own (/chat-frame) inside this panel, so it never sees the workspace's pages. Off everywhere until
 * Selestial's Crisp id is set.
 *
 * It takes the same side of the screen as Ask Selestial, agent chat and Help & Support, so one is open at a time.
 */
import { type RequestForQueries, useQueries } from "convex/react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { useAgentChat } from "@/components/app/agent-chat/panel";
import { useChat } from "@/components/app/chat/chat-context";
import { useCompany } from "@/components/app/company";
import { useHelp } from "@/components/app/help/context";
import { useLayoutVariable } from "@/components/app/layout";
import { MessagesSquare, X } from "@/components/icons";
import { useDarkTheme } from "@/components/theme/preferences";
import { CHANNEL, CHAT_FRAME_PATH, crispWebsiteId, fromFrame, type ToFrame } from "@/lib/live-chat/config";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

type Identity = NonNullable<FunctionReturnType<typeof api.liveChat.identity>>;
type Status = "loading" | "loaded" | "failed";
type LiveChat = { open: boolean; unread: number; openChat: () => void; close: () => void };
type Inner = LiveChat & { identity: Identity; websiteId: string; setUnread: (count: number) => void };

const Context = createContext<Inner | null>(null);

/** The live chat, or null where there is none: another role, a support session, or no Crisp id. */
export function useLiveChat(): LiveChat | null {
  return useContext(Context);
}

export function LiveChatProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const { companyId } = useCompany();
  const websiteId = crispWebsiteId();
  const on = enabled && websiteId !== null;
  // useQueries hands back an error instead of throwing it: a chat that can't start never takes the workspace with it.
  const asked = useQueries(useMemo((): RequestForQueries => (on ? { identity: { query: api.liveChat.identity, args: { companyId } } } : {}), [on, companyId])) as Record<string, FunctionReturnType<typeof api.liveChat.identity> | undefined | Error>;
  const answer = asked.identity;
  const identity = answer && !(answer instanceof Error) ? answer : null;

  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const { panelOpen, closePanel } = useChat();
  const agents = useAgentChat();
  const help = useHelp();
  const { open: agentOpen, close: closeAgent } = agents;
  const helpOpen = help?.open ?? false;
  const closeHelp = help?.closeHelp;

  // Another panel opening puts this one away (adjusted while rendering, not after).
  const others = panelOpen || agentOpen || helpOpen;
  const [othersWere, setOthersWere] = useState(others);
  if (others !== othersWere) {
    setOthersWere(others);
    if (others && open) setOpen(false);
  }

  const openChat = useCallback(() => {
    if (panelOpen) closePanel();
    if (agentOpen) closeAgent();
    if (helpOpen) closeHelp?.();
    // Opening it reads what was new; Crisp's own count follows.
    setUnread(0);
    setOpen(true);
  }, [panelOpen, closePanel, agentOpen, closeAgent, helpOpen, closeHelp]);
  const close = useCallback(() => setOpen(false), []);

  const value = useMemo(() => (identity && websiteId ? { open, unread, openChat, close, identity, websiteId, setUnread } : null), [identity, websiteId, open, unread, openChat, close]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

const newWords = (count: number) => `${count} new ${count === 1 ? "message" : "messages"}`;

/** The button beside the agent chat button, on every page. */
export function LiveChatLauncher() {
  const chat = useLiveChat();
  if (!chat) return null;
  return (
    <button
      type="button"
      onClick={chat.openChat}
      aria-label={chat.unread ? `Chat with Selestial’s team, ${newWords(chat.unread)}` : "Chat with Selestial’s team"}
      title="Chat with Selestial’s team"
      className="pointer-events-auto relative inline-flex size-(--app-dock-size) shrink-0 items-center justify-center rounded-full border border-border bg-card text-brand-300 shadow-lg hover:border-brand-500/45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
    >
      <MessagesSquare className="size-5" aria-hidden />
      {chat.unread ? (
        <span className="absolute -top-1 -right-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-500 px-1 text-2xs font-semibold text-white" aria-hidden>
          {chat.unread}
        </span>
      ) : null}
    </button>
  );
}

/** How long after the workspace opens the chat starts in the background, so a message from us can arrive. */
const START_AFTER_MS = 4000;
/** After this with no answer from Crisp, the panel says so instead of staying blank. */
const GIVE_UP_MS = 15_000;

export function LiveChatPanel() {
  const chat = useContext(Context);
  // Started once, a moment after the page or when first opened, then kept: closing the panel never ends the conversation.
  const [due, setDue] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setDue(true), START_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const [wanted, setWanted] = useState(false);
  if (chat?.open && !wanted) setWanted(true);
  if (!chat || !(due || wanted)) return null;
  // Another person or company is another conversation: a new page, never the old one carried over.
  return <Frame key={chat.identity.person} chat={chat} />;
}

function Frame({ chat }: { chat: Inner }) {
  const { open, close, identity, websiteId, setUnread } = chat;
  const dark = useDarkTheme();
  const frame = useRef<HTMLIFrameElement>(null);
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [attempt, setAttempt] = useState(0);
  useLayoutVariable("--app-panel-width", panel, open, (element) => (element.getBoundingClientRect().width >= window.innerWidth ? 0 : element.getBoundingClientRect().width));

  const send = useCallback((message: ToFrame) => frame.current?.contentWindow?.postMessage({ channel: CHANNEL, ...message }, window.location.origin), []);
  // Read when the chat page says it is ready, which can be before or after the panel opens.
  const latest = useRef({ open, dark, identity, websiteId });
  useEffect(() => {
    latest.current = { open, dark, identity, websiteId };
  });

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      const message = fromFrame(event.data);
      if (!message) return;
      if (message.type === "ready") {
        const { identity: who, websiteId: id, dark: night, open: shown } = latest.current;
        send({ type: "start", websiteId: id, key: who.key, person: who.person, name: who.name, email: who.email, company: who.company, dark: night });
        if (shown) send({ type: "open" });
      } else if (message.type === "loaded") setStatus("loaded");
      else if (message.type === "failed") setStatus("failed");
      else if (message.type === "unread") setUnread(message.count);
      // Closed with Crisp's own button. Our own closing also echoes here, and by then the panel is closed already.
      else if (message.type === "closed" && latest.current.open) close();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [send, close, setUnread]);

  useEffect(() => {
    send({ type: open ? "open" : "close" });
    if (!open) return;
    const back = document.activeElement;
    // After this frame's other focus moves (closing Help returns focus to what opened it).
    const next = requestAnimationFrame(() => heading.current?.focus());
    return () => {
      cancelAnimationFrame(next);
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, [open, send]);

  useEffect(() => {
    if (status !== "loading") return;
    const timer = window.setTimeout(() => setStatus((now) => (now === "loading" ? "failed" : now)), GIVE_UP_MS);
    return () => window.clearTimeout(timer);
  }, [status, attempt]);

  return (
    <section
      ref={panel}
      aria-label="Chat with Selestial"
      // Kept in the page while closed, so a reply still arrives; out of sight, focus and the screen reader's way.
      inert={!open}
      className={cn(
        "fixed inset-x-0 top-0 z-panel flex h-dvh flex-col overflow-hidden bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:inset-y-0 sm:right-0 sm:left-auto sm:h-auto sm:w-[27rem] sm:border-l sm:border-border sm:shadow-[-24px_0_60px_-30px_rgba(27,14,69,0.45)]",
        !open && "invisible",
      )}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) close();
      }}
    >
      <header className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <MessagesSquare className="mx-1 size-4.5 text-brand-300" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 ref={heading} tabIndex={-1} className="truncate font-heading text-base tracking-tight text-strong outline-none">
            Chat with Selestial
          </h2>
          <p className="truncate text-xs text-muted-foreground">A person on our team, not an agent.</p>
        </div>
        <button type="button" onClick={close} aria-label="Close chat" className="inline-flex size-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          <X className="size-4" aria-hidden />
        </button>
      </header>
      <div className="relative min-h-0 flex-1">
        {status === "failed" ? (
          <div role="alert" className="grid gap-3 p-4 text-sm">
            <p className="text-strong">The chat didn&rsquo;t load. An ad or privacy blocker can stop it, or the connection dropped.</p>
            <p className="text-muted-foreground">
              You can still reach us at{" "}
              <a href="mailto:support@selestial.io" className="font-medium text-brand-300 underline underline-offset-4">
                support@selestial.io
              </a>
              .
            </p>
            <button
              type="button"
              onClick={() => {
                setStatus("loading");
                setAttempt((count) => count + 1);
              }}
              className="inline-flex h-9 items-center justify-self-start rounded-lg border border-border bg-card px-3 font-medium text-strong hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              Try again
            </button>
          </div>
        ) : (
          <>
            {status === "loading" ? (
              <p role="status" className="absolute inset-x-0 top-0 p-4 text-sm text-muted-foreground">
                Opening the chat…
              </p>
            ) : null}
            <iframe key={attempt} ref={frame} src={CHAT_FRAME_PATH} title="Chat with Selestial" referrerPolicy="no-referrer" className="absolute inset-0 size-full border-0" />
          </>
        )}
      </div>
    </section>
  );
}
