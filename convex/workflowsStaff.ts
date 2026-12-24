/**
 * Selestial Workflows diagnostics for the staff console (docs/workflows/14-results-and-rollout.md): for one company,
 * whether its workflows can run and, when they can't, why (the platform stop, the company switch, a pause, nothing
 * published), and per workflow what is live, drafted, last tested and still running. Staff only; it changes nothing.
 */
import { v } from "convex/values";

import { notFound } from "./lib/errors";
import { staffQuery } from "./lib/builders";
import { companySwitchOn, workflowsStopped } from "./lib/dispatch/coverRule";
import { workflowState } from "./lib/workflows/store";
import type { WorkflowAuthoring } from "./lib/workflows/authoring";
import { CALLOUT_AUTHORING } from "./workflows";
import { QUOTE_AUTHORING } from "./workflowsSales";
import { APPLICATION_AUTHORING } from "./workflowsRecruiter";
import { COMPLAINT_AUTHORING } from "./workflowsCare";
import { RETURN_OFFER_AUTHORING } from "./workflowsRetention";

const ENTRIES = [CALLOUT_AUTHORING, QUOTE_AUTHORING, APPLICATION_AUTHORING, COMPLAINT_AUTHORING, RETURN_OFFER_AUTHORING] as unknown as readonly WorkflowAuthoring<unknown>[];

/** Why a workflow does or doesn't run new work, first reason first. */
export type RunState = "platform_stopped" | "company_off" | "nothing_published" | "paused" | "held" | "stopped" | "running";

export const diagnostics = staffQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const platformStopped = workflowsStopped();
    const companyOn = companySwitchOn(company);
    const workflows = [];
    for (const entry of ENTRIES) {
      const state = await workflowState(ctx, company, entry.def);
      const runState: RunState = platformStopped ? "platform_stopped" : !companyOn ? "company_off" : state.live.revision === 0 ? "nothing_published" : state.paused ? (state.paused.stopped ? "stopped" : state.paused.held ? "held" : "paused") : "running";
      workflows.push({
        name: entry.name,
        title: entry.contract.title,
        agent: entry.agentName,
        runState,
        liveRevision: state.live.revision,
        publishedAt: state.revisions[0]?.publishedAt ?? null,
        revisions: state.revisions.length,
        paused: state.paused ? { revision: state.paused.revision, at: state.paused.at } : null,
        draft: state.draft ? { version: state.draft.version, origin: state.draft.origin, stale: state.draft.stale, updatedAt: state.draft.updatedAt } : null,
        lastRun: state.lastRun ? { at: state.lastRun.at, passed: state.lastRun.passed, matchesLive: state.lastRun.matchesLive, matchesDraft: state.lastRun.matchesDraft } : null,
        inFlight: state.inFlight,
        /** A one-setting test running against the live revision (docs/workflows/15-one-setting-tests.md). */
        testing: (company.workflowTests ?? []).some((row) => row.key === entry.def.key && row.revision === state.live.revision),
      });
    }
    return { platformStopped, companyOn, workflows };
  },
});
