/**
 * Stands in for "convex/react" in the onboarding journey (tests/journey): every query, mutation and action goes to the
 * app's real server functions, run by convex-test behind ../bridge.ts. Queries are asked again until they are unmounted,
 * so a screen updates when a record changes, as it does over Convex's socket. Offline is the browser's own: a call made
 * then waits and is sent when the connection is back, as Convex's client does.
 */
import { getFunctionName } from "convex/server";
import { ConvexError, convexToJson, jsonToConvex } from "convex/values";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

type Ref = Parameters<typeof getFunctionName>[0];
type Entry = { name: string; args: unknown; users: number; json: string | null; value: unknown; error: Error | null; listeners: Set<() => void> };
const entries = new Map<string, Entry>();
const POLL_MS = 250;

const failure = (error: { message: string; data?: unknown }) => (error.data !== undefined ? new ConvexError(error.data as never) : new Error(error.message));
async function post(path: string, body: unknown) {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return response.json();
}
const online = () => navigator.onLine || new Promise<void>((resolve) => window.addEventListener("online", () => resolve(), { once: true }));

let current: Promise<void> | null = null;
let queued: Promise<void> | null = null;
/**
 * Asks every open query again. While a round is out, everyone who asks shares the next one: its answers are read after
 * they asked. A save waits for that, as Convex's does: it resolves once open queries show what it wrote.
 */
function ask(): Promise<void> {
  if (!current) {
    current = round().finally(() => (current = null));
    return current;
  }
  queued ??= current.then(() => {
    queued = null;
    return ask();
  });
  return queued;
}
async function round() {
  const live = [...entries.entries()].filter(([, entry]) => entry.users > 0);
  if (!live.length || !navigator.onLine) return;
  try {
    const rows = (await post("/__journey/queries", live.map(([key, entry]) => ({ key, name: entry.name, args: entry.args })))) as { key: string; json?: string; error?: { message: string; data?: unknown } }[];
    for (const row of rows) {
      const entry = entries.get(row.key);
      if (!entry) continue;
      if (row.error) {
        entry.error = failure(row.error);
        entry.json = null;
      } else if (row.json !== entry.json || entry.error) {
        entry.json = row.json!;
        entry.error = null;
        entry.value = jsonToConvex(JSON.parse(row.json!));
      } else continue;
      for (const listener of entry.listeners) listener();
    }
  } catch {
    // The page is going away, or the connection dropped: asked again at the next turn.
  }
}
if (typeof window !== "undefined") {
  setInterval(() => current ?? void ask(), POLL_MS);
  /** For a check that wonders what a page is still waiting for. */
  (window as unknown as { __entries: () => string[] }).__entries = () => [...entries.entries()].filter(([, entry]) => entry.users > 0 && entry.json === null).map(([key, entry]) => `${key} ${entry.error?.message ?? "waiting"}`);
}

/** As with Convex, an answer nobody is watching is forgotten: coming back asks again. A failed one goes at once. */
function watch(key: string, entry: Entry, by: 1 | -1) {
  entry.users += by;
  if (entry.users === 0) setTimeout(() => entry.users === 0 && entries.get(key) === entry && entries.delete(key), entry.error ? 0 : 5_000);
}
const encode = (args: unknown) => convexToJson((args ?? {}) as never);
function useEntry(ref: Ref, args: unknown): Entry | null {
  const skip = args === "skip";
  const name = getFunctionName(ref);
  const key = skip ? null : `${name}:${JSON.stringify(encode(args))}`;
  const entry = useMemo(() => {
    if (!key) return null;
    let found = entries.get(key);
    if (!found) entries.set(key, (found = { name, args: JSON.parse(key.slice(name.length + 1)), users: 0, json: null, value: undefined, error: null, listeners: new Set() }));
    return found;
  }, [key, name]);
  useEffect(() => {
    if (!entry || !key) return;
    watch(key, entry, 1);
    void ask();
    return () => watch(key, entry, -1);
  }, [entry, key]);
  const subscribe = useCallback(
    (listener: () => void) => {
      entry?.listeners.add(listener);
      return () => void entry?.listeners.delete(listener);
    },
    [entry],
  );
  const read = () => (entry ? (entry.error ?? entry.value) : undefined);
  useSyncExternalStore(subscribe, read, read);
  return entry;
}

export function useQuery(ref: Ref, args?: unknown) {
  const entry = useEntry(ref, args);
  if (entry?.error) throw entry.error;
  return entry?.value;
}

/** Several queries under names of the caller's choosing, asked with everything else. An error is returned, not thrown, as Convex does. */
export function useQueries(queries: Record<string, { query: Ref; args: unknown }>) {
  const wanted = Object.entries(queries).map(([name, { query, args }]) => ({ name, key: `${getFunctionName(query)}:${JSON.stringify(encode(args))}`, fn: getFunctionName(query) }));
  const keys = wanted.map((row) => row.key).join("\n");
  const open = useMemo(() => {
    for (const row of wanted) if (!entries.has(row.key)) entries.set(row.key, { name: row.fn, args: JSON.parse(row.key.slice(row.fn.length + 1)), users: 0, json: null, value: undefined, error: null, listeners: new Set() });
    return wanted.map((row) => ({ ...row, entry: entries.get(row.key)! }));
    // The keys say which queries these are; the array itself is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
  useEffect(() => {
    for (const row of open) watch(row.key, row.entry, 1);
    void ask();
    return () => open.forEach((row) => watch(row.key, row.entry, -1));
  }, [open]);
  const subscribe = useCallback(
    (listener: () => void) => {
      for (const row of open) row.entry.listeners.add(listener);
      return () => open.forEach((row) => row.entry.listeners.delete(listener));
    },
    [open],
  );
  const seen = () => open.map((row) => row.entry.error?.message ?? row.entry.json ?? "").join("\n");
  useSyncExternalStore(subscribe, seen, seen);
  return Object.fromEntries(open.map((row) => [row.name, row.entry.error ?? row.entry.value]));
}

const stable = new Map<string, (args?: unknown) => Promise<unknown>>();
const caller = (kind: "mutation" | "action", ref: Ref) => {
  const name = getFunctionName(ref);
  const key = `${kind}:${name}`;
  let run = stable.get(key);
  if (!run)
    stable.set(
      key,
      (run = async (args?: unknown) => {
        await online();
        const answer = (await post(`/__journey/${kind}`, { name, args: encode(args) })) as { json?: string; error?: { message: string; data?: unknown } };
        await ask();
        if (answer.error) throw failure(answer.error);
        return jsonToConvex(JSON.parse(answer.json!));
      }),
    );
  return run;
};
export const useMutation = (ref: Ref) => caller("mutation", ref);
export const useAction = (ref: Ref) => caller("action", ref);

/** What a list showed last, kept on screen while a longer one is read. */
const lastPage = new Map<string, unknown[]>();
/** "Show more" asks for a longer first page: what is on screen is the same rows, and there is one question to keep fresh. */
export function usePaginatedQuery(ref: Ref, args: unknown, options?: { initialNumItems?: number }) {
  const first = options?.initialNumItems ?? 20;
  const asked = args === "skip" ? "skip" : JSON.stringify(encode(args));
  const [more, setMore] = useState({ asked, items: first });
  const items = more.asked === asked ? more.items : first;
  const page = useQuery(ref, args === "skip" ? "skip" : { ...(args as object), paginationOpts: { numItems: items, cursor: null } }) as { page: unknown[]; isDone: boolean } | undefined;
  const list = `${getFunctionName(ref)}:${asked}`;
  useEffect(() => {
    if (page) lastPage.set(list, page.page);
  }, [list, page]);
  const before = page ? null : lastPage.get(list);
  const status = page ? (page.isDone ? ("Exhausted" as const) : ("CanLoadMore" as const)) : before ? ("LoadingMore" as const) : ("LoadingFirstPage" as const);
  return { results: page?.page ?? before ?? [], status, isLoading: !page, loadMore: (n: number) => status === "CanLoadMore" && setMore({ asked, items: items + n }) };
}
export function useConvex() {
  return useMemo(() => ({ query: async (ref: Ref, args?: unknown) => ((await post("/__journey/queries", [{ key: "one", name: getFunctionName(ref), args: encode(args) }])) as { json: string }[]).map((row) => jsonToConvex(JSON.parse(row.json)))[0], mutation: (ref: Ref, args?: unknown) => caller("mutation", ref)(args), action: (ref: Ref, args?: unknown) => caller("action", ref)(args) }), []);
}
export const usePreloadedQuery = () => undefined;
export const useConvexAuth = () => ({ isLoading: false, isAuthenticated: true });
export function ConvexProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
export const ConvexProviderWithAuth = ConvexProvider;
export class ConvexReactClient {}

const subscribeOnline = (listener: () => void) => {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
};
export function useConvexConnectionState() {
  const connected = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  return { isWebSocketConnected: connected, hasInflightRequests: false, hasEverConnected: true, connectionCount: 1, connectionRetries: 0, timeOfOldestInflightRequest: null, inflightActions: 0, inflightMutations: 0 };
}
