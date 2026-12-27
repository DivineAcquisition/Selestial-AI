"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";

import { isChatPath } from "@/lib/app/chat/links";
import { parseSidebarState, serializeSidebarState, sidebarStorageKey, syncToPath, toggleCollapsed, type SidebarState } from "@/lib/app/navigation-helpers";

// What the sidebar remembers, apart from how it is drawn: the frame (shell.tsx) needs it too, to give the page the room.

type Held = { key: string; path: string; state: SidebarState };
type SidebarStore = { state: SidebarState; update: (change: (state: SidebarState) => SidebarState) => void; toggle: () => void };
const SidebarContext = createContext<SidebarStore | null>(null);

function stored(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Holds the selected department and the open agents for one person in one company, and keeps them
 * across visits, with whether the sidebar is collapsed. One store serves both the desktop sidebar and the
 * phone drawer, so they never disagree.
 *
 * Chat has a list of its own, so the sidebar folds to its strip while Chat is open and is as it was on leaving. Unfolding it
 * there lasts for that visit to Chat and never changes what is remembered.
 */
export function SidebarStateProvider({ userId, companyId, children }: { userId: string; companyId: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const key = sidebarStorageKey(userId, companyId);
  const fresh = (): Held => ({ key, path: pathname, state: syncToPath(parseSidebarState(stored(key)), pathname) });
  const [held, setHeld] = useState<Held>(fresh);

  // Arriving somewhere new, by a click or a deep link, opens the agent that page belongs to. Staying on a
  // page changes nothing, so a person can switch department or close an agent while they are on its page.
  let current = held;
  if (held.key !== key) {
    current = fresh();
    setHeld(current);
  } else if (held.path !== pathname) {
    current = { ...held, path: pathname, state: syncToPath(held.state, pathname) };
    setHeld(current);
  }

  useEffect(() => {
    try {
      window.localStorage.setItem(current.key, serializeSidebarState(current.state));
    } catch {
      // Private browsing or a full disk: the sidebar still works, it just is not remembered.
    }
  }, [current.key, current.state]);

  const chat = isChatPath(pathname);
  const [unfolded, setUnfolded] = useState(false);
  if (!chat && unfolded) setUnfolded(false);
  const update: SidebarStore["update"] = (change) => setHeld((before) => ({ ...before, state: change(before.state) }));
  const toggle = () => (chat ? setUnfolded((before) => !before) : update(toggleCollapsed));
  const { collapsed: _remembered, ...open } = current.state;
  void _remembered;
  const state: SidebarState = !chat ? current.state : unfolded ? open : { ...open, collapsed: true };
  return <SidebarContext.Provider value={{ state, update, toggle }}>{children}</SidebarContext.Provider>;
}

export function useSidebarStore(): SidebarStore {
  const store = useContext(SidebarContext);
  if (!store) throw new Error("The sidebar needs a SidebarStateProvider");
  return store;
}

/** Whether the sidebar is collapsed, and the switch. Null where there is no sidebar state to remember it in. */
export function useSidebarCollapse(): { collapsed: boolean; toggle: () => void } | null {
  const store = useContext(SidebarContext);
  return store && { collapsed: store.state.collapsed === true, toggle: store.toggle };
}
