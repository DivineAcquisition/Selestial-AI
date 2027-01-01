"use client";

/**
 * The whole test, one made-up record at a time: what could go wrong, then every way through. The path is drawn on the
 * canvas while it plays, one step at a time or all at once. Nothing is sent, booked, assigned or charged by a test.
 */
import { useEffect, useMemo, useState } from "react";

import { AlertTriangle, CheckCircle2, ChevronDown, Pause, Play } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { sinceStart } from "@/lib/app/studio/playback";
import { cn } from "@/lib/utils";

import type { TestCase, TestResult } from "../../../../../convex/lib/workflows/custom/simulate";

const TICK_MS = 700;
const OUTCOME = { finished: "Finished", stopped: "Stopped", person: "Handed to a person" } as const;

export function TestPanel({
  result,
  stale,
  busy,
  error,
  earlier,
  canTest,
  timezone,
  chosen,
  upTo,
  onChoose,
  onRun,
  onClose,
}: {
  result: TestResult | null;
  /** The draft changed after this test. */
  stale: boolean;
  busy: boolean;
  error: string | null;
  /** The last test of exactly this draft, run before this screen was opened. */
  earlier: { passed: boolean; at: number } | null;
  canTest: boolean;
  timezone: string;
  chosen: string | null;
  upTo: number;
  onChoose: (id: string | null, upTo: number) => void;
  onRun: () => void;
  onClose: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const one = result?.cases.find((row) => row.id === chosen) ?? null;
  const last = one?.trail.length ?? 0;
  useEffect(() => {
    if (!playing || !one) return;
    const timer = setTimeout(() => (upTo >= last ? setPlaying(false) : onChoose(one.id, upTo + 1)), TICK_MS);
    return () => clearTimeout(timer);
  }, [playing, one, upTo, last, onChoose]);
  const groups = useMemo(() => [
    { title: "What could happen", rows: result?.cases.filter((row) => row.kind === "scenario") ?? [] },
    { title: "Every way through", rows: result?.cases.filter((row) => row.kind === "path") ?? [] },
  ], [result]);
  const failed = result?.cases.filter((row) => !row.passed).length ?? 0;

  return (
    <div data-testid="test-panel">
      <header className="grid gap-1 px-4 pt-4 pb-3 pe-12">
        <p className="text-xs text-muted-foreground">Test with made-up records</p>
        <h2 tabIndex={-1} data-inspector-title className="text-base font-semibold text-strong outline-none">
          {result ? (result.passed && !result.problems.length ? "Passed" : "Something to fix") : busy ? "Testing…" : "Test this version"}
        </h2>
        <p className="text-xs text-muted-foreground">Nothing is sent, booked, assigned or charged. Waits pass at once.</p>
      </header>
      <div className="grid content-start gap-4 px-4 pb-6">
        {error ? (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive-foreground">
            {error}
          </p>
        ) : null}
        {result ? (
          <div role="status" className={cn("grid gap-1 rounded-xl border px-3 py-2.5 text-sm", stale ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15" : result.passed ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15" : "border-destructive/40 bg-destructive/5")}>
            <p className="flex items-center gap-1.5 font-medium text-strong">
              {result.passed && !stale ? <CheckCircle2 aria-hidden className="size-4 text-brand-300" /> : <AlertTriangle aria-hidden className="size-4" />}
              {stale ? "You changed it since this test" : result.passed ? `${result.cases.length} of ${result.cases.length} came out right` : result.cases.length ? `${failed} of ${result.cases.length} went wrong` : "It can't be tested yet"}
            </p>
            {result.problems.length ? (
              <ul className="grid list-disc gap-0.5 ps-5 text-xs text-strong">
                {result.problems.map((words) => (
                  <li key={words}>{words}</li>
                ))}
              </ul>
            ) : null}
            {result.cases.length ? (
              <p className="text-xs text-muted-foreground">
                At most {result.mostMessages} {result.mostMessages === 1 ? "message" : "messages"} to one record
                {result.aiWrites ? `, ${result.aiWrites} written by AI. The words shown are examples.` : "."}
              </p>
            ) : null}
          </div>
        ) : earlier ? (
          <p className="rounded-xl border border-border bg-muted/60 px-3 py-2.5 text-xs text-strong">This version was tested {new Date(earlier.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: timezone })} and {earlier.passed ? "passed" : "found something to fix"}. Run it again to watch each record.</p>
        ) : null}
        <div className="flex gap-2">
          <Button size="sm" variant={result && !stale ? "outline" : "primary"} loading={busy} disabled={!canTest} onClick={onRun}>
            <Play aria-hidden /> {result ? "Run it again" : "Run the test"}
          </Button>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
        {!canTest ? <p className="text-xs text-muted-foreground">Your Owner decides who can test workflows.</p> : null}
        {groups.map(({ title, rows }) =>
          rows.length ? (
            <section key={title} className="grid gap-1.5" aria-label={title}>
              <h3 className="text-xs font-medium text-muted-foreground">
                {title} ({rows.length})
              </h3>
              <ul className="grid gap-1.5">
                {rows.map((row) => (
                  <li key={row.id} className={cn("rounded-xl border bg-card", row.passed ? "border-border" : "border-destructive/50")}>
                    <button
                      type="button"
                      aria-expanded={chosen === row.id}
                      onClick={() => {
                        setPlaying(false);
                        onChoose(chosen === row.id ? null : row.id, row.trail.length);
                      }}
                      className="flex w-full cursor-pointer items-start gap-2 rounded-xl px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-brand-500"
                    >
                      {row.passed ? <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" /> : <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive-foreground" />}
                      <span className="grid min-w-0 flex-1 gap-px">
                        <span className="text-[13px] leading-5 font-medium break-words text-strong">{row.title}</span>
                        <span className="text-xs text-muted-foreground">
                          {OUTCOME[row.outcome]} · {row.messages.length} {row.messages.length === 1 ? "message" : "messages"}
                          {row.approvals ? ` · asked you ${row.approvals === 1 ? "once" : `${row.approvals} times`}` : ""}
                        </span>
                      </span>
                      <ChevronDown aria-hidden className={cn("mt-1 size-3.5 shrink-0 text-muted-foreground transition-transform", chosen === row.id && "rotate-180")} />
                    </button>
                    {chosen === row.id && one ? <Playback one={one} upTo={upTo} playing={playing} setPlaying={setPlaying} onChoose={onChoose} /> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null,
        )}
        {result?.notes.length ? (
          <section className="grid gap-1 text-xs text-muted-foreground" aria-label="Good to know">
            <h3 className="font-medium text-strong">Good to know</h3>
            {result.notes.map((note) => (
              <p key={note}>{note}</p>
            ))}
          </section>
        ) : null}
      </div>
    </div>
  );
}

function Playback({ one, upTo, playing, setPlaying, onChoose }: { one: TestCase; upTo: number; playing: boolean; setPlaying: (on: boolean) => void; onChoose: (id: string, upTo: number) => void }) {
  const last = one.trail.length;
  const start = one.trail[0]?.at ?? 0;
  const seen = one.trail.slice(0, upTo);
  const until = upTo >= last ? Number.MAX_SAFE_INTEGER : (one.trail[upTo]?.at ?? 0);
  return (
    <div className="grid gap-2.5 border-t border-border px-3 py-2.5">
      {one.broken.length ? (
        <ul className="grid gap-0.5 text-xs font-medium text-destructive-foreground">
          {one.broken.map((words) => (
            <li key={words}>{words}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            if (playing) return setPlaying(false);
            if (upTo >= last) onChoose(one.id, 1);
            setPlaying(true);
          }}
        >
          {playing ? <Pause aria-hidden /> : <Play aria-hidden />} {playing ? "Stop here" : "Watch it"}
        </Button>
        <Button size="xs" variant="ghost" disabled={upTo <= 1} onClick={() => (setPlaying(false), onChoose(one.id, upTo - 1))}>
          Back
        </Button>
        <Button size="xs" variant="ghost" disabled={upTo >= last} onClick={() => (setPlaying(false), onChoose(one.id, upTo + 1))}>
          Next step
        </Button>
        <span className="ms-auto text-xs text-muted-foreground tabular-nums">
          {Math.min(upTo, last)} of {last}
        </span>
      </div>
      <ol className="grid gap-2">
        {seen.map((row, index) => (
          <li key={index} className={cn("border-s-2 ps-2.5 text-xs", index === seen.length - 1 ? "border-brand-500" : "border-border")}>
            <p className="text-muted-foreground tabular-nums">{sinceStart(row.at, start)}</p>
            <p className="break-words text-strong">
              {row.title && !row.words.includes(row.title) ? <span className="font-medium">{row.title}: </span> : null}
              {row.words}
            </p>
          </li>
        ))}
      </ol>
      {one.messages
        .filter((message) => message.at <= until)
        .map((message, index) => (
          <figure key={index} className="grid gap-1 rounded-lg bg-muted/60 p-2.5 text-xs">
            <figcaption className="text-muted-foreground">
              {message.channel === "email" ? "Email" : "Text"} to {message.to} · {sinceStart(message.at, start)}
              {message.approved ? " · after your approval" : ""}
              {message.aiExample ? " · example wording" : ""}
            </figcaption>
            {message.subject ? <p className="font-medium break-words text-strong">{message.subject}</p> : null}
            <p className="break-words whitespace-pre-line text-strong">{message.body}</p>
          </figure>
        ))}
      {upTo >= last ? <p className="text-xs font-medium text-strong">{one.words}</p> : null}
    </div>
  );
}
