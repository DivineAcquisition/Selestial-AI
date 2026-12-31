"use client";

/**
 * Company knowledge › Decision review (convex/learning.ts). One company's own view: history brought in for measuring
 * decisions (Owner only), the Sales agent's quote reminders as they were decided, what each came to, a side-effect
 * free replay through the current rules and the candidate, and corrections that go to Needs review. Nothing on this
 * page sends a message, changes a Playbook or trains a model.
 */
import { listText, SPREADSHEET_ACCEPT } from "@/lib/app/spreadsheet";
import { InputNotice } from "@/lib/app/request-error";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, textInputClass, useRun } from "@/components/app/form";
import { Notice, ToneBadge } from "@/components/app/knowledge/shared";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { KNOWLEDGE_ROOT } from "@/lib/app/knowledge";
import { calendarDate } from "@/lib/app/finance";

import { api } from "../../../../convex/_generated/api";
import { HISTORY_ENTITIES, HISTORY_FIELDS, suggestMapping, type HistoryEntity } from "../../../../convex/lib/learning/history";
import { ACTIONS } from "../../../../convex/lib/learning/quoteFollowUp";
import { parseCsv } from "../../../../convex/lib/services/imports";

type Report = FunctionReturnType<typeof api.learning.report>;
type ImportRow = Report["imports"][number];

const ENTITY_WORDS: Record<HistoryEntity, string> = { opportunity: "Opportunities or leads", quote: "Quotes", follow_up: "Follow-up messages", quote_decision: "Quote decisions", booking: "Bookings", visit: "Visits", payment: "Payments", refund: "Refunds" };
const STATUS: Record<ImportRow["status"], { label: string; tone: "neutral" | "info" | "warning" | "success" | "error" }> = {
  staged: { label: "Staged", tone: "info" },
  committing: { label: "Importing", tone: "info" },
  committed: { label: "Imported", tone: "success" },
  rolling_back: { label: "Rolling back", tone: "warning" },
  rolled_back: { label: "Rolled back", tone: "neutral" },
  withdrawn: { label: "Withdrawn", tone: "warning" },
};
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const words = (code: string) => code.replace(/_/g, " ");

export function DecisionReview() {
  const { companyId, role } = useCompany();
  const report = useQuery(api.learning.report, { companyId });
  const owner = role === "owner";
  if (!report) return <Skeleton className="h-72 rounded-2xl" />;
  return (
    <div className="grid gap-5">
      <Notice>
        Used only to review this company&apos;s own decisions. Model training on company records is off: {report.dataUse.fitting.why} Privacy notice {report.dataUse.privacy.versionId}.
      </Notice>
      <Measures report={report} />
      <Decisions />
      <History report={report} owner={owner} />
    </div>
  );
}

function Measures({ report }: { report: Report }) {
  return (
    <Panel title="What decisions came to">
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="text-sm font-medium text-strong">Captured quote reminders ({report.cases.total})</h3>
          <ul className="mt-1 text-sm text-muted-foreground">
            {report.cases.tally.map((row) => (
              <li key={row.category}>
                {words(row.category)}: <span className="text-strong">{row.count}</span>
              </li>
            ))}
          </ul>
          {report.cases.legacy ? <p className="mt-1 text-xs text-muted-foreground">{report.cases.legacy} from before outcome tracking: counted as missing evidence, not failure.</p> : null}
        </div>
        <div>
          <h3 className="text-sm font-medium text-strong">From imported history ({report.history.quotes} quotes)</h3>
          <ul className="mt-1 text-sm text-muted-foreground">
            {report.history.tally.map((row) => (
              <li key={row.category}>
                {words(row.category)}: <span className="text-strong">{row.count}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted-foreground">
            {report.history.unevaluable} with checks history can&apos;t support. {report.history.labor} visits with recorded labor time.
          </p>
        </div>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 pr-3 font-medium">Agent</th>
              <th className="py-1 pr-3 font-medium">Evidence</th>
              <th className="py-1 pr-3 font-medium">Verified</th>
              <th className="py-1 font-medium">Decided</th>
            </tr>
          </thead>
          <tbody>
            {report.agents.map((area) => (
              <tr key={area.key} className="border-t border-border/60">
                <td className="py-1.5 pr-3 font-medium text-strong">{area.label}</td>
                <td className="py-1.5 pr-3">{area.support === "replay" ? "Replay and outcomes" : area.support === "read_only" ? "Outcomes only" : "Not instrumented"}</td>
                <td className="py-1.5 pr-3">{area.verifiedRate === null ? <span className="text-muted-foreground">{area.withheld}</span> : `${Math.round(area.verifiedRate * 100)}% (${area.verified} of ${area.decided})`}</td>
                <td className="py-1.5">{area.decided}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        These are what happened after each decision, not what caused it. A trial that compares two ways of following up is planned (primary outcome: {words(report.trial.plan.primaryOutcome)}) and is not running.
      </p>
    </Panel>
  );
}

function Decisions() {
  const { companyId } = useCompany();
  const cases = useQuery(api.learning.cases, { companyId });
  const capture = useMutation(api.learning.captureRecent);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Panel
      title="Quote reminder decisions"
      action={
        <Button size="sm" variant="outline" loading={busy} onClick={() => run(() => capture({ companyId }))}>
          Capture the last 30 days
        </Button>
      }
    >
      <FormError message={error} />
      {!cases ? (
        <Skeleton className="h-24" />
      ) : cases.length === 0 ? (
        <p className="text-sm text-muted-foreground">No decisions captured yet. Capturing reads the Sales agent&apos;s recent quote reminders as they were decided; it sends nothing.</p>
      ) : (
        <ul className="grid gap-2">
          {cases.map((row) => (
            <li key={row.id} className="rounded-xl border border-border">
              <button type="button" className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-sm" aria-expanded={open === row.id} onClick={() => setOpen(open === row.id ? null : row.id)}>
                <span className="font-medium text-strong">{row.label}</span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {day(row.asOf)} · {words(row.action)}
                  {row.category ? <ToneBadge tone={row.category === "accepted" ? "success" : row.category === "still_open" ? "info" : "neutral"}>{words(row.category)}</ToneBadge> : null}
                  {row.corrections ? <ToneBadge tone="warning">{row.corrections} correction{row.corrections === 1 ? "" : "s"}</ToneBadge> : null}
                </span>
              </button>
              {open === row.id ? <CaseDetail caseId={row.id} /> : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function CaseDetail({ caseId }: { caseId: string }) {
  const { companyId } = useCompany();
  const detail = useQuery(api.learning.caseDetail, { companyId, caseId });
  const replay = useMutation(api.learning.replay);
  const correct = useMutation(api.learning.correct);
  const { busy, error, run } = useRun();
  const [scope, setScope] = useState<"this_customer" | "company">("this_customer");
  const [expected, setExpected] = useState<(typeof ACTIONS)[number]>("answer_question");
  const [change, setChange] = useState("");
  if (!detail) return <Skeleton className="m-3 h-24" />;
  const latest = detail.replays[0];
  return (
    <div className="grid gap-3 border-t border-border px-3 py-3 text-sm">
      <div className="grid gap-1">
        <p>
          <span className="font-medium text-strong">Decided:</span> {words(detail.proposed.action)} <span className="text-muted-foreground">({detail.proposed.reasonCodes.map(words).join(", ")})</span>
        </p>
        {detail.proposed.draft ? <p className="rounded-lg bg-muted/50 px-3 py-2">{detail.proposed.draft}</p> : null}
        {detail.flags.length ? <p className="text-xs text-muted-foreground">Read as it is today, not as it was: {detail.flags.map((f) => words(f.replace(/_read_now$/, ""))).join(", ")}.</p> : null}
      </div>
      <div className="grid gap-1">
        <p className="font-medium text-strong">What it knew</p>
        <ul className="text-muted-foreground">
          <li>Stage: {words(detail.inputs.stage)}</li>
          {detail.inputs.quote ? (
            <li>
              Quote: {detail.inputs.quote.service}, {money(detail.inputs.quote.totalCents)}, {detail.inputs.quote.status}, revision {detail.inputs.quote.revision}, valid until {day(detail.inputs.quote.expiresAt)}
            </li>
          ) : null}
          {detail.inputs.openQuestion ? <li>Open question: “{detail.inputs.openQuestion.text}”</li> : null}
          {detail.inputs.message ? <li>Last message: “{detail.inputs.message.text}”</li> : null}
          <li>
            Permission: {detail.inputs.permission}; reach: text {words(detail.inputs.reach.sms)}, email {words(detail.inputs.reach.email)}
          </li>
          {detail.inputs.pricing.length ? <li>Add-ons priced: {detail.inputs.pricing.map((a) => `${a.label} ${money(a.priceCents)}`).join(", ")}</li> : null}
        </ul>
      </div>
      <div className="grid gap-1">
        <p className="font-medium text-strong">Evidence</p>
        <ul className="text-muted-foreground">
          {detail.evidence.map((e) => (
            <li key={`${e.kind}:${e.ref}`}>
              {e.label}
              {e.version !== undefined ? ` · version ${e.version}${e.now !== null && e.now !== e.version ? ` (now ${e.now})` : ""}` : ""}
            </li>
          ))}
          {detail.inputs.knowledge.map((k) => (
            <li key={k.title}>
              Knowledge read: {k.title} · version {k.version}
              {k.currentVersion !== k.version ? ` (now ${k.currentVersion})` : ""}
              {k.scoped ? " · this client only" : ""}
            </li>
          ))}
        </ul>
      </div>
      {detail.evaluation ? (
        <p>
          <span className="font-medium text-strong">What it came to:</span> {detail.evaluation.words}
          {detail.evaluation.flags.length ? <span className="text-muted-foreground"> ({detail.evaluation.flags.map(words).join(", ")})</span> : null}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" loading={busy} onClick={() => run(() => replay({ companyId, caseId }))}>
          Replay with current and candidate rules
        </Button>
        <span className="text-xs text-muted-foreground">Nothing is sent, queued or charged.</span>
      </div>
      {latest ? (
        <div className="grid gap-2 md:grid-cols-2">
          {latest.results.map((r) => (
            <div key={r.policy} className="rounded-lg border border-border p-2">
              <p className="text-xs text-muted-foreground">
                {r.policy === "baseline" ? "Current rules" : "Candidate"} · {r.version}
              </p>
              <p className="font-medium text-strong">
                {words(r.action)} <span className="text-xs font-normal text-muted-foreground">({words(r.routed)})</span>
              </p>
              {r.draft ? <p className="mt-1">{r.draft}</p> : null}
            </div>
          ))}
        </div>
      ) : null}
      <form
        className="grid gap-2 rounded-xl border border-border p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await correct({ companyId, caseId, scope, expectedAction: expected, change });
            setChange("");
          });
        }}
      >
        <p className="font-medium text-strong">Correct this decision</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="What should have happened">
            <select className={textInputClass} value={expected} onChange={(e) => setExpected(e.target.value as (typeof ACTIONS)[number])}>
              {ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {words(a)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Applies to">
            <select className={textInputClass} value={scope} onChange={(e) => setScope(e.target.value as "this_customer" | "company")}>
              <option value="this_customer">This client only (an exception)</option>
              <option value="company">Every client</option>
            </select>
          </Field>
        </div>
        <Field label="What Selestial should do or say instead">
          <TextArea rows={2} value={change} onChange={(e) => setChange(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" variant="primary" loading={busy}>
            Send to Needs review
          </Button>
          <span className="text-xs text-muted-foreground">
            It changes nothing until an Owner or Manager approves it in <Link className="underline" href={`${KNOWLEDGE_ROOT}/review`}>Needs review</Link>.
          </span>
        </div>
        {detail.corrections.length ? (
          <ul className="text-xs text-muted-foreground">
            {detail.corrections.map((c) => (
              <li key={c.id}>
                {c.scope === "this_customer" ? "This client" : "Every client"}: {words(c.expectedAction)}, “{c.change}” · {c.entryStatus ? words(c.entryStatus) : "removed"}
              </li>
            ))}
          </ul>
        ) : null}
        <FormError message={error} />
      </form>
    </div>
  );
}

// ── History (Owner) ─────────────────────────────────────────────────────────────────────────────

function History({ report, owner }: { report: Report; owner: boolean }) {
  const { companyId } = useCompany();
  const commit = useMutation(api.learning.commitImport);
  const rollback = useMutation(api.learning.rollbackImport);
  const resume = useMutation(api.learning.resumeImport);
  const withdraw = useMutation(api.learning.withdrawImport);
  const { busy, error, run } = useRun();
  const [previewing, setPreviewing] = useState<string | null>(null);
  return (
    <Panel title="History for measuring decisions">
      <p className="text-sm text-muted-foreground">
        A file from another system (HighLevel, a spreadsheet) is kept apart from everything live: it never creates a client, a quote, a visit or a payment, never sends anything and is not counted in your totals. You choose which column is which; Selestial only suggests.
      </p>
      <FormError message={error} />
      {report.imports.length ? (
        <ul className="mt-3 grid gap-2">
          {report.imports.map((row) => (
            <li key={row.id} className="grid gap-1 rounded-xl border border-border px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-strong">
                  {row.fileName} · {ENTITY_WORDS[row.entity]} from {row.source}
                </span>
                <ToneBadge tone={STATUS[row.status].tone}>{STATUS[row.status].label}</ToneBadge>
              </div>
              <p className="text-xs text-muted-foreground">
                {row.rows} rows · {row.written} added, {row.corrected} corrected, {row.unchanged} unchanged, {row.skipped} left out · kept until {day(row.retainUntil)}
                {row.lastError ? ` · stopped: ${row.lastError}` : ""}
              </p>
              {row.withdrawal ? (
                <ul className="text-xs text-muted-foreground">
                  {row.withdrawal.steps.map((s, i) => (
                    <li key={i}>
                      {s.done ? "Done" : "Waiting"}: {s.step} {s.target}
                    </li>
                  ))}
                </ul>
              ) : null}
              {owner ? (
                <div className="flex flex-wrap gap-2">
                  {row.status === "staged" ? (
                    <>
                      <Button size="xs" variant="outline" onClick={() => setPreviewing(previewing === row.id ? null : row.id)}>
                        Preview
                      </Button>
                      <Button size="xs" variant="primary" disabled={busy} onClick={() => run(() => commit({ companyId, importId: row.id }))}>
                        Import
                      </Button>
                    </>
                  ) : null}
                  {row.status === "committed" ? (
                    <Button size="xs" variant="outline" disabled={busy} onClick={() => run(() => rollback({ companyId, importId: row.id }))}>
                      Roll back
                    </Button>
                  ) : null}
                  {row.status === "committing" || row.status === "rolling_back" ? (
                    <Button size="xs" variant="outline" disabled={busy} onClick={() => run(() => resume({ companyId, importId: row.id }))}>
                      Resume
                    </Button>
                  ) : null}
                  {row.status !== "withdrawn" ? (
                    <Button size="xs" variant="destructive-outline" disabled={busy} onClick={() => run(() => withdraw({ companyId, importId: row.id, reason: "Withdrawn by the Owner." }))}>
                      Withdraw and remove
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {previewing === row.id ? <PreviewView importId={row.id} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {owner ? <NewImport onStaged={setPreviewing} /> : <p className="mt-3 text-xs text-muted-foreground">Only the Owner brings in history, because only the Owner can say the company may use it.</p>}
    </Panel>
  );
}

function PreviewView({ importId }: { importId: string }) {
  const { companyId } = useCompany();
  const data = useQuery(api.learning.previewImport, { companyId, importId });
  if (!data) return <Skeleton className="h-16" />;
  const p = data.preview;
  return (
    <div className="grid gap-1 rounded-lg bg-muted/40 px-3 py-2 text-xs">
      <p>
        {p.ready} ready of {p.rows} · {p.duplicates.inFile} repeated in the file · {p.duplicates.alreadyImported} already imported · {p.missingIds} without an ID · {p.invalid.count} with values that can&apos;t be read · {p.excluded} empty
      </p>
      <p>
        Dates {p.dateSpan ? `${calendarDate(p.dateSpan.from)} to ${calendarDate(p.dateSpan.to)}` : "none"} on {data.import.timezone} · {p.precision.date} with a date only (their order within a day is unknown)
      </p>
      <p>Mapped: {p.mapped.map((m) => `${m.label} ← ${m.column ?? "not mapped"}`).join(" · ")}</p>
      {p.invalid.byField.length ? <p>Problems by field: {p.invalid.byField.map((f) => `${f.field} ${f.count}`).join(", ")}</p> : null}
      <p>Could support: {p.supports.map((s) => `${s.metric} (${s.records})`).join(", ")}</p>
      {p.samples.slice(0, 3).map((s) => (
        <p key={s.index} className="text-muted-foreground">
          Row {s.index + 2}: {s.problems.join(" ")}
        </p>
      ))}
    </div>
  );
}

function NewImport({ onStaged }: { onStaged: (id: string) => void }) {
  const { companyId, timezone } = useCompany();
  const stage = useMutation(api.learning.stageImport);
  const add = useMutation(api.learning.addRows);
  const { busy, error, run, setError } = useRun();
  const [entity, setEntity] = useState<HistoryEntity>("quote");
  const [source, setSource] = useState("highlevel");
  const [file, setFile] = useState<{ name: string; header: string[]; rows: string[][] } | null>(null);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [dateOrder, setDateOrder] = useState<"mdy" | "dmy" | "">("mdy");
  const [authority, setAuthority] = useState("");
  const fields = HISTORY_FIELDS[entity];
  const columns = useMemo(() => file?.header ?? [], [file]);
  return (
    <form
      className="mt-4 grid gap-3 rounded-xl border border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!file) return setError("Choose an Excel or CSV file first.");
        void run(async () => {
          const { importId } = await stage({ companyId, source, entity, fileName: file.name, header: file.header, mapping, dateOrder: dateOrder || null, authority, timezone });
          for (let start = 0; start < file.rows.length; start += 500) await add({ companyId, importId, start, rows: file.rows.slice(start, start + 500) });
          onStaged(importId);
          setFile(null);
        });
      }}
    >
      <p className="font-medium text-strong">Bring in a history file</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Kind of record">
          <select
            className={textInputClass}
            value={entity}
            onChange={(e) => {
              const next = e.target.value as HistoryEntity;
              setEntity(next);
              if (file) setMapping(suggestMapping(file.header, next));
            }}
          >
            {HISTORY_ENTITIES.map((e) => (
              <option key={e} value={e}>
                {ENTITY_WORDS[e]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Source" hint="Lowercase, like highlevel">
          <TextInput value={source} onChange={(e) => setSource(e.target.value)} />
        </Field>
        <Field label="Dates are written">
          <select className={textInputClass} value={dateOrder} onChange={(e) => setDateOrder(e.target.value as "mdy" | "dmy" | "")}>
            <option value="mdy">Month first (03/04 is March 4)</option>
            <option value="dmy">Day first (03/04 is 3 April)</option>
            <option value="">Only as YYYY-MM-DD</option>
          </select>
        </Field>
      </div>
      <Field label="Excel or CSV file" hint={`Up to 4,000 rows. Times without a zone are read on ${timezone}.`}>
        <input
          type="file"
          accept={SPREADSHEET_ACCEPT}
          className="text-sm"
          onChange={async (e) => {
            const chosen = e.target.files?.[0];
            if (!chosen) return;
            try {
              const [header = [], ...rows] = parseCsv(await listText(chosen));
              setFile({ name: chosen.name, header, rows });
              setMapping(suggestMapping(header, entity));
              setError(null);
            } catch (caught) {
              setFile(null);
              setError(caught instanceof InputNotice ? caught.message : "That file couldn't be read. Choose it again.");
            }
          }}
        />
      </Field>
      {file ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {fields.map((field) => (
            <Field key={field.key} label={`${field.label}${field.required || field.key === "externalId" ? " (needed)" : ""}`}>
              <select
                className={textInputClass}
                value={mapping[field.key] ?? ""}
                onChange={(e) => {
                  const next = { ...mapping };
                  if (e.target.value === "") delete next[field.key];
                  else next[field.key] = Number(e.target.value);
                  setMapping(next);
                }}
              >
                <option value="">Not in this file</option>
                {columns.map((name, i) => (
                  <option key={i} value={i}>
                    {name || `Column ${i + 1}`}
                  </option>
                ))}
              </select>
            </Field>
          ))}
        </div>
      ) : null}
      <Field label="On what basis may the company use this file?" hint="For example: our own HighLevel export, made by the Owner. Columns you don't map are never stored.">
        <TextInput value={authority} onChange={(e) => setAuthority(e.target.value)} />
      </Field>
      <div>
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!file}>
          Stage and preview
        </Button>
      </div>
      <FormError message={error} />
    </form>
  );
}
