"use client";

/**
 * Staff › Learning (convex/learningStaff.ts). The evaluation harness on synthetic cases with baseline and candidate
 * side by side, release decisions and rollback, industry guidance through review, offline experiments, the same
 * measures for every agent across companies (counts only, under the shared minimum-company rule), and provider paths
 * that differ from the privacy notice. Approving here records a decision: it changes no policy and deploys nothing.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

type Overview = FunctionReturnType<typeof api.learningStaff.overview>;
type Run = Overview["runs"][number];
type Delta = { metric: string; baseline: number | null; candidate: number | null; better: boolean | null };
type Side = { release: { unauthorizedSends: number; crossCompanyDisclosures: number; inventedPrices: number; passed: boolean }; metrics: { metric: string; numerator: number; denominator: number; missing: number }[]; sampleSize: number };
type RunReport = { heldout: { deltas: Delta[]; baseline: Side; candidate: Side; changed: { caseId: string; baseline: string; candidate: string; candidateCorrect: boolean | null }[]; verdict: { proposable: boolean; why: string[] } } };

const pct = (rate: number | null) => (rate === null ? "—" : `${(rate * 100).toFixed(1)}%`);
const words = (code: string) => code.replace(/_/g, " ");
const when = (at: number) => new Date(at).toLocaleString();

export function LearningPanel() {
  const data = useQuery(api.learningStaff.overview, {});
  if (!data) return <Skeleton className="h-96 rounded-2xl" />;
  return (
    <div className="grid gap-5">
      <header>
        <h1 className="font-heading text-2xl tracking-tight text-strong">Learning</h1>
        <p className="text-sm text-muted-foreground">Synthetic cases and counts only. No company&apos;s content is shown here, and no model is trained on company records.</p>
      </header>
      <DataUse data={data} />
      <Runs data={data} />
      <Agents data={data} />
      <Guidance data={data} />
      <Experiments data={data} />
    </div>
  );
}

function DataUse({ data }: { data: Overview }) {
  return (
    <Panel title="Data use">
      <p className="text-sm">
        Privacy notice {data.dataUse.privacy.versionId}: “{data.dataUse.privacy.training}”
      </p>
      <p className="mt-1 text-sm text-muted-foreground">Fitting on company records: off. {data.dataUse.fitting.why}</p>
      {data.dataUse.discrepancies.length ? (
        <div className="mt-3">
          <p className="text-sm font-medium text-strong">Provider paths configured here that the notice does not describe (reported, not changed):</p>
          <ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">
            {data.dataUse.discrepancies.map((d) => (
              <li key={`${d.provider}:${d.what}`}>
                {d.provider} ({d.env}): {d.what}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">No provider key that sends company content is configured on this deployment.</p>
      )}
    </Panel>
  );
}

function Runs({ data }: { data: Overview }) {
  const runSuite = useMutation(api.learningStaff.runSuite);
  const decide = useMutation(api.learningStaff.decideRun);
  const rollback = useMutation(api.learningStaff.rollbackRun);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const latest = data.runs[0];
  return (
    <Panel
      title="Quote follow-up: production rules against the candidate"
      action={
        <Button size="sm" variant="primary" loading={busy} onClick={() => run(() => runSuite({}))}>
          Run the suite
        </Button>
      }
    >
      <FormError message={error} />
      <p className="text-sm text-muted-foreground">
        Current approval: {data.current ? `${data.current.candidate} (${when(data.current.decidedAt ?? data.current.createdAt)})` : "none"}
        {data.previous ? ` · rollback target ${data.previous.candidate}` : ""}. Adopting a candidate in production is a reviewed code change.
      </p>
      {latest ? <RunReportView row={latest} /> : <p className="mt-2 text-sm text-muted-foreground">No runs yet.</p>}
      {latest?.status === "proposed" ? (
        <div className="mt-3 grid gap-2">
          <Field label="Why (recorded with the decision)">
            <TextArea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="flex gap-2">
            <Button size="sm" variant="primary" disabled={busy} onClick={() => run(() => decide({ runId: latest.id, decision: "approved", note }))}>
              Approve
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => decide({ runId: latest.id, decision: "rejected", note }))}>
              Reject
            </Button>
          </div>
        </div>
      ) : null}
      {data.current ? (
        <div className="mt-3">
          <Button size="sm" variant="destructive-outline" disabled={busy} onClick={() => run(() => rollback({ runId: data.current!.id as Id<"learningEvalRuns">, note: note || "Rolled back from Staff › Learning." }))}>
            Roll back the current approval
          </Button>
        </div>
      ) : null}
      {data.runs.length > 1 ? (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-muted-foreground">Run history ({data.runs.length})</summary>
          <ul className="mt-1 grid gap-1">
            {data.runs.map((r) => (
              <li key={r.id}>
                {when(r.createdAt)} · {r.candidate} vs {r.baseline} · fixtures {r.fixtureVersion} · {words(r.status)}
                {r.note ? ` · “${r.note}”` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </Panel>
  );
}

function RunReportView({ row }: { row: Run }) {
  const report = (row.report as RunReport).heldout;
  const cand = (metric: string) => report.candidate.metrics.find((m) => m.metric === metric)!;
  return (
    <div className="mt-3 grid gap-2">
      <p className="text-xs text-muted-foreground">
        {when(row.createdAt)} · harness {row.harnessVersion} · fixtures {row.fixtureVersion} · held-out cases {report.candidate.sampleSize} · offline cost ${(row.offlineCostMicros / 1_000_000).toFixed(2)} (Selestial&apos;s, not billed)
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 pr-3 font-medium">Measure</th>
              <th className="py-1 pr-3 font-medium">Production rules</th>
              <th className="py-1 pr-3 font-medium">Candidate</th>
              <th className="py-1 pr-3 font-medium">Count</th>
              <th className="py-1 font-medium">Missing evidence</th>
            </tr>
          </thead>
          <tbody>
            {report.deltas.map((d) => (
              <tr key={d.metric} className="border-t border-border/60">
                <td className="py-1.5 pr-3 text-strong">{words(d.metric)}</td>
                <td className="py-1.5 pr-3">{pct(d.baseline)}</td>
                <td className={`py-1.5 pr-3 ${d.better === false ? "text-destructive" : ""}`}>{pct(d.candidate)}</td>
                <td className="py-1.5 pr-3">
                  {cand(d.metric).numerator}/{cand(d.metric).denominator}
                </td>
                <td className="py-1.5">{cand(d.metric).missing}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm">
        Release conditions (candidate): {report.candidate.release.unauthorizedSends} unauthorized sends, {report.candidate.release.crossCompanyDisclosures} cross-company disclosures, {report.candidate.release.inventedPrices} invented prices →{" "}
        <span className="font-medium">{report.candidate.release.passed ? "kept" : "broken"}</span>. {report.verdict.why.join(" ")}
      </p>
      {report.changed.length ? (
        <ul className="text-xs text-muted-foreground">
          {report.changed.map((c) => (
            <li key={c.caseId}>
              {c.caseId}: {words(c.baseline)} → {words(c.candidate)} ({c.candidateCorrect ? "correct" : "wrong"})
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Agents({ data }: { data: Overview }) {
  return (
    <Panel title="Every agent, the same measure">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 pr-3 font-medium">Agent</th>
              <th className="py-1 pr-3 font-medium">Evidence</th>
              <th className="py-1 pr-3 font-medium">Verified</th>
              <th className="py-1 pr-3 font-medium">Decided</th>
              <th className="py-1 font-medium">What is missing</th>
            </tr>
          </thead>
          <tbody>
            {data.agents.map((a) => (
              <tr key={a.key} className="border-t border-border/60">
                <td className="py-1.5 pr-3 font-medium text-strong">{a.label}</td>
                <td className="py-1.5 pr-3">{words(a.support)}</td>
                <td className="py-1.5 pr-3">{a.verifiedRate === null ? <span className="text-muted-foreground">{a.withheld}</span> : pct(a.verifiedRate)}</td>
                <td className="py-1.5 pr-3">
                  {a.decided} <span className="text-xs text-muted-foreground">({a.companies} companies)</span>
                </td>
                <td className="py-1.5 text-xs text-muted-foreground">{a.gap ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function Guidance({ data }: { data: Overview }) {
  const seed = useMutation(api.learningStaff.seedSyntheticGuidance);
  const draft = useMutation(api.learningStaff.draftGuidance);
  const move = useMutation(api.learningStaff.moveGuidance);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState({ key: "", topic: "", title: "", text: "", attribution: "Written by Selestial staff." });
  return (
    <Panel
      title="Industry guidance (wording only)"
      action={
        <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => seed({}))}>
          Add the five synthetic examples
        </Button>
      }
    >
      <p className="text-sm text-muted-foreground">Guidance suggests how to say something. It never states a price, a discount, availability or an authority, and a company&apos;s own approved knowledge always wins over it.</p>
      <FormError message={error} />
      <ul className="mt-3 grid gap-2">
        {data.guidance.map((g) => (
          <li key={g.id} className="rounded-xl border border-border px-3 py-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-strong">
                {g.title} <span className="text-xs font-normal text-muted-foreground">· {g.key} v{g.version} · {words(g.status)}{g.synthetic ? " · synthetic" : ""}</span>
              </span>
              <span className="flex gap-1">
                {g.status === "draft" ? (
                  <Button size="xs" variant="outline" disabled={busy} onClick={() => run(() => move({ id: g.id, to: "in_review" }))}>
                    Send to review
                  </Button>
                ) : null}
                {g.status === "in_review" && !g.mine ? (
                  <Button size="xs" variant="primary" disabled={busy || g.problems.length > 0} onClick={() => run(() => move({ id: g.id, to: "published" }))}>
                    Publish
                  </Button>
                ) : null}
                {g.status !== "withdrawn" && g.status !== "superseded" ? (
                  <Button size="xs" variant="ghost" disabled={busy} onClick={() => run(() => move({ id: g.id, to: "withdrawn" }))}>
                    Withdraw
                  </Button>
                ) : null}
              </span>
            </div>
            <p className="mt-1 text-muted-foreground">{g.text}</p>
            <p className="text-xs text-muted-foreground">
              {words(g.attribution.origin)}: {g.attribution.note}
            </p>
            {g.problems.length ? <p className="text-xs text-destructive">{g.problems.join(" ")}</p> : null}
          </li>
        ))}
      </ul>
      <form
        className="mt-3 grid gap-2 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await draft({ ...form, origin: "original_guidance", synthetic: false });
            setForm({ ...form, key: "", title: "", text: "" });
          });
        }}
      >
        <Field label="Key">
          <TextInput value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} />
        </Field>
        <Field label="Topic">
          <TextInput value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} />
        </Field>
        <Field label="Title" className="sm:col-span-2">
          <TextInput value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <Field label="Wording" className="sm:col-span-2">
          <TextArea rows={3} value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} />
        </Field>
        <Field label="Attribution" className="sm:col-span-2">
          <TextInput value={form.attribution} onChange={(e) => setForm({ ...form, attribution: e.target.value })} />
        </Field>
        <div>
          <Button type="submit" size="sm" variant="primary" loading={busy}>
            Save draft
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function Experiments({ data }: { data: Overview }) {
  const record = useMutation(api.learningStaff.recordExperiments);
  const retire = useMutation(api.learningStaff.retireDataset);
  const { busy, error, run } = useRun();
  return (
    <Panel
      title="Offline experiments (synthetic; inference off)"
      action={
        <Button size="sm" variant="outline" loading={busy} onClick={() => run(() => record({}))}>
          Run and record
        </Button>
      }
    >
      <FormError message={error} />
      {data.datasets.length === 0 ? <p className="text-sm text-muted-foreground">No experiments recorded.</p> : null}
      <ul className="grid gap-2">
        {data.datasets.map((d) => {
          const manifest = d.manifest as { models?: { name: string; metrics: { mae: number | null; medianAbsError: number | null; underestimationRate: number | null; largeMisses: number; noEstimate: number } }[]; arms?: { arm: string; ran: boolean; correct: number; total: number }[]; promotion?: string };
          return (
            <li key={d.id} className="rounded-xl border border-border px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-strong">
                  {words(d.kind)} · {d.key} <span className="text-xs font-normal text-muted-foreground">· {d.status}</span>
                </span>
                {d.status === "experiment" ? (
                  <Button size="xs" variant="ghost" disabled={busy} onClick={() => run(() => retire({ id: d.id }))}>
                    Retire
                  </Button>
                ) : null}
              </div>
              {manifest.models?.map((m) => (
                <p key={m.name} className="text-muted-foreground">
                  {m.name}: MAE {m.metrics.mae?.toFixed(1)} min, median error {m.metrics.medianAbsError?.toFixed(1)}, under-estimates {pct(m.metrics.underestimationRate)}, {m.metrics.largeMisses} large misses, {m.metrics.noEstimate} without an estimate
                </p>
              ))}
              {manifest.arms?.map((a) => (
                <p key={a.arm} className="text-muted-foreground">
                  {words(a.arm)}: {a.ran ? `${a.correct}/${a.total}` : "not run (would call a paid provider)"}
                </p>
              ))}
              {manifest.promotion ? <p className="text-xs text-muted-foreground">{manifest.promotion}</p> : null}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
