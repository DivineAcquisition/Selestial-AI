/** Stands in for "convex/react" in the design review: queries answer from ../data.ts and no call goes anywhere. */
import { getFunctionName } from "convex/server";

import { day, detail, UPDATE_AT, NOW } from "../data";
import { change, read, say, useReview } from "../store";

type Ref = Parameters<typeof getFunctionName>[0];
const cache = new Map<string, unknown>();
function answer(name: string, args: Record<string, unknown>): unknown {
  const { scenario, role } = read();
  const key = JSON.stringify([name, args.jobId ?? null, scenario, role]);
  if (cache.has(key)) return cache.get(key);
  const value = name === "fieldOps:day" ? day(scenario, role) : name === "fieldOps:visit" ? detail(String(args.jobId), scenario, role) : name === "compliance:readiness" ? { operations: [{ key: "sms", state: "ready", blockers: [] }] } : name === "branches:list" ? { branches: [], chosen: null } : undefined;
  cache.set(key, value);
  return value;
}

/** Each call says what it would have done. Only the crew's issue changes the made-up day, so its confirmation can be followed. */
const WORDS: Record<string, string> = {
  "dispatchOps:askCleaner": "Simulated: a text would be queued to this cleaner. Nothing was sent.",
  "dispatchOps:cleanerIsComing": "Simulated: their ETA would be recorded. Nothing changed.",
  "dispatchOps:recordCannotAttend": "Simulated: their place would open and cover would start. Nothing changed.",
  "dispatchOps:confirmNoShow": "Simulated: a no-show would be recorded as yours. Nothing changed.",
  "dispatchOps:decideReport": "Simulated: the issue is acknowledged in this review only.",
  "fieldOps:shareVisitLink": "Simulated: a customer link would be made. No link exists.",
};
async function call(name: string) {
  await new Promise((resolve) => setTimeout(resolve, 350));
  say(WORDS[name] ?? "Simulated. Nothing was saved or sent.");
  switch (name) {
    case "dispatchOps:askCleaner":
      return { repeated: false, problem: null };
    case "dispatchOps:confirmNoShow":
      return { stepsComplete: false, notMet: ["the arrival window has not ended"] };
    case "dispatchOps:decideReport":
      change({ scenario: { ...read().scenario, acknowledged: true } });
      return null;
    case "fieldOps:shareVisitLink":
      return { url: "https://example.invalid/sample-visit-link", expiresAt: (read().scenario.updated ? UPDATE_AT : NOW) + 5 * 86_400_000, linkId: "sample" };
    case "fieldOps:locate":
    case "fieldOps:retryReview":
      return { queued: 0 };
    default:
      return null;
  }
}

export function useQuery(ref: Ref, args?: unknown) {
  useReview();
  return args === "skip" ? undefined : answer(getFunctionName(ref), (args ?? {}) as Record<string, unknown>);
}
const stable = new Map<string, () => Promise<unknown>>();
export function useMutation(ref: Ref) {
  const name = getFunctionName(ref);
  if (!stable.has(name)) stable.set(name, () => call(name));
  return stable.get(name)!;
}
export const useAction = useMutation;
export const useConvex = () => ({ query: async () => undefined, mutation: async () => undefined });
export const useConvexAuth = () => ({ isLoading: false, isAuthenticated: true });
export const usePaginatedQuery = () => ({ results: [], status: "Exhausted", loadMore: () => undefined, isLoading: false });
export const useQueries = () => ({});
