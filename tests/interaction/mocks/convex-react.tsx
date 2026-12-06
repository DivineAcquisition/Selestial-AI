/**
 * Stands in for "convex/react" in the interaction harness. Queries answer from the fixture the page was
 * given (window.__answers, keyed by function name); mutations and actions answer nothing and are recorded
 * in window.__calls, so a check can read exactly what a save would have sent. window.__failNext names a
 * function whose next call fails, to see how a screen reports a failed save.
 */
import { getFunctionName } from "convex/server";

type Ref = Parameters<typeof getFunctionName>[0];
type Call = { name: string; args: unknown };
type HarnessWindow = Window & { __answers?: Record<string, unknown>; __calls?: Call[]; __failNext?: string | null };

const harness = () => window as HarnessWindow;
const answer = (ref: Ref) => harness().__answers?.[getFunctionName(ref)];

const call = (ref: Ref) => async (args: unknown) => {
  const name = getFunctionName(ref);
  const w = harness();
  (w.__calls ??= []).push({ name, args: JSON.parse(JSON.stringify(args ?? null)) });
  if (w.__failNext === name) {
    w.__failNext = null;
    throw new Error("The connection dropped. Try again.");
  }
  return null;
};

export function useQuery(ref: Ref, args?: unknown) {
  return args === "skip" ? undefined : answer(ref);
}
export function useMutation(ref: Ref) {
  return call(ref);
}
export function useAction(ref: Ref) {
  return call(ref);
}
export function usePaginatedQuery(ref: Ref, args?: unknown) {
  const results = args === "skip" ? [] : ((answer(ref) as unknown[] | undefined) ?? []);
  return { results, status: "Exhausted" as const, isLoading: false, loadMore: () => undefined };
}
export function useConvex() {
  return { query: async (ref: Ref) => answer(ref), mutation: (ref: Ref, args: unknown) => call(ref)(args), action: (ref: Ref, args: unknown) => call(ref)(args) };
}
export function useConvexAuth() {
  return { isLoading: false, isAuthenticated: true };
}
export function ConvexProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
