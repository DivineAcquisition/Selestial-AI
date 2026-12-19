/**
 * Which company and role the app is showing. The list always comes from the server (api.mobile.contexts): the app
 * never invents a company or role, and choosing one grants nothing, because every function checks the membership or
 * My Work binding again. The last choice is remembered per person in secure storage.
 *
 * Leaving a context (sign-out, a switch, or the server no longer listing it) drops this phone's push registration for
 * it and the queued field work for it, so nothing from one person or company is left for the next.
 */
import { useAuth } from "@clerk/expo";
import { useConvex, useConvexAuth, useQuery } from "convex/react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { api } from "./convex";
import { purge } from "./offline/queue";
import { unregisterThisDevice } from "./push";
import { rememberContext, storedContext } from "./secure";
import { log } from "./telemetry";

type Contexts = NonNullable<ReturnType<typeof useContextsQuery>>;
export type MobileContext = Contexts["contexts"][number];
export type OfficeContext = Extract<MobileContext, { kind: "office" }>;
export type CleanerContext = Extract<MobileContext, { kind: "cleaner" }>;

function useContextsQuery() {
  const { isAuthenticated } = useConvexAuth();
  return useQuery(api.mobile.contexts, isAuthenticated ? {} : "skip");
}

export const contextKey = (ctx: { kind: "office" | "cleaner"; companyId: string }) => `${ctx.kind}:${ctx.companyId}`;

type SessionValue = {
  loading: boolean;
  userId: string | null;
  name: string | null;
  email: string | null;
  contexts: MobileContext[];
  active: MobileContext | null;
  /** Set when the context the person had open is no longer theirs (removed, disconnected, closing). */
  lost: string | null;
  choose: (next: MobileContext) => Promise<void>;
  leave: (reason: "switched" | "lost") => Promise<void>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, userId, signOut: clerkSignOut } = useAuth();
  const client = useConvex();
  const data = useContextsQuery();
  // The remembered choice, for the person it was read for: a different sign-in starts unrestored.
  const [memory, setMemory] = useState<{ user: string; chosen: string | null } | null>(null);
  const restored = Boolean(userId) && memory?.user === userId;
  const chosen = restored ? memory!.chosen : null;
  const setChosen = useCallback((next: string | null) => setMemory(userId ? { user: userId, chosen: next } : null), [userId]);
  const [lost, setLost] = useState<string | null>(null);
  const previous = useRef<MobileContext | null>(null);

  // Restore the remembered choice once per person.
  useEffect(() => {
    let cancelled = false;
    if (!userId) return;
    void storedContext(userId).then((stored) => {
      if (!cancelled) setMemory({ user: userId, chosen: stored ? `${stored.kind}:${stored.companyId}` : null });
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const contexts = useMemo(() => data?.contexts ?? [], [data]);
  const active = useMemo(() => {
    if (!data || !restored) return null;
    const match = contexts.find((ctx) => contextKey(ctx) === chosen);
    if (match) return match;
    // One context: open it. Several: the person picks.
    return chosen === null && contexts.length === 1 ? contexts[0]! : null;
  }, [data, restored, contexts, chosen]);

  // The server stopped listing the open context: say so once, and clear what belonged to it.
  useEffect(() => {
    const before = previous.current;
    if (data && restored && before && !contexts.some((ctx) => contextKey(ctx) === contextKey(before))) {
      setLost(`You no longer have access to ${before.company}${before.kind === "cleaner" ? " in My Work" : ""}.`);
      void cleanup(client, before, userId, "lost");
      if (userId) void rememberContext(userId, null);
      setChosen(null);
    }
    previous.current = active;
  }, [active, contexts, data, restored, client, userId, setChosen]);

  const choose = useCallback(
    async (next: MobileContext) => {
      const before = previous.current;
      if (before && contextKey(before) !== contextKey(next)) await cleanup(client, before, userId, "switched");
      setLost(null);
      setChosen(contextKey(next));
      if (userId) await rememberContext(userId, { kind: next.kind, companyId: next.companyId });
    },
    [client, userId, setChosen],
  );

  const leave = useCallback(
    async (reason: "switched" | "lost") => {
      const before = previous.current;
      if (before) await cleanup(client, before, userId, reason);
      setChosen(null);
      if (userId) await rememberContext(userId, null);
    },
    [client, userId, setChosen],
  );

  const signOut = useCallback(async () => {
    try {
      await unregisterThisDevice(client, "signed_out");
    } catch (error) {
      log.warn("unregister on sign-out", error);
    }
    await purge();
    if (userId) await rememberContext(userId, null);
    setChosen(null);
    previous.current = null;
    await clerkSignOut();
  }, [client, userId, clerkSignOut, setChosen]);

  const value: SessionValue = {
    loading: !isLoaded || (isSignedIn === true && (data === undefined || !restored)),
    userId: userId ?? null,
    name: data?.name ?? null,
    email: data?.email ?? null,
    contexts,
    active,
    lost,
    choose,
    leave,
    signOut,
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

async function cleanup(client: ReturnType<typeof useConvex>, ctx: MobileContext, userId: string | null | undefined, reason: "switched" | "lost") {
  try {
    await unregisterThisDevice(client, reason === "lost" ? "disabled" : "switched");
  } catch (error) {
    log.warn("unregister on leave", error);
  }
  if (userId) await purge({ owner: userId, company: ctx.companyId });
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession outside SessionProvider");
  return value;
}

export function useOffice(): OfficeContext {
  const { active } = useSession();
  if (!active || active.kind !== "office") throw new Error("useOffice outside an office context");
  return active;
}

export function useCleaner(): CleanerContext & { userId: string } {
  const { active, userId } = useSession();
  if (!active || active.kind !== "cleaner" || !userId) throw new Error("useCleaner outside a cleaner context");
  return { ...active, userId };
}

/** The current minute. Passing it as asOf keeps a query's arguments stable for a minute instead of every render. */
export function useMinute(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 60_000) * 60_000);
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 60_000) * 60_000), 15_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
