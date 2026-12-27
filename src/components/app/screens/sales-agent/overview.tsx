"use client";

/** Sales's operations page: the same home its address opens on (./home.tsx), inside the views every agent has. */
import { useQuery } from "convex/react";

import { AgentOperations } from "@/components/app/agent-operations/layout";
import { AskList } from "@/components/app/agentic/overview-parts";
import { useRecordLink } from "@/components/app/agentic/record-split";
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../../convex/_generated/api";
import { SalesHome } from "./home";
import { NewInquiryButton } from "./new-inquiry";
import { SALES_PATH, STATE_WORDS } from "./shared";

const LEAD = "Turns inquiries into confirmed bookings.";

export function SalesOverviewScreen() {
  const { companyId } = useCompany();
  const now = useNow();
  // An opportunity opens at its own address, beside the Pipeline board.
  const open = useRecordLink("opportunity");
  const overview = useQuery(api.salesInquiries.overview, now ? { companyId, asOf: now } : "skip");
  const readiness = useQuery(api.salesInquiries.readiness, { companyId });

  if (!overview) {
    return (
      <AgentOperations agent="sales" name={"Sales"} lead={LEAD} overview={
        <div className="grid gap-5" aria-busy="true" aria-label="Loading Sales">
          <Skeleton className="h-56 rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      } />
    );
  }

  return (
    <AgentOperations
      agent="sales"
      name={"Sales"}
      lead={LEAD}
      status={{ label: STATE_WORDS[overview.state], tone: overview.paused || overview.state === "needs_you" ? "attention" : overview.state === "working" ? "working" : "done" }}
      paused={overview.paused}
      // Its own Set up door says what stops it, so the shared setup line would repeat it.
      readiness={false}
      primary={<NewInquiryButton onCreated={open} />}
      overview={
        <SalesHome overview={overview} readiness={readiness} now={now} onOpen={open} heading="h2">
          <AskList
            id="sales-ask"
            agent="Sales"
            items={[
              { label: "Show the pipeline", href: `${SALES_PATH}/pipeline` },
              { label: "Show follow-ups due", href: `${SALES_PATH}/follow-ups` },
              { label: "Ask which opportunities are waiting on me", prompt: "Which open sales opportunities are waiting on me, and what is the next step on each?" },
              { label: "Ask where one opportunity stands", prompt: "Where does this sales opportunity stand, what was quoted, and what happens next? Customer: " },
            ]}
          />
        </SalesHome>
      }
    />
  );
}
