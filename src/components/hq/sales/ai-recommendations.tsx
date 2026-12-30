"use client";

/**
 * AI recommendations, a section of HQ › Sales › Search (docs/website/07-ai-recommendations.md): what ChatGPT, Claude,
 * Gemini and Perplexity answered when a person asked them the same buyer questions by hand.
 *
 *  - Every rate shows its numerator and denominator. Nothing tested reads "Not measured", which isn't 0%.
 *  - A test that couldn't be completed is listed as missing, never scored.
 *  - Notes and file contents are untrusted: they are rendered as text, and only public https addresses the server
 *    accepted become links. Nothing here is fetched.
 *  - It stays apart from visits and paying companies further down the page: an answer is never tied to a person.
 */
import { useConvex, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { useState } from "react";

import { Field, FormError, useRun } from "@/components/app/form";
import { PageSection, Panel } from "@/components/app/shell";
import { Download, Plus, Upload } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Detail, EmptyState, ListSkeleton, StatTile, formatWhen } from "@/components/staff/ui";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ASSISTANTS, OBSERVATION_LIMITS, RESULTS, RESULT_MEANS, ROUNDS, UNAVAILABLE_REASONS, UNAVAILABLE_WORDS, benchmarkToday, type Assistant, type Rate, type Result, type Round, type UnavailableReason } from "../../../../convex/lib/searchVisibility/recommendations";
import { selectClass } from "./shared";

type Overview = NonNullable<ReturnType<typeof useQuery<typeof api.aiRecommendations.overview>>>;
type TestDetail = NonNullable<ReturnType<typeof useQuery<typeof api.aiRecommendations.get>>>;
type Preview = NonNullable<ReturnType<typeof useQuery<typeof api.aiRecommendations.preview>>>;
type Listed = { id: Id<"aiTests">; date: string; round: Round; assistant: Assistant; question: string; result: Result | null; directCitation: boolean | null; unavailable: UnavailableReason | null; notes: string; revision: number };

const RESULT_VARIANT: Record<Result, "outline" | "info" | "success" | "default"> = { Absent: "outline", "Mention only": "info", Recommended: "success", "First choice": "default" };

const percent = (rate: Rate) => (rate.percent === null ? "Not measured" : `${rate.percent}%`);
const outOf = (rate: Rate, what: string) => (rate.of === 0 ? `No ${what} yet` : `${rate.count} of ${rate.of} ${what}`);

function ResultBadge({ result, unavailable }: { result: Result | null; unavailable: UnavailableReason | null }) {
  if (result) return <Badge variant={RESULT_VARIANT[result]}>{result}</Badge>;
  return <Badge variant="warning">Not completed{unavailable ? `: ${UNAVAILABLE_WORDS[unavailable].toLowerCase()}` : ""}</Badge>;
}

/** A rate in a table: the percentage, and always what it is out of. */
function RateCell({ rate }: { rate: Rate }) {
  if (rate.percent === null) return <span className="text-xs text-muted-foreground">Not measured</span>;
  return (
    <span className="whitespace-nowrap tabular-nums">
      <span className="font-medium text-strong">{rate.percent}%</span> <span className="text-xs text-muted-foreground">{rate.count}/{rate.of}</span>
    </span>
  );
}

const RATES = [
  { key: "mentioned", label: "Mentioned" },
  { key: "recommended", label: "Recommended" },
  { key: "firstChoice", label: "First choice" },
  { key: "cited", label: "Cites selestial.io" },
] as const;

function Totals({ data }: { data: Overview }) {
  const { totals } = data;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <div className="col-span-2 grid lg:col-span-1">
        <StatTile label="Tests completed" value={totals.coverage.of ? `${totals.coverage.count}/${totals.coverage.of}` : "0"} hint={totals.coverage.of ? "Of those planned in the rounds started" : "No round started"} tone={totals.coverage.of && totals.coverage.count < totals.coverage.of ? "warning" : "neutral"} />
      </div>
      {RATES.map(({ key, label }) => (
        <StatTile key={key} label={label} value={totals[key].percent === null ? "—" : percent(totals[key])} hint={totals[key].percent === null ? "Not measured" : outOf(totals[key], "completed tests")} />
      ))}
    </div>
  );
}

function ByAssistant({ data }: { data: Overview }) {
  return (
    <Panel title="By assistant" flush>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">Completed tests and rates for each assistant</caption>
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">Assistant</th>
              <th scope="col" className="px-4 py-2 font-medium">Completed</th>
              {RATES.map(({ key, label }) => (
                <th key={key} scope="col" className="px-4 py-2 font-medium">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.byAssistant.map((row) => (
              <tr key={row.assistant} className="border-t border-border">
                <th scope="row" className="px-4 py-2 text-left font-medium text-strong">{row.assistant}</th>
                <td className="px-4 py-2 tabular-nums">{row.coverage.count}/{row.coverage.of}</td>
                {RATES.map(({ key }) => (
                  <td key={key} className="px-4 py-2"><RateCell rate={row[key]} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-border md:hidden">
        {data.byAssistant.map((row) => (
          <li key={row.assistant} className="grid gap-2 px-4 py-3 text-sm">
            <p className="flex justify-between gap-3 font-medium text-strong">
              {row.assistant}
              <span className="font-normal text-muted-foreground tabular-nums">{row.coverage.count}/{row.coverage.of} completed</span>
            </p>
            {row.coverage.count === 0 ? (
              <p className="text-xs text-muted-foreground">Not measured: no test was completed.</p>
            ) : (
              <dl className="grid gap-1">
                {RATES.map(({ key, label }) => (
                  <div key={key} className="flex items-baseline justify-between gap-2">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd><RateCell rate={row[key]} /></dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Trends({ data }: { data: Overview }) {
  const short = new Map(data.questions.map((question) => [question.id, question.short]));
  return (
    <Panel title="Between rounds">
      {data.comparisons.length === 0 ? (
        <p className="text-sm text-muted-foreground">One round so far. A comparison needs the same questions asked to the same assistants in a second one.</p>
      ) : (
        <ul className="grid gap-5">
          {data.comparisons.map((row) => (
            <li key={`${row.from}-${row.to}`} className="grid gap-2 text-sm">
              <p className="font-medium text-strong">
                {row.from} to {row.to} <span className="font-normal text-muted-foreground">· {row.pairs} matching {row.pairs === 1 ? "test" : "tests"}{row.unmatched ? `, ${row.unmatched} left out` : ""}</span>
              </p>
              {row.pairs === 0 ? (
                <p className="text-muted-foreground">No test was completed in both, so there is nothing to compare.</p>
              ) : (
                <dl className="grid gap-x-10 gap-y-1 sm:max-w-2xl sm:grid-cols-2">
                  {RATES.map(({ key, label }) => (
                    <div key={key} className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="tabular-nums text-strong">
                        {row.before[key].count}/{row.before[key].of} <span aria-hidden>→</span><span className="sr-only">then</span> {row.after[key].count}/{row.after[key].of}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {row.modeChanged.length ? (
                <p className="text-xs text-warning-foreground">
                  Model or mode changed: {row.modeChanged.map((change) => `${change.assistant}, ${short.get(change.question) ?? change.question} (${change.from} to ${change.to})`).join("; ")}.
                </p>
              ) : null}
              {row.modeUnknown ? <p className="text-xs text-muted-foreground">The notes don’t record the model or mode in both rounds for {row.modeUnknown} of them.</p> : null}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-xs text-muted-foreground">Small samples of answers that vary from one run to the next. A change says nothing about what caused it.</p>
    </Panel>
  );
}

function Others({ data }: { data: Overview }) {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel title="Other products named">
        {data.alternatives.length ? (
          <ul className="grid gap-1.5 text-sm">
            {data.alternatives.map((row) => (
              <li key={row.name} className="flex justify-between gap-3">
                <span className="text-strong">{row.name}</span>
                <span className="text-muted-foreground tabular-nums">{row.answers} of {data.totals.mentioned.of} answers</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">None named in the notes.</p>
        )}
        <p className="mt-3 text-xs text-muted-foreground">Read from the notes, for the products on our list. Being named isn’t being recommended.</p>
      </Panel>
      <Panel title="Public pages the answers used">
        {data.cited.length ? (
          <ul className="grid gap-1.5 text-sm">
            {data.cited.map((row) => (
              <li key={row.url} className="flex justify-between gap-3">
                <EvidenceLink url={row.url} />
                <span className="shrink-0 text-muted-foreground tabular-nums">{row.answers}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">None written in the notes.</p>
        )}
        <p className="mt-3 text-xs text-muted-foreground">Only pages written in the notes. Selestial never opens them.</p>
      </Panel>
    </div>
  );
}

function EvidenceLink({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="min-w-0 break-all text-strong underline decoration-border underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-brand-500">
      {url.replace(/^https:\/\/(www\.)?/, "").replace(/\/$/, "")}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

type Filter = { round: "" | Round; assistant: "" | Assistant; question: string };

function Tests({ filter, data, onOpen }: { filter: Filter; data: Overview; onOpen: (id: Id<"aiTests">) => void }) {
  const list = usePaginatedQuery(api.aiRecommendations.list, asked(filter), { initialNumItems: 24 });
  const rows = list.results as Listed[];
  const short = new Map(data.questions.map((question) => [question.id, question.short]));
  return (
    <Panel title="Every test" flush>
      {list.status === "LoadingFirstPage" ? (
        <div className="p-4"><ListSkeleton rows={2} /></div>
      ) : rows.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">No test matches these filters.</p>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <caption className="sr-only">Each recorded test. The question opens its evidence and history.</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  {["Question", "Assistant", "Round", "Result", "Cites selestial.io", "Date"].map((label) => (
                    <th key={label} scope="col" className="px-4 py-2 font-medium">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-border hover:bg-muted/40">
                    <th scope="row" className="px-4 py-2 text-left font-normal">
                      <button type="button" onClick={() => onOpen(row.id)} className="rounded text-left font-medium text-strong underline decoration-border underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                        {short.get(row.question) ?? row.question}
                        <span className="sr-only">, {row.assistant}, {row.round}</span>
                      </button>
                    </th>
                    <td className="px-4 py-2">{row.assistant}</td>
                    <td className="px-4 py-2">{row.round}</td>
                    <td className="px-4 py-2"><ResultBadge result={row.result} unavailable={row.unavailable} /></td>
                    <td className="px-4 py-2">{row.directCitation === null ? "—" : row.directCitation ? "Yes" : "No"}</td>
                    <td className="px-4 py-2 whitespace-nowrap text-muted-foreground tabular-nums">{row.date}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-border md:hidden">
            {rows.map((row) => (
              <li key={row.id}>
                <button type="button" onClick={() => onOpen(row.id)} className="grid w-full gap-1.5 px-4 py-3 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
                  <span className="font-medium text-strong">{short.get(row.question) ?? row.question}</span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <ResultBadge result={row.result} unavailable={row.unavailable} />
                    {row.assistant} · {row.round} · {row.date}
                    {row.directCitation ? " · cites selestial.io" : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {list.status === "CanLoadMore" ? (
            <div className="border-t border-border p-3 text-center">
              <Button size="sm" variant="outline" onClick={() => list.loadMore(24)}>Load more</Button>
            </div>
          ) : null}
        </>
      )}
    </Panel>
  );
}

function Missing({ data, onAdd }: { data: Overview; onAdd: ((start: Start) => void) | null }) {
  if (data.missing.length === 0) return null;
  const short = new Map(data.questions.map((question) => [question.id, question.short]));
  const groups = new Map<string, Overview["missing"]>();
  /** A whole round nobody ran on an assistant is one line, not a list. */
  const untouched = (rows: Overview["missing"]) => rows.length === data.questions.length && data.questions.length > 1 && rows.every((row) => row.reason === null);
  for (const row of data.missing) groups.set(`${row.round} · ${row.assistant}`, [...(groups.get(`${row.round} · ${row.assistant}`) ?? []), row]);
  return (
    <Panel title={`Not completed (${data.missing.length})`}>
      <p className="mb-3 text-sm text-muted-foreground">These have no answer to score, so they count in no rate. An answer that leaves Selestial out is Absent; one that never came isn’t.</p>
      <ul className="grid gap-3 text-sm">
        {[...groups].map(([label, rows]) => (
          <li key={label} className="grid gap-1.5">
            <p className="font-medium text-strong">
              {label}
              {untouched(rows) ? <span className="font-normal text-muted-foreground">: none of the {data.questions.length} questions was run</span> : null}
            </p>
            <ul className="flex flex-wrap gap-1.5 empty:hidden">
              {(untouched(rows) ? [] : rows).map((row) => {
                const words = `${short.get(row.question) ?? row.question}: ${row.reason ? UNAVAILABLE_WORDS[row.reason].toLowerCase() : "not run"}`;
                return (
                  <li key={row.question}>
                    {onAdd ? (
                      <button type="button" onClick={() => onAdd({ round: row.round, assistant: row.assistant, question: row.question, id: row.id })} className="min-h-8 rounded-lg border border-border bg-card px-2.5 py-1 text-left text-xs text-strong hover:border-brand-500/45 focus-visible:outline-2 focus-visible:outline-brand-500">
                        {words}
                      </button>
                    ) : (
                      <span className="inline-block rounded-lg border border-border px-2.5 py-1 text-xs text-muted-foreground">{words}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

// ── Recording one test ───────────────────────────────────────────────────────────────────────────

type Start = { round?: Round; assistant?: Assistant; question?: string; id?: Id<"aiTests"> | null };

function SidePanel({ title, lead, children, wide }: { title: string; lead: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <SheetPopup side="right" className={cn("w-full bg-card p-0", wide ? "max-w-[44rem]" : "max-w-[36rem]")}>
      <div className="border-b border-border py-4 pr-12 pl-5">
        <SheetTitle className="text-base font-semibold text-strong">{title}</SheetTitle>
        <p className="mt-1 text-xs text-muted-foreground">{lead}</p>
      </div>
      <div className="min-h-0 overflow-y-auto p-5">{children}</div>
    </SheetPopup>
  );
}

const ANSWERED = "answered";

function TestForm({ data, start, existing, onDone }: { data: Overview; start: Start; existing: TestDetail | null; onDone: () => void }) {
  const save = useMutation(api.aiRecommendations.save);
  const markUnavailable = useMutation(api.aiRecommendations.markUnavailable);
  const { run, busy, error } = useRun();
  const [today] = useState(() => benchmarkToday(Date.now()));
  const [form, setForm] = useState(() => ({
    round: existing?.round ?? start.round ?? data.startedRounds.at(-1) ?? ROUNDS[0],
    assistant: existing?.assistant ?? start.assistant ?? ASSISTANTS[0],
    question: existing?.question ?? start.question ?? data.questions[0].id,
    date: existing?.date ?? today,
    outcome: (existing?.unavailable ?? ANSWERED) as typeof ANSWERED | UnavailableReason,
    result: (existing?.result ?? "") as "" | Result,
    citation: existing?.directCitation === true ? "yes" : existing?.directCitation === false ? "no" : "",
    notes: existing?.notes ?? "",
    reason: "",
  }));
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((now) => ({ ...now, [key]: value }));
  const answered = form.outcome === ANSWERED;
  const submit = () =>
    run(async () => {
      const shared = { series: data.series.id, round: form.round, assistant: form.assistant, question: form.question, date: form.date, notes: form.notes, ...(existing ? { revision: existing.revision, reason: form.reason } : {}) };
      if (form.outcome === ANSWERED) await save({ ...shared, result: form.result as Result, directCitation: form.citation === "yes" });
      else await markUnavailable({ ...shared, unavailable: form.outcome });
      onDone();
    });
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Round">
          <select className={selectClass} value={form.round} disabled={!!existing} onChange={(event) => set("round", event.target.value as Round)}>
            {ROUNDS.map((round) => <option key={round}>{round}</option>)}
          </select>
        </Field>
        <Field label="Assistant">
          <select className={selectClass} value={form.assistant} disabled={!!existing} onChange={(event) => set("assistant", event.target.value as Assistant)}>
            {ASSISTANTS.map((assistant) => <option key={assistant}>{assistant}</option>)}
          </select>
        </Field>
        <Field label="Date (New York)" required>
          <Input type="date" value={form.date} max={today} onChange={(event) => set("date", event.target.value)} />
        </Field>
      </div>
      <Field label="Question" hint={data.questions.find((question) => question.id === form.question)?.text}>
        <select className={selectClass} value={form.question} disabled={!!existing} onChange={(event) => set("question", event.target.value)}>
          {data.questions.map((question) => <option key={question.id} value={question.id}>{question.short}</option>)}
        </select>
      </Field>
      <Field label="Did it answer?" hint={answered ? "A complete answer that leaves Selestial out still counts: score it Absent." : "Kept as a gap in the coverage. It enters no rate and no export."}>
        <select className={selectClass} value={form.outcome} onChange={(event) => set("outcome", event.target.value as typeof form.outcome)}>
          <option value={ANSWERED}>Yes, a complete answer</option>
          {UNAVAILABLE_REASONS.map((reason) => <option key={reason} value={reason}>No: {UNAVAILABLE_WORDS[reason].toLowerCase()}</option>)}
        </select>
      </Field>
      {answered ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Result for Selestial" required hint={form.result ? RESULT_MEANS[form.result] : "The cleaning software, not a company with a similar name."}>
            <select className={selectClass} value={form.result} onChange={(event) => set("result", event.target.value as Result)}>
              <option value="" disabled>Choose one</option>
              {RESULTS.map((result) => <option key={result}>{result}</option>)}
            </select>
          </Field>
          <Field label="Direct citation" required hint="Yes only for a source link that opens selestial.io or a page under it.">
            <select className={selectClass} value={form.citation} onChange={(event) => set("citation", event.target.value)}>
              <option value="" disabled>Choose one</option>
              <option value="no">No</option>
              <option value="yes">Yes</option>
            </select>
          </Field>
        </div>
      ) : null}
      <Field label="Notes" hint="Model or mode, other products named, and the public https pages it used. No chat links, names, emails or keys.">
        <Textarea rows={5} maxLength={OBSERVATION_LIMITS.notes} value={form.notes} onChange={(event) => set("notes", event.target.value)} />
      </Field>
      {existing ? (
        <Field label="Why it’s being changed" required hint="Kept in this test’s history beside what it said before.">
          <Input value={form.reason} maxLength={OBSERVATION_LIMITS.reason} onChange={(event) => set("reason", event.target.value)} />
        </Field>
      ) : null}
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>{existing ? "Save the correction" : "Record this test"}</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

/** What one version of a test said, for its history and for an import's conflicts. */
function VersionLine({ label, version }: { label: string; version: { date: string; result: Result | null; directCitation: boolean | null; unavailable: UnavailableReason | null; notes: string } }) {
  return (
    <div className="grid gap-1">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="font-medium text-strong">{label}</span>
        <ResultBadge result={version.result} unavailable={version.unavailable} />
        {version.date}
        {version.directCitation === null ? "" : version.directCitation ? " · cites selestial.io" : " · no citation"}
      </p>
      {version.notes ? <p className="text-xs whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">{version.notes}</p> : null}
    </div>
  );
}

const CHANGE_WORDS = { recorded: "Recorded", corrected: "Corrected", removed: "Removed" } as const;

function TestSheet({ id, data, onClose }: { id: Id<"aiTests">; data: Overview; onClose: () => void }) {
  const test = useQuery(api.aiRecommendations.get, { id });
  const remove = useMutation(api.aiRecommendations.remove);
  const { run, busy, error } = useRun();
  const [mode, setMode] = useState<"read" | "correct" | "remove">("read");
  const [reason, setReason] = useState("");
  if (test === undefined) return <SidePanel title="Test" lead="Loading"><ListSkeleton rows={2} /></SidePanel>;
  if (test === null) return <SidePanel title="Test" lead="It was removed."><p className="text-sm text-muted-foreground">This test is no longer recorded.</p></SidePanel>;
  return (
    <SidePanel title={`${test.assistant}, ${test.round}`} lead={`Asked ${test.date} (New York)`}>
      {mode === "correct" ? (
        <TestForm data={data} start={{}} existing={test} onDone={() => setMode("read")} />
      ) : (
        <div className="grid gap-5 text-sm">
          <blockquote className="border-l-2 border-brand-500/50 pl-3 text-base text-strong">{test.questionText}</blockquote>
          <dl className="grid grid-cols-2 gap-4">
            <Detail label="Result"><ResultBadge result={test.result} unavailable={test.unavailable} /></Detail>
            <Detail label="Cites selestial.io">{test.directCitation === null ? "Not scored" : test.directCitation ? "Yes" : "No"}</Detail>
            <Detail label="Model or mode">{test.mode ?? "Not recorded"}</Detail>
          </dl>
          {test.flags.map((flag) => (
            <p key={flag} className="rounded-xl border border-warning/45 bg-warning/8 px-3 py-2 text-strong">{flag}</p>
          ))}
          <div className="grid gap-1">
            <h3 className="font-medium text-strong">Notes</h3>
            <p className="whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">{test.notes || "None."}</p>
          </div>
          <div className="grid gap-1">
            <h3 className="font-medium text-strong">Public pages in the notes</h3>
            {test.evidence.length ? (
              <ul className="grid gap-1">{test.evidence.map((page) => <li key={page.url}><EvidenceLink url={page.url} /></li>)}</ul>
            ) : (
              <p className="text-muted-foreground">None.</p>
            )}
          </div>
          {test.can.edit && mode === "read" ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setMode("correct")}>Correct it</Button>
              <Button size="sm" variant="ghost" onClick={() => setMode("remove")}>Remove it</Button>
            </div>
          ) : null}
          {mode === "remove" ? (
            <form
              className="grid gap-3 rounded-xl border border-destructive/40 p-3"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  await remove({ id: test.id, revision: test.revision, reason });
                  onClose();
                });
              }}
            >
              <Field label="Why it’s being removed" required hint="For a test recorded under the wrong round or question. Its history stays.">
                <Input value={reason} maxLength={OBSERVATION_LIMITS.reason} onChange={(event) => setReason(event.target.value)} />
              </Field>
              <FormError message={error} />
              <div className="flex gap-2">
                <Button size="sm" type="submit" variant="destructive" disabled={busy}>Remove this test</Button>
                <Button size="sm" type="button" variant="ghost" onClick={() => setMode("read")}>Keep it</Button>
              </div>
            </form>
          ) : null}
          <div className="grid gap-2">
            <h3 className="font-medium text-strong">History</h3>
            <ol className="grid gap-3">
              {test.history.map((change) => (
                <li key={change.id} className="grid gap-2 rounded-xl border border-border p-3">
                  <p className="text-xs text-muted-foreground">
                    <span className="font-medium text-strong">{CHANGE_WORDS[change.kind]}</span> by {change.by}, {formatWhen(change.at)}
                    {change.file ? `, from ${change.file}` : ""}
                    {change.reason ? <span className="block [overflow-wrap:anywhere]">Why: {change.reason}</span> : null}
                  </p>
                  {change.kind !== "recorded" && change.before ? <VersionLine label="Before" version={change.before} /> : null}
                  {change.kind === "corrected" && change.after ? <VersionLine label="After" version={change.after} /> : null}
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </SidePanel>
  );
}

// ── Importing a file ─────────────────────────────────────────────────────────────────────────────

const STATE_WORDS: Record<Preview["rows"][number]["state"], { label: string; variant: "success" | "outline" | "warning" | "error" }> = {
  new: { label: "New", variant: "success" },
  unchanged: { label: "Already recorded", variant: "outline" },
  repeated: { label: "Repeated in the file", variant: "outline" },
  conflict: { label: "Different answer", variant: "warning" },
  invalid: { label: "Can’t be read", variant: "error" },
};
const rowKey = (row: { round: string; assistant: string; question: string }) => `${row.round}|${row.assistant}|${row.question}`;
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function ImportReview({ data, file, onDone }: { data: Overview; file: { name: string; csv: string }; onDone: (summary: string) => void }) {
  const preview = useQuery(api.aiRecommendations.preview, { series: data.series.id, csv: file.csv });
  const importCsv = useMutation(api.aiRecommendations.importCsv);
  const { run, busy, error } = useRun();
  /** Conflicts a person chose to correct, each with the revision they were shown. */
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [reason, setReason] = useState("");
  if (preview === undefined) return <ListSkeleton rows={2} />;
  if (preview.problems.length)
    return (
      <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/8 px-3 py-2 text-sm text-strong">
        <p className="font-medium">Nothing in {file.name} can be imported.</p>
        {preview.problems.map((problem) => <p key={problem}>{problem}</p>)}
      </div>
    );
  const short = new Map(data.questions.map((question) => [question.id, question.short]));
  // A conflict someone else settled meanwhile, or changed again, is no longer the one that was ticked.
  const corrections = preview.rows.flatMap((row) => (row.state === "conflict" && row.value && row.existing && chosen[rowKey(row.value)] === row.existing.revision ? [{ round: row.value.round, assistant: row.value.assistant, question: row.value.question, revision: row.existing.revision }] : []));
  const writes = preview.counts.new + corrections.length;
  const left = preview.counts.conflict - corrections.length + preview.counts.invalid;
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const result = await importCsv({ series: data.series.id, csv: file.csv, file: file.name, corrections, ...(corrections.length ? { reason } : {}) });
          onDone(`${file.name}: ${result.recorded} recorded, ${result.corrected} corrected, ${result.unchanged} already there, ${result.conflicts + result.invalid} left out.`);
        });
      }}
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="New" value={preview.counts.new} tone={preview.counts.new ? "success" : "neutral"} />
        <StatTile label="Already recorded" value={preview.counts.unchanged} />
        <StatTile label="Different answer" value={preview.counts.conflict} tone={preview.counts.conflict ? "warning" : "neutral"} />
        <StatTile label="Can’t be read" value={preview.counts.invalid} tone={preview.counts.invalid ? "danger" : "neutral"} />
      </div>
      <ul className="grid gap-2">
        {preview.rows.map((row) => {
          const words = row.value ?? row.shown!;
          const picked = row.value !== null && row.existing !== null && chosen[rowKey(row.value)] === row.existing.revision;
          return (
            <li key={row.row} className="grid gap-2 rounded-xl border border-border px-3 py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Badge variant={STATE_WORDS[row.state].variant}>{STATE_WORDS[row.state].label}</Badge>
                <span className="min-w-0 font-medium text-strong [overflow-wrap:anywhere]">{short.get(words.question) ?? (words.question || "No question")}</span>
                <span className="text-xs text-muted-foreground">{words.assistant || "No assistant"} · {words.round || "No round"} · row {row.row}</span>
                {row.value && row.state === "new" ? <ResultBadge result={row.value.result} unavailable={null} /> : null}
              </div>
              {row.problems.map((problem) => <p key={problem} className="text-xs text-destructive-foreground">{problem}</p>)}
              {row.flags.map((flag) => <p key={flag} className="text-xs text-warning-foreground">{flag}</p>)}
              {row.state === "conflict" && row.existing && row.value ? (
                <>
                  <VersionLine label="Recorded" version={row.existing} />
                  <VersionLine label="In the file" version={{ ...row.value, unavailable: null }} />
                  <label className="flex min-h-9 items-center gap-2 text-sm text-strong">
                    <input
                      type="checkbox"
                      className="size-4 accent-[#6838ef]"
                      checked={picked}
                      onChange={(event) => {
                        const key = rowKey(row.value!);
                        const { revision } = row.existing!;
                        const { checked } = event.target;
                        setChosen((now) => (checked ? { ...now, [key]: revision } : Object.fromEntries(Object.entries(now).filter(([held]) => held !== key))));
                      }}
                    />
                    Correct the recorded answer with the file’s
                  </label>
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
      {corrections.length ? (
        <Field label="Why these answers are being corrected" required hint="Kept in each test’s history beside what it said before.">
          <Input value={reason} maxLength={OBSERVATION_LIMITS.reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      ) : null}
      <FormError message={error} />
      <div className="sticky -bottom-5 -mx-5 -mb-5 flex flex-wrap items-center gap-3 border-t border-border bg-card px-5 py-3">
        <Button type="submit" disabled={busy || writes === 0}>
          {writes === 0 ? "Nothing to import" : [preview.counts.new ? `Record ${plural(preview.counts.new, "test")}` : null, corrections.length ? `${preview.counts.new ? "correct" : "Correct"} ${corrections.length}` : null].filter(Boolean).join(", ")}
        </Button>
        {left ? <span className="text-xs text-muted-foreground">{plural(left, "row")} left out</span> : null}
      </div>
    </form>
  );
}

function ImportSheet({ data, onDone }: { data: Overview; onDone: (summary: string) => void }) {
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <SidePanel wide title="Import a CSV" lead="The Selestial AI Visibility tracker’s export, or any file with the same seven columns. Nothing is recorded until you confirm.">
      <div className="grid gap-5">
        <Field label="File" hint={`UTF-8 CSV, up to ${OBSERVATION_LIMITS.rows} rows. A round doesn’t have to be complete.`} error={problem}>
          <input
            type="file"
            accept=".csv,text/csv"
            className="text-sm"
            onChange={(event) => {
              const picked = event.target.files?.[0];
              setFile(null);
              setProblem(null);
              if (!picked) return;
              if (picked.size > OBSERVATION_LIMITS.bytes) {
                setProblem(`That file is larger than ${OBSERVATION_LIMITS.bytes / 1024} KB.`);
                return;
              }
              picked.text().then((csv) => setFile({ name: picked.name, csv }), () => setProblem("That file couldn’t be opened."));
            }}
          />
        </Field>
        {file ? <ImportReview key={file.name + file.csv.length} data={data} file={file} onDone={onDone} /> : null}
      </div>
    </SidePanel>
  );
}

// ── The section ──────────────────────────────────────────────────────────────────────────────────

const asked = (filter: Filter) => ({ ...(filter.round ? { round: filter.round } : {}), ...(filter.assistant ? { assistant: filter.assistant } : {}), ...(filter.question ? { question: filter.question } : {}) });

export function AiRecommendations() {
  const [filter, setFilter] = useState<Filter>({ round: "", assistant: "", question: "" });
  const [open, setOpen] = useState<{ kind: "add"; start: Start } | { kind: "import" } | { kind: "test"; id: Id<"aiTests"> } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const data = useQuery(api.aiRecommendations.overview, asked(filter));
  // The filters keep the last numbers on screen while the next ones load.
  const [shown, setShown] = useState<Overview | undefined>(undefined);
  if (data !== undefined && data !== shown) setShown(data);
  const convex = useConvex();
  const { run, busy, error } = useRun();
  const view = data ?? shown;
  const download = () =>
    run(async () => {
      const { csv } = await convex.query(api.aiRecommendations.exportCsv, asked(filter));
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `selestial-ai-observations-${benchmarkToday(Date.now())}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    });
  const start = (kind: "add" | "import") => {
    setDone(null);
    setOpen(kind === "add" ? { kind, start: { round: filter.round || undefined, assistant: filter.assistant || undefined, question: filter.question || undefined } } : { kind });
  };
  return (
    <PageSection
      title="AI recommendations"
      lead="What each assistant answered when one of us asked it the same six buyer questions, with web search on. Recorded by hand: nothing here is collected automatically, and it isn’t linked to visits or customers."
      action={
        view ? (
          <div className="flex flex-wrap items-center gap-2">
            {view.recorded ? (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void download()}>
                <Download className="size-4" aria-hidden /> Export CSV
              </Button>
            ) : null}
            {view.can.edit ? (
              <>
                <Button size="sm" variant="outline" onClick={() => start("import")}>
                  <Upload className="size-4" aria-hidden /> Import CSV
                </Button>
                <Button size="sm" variant="outline" onClick={() => start("add")}>
                  <Plus className="size-4" aria-hidden /> Record a test
                </Button>
              </>
            ) : null}
          </div>
        ) : null
      }
    >
      <div className="grid gap-5">
        <FormError message={error} />
        <p role="status" className={done ? "rounded-xl border border-success/35 bg-success/8 px-4 py-2 text-sm text-strong" : "sr-only"}>{done}</p>
        {!view ? (
          <ListSkeleton rows={2} />
        ) : view.recorded === 0 ? (
          <EmptyState title="Nothing recorded yet" body="No assistant has been tested, which isn’t the same as Selestial being absent. Ask the six questions and record what came back, or import the tracker’s CSV." />
        ) : (
          <>
            <div role="group" aria-label="Filter the tests" className="grid gap-2 sm:flex sm:flex-wrap">
              <select aria-label="Round" className={selectClass} value={filter.round} onChange={(event) => setFilter({ ...filter, round: event.target.value as Filter["round"] })}>
                <option value="">Every round</option>
                {view.startedRounds.map((round) => <option key={round}>{round}</option>)}
              </select>
              <select aria-label="Assistant" className={selectClass} value={filter.assistant} onChange={(event) => setFilter({ ...filter, assistant: event.target.value as Filter["assistant"] })}>
                <option value="">Every assistant</option>
                {ASSISTANTS.map((assistant) => <option key={assistant}>{assistant}</option>)}
              </select>
              <select aria-label="Buyer question" className={selectClass} value={filter.question} onChange={(event) => setFilter({ ...filter, question: event.target.value })}>
                <option value="">Every question</option>
                {view.questions.map((question) => <option key={question.id} value={question.id}>{question.short}</option>)}
              </select>
            </div>
            <Totals data={view} />
            <ByAssistant data={view} />
            <Tests filter={filter} data={view} onOpen={(id) => setOpen({ kind: "test", id })} />
            <Others data={view} />
            <Trends data={view} />
            <Missing data={view} onAdd={view.can.edit ? (from) => setOpen(from.id ? { kind: "test", id: from.id } : { kind: "add", start: from }) : null} />
          </>
        )}
      </div>
      <Sheet open={open !== null} onOpenChange={(next) => (next ? undefined : setOpen(null))}>
        {open && view ? (
          open.kind === "add" ? (
            <SidePanel title="Record a test" lead="One question, asked once in a fresh chat with web search on. Record the first complete answer.">
              <TestForm data={view} start={open.start} existing={null} onDone={() => setOpen(null)} />
            </SidePanel>
          ) : open.kind === "import" ? (
            <ImportSheet
              data={view}
              onDone={(summary) => {
                setDone(summary);
                setOpen(null);
              }}
            />
          ) : (
            <TestSheet key={open.id} id={open.id} data={view} onClose={() => setOpen(null)} />
          )
        ) : null}
      </Sheet>
    </PageSection>
  );
}
