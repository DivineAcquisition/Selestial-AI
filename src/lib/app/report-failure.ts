"use client";

/**
 * Background work that fails is reported, not thrown away (audit finding 07; docs/reliability/04-errors.md).
 *
 * For a call whose failure the person doesn't need to act on (a read marker, a presence heartbeat, a refresh
 * that runs again on its own), the screen calls `quietly(work, "area.name")` instead of `.catch(() => undefined)`.
 * The failure's kind, area and route are sent to convex/clientFailures.ts, which notices when the same failure
 * happens to several people. Only failures that are the service's or the connection's are sent; a refusal
 * working as intended (a rate limit, a missing permission) is not. No words of the error are ever sent.
 *
 * A failure the person needs to know about is still shown on the screen; this is not a substitute for that.
 */
import { useConvex, useMutation, type ConvexReactClient } from "convex/react";
import { useCallback } from "react";

import { useOptionalCompany } from "@/components/app/company";
import { codeOf, failureKind } from "@/lib/app/request-error";
import { captureFailure } from "@/lib/monitor";
import { linkArea } from "@/lib/monitor/links";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { cleanArea, fingerprintOf, routePattern, WATCHED_KINDS, type FailureKind } from "../../../convex/lib/failures";

/** One report per failure per tab in this time, so a screen failing in a loop sends one, not hundreds. */
export const REPORT_GAP_MS = 5 * 60 * 1000;
const MAX_REMEMBERED = 200;
const lastSent = new Map<string, number>();

/** Whether this failure should be sent now. Remembers that it was. */
export function shouldReport(fingerprint: string, now: number, sent: Map<string, number> = lastSent): boolean {
  const last = sent.get(fingerprint);
  if (last !== undefined && now - last < REPORT_GAP_MS) return false;
  sent.delete(fingerprint);
  sent.set(fingerprint, now);
  if (sent.size > MAX_REMEMBERED) {
    const oldest = sent.keys().next().value;
    if (oldest !== undefined) sent.delete(oldest);
  }
  return true;
}

export function resetFailureReportsForTests() {
  lastSent.clear();
}

/** What would be sent for this failure, or null when nothing should be. Pure apart from `shouldReport`. */
export function failureReport(error: unknown, area: string, path: string, now: number, sent: Map<string, number> = lastSent): { area: string; kind: FailureKind; route: string; code?: string } | null {
  const clean = cleanArea(area);
  const kind = failureKind(error);
  if (!clean || !WATCHED_KINDS.has(kind)) return null;
  const route = routePattern(path);
  if (!shouldReport(fingerprintOf(clean, kind, route), now, sent)) return null;
  const code = codeOf(error);
  return { area: clean, kind, route, ...(code ? { code } : {}) };
}

type Send = (args: { companyId: Id<"companies"> } & NonNullable<ReturnType<typeof failureReport>>) => Promise<unknown>;

function sendReport(send: Send | null, companyId: Id<"companies"> | null, error: unknown, area: string) {
  if (typeof window === "undefined") return;
  const report = failureReport(error, area, window.location.pathname, Date.now());
  if (!report) return;
  // Error tracking, where it is switched on, gets the error itself, cleaned (../monitor/scrub.ts).
  captureFailure(error, { area: report.area, kind: report.kind, route: report.route });
  // Outside a workspace (a staff view of the same screen) there is no one to report as, so Selestial is sent nothing.
  if (companyId === null || send === null) return;
  // The one failure that is dropped on purpose: reporting must never become a failure of its own.
  void send({ companyId, ...report }).catch(() => undefined);
}

/**
 * A failure on a quote, pay, sign or portal link, for error tracking only: there is no one signed in to report to
 * Selestial's own count as. `step` is what failed ("open", "accept"). Does nothing on any other page.
 */
export function reportLinkFailure(error: unknown, step: string) {
  const area = typeof window === "undefined" ? null : linkArea(window.location.pathname);
  if (area) sendReport(null, null, error, `${area}.${step}`);
}

export function useReportFailure() {
  const companyId = useOptionalCompany()?.companyId ?? null;
  const send = useMutation(api.clientFailures.report);
  return useCallback((error: unknown, area: string) => sendReport(send, companyId, error, area), [companyId, send]);
}

/**
 * For a screen that must render even when the providers above it failed (the workspace error screen): reports
 * through the Convex client when there is one, and sends nothing when there isn't, instead of failing itself.
 */
export function useReportFailureIfConnected() {
  const companyId = useOptionalCompany()?.companyId ?? null;
  const convex = useConvex() as ConvexReactClient | undefined;
  return useCallback(
    (error: unknown, area: string) => sendReport(convex ? (args) => convex.mutation(api.clientFailures.report, args) : null, companyId, error, area),
    [companyId, convex],
  );
}

/** Runs background work whose failure is reported, not shown. */
export function useQuietly() {
  const report = useReportFailure();
  return useCallback((work: Promise<unknown>, area: string) => void work.catch((caught: unknown) => report(caught, area)), [report]);
}
