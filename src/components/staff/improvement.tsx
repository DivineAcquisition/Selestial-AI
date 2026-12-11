"use client";

/**
 * Staff › Intelligence › continuous improvement (convex/intelligence/api.ts `improvement`). Proposals are patterns in
 * what people did with agents' work, across at least two companies; shadow experiments try other capacity thresholds
 * next to the live ones without acting. Everything here recommends: adopting a change is a reviewed code change.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

export type Improvement = FunctionReturnType<typeof api.intelligence.api.improvement>;
type Proposal = Improvement["proposals"]["open"][number];
type Experiment = Improvement["experiments"][number];

export type ImprovementActions = {
  decide: (id: Id<"improvementProposals">, decision: "accepted" | "rejected") => void;
  approve: (id: Id<"experiments">) => void;
  stop: (id: Id<"experiments">) => void;
  busy: boolean;
};

const pct = (rate: number) => `${Math.round(rate * 100)}%`;
const CATEGORY_WORDS: Record<string, string> = {
  company_preference: "One company's preference",
  product_reliability: "Product reliability",
  agent_performance: "Agent performance",
  infrastructure: "Provider or infrastructure",
  missing_context: "Missing business information",
};
type Measures = NonNullable<Improvement["measures"]>;

/** Per agent, what happened after the work. Verified completion first: approval rate alone isn't business success. */
function MeasuresTable({ measures }: { measures: Measures }) {
  const rate = (part: number, whole: number) => (whole ? pct(part / whole) : "—");
  return (
    <>
      {measures.agents.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-medium">Agent</th>
                <th className="py-1 pr-3 font-medium">Verified</th>
                <th className="py-1 pr-3 font-medium">Owner corrections</th>
                <th className="py-1 pr-3 font-medium">Repeated</th>
                <th className="py-1 pr-3 font-medium">Hours to verified</th>
                <th className="py-1 pr-3 font-medium">Cost per verified</th>
                <th className="py-1 pr-3 font-medium">Opt-outs</th>
                <th className="py-1 pr-3 font-medium">Provider failures</th>
                <th className="py-1 font-medium">Approved</th>
              </tr>
            </thead>
            <tbody>
              {measures.agents.map((row) => (
                <tr key={row.agent} className="border-t border-border/60">
                  <td className="py-1.5 pr-3 font-medium text-strong">
                    {row.agent} <span className="text-xs font-normal text-muted-foreground">({row.companies} companies)</span>
                  </td>
                  <td className="py-1.5 pr-3">
                    {rate(row.verified, row.closed)} <span className="text-xs text-muted-foreground">of {row.closed}</span>
                  </td>
                  <td className="py-1.5 pr-3">{rate(row.corrections, row.decided)}</td>
                  <td className="py-1.5 pr-3">{row.repeated}</td>
                  <td className="py-1.5 pr-3">{row.medianHoursToVerified ?? "—"}</td>
                  <td className="py-1.5 pr-3">{row.costMicrosPerVerified === null ? "—" : `$${(row.costMicrosPerVerified / 1_000_000).toFixed(3)}`}</td>
                  <td className="py-1.5 pr-3">
                    {row.optOuts}
                    {row.bounced ? <span className="text-xs text-muted-foreground"> · {row.bounced} bounced</span> : null}
                  </td>
                  <td className="py-1.5 pr-3">{rate(row.providerFailures, row.runsDone + row.runsFailed)}</td>
                  <td className="py-1.5">{row.approvalRate === null ? "—" : pct(row.approvalRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No agent has closed outcomes at two companies or more yet.</p>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        Last {measures.windowDays} days, as of {new Date(measures.at).toLocaleString()}
        {measures.capped ? " (counts are floors: more rows than one review reads)" : ""}. {measures.customerIssues} customer issues opened. {measures.companyPreferences} patterns showed at one company only: that company&apos;s preference, not proposed.
        {measures.withheld ? ` ${measures.withheld} agents seen at one company only are left out.` : ""} Cost is the model cost of runtime runs only. Observation only: nothing here changes what agents do.
      </p>
    </>
  );
}

const STATUS_WORDS: Record<string, string> = { proposed: "Waiting for approval", running: "Running", suspended: "Suspended by its guardrail", stopped: "Stopped", accepted: "Accepted", rejected: "Rejected", cleared: "Pattern went away" };

function ProposalRow({ row, actions, canDecide }: { row: Proposal; actions: ImprovementActions; canDecide: boolean }) {
  return (
    <li className="grid gap-1 border-t border-border/60 py-3 first:border-t-0 first:pt-0">
      <p className="font-medium text-strong">{row.title}</p>
      <p className="text-xs font-medium text-primary">{CATEGORY_WORDS[row.category] ?? row.category}</p>
      <p className="text-sm text-muted-foreground">{row.recommendation}</p>
      <p className="text-xs text-muted-foreground">
        {row.evidence.matched} of {row.evidence.decided} ({pct(row.evidence.rate)}) at {row.evidence.companies} companies, last {row.evidence.windowDays} days
        {row.status !== "open" ? ` · ${STATUS_WORDS[row.status]}${row.note ? `: ${row.note}` : ""}` : ""}
      </p>
      {row.status === "open" && canDecide ? (
        <div className="mt-1 flex gap-2">
          <Button size="sm" variant="primary" disabled={actions.busy} onClick={() => actions.decide(row.id, "accepted")}>
            Accept
          </Button>
          <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => actions.decide(row.id, "rejected")}>
            Reject
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function ExperimentRow({ row, data, actions }: { row: Experiment; data: Improvement; actions: ImprovementActions }) {
  const r = row.results;
  return (
    <li className="grid gap-1 border-t border-border/60 py-3 first:border-t-0 first:pt-0">
      <p className="font-medium text-strong">{row.hypothesis}</p>
      <p className="text-sm text-muted-foreground">
        Near capacity at {pct(row.variant.nearCapacity)} (live {pct(data.live.nearCapacity)}) · critical within {row.variant.criticalWithinDays} days (live {data.live.criticalWithinDays}) · {(row.exposureBps / 100).toString()}% of companies
      </p>
      <p className="text-xs text-muted-foreground">
        {STATUS_WORDS[row.status]}
        {row.endedWhy ? `: ${row.endedWhy}` : ""}
        {r ? ` · ${r.passes} checks at ${r.companies} companies: ${r.agree} agreed, ${r.variantOnly} raised only by the variant, ${r.baselineOnly} only by the live rules, ${r.severityDiffers} at another severity` : " · No checks counted yet"}
      </p>
      {data.canDecide && (row.status === "proposed" || row.status === "running") ? (
        <div className="mt-1 flex gap-2">
          {row.status === "proposed" ? (
            <Button size="sm" variant="primary" disabled={actions.busy} onClick={() => actions.approve(row.id)}>
              Approve and start
            </Button>
          ) : null}
          <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => actions.stop(row.id)}>
            {row.status === "proposed" ? "Withdraw" : "Stop"}
          </Button>
        </div>
      ) : null}
    </li>
  );
}

export function ImprovementView({ data, actions, form }: { data: Improvement; actions: ImprovementActions; form?: React.ReactNode }) {
  return (
    <>
      <Panel title="What happened after agents' work">
        {data.measures ? <MeasuresTable measures={data.measures} /> : <p className="text-sm text-muted-foreground">No review has run yet.</p>}
      </Panel>
      <Panel title="Improvement proposals">
        {data.proposals.open.length ? (
          <ul className="grid">
            {data.proposals.open.map((row) => (
              <ProposalRow key={row.id} row={row} actions={actions} canDecide={data.canDecide} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No pattern is clear enough to look at. A proposal needs {data.rules.minDecided} decisions or more at {data.rules.minCompanies} companies or more.</p>
        )}
        {data.proposals.decided.length ? (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-muted-foreground">Decided and cleared ({data.proposals.decided.length})</summary>
            <ul className="mt-2 grid">
              {data.proposals.decided.map((row) => (
                <ProposalRow key={row.id} row={row} actions={actions} canDecide={false} />
              ))}
            </ul>
          </details>
        ) : null}
        <p className="mt-2 text-xs text-muted-foreground">Built from what people did with agents&apos; proposals, what happened afterwards, provider failures and missing information: counts and the reason picked from the list only, never what anyone wrote. Accepting one changes nothing by itself.</p>
      </Panel>
      <Panel title="Shadow experiments on the capacity rules">
        {data.experiments.length ? (
          <ul className="grid">
            {data.experiments.map((row) => (
              <ExperimentRow key={row.id} row={row} data={data} actions={actions} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No experiment yet.</p>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          A variant is judged next to the live rules ({data.live.version}) on a sample of at most {data.limits.maxExposureBps / 100}% of companies and only counted: it never opens a situation or tells anyone. It is suspended when it raises situations the live rules don&apos;t on more than a quarter of checks, and ends after {data.limits.maxDays} days. Another admin approves it.
        </p>
        {form}
      </Panel>
    </>
  );
}

function ProposeForm({ data }: { data: Improvement }) {
  const propose = useMutation(api.intelligence.api.proposeExperiment);
  const { busy, error, run } = useRun();
  const [hypothesis, setHypothesis] = useState("");
  const [near, setNear] = useState(String(Math.round(data.live.nearCapacity * 100)));
  const [within, setWithin] = useState(String(data.live.criticalWithinDays));
  const [exposure, setExposure] = useState("10");
  return (
    <form
      className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await propose({ hypothesis, nearCapacity: Number(near) / 100, criticalWithinDays: Number(within), exposureBps: Math.round(Number(exposure) * 100) });
          setHypothesis("");
        });
      }}
    >
      <Field label="What should it show?" className="sm:col-span-2">
        <TextInput value={hypothesis} onChange={(e) => setHypothesis(e.target.value)} placeholder="Flagging busy weeks at 80% gives owners time to plan" />
      </Field>
      <Field label="Near capacity at (%)">
        <TextInput inputMode="numeric" value={near} onChange={(e) => setNear(e.target.value)} />
      </Field>
      <Field label="Critical within (days)">
        <TextInput inputMode="numeric" value={within} onChange={(e) => setWithin(e.target.value)} />
      </Field>
      <Field label="Share of companies (%)">
        <TextInput inputMode="decimal" value={exposure} onChange={(e) => setExposure(e.target.value)} />
      </Field>
      <div className="flex items-end">
        <Button type="submit" size="sm" variant="primary" loading={busy}>
          Propose experiment
        </Button>
      </div>
      <div className="sm:col-span-2">
        <FormError message={error} />
      </div>
    </form>
  );
}

export function ImprovementPanels() {
  const data = useQuery(api.intelligence.api.improvement, {});
  const decide = useMutation(api.intelligence.api.decideProposal);
  const approve = useMutation(api.intelligence.api.approveExperiment);
  const stop = useMutation(api.intelligence.api.stopExperiment);
  const { busy, error, run } = useRun();
  if (data === undefined) return <Skeleton className="h-48 rounded-2xl" />;
  const actions: ImprovementActions = {
    busy,
    decide: (proposalId, decision) => void run(() => decide({ proposalId, decision })),
    approve: (experimentId) => void run(() => approve({ experimentId })),
    stop: (experimentId) => void run(() => stop({ experimentId })),
  };
  return (
    <>
      <FormError message={error} />
      <ImprovementView data={data} actions={actions} form={data.canDecide ? <ProposeForm data={data} /> : null} />
    </>
  );
}
