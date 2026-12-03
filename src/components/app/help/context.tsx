"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { useChat } from "@/components/app/chat/chat-context";
import { useOptionalTutorials } from "@/components/app/tutorials/host";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { Area } from "../../../../convex/lib/support/requestCatalog";

/**
 * Help & Support (docs/support/00-architecture.md). One panel, opened from the sidebar or from a "Need help?"
 * link beside a setup step. It keeps the page underneath; "Open full size" goes to /app/help.
 *
 * Only one side panel is open at a time: opening Help closes Ask Selestial, and Ask Selestial closes Help.
 */
export type HelpView =
  | { name: "home" }
  /** Get answers; with a conversation, that conversation with the support assistant. */
  | { name: "answers"; conversation?: Id<"supportRequests"> }
  | { name: "report"; area?: Area; subject?: string; kind?: "problem" | "question" }
  | { name: "requests" }
  | { name: "health" }
  | { name: "request"; id: Id<"supportRequests"> };

type HelpStore = {
  open: boolean;
  view: HelpView;
  openHelp: (view?: HelpView) => void;
  show: (view: HelpView) => void;
  closeHelp: () => void;
  launcher: React.RefObject<HTMLElement | null>;
};

const HelpContext = createContext<HelpStore | null>(null);

/** `enabled` false (a support session, which has no side panels): no panel, and Help & Support is a plain link to its page. */
export function HelpProvider({ children, enabled = true }: { children: React.ReactNode; enabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<HelpView>({ name: "home" });
  const launcher = useRef<HTMLElement | null>(null);
  // Whatever opened the panel ("Need help?", a guide's "Ask our team"); focus goes back there when it closes.
  const opener = useRef<HTMLElement | null>(null);
  const chat = useChat();
  const { panelOpen, closePanel } = chat;

  const openHelp = useCallback(
    (next?: HelpView) => {
      const from = document.activeElement;
      if (from instanceof HTMLElement && from !== document.body && !from.closest("#help-support")) opener.current = from;
      if (next) setView(next);
      if (panelOpen) closePanel();
      setOpen(true);
    },
    [panelOpen, closePanel],
  );
  const closeHelp = useCallback(() => {
    setOpen(false);
    // Focus returns to what opened it, or to the sidebar's Help & Support when that is gone or hidden.
    window.setTimeout(() => {
      const back = opener.current;
      opener.current = null;
      if (back?.isConnected && back.getClientRects().length) back.focus();
      else launcher.current?.focus();
    }, 0);
  }, []);

  // Ask Selestial opening takes the same side of the screen, so Help closes (adjusted while rendering, not after).
  const [chatWasOpen, setChatWasOpen] = useState(panelOpen);
  if (panelOpen !== chatWasOpen) {
    setChatWasOpen(panelOpen);
    if (panelOpen && open) setOpen(false);
  }

  // A help guide's "Ask our team" opens this panel on a report about the guide's area.
  const setAsk = useOptionalTutorials()?.setAsk;
  useEffect(() => {
    if (!setAsk || !enabled) return;
    setAsk((area: Area) => openHelp({ name: "report", area }));
    return () => setAsk(null);
  }, [setAsk, enabled, openHelp]);

  const value = useMemo(() => ({ open, view, openHelp, show: setView, closeHelp, launcher }), [open, view, openHelp, closeHelp]);
  return <HelpContext.Provider value={enabled ? value : null}>{children}</HelpContext.Provider>;
}

/** The panel's controls, or null outside the workspace (the locked screen, a support session). */
export function useHelp(): HelpStore | null {
  return useContext(HelpContext);
}

/** The person's browser and screen in a few words, for the "What we'll attach" preview. Never the raw user-agent. */
export function describeBrowser(): { browser: string | null; viewport: string | null; timezone: string | null } {
  if (typeof window === "undefined") return { browser: null, viewport: null, timezone: null };
  const ua = navigator.userAgent;
  const pick = (pattern: RegExp) => pattern.exec(ua)?.[1] ?? null;
  const name = /Edg\//.test(ua) ? `Edge ${pick(/Edg\/(\d+)/)}` : /Firefox\//.test(ua) ? `Firefox ${pick(/Firefox\/(\d+)/)}` : /Chrome\//.test(ua) ? `Chrome ${pick(/Chrome\/(\d+)/)}` : /Safari\//.test(ua) ? `Safari ${pick(/Version\/(\d+)/) ?? ""}`.trim() : "Browser";
  const system = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : null;
  let timezone: string | null = null;
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    timezone = null;
  }
  return { browser: system ? `${name} on ${system}` : name, viewport: `${window.innerWidth}×${window.innerHeight}`, timezone };
}
