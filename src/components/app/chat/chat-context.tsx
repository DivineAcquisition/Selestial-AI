"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useNavOwner } from "@/components/app/nav-owner";
import { DraftStore, newSlot, type Draft } from "@/lib/app/chat/drafts";
import { chatLink, isChatPath, SELESTIAL, type AboutRef, type ChatTarget, type Recipient } from "@/lib/app/chat/links";
import { breadcrumbsFor } from "@/lib/app/navigation-helpers";

/** A record a page offers to the chat as context. The server checks it again, and labels it from the record. */
export type OfferedRecord = AboutRef;

/** A new conversation opened from somewhere else in the app. Nothing here is ever sent for the person. */
export type OpenChat = {
  /** Who it is for: Selestial AI when nobody is named. */
  to?: Recipient;
  /** Words left in the message box to read, edit and send. Kept in memory, never in the address. */
  text?: string;
  /** What it is about. Without it, the records the page is showing. */
  about?: readonly AboutRef[];
  /** The page to come back to, when it is more exact than the one on screen (a record open on it). */
  from?: string;
};

type ChatStore = {
  /** A Selestial Support session: conversations belong to the company's own people, so it has none. */
  support: boolean;
  /** Unsent words and files, by conversation. */
  drafts: DraftStore;
  /** Goes to a new conversation, with the page to come back to. */
  openChat: (input?: OpenChat) => void;
  /** The same place as a link, for a control that is one. */
  hrefFor: (input?: OpenChat) => string;
  /** `openChat` with only words: what every "Ask Selestial AI" does. */
  ask: (text: string) => void;
  goTo: (target: ChatTarget) => void;
  /** The draft open in the document workspace, if any. */
  artifactId: string | null;
  openArtifact: (artifactId: string | null) => void;
  /** The configuration plan open beside the conversation, if any. One side column: opening it closes a draft. */
  planId: string | null;
  openPlan: (planId: string | null) => void;
  /** Where the person is, in words and as a path. Null in Chat itself. */
  page: { path: string; label: string } | null;
  offered: OfferedRecord[];
  offer: (records: OfferedRecord[]) => () => void;
  /** A page that knows more about what is on screen (Calendar's view and dates) says so here. */
  describe: (detail: { path: string; label: string } | null) => void;
};

const ChatContext = createContext<ChatStore | null>(null);
/** For components that work with or without the workspace (they check for null). */
export const ChatContextValue = ChatContext;

/**
 * Chat's state for the whole workspace. Conversations happen in one place (/app/chat); every other page only opens it, with
 * who the message is for, what it is about and, at most, words waiting in the box. The provider is keyed by person and
 * company (gate.tsx), so nothing here outlives a sign-out or a switch.
 */
export function ChatProvider({ support = false, children }: { userId: string; companyId: string; support?: boolean; children: React.ReactNode }) {
  const [drafts] = useState(() => new DraftStore());
  const [artifactId, setArtifactId] = useState<string | null>(null);
  const [planId, setPlanId] = useState<string | null>(null);
  const openArtifact = useCallback((id: string | null) => {
    setArtifactId(id);
    if (id) setPlanId(null);
  }, []);
  const openPlan = useCallback((id: string | null) => {
    setPlanId(id);
    if (id) setArtifactId(null);
  }, []);
  const [offers, setOffers] = useState<{ id: number; records: OfferedRecord[] }[]>([]);
  const [detail, describe] = useState<{ path: string; label: string } | null>(null);
  const counter = useRef(0);
  const pathname = usePathname();
  const router = useRouter();

  const offer = useCallback((records: OfferedRecord[]) => {
    const id = (counter.current += 1);
    setOffers((before) => [...before, { id, records }]);
    return () => setOffers((before) => before.filter((entry) => entry.id !== id));
  }, []);

  const owner = useNavOwner();
  const page = useMemo(() => {
    if (!pathname.startsWith("/app") || isChatPath(pathname)) return null;
    // A page's own description counts only while that page is open: what it shows, never record contents.
    if (detail && detail.path.split("?")[0] === pathname) return detail;
    const crumbs = breadcrumbsFor(pathname, owner);
    return { path: pathname, label: crumbs.length ? crumbs.map((crumb) => crumb.label).join(" › ") : "Home" };
  }, [pathname, detail, owner]);
  const offered = useMemo(() => {
    const seen = new Set<string>();
    return offers.flatMap((entry) => entry.records).filter((record) => (seen.has(`${record.table}:${record.id}`) ? false : (seen.add(`${record.table}:${record.id}`), true)));
  }, [offers]);

  const hrefFor = useCallback((input: OpenChat = {}) => chatLink({ kind: "new", to: input.to, about: input.about ?? offered, from: input.from ?? page?.path }), [offered, page]);
  const openChat = useCallback(
    (input: OpenChat = {}) => {
      if (page) drafts.pages.set(input.from ?? page.path, page.label);
      if (input.text?.trim()) drafts.suggest(newSlot(input.to ?? SELESTIAL), input.text.trim());
      router.push(hrefFor(input));
    },
    [drafts, hrefFor, page, router],
  );
  const ask = useCallback((text: string) => openChat({ text }), [openChat]);
  const goTo = useCallback((target: ChatTarget) => router.push(chatLink(target)), [router]);

  const value = useMemo<ChatStore>(() => ({ support, drafts, openChat, hrefFor, ask, goTo, artifactId, openArtifact, planId, openPlan, page, offered, offer, describe }), [support, drafts, openChat, hrefFor, ask, goTo, artifactId, openArtifact, planId, openPlan, page, offered, offer]);
  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat(): ChatStore {
  const store = useContext(ChatContext);
  if (!store) throw new Error("Chat needs a ChatProvider");
  return store;
}

/** One conversation's unsent message, live. */
export function useDraft(slot: string): Draft {
  const { drafts } = useChat();
  const read = () => drafts.get(slot);
  return useSyncExternalStore(drafts.subscribe, read, read);
}

/** A page offers the records it is showing to the chat, as removable context. Safe to call outside the workspace. */
export function useOfferChatContext(records: OfferedRecord[] | null) {
  const store = useContext(ChatContext);
  const offer = store?.offer;
  const signature = records ? records.map((record) => `${record.table}:${record.id}`).join(",") : "";
  useEffect(() => {
    if (!offer || !records || records.length === 0) return;
    return offer(records);
    // The signature is the identity of the records.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offer, signature]);
}

/**
 * A page describes what it is showing to the chat, in a path and words (for Calendar: the view, the dates
 * and the time zone). Only ids and words a person chose; never a record's contents. Cleared on leaving.
 */
export function useDescribeChatPage(detail: { path: string; label: string } | null) {
  const describe = useContext(ChatContext)?.describe;
  const signature = detail ? `${detail.path}|${detail.label}` : "";
  useEffect(() => {
    if (!describe) return;
    describe(detail);
    return () => describe(null);
    // The signature is the identity of the description.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [describe, signature]);
}
