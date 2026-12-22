"use client";

/**
 * What every Selestial workflow screen shows the same way (docs/workflows): the Test run's cases with each step they
 * took, and the published revisions with "Restore as draft". Each workflow's own screen keeps its editor, map and
 * review; these read only what the backend returned.
 */
import Link from "next/link";

import { MessagePreview, StatusPill, type StatusTone } from "@/components/app/agentic";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields";
import { clock, dayName, money } from "@/lib/app/format";
import { cn } from "@/lib/utils";

/** `fixture`: a message AI would write, shown with a labeled example because a Test run calls no AI. */
export type TraceRow = { at: number; title: string; detail?: string; message?: { to: string; channel?: "sms" | "email"; subject?: string; body: string; segments: number; fixture?: { part: "line" | "body"; text: string } }; tone?: "neutral" | "good" | "warn" | "bad" };

/** A case from a Test run just made: every step it took. `emails` only for a workflow that emails. */
export type LiveCase = { scenario: string; title: string; trace: readonly TraceRow[]; outcome: { kind: string; words: string }; broken: readonly string[]; passed: boolean; texts: number; emails?: number; segments: number; costCents: number; aiWrites?: number };

/** A case as kept with an earlier run: how it ended, without the steps. */
export type SavedCase = { scenario: string; title: string; outcome: string; words: string; broken: readonly string[]; passed: boolean; texts: number; emails?: number; segments: number; costCents: number; aiWrites?: number };

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** What a case, or a whole run, would send: texts, and emails for a workflow that emails. */
function sendsWords(rows: readonly { texts: number; emails?: number }[]): string {
  const texts = rows.reduce((sum, row) => sum + row.texts, 0);
  if (!rows.some((row) => row.emails !== undefined)) return plural(texts, "text", "texts");
  const emails = rows.reduce((sum, row) => sum + (row.emails ?? 0), 0);
  return texts ? `${plural(emails, "email", "emails")} and ${plural(texts, "text", "texts")}` : plural(emails, "email", "emails");
}

export type Outcomes = Record<string, { label: string; tone: StatusTone }>;

const TRACE_TONE: Record<string, string> = { good: "bg-success", warn: "bg-warning", bad: "bg-destructive", neutral: "bg-muted-foreground/50" };

function isLive(row: LiveCase | SavedCase): row is LiveCase {
  return "trace" in row;
}

export function RunResults({ cases, passed, timezone, outcomes }: { cases: readonly (LiveCase | SavedCase)[]; passed: boolean; timezone: string; outcomes: Outcomes }) {
  const failed = cases.filter((row) => !row.passed).length;
  return (
    <div className="grid gap-2">
      <p className="flex flex-wrap items-center gap-2 text-sm text-strong">
        <StatusPill tone={passed ? "done" : "failed"} label={passed ? "Every case passed" : `${failed} of ${cases.length} didn’t pass`} />
        <span className="text-xs text-muted-foreground">
          {cases.length} {cases.length === 1 ? "case" : "cases"} · {sendsWords(cases)} in all, none sent
        </span>
      </p>
      <ul className="grid gap-2">
        {cases.map((row) => (
          <Case key={row.scenario} row={row} timezone={timezone} outcomes={outcomes} />
        ))}
      </ul>
    </div>
  );
}

function Case({ row, timezone, outcomes }: { row: LiveCase | SavedCase; timezone: string; outcomes: Outcomes }) {
  const kind = isLive(row) ? row.outcome.kind : row.outcome;
  const words = isLive(row) ? row.outcome.words : row.words;
  const outcome = outcomes[kind] ?? { label: kind, tone: "neutral" as const };
  const trace = isLive(row) ? row.trace : null;
  return (
    <li className={cn("rounded-xl border bg-background text-sm", row.passed ? "border-border" : "border-destructive/50")}>
      <details className="group">
        <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
          <span className="min-w-0 flex-1 font-medium text-strong">{row.title}</span>
          <StatusPill tone={outcome.tone} label={outcome.label} />
          <StatusPill tone={row.passed ? "done" : "failed"} label={row.passed ? "Passed" : "Didn’t pass"} />
        </summary>
        <div className="grid gap-2 border-t border-border px-3 py-2.5">
          <p className="text-strong">{words}</p>
          {row.broken.length ? (
            <ul className="grid gap-0.5 text-xs text-destructive">
              {row.broken.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          {trace ? (
            <ol className="grid gap-2">
              {trace.map((entry, index) => {
                const newDay = index === 0 || dayName(entry.at, timezone) !== dayName(trace[index - 1].at, timezone);
                return (
                  <li key={index} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {newDay ? <span className="block">{dayName(entry.at, timezone)}</span> : null}
                      {clock(entry.at, timezone)}
                    </span>
                    <span className="grid min-w-0 gap-1">
                      <span className="flex items-center gap-2 text-strong">
                        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", TRACE_TONE[entry.tone ?? "neutral"])} />
                        {entry.title}
                      </span>
                      {entry.detail ? <span className="text-xs text-muted-foreground">{entry.detail}</span> : null}
                      {entry.message?.fixture ? (
                        <span className="text-xs text-muted-foreground">
                          {entry.message.fixture.part === "line" ? `“${entry.message.fixture.text}” is an example of the line AI writes` : "The words of this email are an example of what AI writes"}, a labeled fixture: the Test run calls no AI and costs nothing.
                        </span>
                      ) : null}
                      {entry.message ? (
                        entry.message.channel === "email" ? (
                          <MessagePreview channel="email" body={`${entry.message.subject ? `Subject: ${entry.message.subject}\n\n` : ""}${entry.message.body}`} note={`To ${entry.message.to}`} />
                        ) : (
                          <MessagePreview channel="sms" body={entry.message.body} note={`To ${entry.message.to} · ${plural(entry.message.segments, "segment", "segments")}`} />
                        )
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ol>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {row.emails === undefined ? `${plural(row.texts, "text", "texts")} (${plural(row.segments, "segment", "segments")})` : sendsWords([row])} would go out, about {money(row.costCents)} at today’s rates
            {row.aiWrites ? `, with AI writing ${plural(row.aiWrites, "time", "times")} (charged in credits, only when AI’s words are used)` : ""}.
          </p>
        </div>
      </details>
    </li>
  );
}

export type RevisionRow = { revision: number; publishedAt: number; by: string | null; changes: readonly { label: string; before: string; after: string }[]; note: string | null; restoredFrom: number | null };

/** Every published revision, newest first, each with what it changed and a way back to it. */
export function RevisionList({ revisions, liveRevision, enabled, canRestore, disabled, timezone, empty, onRestore }: { revisions: readonly RevisionRow[]; liveRevision: number; enabled: boolean; canRestore: boolean; disabled: boolean; timezone: string; empty: string; onRestore: (revision: number) => void }) {
  if (revisions.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="grid gap-2">
      {revisions.map((row) => (
        <li key={row.revision} className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-strong">Revision {row.revision}</span>
              {row.revision === liveRevision ? (
                <Badge variant={enabled ? "success" : "outline"} size="sm">
                  {enabled ? "Live" : "Published, not running"}
                </Badge>
              ) : null}
              <span className="text-xs text-muted-foreground">
                {dayName(row.publishedAt, timezone)}
                {row.by ? ` · ${row.by}` : ""}
                {row.restoredFrom ? ` · restored from revision ${row.restoredFrom}` : ""}
              </span>
            </p>
            {canRestore && row.revision !== liveRevision ? (
              <Button size="xs" variant="outline" disabled={disabled} onClick={() => onRestore(row.revision)}>
                Restore as draft
              </Button>
            ) : null}
          </div>
          <ul className="mt-1 grid gap-0.5 text-xs text-muted-foreground">
            {row.changes.map((line) => (
              <li key={line.label}>
                {line.label}: {line.before} → <span className="text-strong">{line.after}</span>
              </li>
            ))}
          </ul>
          {row.note ? <p className="mt-1 text-xs text-strong">“{row.note}”</p> : null}
        </li>
      ))}
    </ul>
  );
}

/** Not live: paused, on hold (work already started waits too), or stopped (work already started was ended). */
export type PauseState = { revision: number; at: number; by: string | null; held?: boolean; stopped?: { ended: number } | null } | null;

/** The state in a workflow's header badge: "Paused · revision 3". */
export function offLabel(paused: NonNullable<PauseState>): string {
  return `${paused.stopped ? "Stopped" : paused.held ? "On hold" : "Paused"} · revision ${paused.revision}`;
}

function stateWords(agent: string, paused: NonNullable<PauseState>, timezone: string): string {
  const who = `${paused.by ? ` by ${paused.by}` : ""} · ${dayName(paused.at, timezone)}. ${agent} follows your Playbook for new work`;
  if (paused.stopped) return `Stopped${who}. ${paused.held ? "The work it had started is being ended now." : paused.stopped.ended > 0 ? `The work it had started was ended (${paused.stopped.ended}).` : "Nothing was under way."}`;
  if (paused.held) return `On hold${who}. Work already started waits, and nothing it prepared goes, until it is resumed.`;
  return `Paused${who}; work already started finishes on the revision it started with.`;
}

/**
 * Controls for a published workflow that is running (docs/workflows/08-running-work.md). Paused, on hold, stopped or
 * deleted, new work follows the agent's Playbook; the controls differ in what happens to work already started: it
 * finishes, waits, or ends. Hold, Stop and Delete say that, with how much there is, before anything changes.
 */
export function RunningControls({ agent, liveRevision, paused, inFlight, enabled, canPause, canResume, canDelete, busy, error, timezone, onPause, onHold, onStop, onResume, onDelete }: { agent: string; liveRevision: number; paused: PauseState; inFlight?: { count?: number; what?: string; words: string } | null; enabled: boolean; canPause: boolean; canResume: boolean; canDelete: boolean; busy: boolean; error: string | null; timezone: string; onPause: () => void; onHold: () => void; onStop: () => void; onResume: () => void; onDelete: () => void }) {
  const { ask, element } = useConfirm();
  if (liveRevision === 0) return null;
  const some = inFlight?.count ? inFlight.what : null;
  const ending = paused?.stopped && paused.held;
  const playbook = `${agent} follows your Playbook for new work.`;
  const hold = () => void ask({ title: "Hold everything?", body: `${some ? `${some} would wait where they are. ` : "Nothing is under way now. "}Nothing this workflow prepared goes out until someone resumes it. ${playbook}`, confirmLabel: "Hold everything", cancelLabel: "Keep it running", action: async () => onHold() });
  const stop = () => void ask({ title: "Stop and end active work?", body: `${some ? `${some} would end now and won't start again. What still needs doing comes to you. ` : "Nothing is under way now. "}${playbook} What was already sent can't be taken back.`, confirmLabel: some ? "Stop and end active work" : "Stop it", cancelLabel: "Keep it", tone: "danger", action: async () => onStop() });
  const remove = () => void ask({ title: "Delete this workflow?", body: `${playbook} Work already started finishes on its revision. Every revision stays in the history, so you can restore one later.`, confirmLabel: "Delete workflow", cancelLabel: "Keep it", tone: "danger", action: async () => onDelete() });
  return (
    <section aria-label="Running" className="grid gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm">
      <p role="status" className="text-strong">
        {paused ? stateWords(agent, paused, timezone) : `Revision ${liveRevision} ${enabled ? "is running" : "is published"}.`}
      </p>
      {inFlight ? (
        <p className="text-xs text-muted-foreground">
          {inFlight.words}{" "}
          <Link href="/app/workflows?view=runs" className="font-medium text-strong underline underline-offset-2">
            See each one in Workflows
          </Link>
        </p>
      ) : null}
      {error ? <p role="alert" className="text-xs text-destructive-foreground">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        {paused ? (
          canResume ? (
            <Button size="xs" variant="outline" loading={busy} disabled={!enabled || Boolean(ending)} onClick={onResume}>
              Resume revision {paused.revision}
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">The Owner decides who can resume it.</span>
          )
        ) : canPause ? (
          <Button size="xs" variant="outline" loading={busy} onClick={onPause}>
            Use Playbook for new work
          </Button>
        ) : null}
        {canPause && !paused?.held && !paused?.stopped ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={hold}>
            Hold everything
          </Button>
        ) : null}
        {canPause && !paused?.stopped ? (
          <Button size="xs" variant="ghost" disabled={busy} onClick={stop}>
            Stop and end active work
          </Button>
        ) : null}
        {canDelete && !paused?.held ? (
          <Button size="xs" variant="ghost" disabled={busy} onClick={remove}>
            Delete…
          </Button>
        ) : null}
      </div>
      {element}
    </section>
  );
}
