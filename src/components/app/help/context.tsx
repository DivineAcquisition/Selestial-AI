"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { useOptionalTutorials } from "@/components/app/tutorials/host";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { HealthKey } from "../../../../convex/lib/support/health";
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
  /** What's new: the latest changes to Selestial. */
  | { name: "updates" }
  /** Account health; with a part, scrolled to that part. */
  | { name: "health"; part?: HealthKey }
  | { name: "request"; id: Id<"supportRequests"> };

type HelpStore = {
  open: boolean;
  view: HelpView;
  openHelp: (view?: HelpView) => void;
  /**
   * For something that opens Help only once an answer comes back: call it when the person asks, and call what it returns
   * with the view. Help opens only if nobody opened, moved or closed it in between; false says it stayed as it was.
   */
  openLater: () => (view: HelpView) => boolean;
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

  // Counts every time Help is opened, moved or closed, so a late answer can tell the person has gone elsewhere.
  const moves = useRef(0);

  const openHelp = useCallback(
    (next?: HelpView) => {
      moves.current += 1;
      const from = document.activeElement;
      if (from instanceof HTMLElement && from !== document.body && !from.closest("#help-support")) opener.current = from;
      if (next) setView(next);
      setOpen(true);
    },
    [],
  );
  const show = useCallback((next: HelpView) => {
    moves.current += 1;
    setView(next);
  }, []);
  const openLater = useCallback(() => {
    const asked = moves.current;
    return (next: HelpView) => {
      if (moves.current !== asked) return false;
      openHelp(next);
      return true;
    };
  }, [openHelp]);
  const closeHelp = useCallback(() => {
    moves.current += 1;
    setOpen(false);
    // Focus returns to what opened it, or to the sidebar's Help & Support when that is gone or hidden.
    window.setTimeout(() => {
      const back = opener.current;
      opener.current = null;
      if (back?.isConnected && back.getClientRects().length) back.focus();
      else launcher.current?.focus();
    }, 0);
  }, []);

  // A help guide's "Ask our team" opens this panel on a report about the guide's area.
  const setAsk = useOptionalTutorials()?.setAsk;
  useEffect(() => {
    if (!setAsk || !enabled) return;
    setAsk((area: Area) => openHelp({ name: "report", area }));
    return () => setAsk(null);
  }, [setAsk, enabled, openHelp]);

  const value = useMemo(() => ({ open, view, openHelp, openLater, show, closeHelp, launcher }), [open, view, openHelp, openLater, show, closeHelp]);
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
