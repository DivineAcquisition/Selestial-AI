"use client";

import { useQueries, type RequestForQueries } from "convex/react";
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server";
import { useEffect, useMemo } from "react";

import { useReportFailure } from "@/lib/app/report-failure";

/**
 * A read the workspace can do without: a badge, a notice, a count, the bell. `useQuery` throws when a read fails, and
 * around every page there is nothing to catch it but the error page for the whole workspace, menu included. This one
 * reports the failure and answers undefined, as while loading, so only what it was for goes missing. The subscription
 * stays open, so the next answer that works is shown.
 *
 * Not for the reads that decide who may see what (the company, the role, two-step verification, setup), nor for a page's
 * own: those are said on the page, with Retry. tests/journey/frame.journey.ts breaks each of the frame's in turn.
 */
export function useFrameRead<Query extends FunctionReference<"query">>(query: Query, args: FunctionArgs<Query> | "skip"): FunctionReturnType<Query> | undefined {
  const name = getFunctionName(query);
  const wanted = JSON.stringify(args);
  const asked = useMemo(
    (): RequestForQueries => (args === "skip" ? {} : { read: { query, args } }),
    // The reference and the arguments are new objects on every render; their name and contents are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [name, wanted],
  );
  const answer = useQueries(asked).read as FunctionReturnType<Query> | Error | undefined;
  const failed = answer instanceof Error ? answer : null;
  const report = useReportFailure();
  useEffect(() => {
    if (failed) report(failed, `frame.${name.replace(":", ".")}`);
  }, [failed, name, report]);
  return answer instanceof Error ? undefined : answer;
}
