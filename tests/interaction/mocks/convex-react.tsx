/**
 * Stands in for "convex/react" in the interaction harness. Queries answer from the fixture the page was
 * given (window.__answers, keyed by function name); mutations and actions answer nothing and are recorded
 * in window.__calls, so a check can read exactly what a save would have sent. window.__failNext names a
 * function whose next call fails, to see how a screen reports a failed save. window.__afterCall can name,
 * per function, how a call changes the answers (a save starting a new revision, say) and what it returns;
 * queries then answer afresh, as Convex's do once a mutation's writes are in. window.__holdNext names a
 * function whose next call waits until window.__release() is called, to see what typing during a save does.
 */
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { useSyncExternalStore } from "react";

type Ref = Parameters<typeof getFunctionName>[0];
type Call = { name: string; args: unknown };
type HarnessWindow = Window & { __answers?: Record<string, unknown>; __calls?: Call[]; __failNext?: string | null; __unanswered?: string[]; __afterCall?: Record<string, (answers: Record<string, unknown>, args: unknown) => unknown>; __holdNext?: string | null; __release?: () => void };

const harness = () => window as HarnessWindow;
/**
 * A query the fixture has no answer for is noted in window.__unanswered: its screen part stays loading. A query that
 * answers per record can be answered for one set of arguments under "name#" + JSON of the arguments; the plain name
 * answers every other call.
 */
const answer = (ref: Ref, args?: unknown) => {
  const name = getFunctionName(ref);
  const w = harness();
  const keyed = args !== undefined && w.__answers ? `${name}#${JSON.stringify(args)}` : null;
  if (keyed && keyed in w.__answers!) return w.__answers![keyed];
  if (!w.__answers || !(name in w.__answers)) {
    const asked = (w.__unanswered ??= []);
    if (!asked.includes(name)) asked.push(name);
  }
  const found = w.__answers?.[name];
  // An answer that depends on what was asked (one record of several) is a function of the arguments.
  return typeof found === "function" ? (found as (args: unknown) => unknown)(args) : found;
};

/** window.__ConvexError: what the server throws when it refuses, for an __afterCall that refuses. */
if (typeof window !== "undefined") (window as Window & { __ConvexError?: typeof ConvexError }).__ConvexError = ConvexError;

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
/** window.__notify(): answer every query afresh, as Convex does when the record changes (a live update). */
if (typeof window !== "undefined") (window as Window & { __notify?: () => void }).__notify = () => listeners.forEach((listener) => listener());

const call = (ref: Ref) => async (args: unknown) => {
  const name = getFunctionName(ref);
  const w = harness();
  (w.__calls ??= []).push({ name, args: JSON.parse(JSON.stringify(args ?? null)) });
  if (w.__failNext === name) {
    w.__failNext = null;
    throw new Error("The connection dropped. Try again.");
  }
  if (w.__holdNext === name) {
    w.__holdNext = null;
    await new Promise<void>((resolve) => (w.__release = resolve));
  }
  const after = w.__afterCall?.[name];
  if (after && w.__answers) {
    const value = after(w.__answers, args);
    for (const listener of listeners) listener();
    return value ?? null;
  }
  return null;
};

export function useQuery(ref: Ref, args?: unknown) {
  const skip = args === "skip";
  return useSyncExternalStore(subscribe, () => (skip ? undefined : answer(ref, args)));
}
// Convex's own hooks return the same function on every render; effects that depend on it rely on that.
const stable = new Map<string, (args: unknown) => Promise<unknown>>();
const callFor = (ref: Ref) => {
  const name = getFunctionName(ref);
  let fn = stable.get(name);
  if (!fn) stable.set(name, (fn = call(ref)));
  return fn;
};
export function useMutation(ref: Ref) {
  return callFor(ref);
}
export function useAction(ref: Ref) {
  return callFor(ref);
}
export function usePaginatedQuery(ref: Ref, args?: unknown) {
  const results = args === "skip" ? [] : ((answer(ref, args) as unknown[] | undefined) ?? []);
  return { results, status: "Exhausted" as const, isLoading: false, loadMore: () => undefined };
}
export function useConvex() {
  return { query: async (ref: Ref, args?: unknown) => answer(ref, args), mutation: (ref: Ref, args: unknown) => call(ref)(args), action: (ref: Ref, args: unknown) => call(ref)(args) };
}
export function useConvexAuth() {
  return { isLoading: false, isAuthenticated: true };
}
/** The cleaner pages make their own client. Nothing here connects anywhere. */
export class ConvexReactClient {}
export function ConvexProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
/**
 * The connection the way Convex's client reports it, from the browser's own online state: Playwright's offline
 * switch drops it. `window.__inflight` stands for a request still on its way.
 */
const onlineNow = () => navigator.onLine;
const onlineChanges = (listener: () => void) => {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
};
export function useConvexConnectionState() {
  const connected = useSyncExternalStore(onlineChanges, onlineNow);
  return { isWebSocketConnected: connected, hasInflightRequests: Boolean((window as { __inflight?: boolean }).__inflight) };
}

/** Several queries under names of the caller's choosing, each answered like useQuery. The same answer is the same object. */
export function useQueries(queries: Record<string, { query: Ref; args?: unknown }>) {
  const read = () => harness().__answers;
  useSyncExternalStore(subscribe, read, read);
  return Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, answer(query, args)]));
}
