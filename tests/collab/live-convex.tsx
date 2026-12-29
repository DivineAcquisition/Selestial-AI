/**
 * Stands in for "convex/react" in the local sandbox (./run.mjs): the product's screens ask the product's own functions, run by
 * ./backend.sandbox.ts, and every query is asked again when anything was written, as Convex does it.
 */
import { getFunctionName } from "convex/server";
import { ConvexError, convexToJson, jsonToConvex, type JSONValue, type Value } from "convex/values";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

type Ref = Parameters<typeof getFunctionName>[0];
type Entry = { name: string; args: unknown; json: string | null; value: unknown; error: Error | null; used: number };
type SandboxWindow = Window & { __as?: string; __calls?: { name: string; args: unknown }[]; __pendingQueries?: () => number };
const w = window as SandboxWindow;

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
let asking = 0;
w.__pendingQueries = () => asking;

const clean = (args: unknown): JSONValue => convexToJson(JSON.parse(JSON.stringify(args ?? {})) as Value);
const failure = (error: { data?: JSONValue; message?: string }) => (error.data !== undefined ? new ConvexError(jsonToConvex(error.data)) : new Error(error.message ?? "It failed."));
async function send(kind: "query" | "mutation" | "action", name: string, args: unknown): Promise<unknown> {
  const response = await fetch("/__sandbox/call", { method: "POST", body: JSON.stringify({ kind, name, args: clean(args), as: w.__as ?? "owner" }) });
  const answer = (await response.json()) as { value?: JSONValue; error?: { data?: JSONValue; message?: string } };
  if (answer.error) throw failure(answer.error);
  return jsonToConvex(answer.value ?? null);
}

async function ask(key: string) {
  const entry = entries.get(key);
  if (!entry) return;
  asking++;
  try {
    const value = await send("query", entry.name, entry.args);
    const json = JSON.stringify(convexToJson(value as Value));
    // The same answer keeps the same object, so nothing re-renders for nothing.
    if (json !== entry.json || entry.error) {
      Object.assign(entry, { json, value, error: null });
      changed();
    }
  } catch (error) {
    Object.assign(entry, { error: error as Error, json: null });
    changed();
  } finally {
    asking--;
  }
}

let version = 0;
async function poll() {
  try {
    const now = (await (await fetch("/__sandbox/version")).json()) as { version: number };
    if (now.version !== version) {
      version = now.version;
      await Promise.all([...entries].filter(([, entry]) => entry.used > 0).map(([key]) => ask(key)));
    }
  } catch {
    // The sandbox stopped: what is on screen stays.
  }
  window.setTimeout(() => void poll(), 250);
}
void poll();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function useKeyed(ref: Ref | null, args: unknown): Entry | null {
  const name = ref ? getFunctionName(ref) : "";
  const key = ref ? `${name}#${JSON.stringify(clean(args))}` : "";
  useEffect(() => {
    if (!key) return;
    let entry = entries.get(key);
    if (!entry) entries.set(key, (entry = { name, args, json: null, value: undefined, error: null, used: 0 }));
    const fresh = entry.used++ === 0;
    if (fresh) void ask(key);
    return () => void entry!.used--;
    // `key` is the name and the arguments together.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const read = () => {
    const entry = entries.get(key);
    return entry ? (entry.error ?? entry.value) : undefined;
  };
  const found = useSyncExternalStore(subscribe, read, read);
  if (found instanceof Error) throw found;
  return key ? ({ value: found } as Entry) : null;
}

export const useQuery = (ref: Ref, args?: unknown) => useKeyed(args === "skip" ? null : ref, args === "skip" ? {} : args)?.value;

const calls = new Map<string, (args: unknown) => Promise<unknown>>();
const caller = (kind: "mutation" | "action") => (ref: Ref) => {
  const name = getFunctionName(ref);
  let fn = calls.get(name);
  if (!fn) {
    fn = async (args: unknown) => {
      (w.__calls ??= []).push({ name, args: JSON.parse(JSON.stringify(args ?? null)) });
      return send(kind, name, args);
    };
    calls.set(name, fn);
  }
  return fn;
};
export const useMutation = caller("mutation");
export const useAction = caller("action");

/** Pages are read one after another from the server's own cursors. */
export function usePaginatedQuery(ref: Ref, args: unknown, options: { initialNumItems: number }) {
  const skip = args === "skip";
  const key = skip ? "skip" : JSON.stringify(clean(args));
  const [asked, setAsked] = useState<{ key: string; items: number }>({ key, items: options.initialNumItems });
  const items = asked.key === key ? asked.items : options.initialNumItems;
  const found = useQuery(ref, skip ? "skip" : { ...(args as object), paginationOpts: { numItems: items, cursor: null } }) as { page: unknown[]; isDone: boolean } | undefined;
  const loadMore = useCallback((more: number) => setAsked({ key, items: items + more }), [key, items]);
  return useMemo(() => ({ results: found?.page ?? [], status: found === undefined ? ("LoadingFirstPage" as const) : found.isDone ? ("Exhausted" as const) : ("CanLoadMore" as const), isLoading: found === undefined, loadMore }), [found, loadMore]);
}

export function useConvex() {
  return { query: (ref: Ref, args: unknown) => send("query", getFunctionName(ref), args), mutation: (ref: Ref, args: unknown) => send("mutation", getFunctionName(ref), args), action: (ref: Ref, args: unknown) => send("action", getFunctionName(ref), args) };
}
export const useConvexAuth = () => ({ isLoading: false, isAuthenticated: true });
export const useConvexConnectionState = () => ({ isWebSocketConnected: true, hasInflightRequests: false });
export function ConvexProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
export function useQueries(queries: Record<string, { query: Ref; args?: unknown }>) {
  const keys = Object.entries(queries).map(([name, { query, args }]) => [name, `${getFunctionName(query)}#${JSON.stringify(clean(args))}`, getFunctionName(query), args] as const);
  const all = keys.map((row) => row[1]).join("|");
  useEffect(() => {
    for (const [, key, name, args] of keys) {
      let entry = entries.get(key);
      if (!entry) entries.set(key, (entry = { name, args, json: null, value: undefined, error: null, used: 0 }));
      if (entry.used++ === 0) void ask(key);
    }
    return () => {
      for (const [, key] of keys) entries.get(key)!.used--;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all]);
  const stamp = () => keys.map(([, key]) => entries.get(key)?.json ?? "").join("|");
  useSyncExternalStore(subscribe, stamp, stamp);
  return Object.fromEntries(keys.map(([name, key]) => [name, entries.get(key)?.error ?? entries.get(key)?.value]));
}
