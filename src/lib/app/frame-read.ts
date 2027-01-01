"use client";

import { useQueries, type RequestForQueries } from "convex/react";
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server";
import { useEffect, useMemo, useRef, useState } from "react";

import { mayPass } from "@/lib/app/ask-again";
import { useReportFailure } from "@/lib/app/report-failure";

/** How long a read rests before it is asked again. The first is shorter than a page's own (./ask-again.ts): a page asking for the same thing then gets a new answer. */
const RESTS_MS = [400, 2_000, 10_000, 60_000] as const;

/**
 * A read the workspace can do without: a badge, a notice, a count, the bell. `useQuery` throws when a read fails, and
 * around every page there is nothing to catch it but the error page for the whole workspace, menu included. This one
 * reports the failure and answers undefined, as while loading, so only what it was for goes missing.
 *
 * Convex keeps a failed answer until something the read depends on changes, so one busy second would leave a badge
 * missing until the next reload. A failure that may pass is let go of for a moment and asked again, less and less often.
 *
 * Not for the reads that decide who may see what (the company, the role, two-step verification, setup), nor for a page's
 * own: those are said on the page, with Retry. tests/journey/frame.journey.ts breaks each of the frame's in turn, and
 * "a busy moment at the backend" in tests/trial-owner/day.ts does it over Convex's own connection.
 */
export function useFrameRead<Query extends FunctionReference<"query">>(query: Query, args: FunctionArgs<Query> | "skip"): FunctionReturnType<Query> | undefined {
  const name = getFunctionName(query);
  const wanted = JSON.stringify(args);
  const [resting, setResting] = useState(false);
  const tries = useRef(0);
  const asked = useMemo(
    (): RequestForQueries => (args === "skip" || resting ? {} : { read: { query, args } }),
    // The reference and the arguments are new objects on every render; their name and contents are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [name, wanted, resting],
  );
  const answer = useQueries(asked).read as FunctionReturnType<Query> | Error | undefined;
  const failed = answer instanceof Error ? answer : null;
  const answered = answer !== undefined && !failed;
  const report = useReportFailure();
  useEffect(() => {
    if (answered) tries.current = 0;
  }, [answered]);
  useEffect(() => {
    if (!failed) return;
    report(failed, `frame.${name.replace(":", ".")}`);
    if (!mayPass(failed)) return;
    const timer = window.setTimeout(() => setResting(true), 0);
    return () => window.clearTimeout(timer);
  }, [failed, name, report]);
  useEffect(() => {
    if (!resting) return;
    const timer = window.setTimeout(() => {
      tries.current += 1;
      setResting(false);
    }, RESTS_MS[Math.min(tries.current, RESTS_MS.length - 1)]);
    return () => window.clearTimeout(timer);
  }, [resting]);
  return answer instanceof Error ? undefined : answer;
}
