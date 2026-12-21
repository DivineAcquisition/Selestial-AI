"use client";

/**
 * What every Selestial workflow screen shows the same way (docs/workflows): the Test run's cases with each step they
 * took, and the published revisions with "Restore as draft". Each workflow's own screen keeps its editor, map and
 * review; these read only what the backend returned.
 */
import Link from "next/link";
import { useState } from "react";

import { MessagePreview, StatusPill, type StatusTone } from "@/components/app/agentic";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

export type PauseState = { revision: number; at: number; by: string | null } | null;

/**
 * Controls for a published workflow that is running (docs/workflows/08-running-work.md): pause, resume and delete.
 * Paused or deleted, new work follows the agent's Playbook; work already started keeps its revision. Delete asks
 * once more before it goes, and says the revisions stay in the history.
 */
export function RunningControls({ agent, liveRevision, paused, inFlight, enabled, canPause, canResume, canDelete, busy, error, timezone, onPause, onResume, onDelete }: { agent: string; liveRevision: number; paused: PauseState; inFlight?: { words: string } | null; enabled: boolean; canPause: boolean; canResume: boolean; canDelete: boolean; busy: boolean; error: string | null; timezone: string; onPause: () => void; onResume: () => void; onDelete: () => void }) {
  const [confirming, setConfirming] = useState(false);
  if (liveRevision === 0) return null;
  return (
    <section aria-label="Running" className="grid gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm">
      <p role="status" className="text-strong">
        {paused
          ? `Paused${paused.by ? ` by ${paused.by}` : ""} · ${dayName(paused.at, timezone)}. ${agent} follows your Playbook for new work; work already started finishes on the revision it started with.`
          : `Revision ${liveRevision} ${enabled ? "is running" : "is published"}. Pausing hands new work back to ${agent}’s Playbook until you resume it.`}
      </p>
      {inFlight ? (
        <p className="text-xs text-muted-foreground">
          {inFlight.words}{" "}
          <Link href="/app/workflows" className="font-medium text-strong underline underline-offset-2">
            See each one in Workflows
          </Link>
        </p>
      ) : null}
      {error ? <p role="alert" className="text-xs text-destructive-foreground">{error}</p> : null}
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Delete this workflow? {agent} goes back to its Playbook. Every revision stays below, so you can restore one later.</span>
          <Button size="xs" variant="destructive" loading={busy} onClick={() => { setConfirming(false); onDelete(); }}>
            Delete workflow
          </Button>
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
            Keep it
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {paused ? (
            canResume ? (
              <Button size="xs" variant="outline" loading={busy} disabled={!enabled} onClick={onResume}>
                Resume revision {paused.revision}
              </Button>
            ) : (
              <span className="text-xs text-muted-foreground">The Owner decides who can resume it.</span>
            )
          ) : canPause ? (
            <Button size="xs" variant="outline" loading={busy} onClick={onPause}>
              Pause
            </Button>
          ) : null}
          {canDelete ? (
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => setConfirming(true)}>
              Delete…
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}
