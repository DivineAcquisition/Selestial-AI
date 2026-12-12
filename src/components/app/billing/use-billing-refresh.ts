"use client";

/**
 * One way for every screen to ask billing to read Autumn's record again (convex/billing.ts refresh), instead of
 * each screen calling it on its own (Finding 02). The server allows six a minute per company; several screens
 * calling it at once used to use that up and the refusals were thrown away.
 *
 *  - Calls from every screen for one company share one request in flight and a short gap between requests.
 *  - "Refreshed a moment ago" is not a problem: billing was just read. Any other failure is shown.
 *  - Waiting for a payment to confirm polls with the shared policy (src/lib/app/retry-policy.ts): backoff and
 *    jitter, a set number of checks inside ten minutes, paused while the tab is hidden, then it stops and the
 *    screen offers a manual check and support. It never polls forever.
 */
import { useMutation } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { codeOf, messageOf } from "@/lib/app/request-error";
import { nextCheckIn, RETRY_RULES } from "@/lib/app/retry-policy";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/** The server's limit is six a minute; screens share a gap a little wider than that. */
const MIN_GAP_MS = 11_000;

export type RefreshOutcome = "asked" | "recent" | "failed";
type Gate = { inFlight: Promise<RefreshOutcome> | null; lastAt: number };
const gates = new Map<string, Gate>();

/** For tests: forget every company's gap. */
export function resetBillingRefreshForTests() {
  gates.clear();
}

/**
 * Shares one request in flight and a minimum gap per company. `force` skips the gap (a person pressed
 * "Check again") but still joins a request already going. Pure apart from `send`, so it is tested on its own.
 */
export function coalescedRefresh(companyId: string, send: () => Promise<unknown>, opts: { force?: boolean; now?: number; onProblem?: (problem: string | null) => void } = {}): Promise<RefreshOutcome> {
  const now = opts.now ?? Date.now();
  const gate = gates.get(companyId) ?? { inFlight: null, lastAt: 0 };
  gates.set(companyId, gate);
  if (gate.inFlight) return gate.inFlight;
  if (!opts.force && now - gate.lastAt < MIN_GAP_MS) return Promise.resolve("recent");
  const flight = send().then(
    () => {
      gate.lastAt = Date.now();
      opts.onProblem?.(null);
      return "asked" as const;
    },
    (caught: unknown) => {
      // Asked a moment ago, from this screen or another: billing was just read, which is what was wanted.
      if (codeOf(caught) === "limit") {
        gate.lastAt = Date.now();
        opts.onProblem?.(null);
        return "recent" as const;
      }
      opts.onProblem?.(messageOf(caught));
      return "failed" as const;
    },
  );
  gate.inFlight = flight.finally(() => {
    gate.inFlight = null;
  });
  return gate.inFlight;
}

export function useBillingRefresh(companyId: Id<"companies">) {
  const refresh = useMutation(api.billing.refresh);
  const [problem, setProblem] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const ask = useCallback(
    async (opts: { force?: boolean } = {}): Promise<RefreshOutcome> => {
      if (live.current) setChecking(true);
      try {
        return await coalescedRefresh(companyId, () => refresh({ companyId }), { force: opts.force, onProblem: (words) => live.current && setProblem(words) });
      } finally {
        if (live.current) setChecking(false);
      }
    },
    [companyId, refresh],
  );
  return { ask, problem, checking };
}

/**
 * Polls billing while `active` (a payment is still confirming), with the shared status-check policy. `exhausted`
 * turns true once the checks are spent: the screen then stops showing "updates by itself" and offers a manual
 * check and support. A manual check (`checkNow`) never restarts endless polling.
 */
export function useConfirmationPolling(companyId: Id<"companies">, active: boolean) {
  const { ask, problem, checking } = useBillingRefresh(companyId);
  const [exhausted, setExhausted] = useState(false);
  useEffect(() => {
    if (!active) return;
    const rule = RETRY_RULES.status_check;
    const startedAt = Date.now();
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const plan = () => {
      const wait = nextCheckIn(rule, attempt + 1, startedAt, Date.now());
      if (wait === null) {
        setExhausted(true);
        return;
      }
      timer = setTimeout(tick, wait);
    };
    const tick = () => {
      if (stopped) return;
      // A hidden tab doesn't poll; it looks again shortly, and the time budget keeps running.
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        if (Date.now() - startedAt >= rule.budgetMs) return setExhausted(true);
        timer = setTimeout(tick, 5_000);
        return;
      }
      attempt += 1;
      void ask().then(() => !stopped && plan());
    };
    // On arrival: read once at once, then follow the policy. A new round starts with its checks unspent.
    void ask({ force: true }).then(() => {
      if (stopped) return;
      setExhausted(false);
      plan();
    });
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [active, ask]);
  return { checkNow: () => ask({ force: true }), problem, checking, exhausted };
}
