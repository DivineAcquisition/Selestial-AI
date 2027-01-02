"use client";

/**
 * Needs Attention: the cases that are waiting on a person, and what the company's records show, each as one explainable
 * signal. A signal says what happened; unfolded, it says where that came from and when, what it affects, whether it is a fact,
 * the customer's words or a hypothesis, what is not known, and a suggested step.
 */
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../../convex/_generated/api";
import { CaseDrawer } from "./drawer";
import { CaseRow, NoneYet, Part, Rows, SignalRow, SmallHeadline } from "./rows";
import { plural, useCaseParam } from "./shared";

export function RetentionAttentionScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const { openId, open, close } = useCaseParam();
  const cases = useStableQuery(api.retentionAgent.cases, now ? { companyId, asOf: now, view: "attention" } : "skip");
  const signals = useStableQuery(api.retentionAgent.signals, now ? { companyId, asOf: now } : "skip");
  const openSignals = (signals ?? []).filter((signal) => signal.status === "open");
  const carried = (signals ?? []).filter((signal) => signal.status === "in_case");
  const row = { now, timezone, onOpen: open };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <SmallHeadline page="/app/agents/retention/needs-attention" title={!cases ? "Reading the cases." : cases.length ? `${plural(cases.length, "case")} ${cases.length === 1 ? "waits" : "wait"} on a person.` : "No case is waiting on a person."} />
      {!cases ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : cases.length ? (
        <Rows label="Cases waiting on a person">
          {cases.map((card, index) => (
            <CaseRow key={card.caseId} card={card} checkInAt={card.checkInAt} lead={index === 0} {...row} />
          ))}
        </Rows>
      ) : (
        <NoneYet title="Nothing to decide" detail="A case arrives here when a step needs approval, when the record does not settle what happened, or when a concern is one only a person handles." />
      )}
      <Part title="From the records" count={openSignals.length} note="Read again every ten minutes. The same evidence is one line, counted. Nothing here is a risk score, and silence is never read as dissatisfaction.">
        {!signals ? (
          <Skeleton className="h-28 rounded-xl" />
        ) : openSignals.length ? (
          <Rows>
            {openSignals.map((signal) => (
              <SignalRow key={signal.signalId} signal={signal} {...row} />
            ))}
          </Rows>
        ) : (
          <NoneYet
            title="The records show nothing that needs attention"
            detail="Retention compares plans with booked visits, payments with the service they paid for, paused service with what is still due, and agreements with their dates. That nothing is flagged does not mean every customer is satisfied."
          />
        )}
      </Part>
      {carried.length ? (
        <Part title="Already in a case" count={carried.length}>
          <Rows>
            {carried.map((signal) => (
              <SignalRow key={signal.signalId} signal={signal} {...row} />
            ))}
          </Rows>
        </Part>
      ) : null}
      <CaseDrawer id={openId} onClose={close} />
    </div>
  );
}
