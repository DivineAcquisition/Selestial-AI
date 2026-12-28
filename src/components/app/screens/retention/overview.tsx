"use client";

/** Retention's operations page: the same home its address opens on (./home.tsx), inside the views every agent has. */
import { useMutation } from "convex/react";

import { AgentOperations } from "@/components/app/agent-operations/layout";
import { AskList } from "@/components/app/agentic/overview-parts";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../../convex/_generated/api";
import { CaseDrawer } from "./drawer";
import { RetentionHome } from "./home";
import { RETENTION_PATH, STATE_WORDS, useCaseParam } from "./shared";

const LEAD = "Notices when a customer relationship needs attention, coordinates the response, and follows through until the outcome is clear.";

export function RetentionOverviewScreen() {
  const { companyId, role } = useCompany();
  const now = useNow();
  const { openId, open, close } = useCaseParam();
  const overview = useStableQuery(api.retentionAgent.overview, now ? { companyId, asOf: now } : "skip");
  const reconcile = useMutation(api.retentionAgent.reconcileNow);
  const reading = useRun();

  if (!overview) {
    return (
      <AgentOperations agent="retention" name={"Retention"} lead={LEAD} overview={
        <div className="grid gap-4" aria-busy="true" aria-label="Loading Retention">
          <Skeleton className="h-12 rounded-xl" />
          <Skeleton className="h-56 rounded-xl" />
          <Skeleton className="h-8 rounded-xl" />
        </div>
      } />
    );
  }

  return (
    <AgentOperations
      agent="retention"
      name={"Retention"}
      lead={LEAD}
      status={{ label: STATE_WORDS[overview.state], tone: overview.paused || overview.state === "needs_you" ? "attention" : overview.state === "clear" ? "neutral" : overview.state === "working" ? "working" : "done" }}
      paused={overview.paused}
      // Its own Set up link says what stops it, so the shared setup line would repeat it.
      readiness={false}
      more={role !== "office" ? [{ label: "Check the records now", hint: "Read the records again now instead of waiting for the next scheduled check.", disabled: overview.paused || reading.busy, onSelect: () => void reading.run(() => reconcile({ companyId })) }] : []}
      overview={
        <>
          <FormError message={reading.error} />
          <RetentionHome overview={overview} now={now} onOpen={open} heading="h2">
            <AskList
              id="retention-ask"
              agent="Retention"
              items={[
                { label: "Show cases waiting on you", href: `${RETENTION_PATH}/needs-attention` },
                { label: "Show recovery cases", href: `${RETENTION_PATH}/recovery` },
                { label: "Ask which cases are waiting on me, and what is due next", prompt: "Which retention cases are waiting on me, and what is due next on each?" },
                { label: "Ask about one client's open cases", prompt: "What retention cases are open for this client, and what is Selestial doing on each? Client: " },
              ]}
            />
          </RetentionHome>
          <CaseDrawer id={openId} onClose={close} />
        </>
      }
    />
  );
}
