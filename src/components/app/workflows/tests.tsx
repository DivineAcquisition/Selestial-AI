"use client";

/**
 * One-setting tests (docs/workflows/15-one-setting-tests.md), the same on every workflow screen: a tested draft that
 * changes one setting can run on half of new records against what is live, instead of being published. Only the
 * Owner starts a test or makes its change the draft; an Owner or Manager can stop it. The panel reads and sends only
 * what convex/workflowsTests.ts offers, and says nothing about a difference until each side has enough finished work.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { money, whenLabel } from "@/lib/app/format";

import { api } from "../../../../convex/_generated/api";
import type { Rate, RevisionResult } from "../../../../convex/lib/workflows/measure";

type Data = FunctionReturnType<typeof api.workflowsTests.state>;
type TestView = NonNullable<Data["running"]>;

const percent = (rate: number) => `${Math.round(rate * 100)}%`;
function rateWords(value: Rate): string {
  if (value.of === 0) return "None finished yet";
  return value.rate === null ? `${value.count} of ${value.of}` : `${percent(value.rate)} (${value.count} of ${value.of})`;
}

/** `show`: false for people who only view the workflow; the panel then isn't drawn and nothing is read. */
export function WorkflowTests({ workflow, show }: { workflow: string; show: boolean }) {
  const { companyId } = useCompany();
  const data = useQuery(api.workflowsTests.state, show ? { companyId, workflow } : "skip");
  if (!show) return null;
  return <Panel title="Test one change">{data === undefined ? <Skeleton className="h-20 w-full" /> : <TestsBody workflow={workflow} data={data} />}</Panel>;
}

function TestsBody({ workflow, data }: { workflow: string; data: Data }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const start = useMutation(api.workflowsTests.start);
  const stop = useMutation(api.workflowsTests.stop);
  const promote = useMutation(api.workflowsTests.promote);
  const { busy, error, run } = useRun();
  const [confirming, setConfirming] = useState<null | "start" | { promote: string }>(null);
  const candidate = data.candidate;

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        Instead of publishing a draft that changes one setting, you can try it on half of new {data.unit} while the other half follow what is live. Each keeps its side until it finishes. A test ends by itself after {data.maxDays} days, or sooner if the change does clearly worse.
      </p>

      {data.running ? (
        <TestCard
          test={data.running}
          outcomeWords={data.outcomeWords}
          now={now}
          timezone={timezone}
          actions={
            <div className="flex flex-wrap gap-2">
              {data.canStop ? (
                <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => stop({ companyId, workflow, testId: data.running!.id }))}>
                  Stop the test
                </Button>
              ) : null}
              {data.canOwn ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming({ promote: data.running!.id })}>
                  Make the change the draft
                </Button>
              ) : null}
            </div>
          }
        />
      ) : candidate ? (
        <div className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm">
          <p className="font-medium text-strong">Ready to test: {candidate.label}</p>
          <p className="mt-1 text-muted-foreground">
            What is live: {candidate.before}. The change: {candidate.after}. From draft version {candidate.draftVersion}, which passed its test.
          </p>
          {data.canOwn ? (
            confirming === "start" ? (
              <div className="mt-2 grid gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground" role="group" aria-label="Start this test">
                <p>
                  Half of new {data.unit} follow “{candidate.after}”; the other half follow what is live. What is live and your draft stay as they are. Starting the test approves no message: everything that waits for a person still does.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    loading={busy}
                    onClick={() =>
                      void run(async () => {
                        await start({ companyId, workflow, draftVersion: candidate.draftVersion, expectedRevision: candidate.liveRevision });
                        setConfirming(null);
                      })
                    }
                  >
                    Start the test
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <Button className="mt-2" size="sm" variant="outline" onClick={() => setConfirming("start")}>
                Test it on half of new {data.unit}
              </Button>
            )
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">Only the Owner starts a test.</p>
          )}
        </div>
      ) : data.blocked ? (
        <p className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{data.blocked}</p>
      ) : null}

      {confirming && typeof confirming === "object" ? (
        <div className="grid gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground" role="group" aria-label="Make the change the draft">
          <p>The change becomes this workflow’s draft{data.draftVersion !== null ? ", replacing the draft you have now" : ""}. Nothing goes live until you test and publish that draft. A running test ends.</p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              loading={busy}
              onClick={() =>
                void run(async () => {
                  await promote({ companyId, workflow, testId: confirming.promote as TestView["id"], expectedDraftVersion: data.draftVersion });
                  setConfirming(null);
                })
              }
            >
              Make it the draft
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      <FormError message={error} />

      {data.past.length ? (
        <div className="grid gap-2">
          <p className="text-sm font-medium text-strong">Earlier tests</p>
          <ul className="grid gap-2" aria-label="Earlier tests">
            {data.past.map((test) => (
              <li key={test.id}>
                <TestCard
                  test={test}
                  outcomeWords={data.outcomeWords}
                  now={now}
                  timezone={timezone}
                  actions={
                    data.canOwn && !test.promotedAt && test.revision === data.liveRevision && !data.running ? (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming({ promote: test.id })}>
                        Make the change the draft
                      </Button>
                    ) : null
                  }
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function TestCard({ test, outcomeWords, now, timezone, actions }: { test: TestView; outcomeWords: string; now: number; timezone: string; actions: React.ReactNode }) {
  const { results } = test;
  return (
    <div className="grid gap-2 rounded-xl border border-border bg-background px-3 py-2.5 text-sm" aria-label={`Test of ${test.label}`} role="group">
      <p className="flex flex-wrap items-center gap-2 font-medium text-strong">
        {test.label}: {test.before} against {test.after}
        <Badge variant={test.status === "running" ? "success" : "outline"} size="sm">
          {test.status === "running" ? "Running" : test.promotedAt ? "Made the draft" : "Ended"}
        </Badge>
      </p>
      <p className="text-xs text-muted-foreground">
        Started {whenLabel(test.startedAt, now || test.startedAt, timezone)}
        {test.startedBy ? ` by ${test.startedBy}` : ""}, against revision {test.revision}.{test.endWords ? ` ${test.endWords}` : ""}
        {test.guardWords ? ` ${test.guardWords}` : ""}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs tabular-nums">
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 pr-3 font-normal" />
              <th scope="col" className="py-1 pr-3 font-normal">What is live</th>
              <th scope="col" className="py-1 font-normal">The change</th>
            </tr>
          </thead>
          <tbody className="text-strong">
            {rowsFor(results.a, results.b, outcomeWords).map(([label, a, b]) => (
              <tr key={label} className="border-t border-border">
                <th scope="row" className="py-1 pr-3 font-normal text-muted-foreground">
                  {label}
                </th>
                <td className="py-1 pr-3">{a}</td>
                <td className="py-1">{b}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {results.comparison ? (
        <p className="text-muted-foreground" role="status">
          {results.comparison.words} The difference could be anywhere from {results.comparison.low} to {results.comparison.high} points (95% interval).
        </p>
      ) : results.thin ? (
        <p className="text-muted-foreground">{results.thin}</p>
      ) : null}
      {actions}
    </div>
  );
}

function rowsFor(a: RevisionResult, b: RevisionResult, outcomeWords: string): [string, string, string][] {
  const out: [string, string, string][] = [
    ["Started", String(a.starts), String(b.starts)],
    ["Still running", String(a.open), String(b.open)],
    ["Came to a person", String(a.unresolved), String(b.unresolved)],
    ["Stopped early", String(a.stopped), String(b.stopped)],
    [outcomeWords, rateWords(a.outcome), rateWords(b.outcome)],
  ];
  if (a.replies && b.replies) out.push(["Answered", rateWords(a.replies), rateWords(b.replies)]);
  out.push(["Messages sent", String(a.messages), String(b.messages)]);
  if (a.costCents !== null && b.costCents !== null) out.push(["Cost, estimated", money(a.costCents), money(b.costCents)]);
  return out;
}
