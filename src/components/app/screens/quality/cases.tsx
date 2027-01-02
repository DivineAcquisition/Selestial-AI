"use client";

/** Quality cases, filtered by urgency, owner, stage, service and property, each with its clear next step. */
import { useState } from "react";

import { EmptyState } from "@/components/app/agentic/empty";
import { RecordBeside } from "@/components/app/records/beside";
import { ListSearch, ListToolbar, NoMatches, useListSearch, ViewTabs } from "@/components/app/agentic/list-toolbar";
import { useOpenRecord } from "@/components/app/agentic/record-split";
import { useCompany } from "@/components/app/company";
import { PageHeader } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { CaseBody } from "./case-workspace";
import { CaseCardView, type CaseCard } from "./shared";

const STAGES = [
  ["open", "Open"],
  ["needs_decision", "Needs decision"],
  ["investigating", "Investigating"],
  ["action_underway", "Action underway"],
  ["verifying", "Verifying"],
  ["closed", "Closed"],
] as const;

/** What the search box looks through on a case: its title, what happened, the service, customer, property and owner. */
export function caseMatches(card: Pick<CaseCard, "title" | "happened" | "job" | "owner">, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [card.title, card.happened, card.job?.service, card.job?.customer?.name, card.job?.property?.name, card.job?.property?.city, card.owner?.name].filter(Boolean).join(" ").toLowerCase();
  return words.every((word) => text.includes(word));
}

export function QualityCasesScreen() {
  const { companyId, timezone, role } = useCompany();
  const now = useNow();
  const [stage, setStage] = useState<(typeof STAGES)[number][0]>("open");
  const [urgency, setUrgency] = useState<"" | "urgent" | "normal" | "low">("");
  const [query, setQuery] = useListSearch();
  const data = useStableQuery(api.quality.cases, { companyId, stage, urgency: urgency || undefined });
  const shown = data ? data.cases.filter((card) => caseMatches(card, query)) : [];
  // `?open=<case>` opens the case beside the list; `?case=` is the older name, still read.
  const { openId, open, close } = useOpenRecord({ legacy: "case" });
  return (
    <>
      <PageHeader title="Cases" lead="Quality investigations. A report is not a finding; findings count only once a person reviews them, and a case closes with what actually happened." />
      <ListToolbar
        className="mb-4"
        views={<ViewTabs label="Case stages" value={stage} onChange={setStage} views={STAGES.map(([id, label]) => ({ id, label }))} />}
        search={<ListSearch label="Search cases" placeholder="Search case, customer, property or service" value={query} onChange={setQuery} />}
        filters={
          <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <span className="sr-only">Urgency</span>
            <select aria-label="Urgency" className="h-9 rounded-lg border border-field bg-background px-2.5 text-sm text-strong" value={urgency} onChange={(e) => setUrgency(e.target.value as typeof urgency)}>
              <option value="">Any urgency</option>
              <option value="urgent">Urgent</option>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
            </select>
          </label>
        }
      />
      <RecordBeside back="Cases"
        wide
        openId={openId}
        label="Quality case"
        onClose={close}
        record={openId ? <CaseBody caseId={openId as Id<"qualityCases">} /> : null}
        list={
          data === undefined ? (
            <div className="grid gap-3" aria-busy="true"><Skeleton className="h-40 rounded-2xl" /><Skeleton className="h-40 rounded-2xl" /></div>
          ) : (
            <div className="grid gap-3">
              {shown.length ? (
                shown.map((card) => <CaseCardView key={card.id} card={card} now={now} timezone={timezone} onOpen={open} selected={card.id === openId} />)
              ) : data.cases.length || urgency ? (
                <NoMatches
                  detail={`No ${STAGES.find(([id]) => id === stage)?.[1].toLowerCase()} case matches${query.trim() ? ` "${query.trim()}"` : ""}${urgency ? ` at ${urgency} urgency` : ""}.`}
                  onClear={() => {
                    setQuery("");
                    setUrgency("");
                  }}
                />
              ) : (
                <EmptyState title={stage === "open" ? "No open cases" : `No cases at ${STAGES.find(([id]) => id === stage)?.[1].toLowerCase()}`} detail="Cases open from completion reviews, customer concerns, calls and texts, cleaners' reports, or a confirmed pattern." />
              )}
              {data.hidden ? <p className="text-xs text-muted-foreground">{data.hidden} restricted {data.hidden === 1 ? "case is" : "cases are"} not shown: {role === "owner" ? "" : "they are the Owner's."}</p> : null}
            </div>
          )
        }
      />
    </>
  );
}
