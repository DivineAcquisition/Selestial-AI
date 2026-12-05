"use client";

/**
 * The assigned job, opened from a task link. The page itself is shared with My Work (./visit-page.tsx); this
 * file only reads the link's visit and hands the page the link's actions.
 */
import { useQuery } from "convex/react";

import { useNow } from "@/components/app/use-now";

import { api } from "../../../convex/_generated/api";
import { Loading } from "./shell";
import { VisitActionsProvider, useLinkActions } from "./visit-actions";
import { VisitView } from "./visit-page";

/** A focused link's page: the checklist, or one kind of photo. */
export function FocusPage({ token }: { token: string }) {
  return <JobPage token={token} view="job" />;
}

/** The assigned job. `view` picks the part a text linked to; the full page has all of it. */
export function JobPage({ token, view }: { token: string; view: "job" | "delay" | "photos" }) {
  const now = useNow();
  // The current minute goes with the request, so photo addresses refresh before they stop working.
  const data = useQuery(api.links.job, now ? { token, asOf: now } : "skip");
  const actions = useLinkActions(token);
  if (data === undefined) return <Loading what="your job" />;
  return (
    <VisitActionsProvider actions={actions}>
      <VisitView data={data} view={view} />
    </VisitActionsProvider>
  );
}
