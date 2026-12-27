/**
 * Which branch this browser is looking at, for each company (docs/commercial/06-branches.md). A courtesy for the screen: the
 * backend checks the branch on every call, and looking at one never shows more than the person already may see.
 */
import { getFunctionName } from "convex/server";
import type { ConvexReactClient } from "convex/react";

const KEY = "selestial.branch.";
const listeners = new Set<() => void>();
/** For a browser that keeps nothing (private mode): the choice lasts for the page. */
const kept = new Map<string, string>();

export function readBranch(companyId: string): string | null {
  if (kept.has(companyId)) return kept.get(companyId) || null;
  try {
    return window.localStorage.getItem(KEY + companyId);
  } catch {
    return null;
  }
}

export function chooseBranch(companyId: string, branchId: string | null) {
  kept.set(companyId, branchId ?? "");
  try {
    if (branchId) window.localStorage.setItem(KEY + companyId, branchId);
    else window.localStorage.removeItem(KEY + companyId);
  } catch {
    // Kept for this page only.
  }
  for (const listener of listeners) listener();
}

export function onBranchChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const BOUND = new Set<PropertyKey>(["watchQuery", "watchPaginatedQuery", "mutation", "query"]);
/** Calls that name a company and aren't about its records: the branch list itself, and the person's own sign-in. */
const APART = new Set(["branches:list", "branches:setup", "teamSecurity:mine"]);

/** The same record client, adding the branch to every call that names a company. */
export function branchClient(client: ConvexReactClient, branchId: string): ConvexReactClient {
  return new Proxy(client, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      if (!BOUND.has(prop)) return value.bind(target);
      return (fn: never, args?: unknown, ...rest: unknown[]) => {
        const bound = args && typeof args === "object" && "companyId" in args && !APART.has(getFunctionName(fn)) ? { ...args, viewBranchId: branchId } : args;
        return value.call(target, fn, bound ?? {}, ...rest);
      };
    },
  });
}
