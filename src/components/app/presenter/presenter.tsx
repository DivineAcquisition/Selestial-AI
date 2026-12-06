"use client";

/**
 * The presenter demo's own controls (docs/presenter/03-presenter-guide.md): the small "Demo workspace" strip
 * that is always shown, and the presenter console beside the real product. Shown only when the backend says it
 * is the presenter demo and the signed-in person is a presenter (api.presenter.status); the build flag alone
 * shows nothing. Every button here calls a presenter function the backend checks again.
 */
import { useAction, useQuery } from "convex/react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { messageOf } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { presenterDemoBuild } from "@/lib/app/presenter-demo";
import { cn } from "@/lib/utils";
import { api } from "../../../../convex/_generated/api";
import type { ScenarioId } from "../../../../convex/lib/presenter/schema";

export const COMPANY_KEY = "selestial.company";
const RECORDING_KEY = "selestial.presenter.recording";
const OPEN_KEY = "selestial.presenter.console";

/** The backend's answer about the demo, or undefined while it loads. Off a demo build it never asks. */
export function usePresenterStatus() {
  return useQuery(api.presenter.status, presenterDemoBuild() ? {} : "skip");
}

export function usePresenting(): boolean {
  const status = usePresenterStatus();
  return status?.state === "demo" && status.presenter === true;
}

// ── Recording mode, kept per browser ──────────────────────────────────────────────────────────────

const listeners = new Set<() => void>();
function readFlag(key: string, fallback: boolean): boolean {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value === "1";
  } catch {
    return fallback;
  }
}
function writeFlag(key: string, value: boolean) {
  try {
    window.localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // Not kept across visits, but it still changes now.
  }
  for (const listener of listeners) listener();
}
function useFlag(key: string, fallback: boolean): [boolean, (value: boolean) => void] {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      window.addEventListener("storage", listener);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", listener);
      };
    },
    () => readFlag(key, fallback),
    () => fallback,
  );
  return [value, useCallback((next: boolean) => writeFlag(key, next), [key])];
}

/**
 * Recording mode hides the presenter console and notifications for a clean recording. The demo strip stays, and
 * it is the way back: a button anyone can reach by pointer, touch or keyboard (Shift+Alt+P works too).
 */
export function useRecording() {
  return useFlag(RECORDING_KEY, false);
}

// ── The strip ─────────────────────────────────────────────────────────────────────────────────────

export function DemoIndicator() {
  const [recording, setRecording] = useRecording();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.shiftKey && event.altKey && event.code === "KeyP") setRecording(!readFlag(RECORDING_KEY, false));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setRecording]);
  return (
    <div role="status" className="flex items-center justify-center gap-2 border-b border-amber-300/60 bg-amber-50 px-app-gutter py-1 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-100">
      <span className="inline-flex items-center gap-1.5 font-semibold">
        <span aria-hidden className="size-1.5 rounded-full bg-amber-500" />
        Demo workspace
      </span>
      <span className="hidden text-amber-900/80 sm:inline dark:text-amber-100/80">Fictional company. Messages, payments and outside services are simulated.</span>
      {recording ? (
        <button type="button" onClick={() => setRecording(false)} className="ml-1 rounded-md px-1.5 py-0.5 font-medium underline underline-offset-2 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-amber-600 dark:hover:bg-amber-900/50">
          Show presenter controls
        </button>
      ) : null}
    </div>
  );
}

// ── The console ───────────────────────────────────────────────────────────────────────────────────

type Tab = "scenarios" | "outbox" | "readiness" | "run";

const WHO: Record<string, { label: string; className: string }> = {
  external: { label: "Outside event", className: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100" },
  agent: { label: "Agent", className: "bg-violet-100 text-violet-900 dark:bg-violet-900/40 dark:text-violet-100" },
  presenter: { label: "You", className: "bg-amber-100 text-amber-950 dark:bg-amber-900/40 dark:text-amber-100" },
};

export function PresenterConsole() {
  const [open, setOpen] = useFlag(OPEN_KEY, true);
  const [recording, setRecording] = useRecording();
  const [tab, setTab] = useState<Tab>("scenarios");
  if (recording) return null;
  if (!open) {
    return (
      <div className="fixed bottom-4 left-4 z-50 lg:left-[calc(var(--app-sidebar-width)+1rem)]">
        <Button size="sm" variant="outline" onClick={() => setOpen(true)} className="shadow-lg">
          Presenter console
        </Button>
      </div>
    );
  }
  return (
    <section aria-label="Presenter console" className="fixed bottom-4 left-4 z-50 flex max-h-[min(42rem,calc(100dvh-6rem))] w-[min(26rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-border bg-card text-sm shadow-2xl lg:left-[calc(var(--app-sidebar-width)+1rem)]">
      <header className="border-b border-border px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="whitespace-nowrap font-semibold text-strong">Presenter console</span>
          <div className="ml-auto flex items-center gap-1">
            <Button size="xs" variant="ghost" onClick={() => setRecording(true)} title="Hide this console and notifications for a recording. The Demo workspace strip brings it back.">
              Recording mode
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setOpen(false)} aria-label="Collapse the presenter console">
              Collapse
            </Button>
          </div>
        </div>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          Only you see this ·{" "}
          <span title="Agent wording comes from prepared, scenario-specific responses on this backend, not a live AI model, so every run reads the same and works when a model provider is down.">
            AI: prepared responses, not a live model
          </span>
        </p>
      </header>
      <nav className="flex gap-1 border-b border-border px-2 py-1.5" aria-label="Presenter console sections">
        {(["scenarios", "outbox", "readiness", "run"] as const).map((key) => (
          <button key={key} type="button" onClick={() => setTab(key)} aria-pressed={tab === key} className={cn("rounded-md px-2 py-1 text-xs font-medium capitalize text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500", tab === key && "bg-muted text-strong")}>
            {key === "run" ? "Reset" : key}
          </button>
        ))}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {tab === "scenarios" ? <Scenarios /> : tab === "outbox" ? <Outbox /> : tab === "readiness" ? <Readiness /> : <RunPanel />}
      </div>
    </section>
  );
}

function useActionRun() {
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null);
  const run = useCallback(async (key: string, work: () => Promise<string>) => {
    setBusy(key);
    setSaid(null);
    try {
      setSaid({ ok: true, words: await work() });
    } catch (error) {
      setSaid({ ok: false, words: messageOf(error) });
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, said, run };
}

function Scenarios() {
  const session = useQuery(api.presenter.session, {});
  const start = useAction(api.presenter.startScenario);
  const advance = useAction(api.presenter.advance);
  const { busy, said, run } = useActionRun();
  const [chosen, setChosen] = useState<ScenarioId | null>(null);
  if (session === undefined) return <p className="text-muted-foreground">Loading…</p>;
  if (!session.run || session.run.status !== "ready") return <p className="text-muted-foreground">Build the demo first: open Reset and press Reset demo.</p>;
  const current = session.scenarios.find((row) => row.id === chosen) ?? null;
  if (!current) {
    return (
      <ul className="space-y-2">
        {session.scenarios.map((row) => (
          <li key={row.id}>
            <button type="button" onClick={() => setChosen(row.id)} className="w-full rounded-lg border border-border p-2.5 text-left hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
              <span className="flex items-center gap-2 font-medium text-strong">
                {row.title}
                {row.state ? <span className="ml-auto shrink-0 whitespace-nowrap text-[11px] font-normal text-muted-foreground">{row.state.status === "done" ? "Complete" : `Step ${row.state.step + 1} of ${row.steps.length}`}</span> : null}
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{row.summary}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  }
  const state = current.state;
  return (
    <div className="space-y-3">
      <button type="button" onClick={() => setChosen(null)} className="text-xs text-muted-foreground hover:text-strong">
        ← All scenarios
      </button>
      <div>
        <h3 className="font-semibold text-strong">{current.title}</h3>
        <p className="text-xs text-muted-foreground">{current.summary}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={state ? "outline" : "primary"} loading={busy === "start"} onClick={() => run("start", async () => (await start({ scenario: current.id })).words)}>
          {state ? "Restart scenario" : "Start scenario"}
        </Button>
        {state && state.status !== "done" ? (
          <Button size="sm" variant="primary" loading={busy === "advance"} onClick={() => run("advance", async () => (await advance({ scenario: current.id })).words)}>
            Advance
          </Button>
        ) : null}
      </div>
      {said ? <p className={cn("rounded-md px-2 py-1.5 text-xs", said.ok ? "bg-muted text-strong" : "bg-destructive/10 text-destructive")}>{said.words}</p> : null}
      <ol className="space-y-1.5">
        {current.steps.map((step, index) => {
          const position = !state ? "todo" : state.status === "done" || index < state.step ? "done" : index === state.step ? "now" : "todo";
          return (
            <li key={step.key} className={cn("rounded-lg border p-2", position === "now" ? "border-brand-500/60 bg-brand-500/5" : "border-border", position === "done" && "opacity-70")}>
              <div className="flex items-center gap-2">
                <span aria-hidden className="w-4 text-xs text-muted-foreground">{position === "done" ? "✓" : index + 1}</span>
                <span className="font-medium text-strong">{step.title}</span>
                <span className={cn("ml-auto shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium", WHO[step.who].className)}>{WHO[step.who].label}</span>
              </div>
              {position === "now" ? <p className="mt-1 pl-6 text-xs text-muted-foreground">{step.explain}</p> : null}
              {position === "now" && step.open ? (
                <Link href={step.open} className="mt-1 ml-6 inline-block text-xs font-medium text-brand-600 underline underline-offset-2">
                  Open where this happens
                </Link>
              ) : null}
            </li>
          );
        })}
      </ol>
      {state?.log.length ? (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">What happened ({state.log.length})</summary>
          <ul className="mt-1 space-y-1">
            {state.log.map((row, index) => (
              <li key={index} className="text-muted-foreground">
                <span className="text-strong">{new Date(row.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span> {row.words}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/** Links in a simulated message, made clickable. They open the demo's own pages only. */
function Body({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return (
    <p className="whitespace-pre-wrap break-words text-xs text-strong">
      {parts.map((part, index) =>
        /^https?:\/\//.test(part) ? (
          <a key={index} href={part.replace(/[.,)]+$/, "")} target="_blank" rel="noreferrer" className="text-brand-600 underline underline-offset-2">
            {part}
          </a>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </p>
  );
}

function Outbox() {
  const rows = useQuery(api.presenter.outbox, { limit: 60 });
  const cleanerPage = useMemo(() => rows?.find((row) => row.direction === "outbound" && /\/c\/(job|offer)\//.test(row.body)) ?? null, [rows]);
  if (rows === undefined) return <p className="text-muted-foreground">Loading…</p>;
  const link = cleanerPage?.body.match(/https?:\/\/[^\s]+\/c\/(job|offer)\/[^\s]+/)?.[0]?.replace(/[.,)]+$/, "");
  return (
    <div className="space-y-2">
      <p className="rounded-md bg-muted px-2 py-1.5 text-xs text-muted-foreground">Simulated outbox. Nothing here was sent to a phone or a mailbox; replies are simulated by Advance.</p>
      {link ? (
        <div className="flex items-center gap-2 rounded-md border border-border p-2 text-xs">
          <span className="text-muted-foreground">Cleaner view:</span>
          <a href={link} target="_blank" rel="noreferrer" className="font-medium text-brand-600 underline underline-offset-2">
            Open the newest cleaner page
          </a>
        </div>
      ) : null}
      {rows.length === 0 ? <p className="text-muted-foreground">No messages yet.</p> : null}
      <ul className="space-y-1.5">
        {rows.map((row) => (
          <li key={row.id} className="rounded-lg border border-border p-2">
            <div className="mb-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <span className={cn("rounded px-1 py-0.5 font-medium", row.direction === "inbound" ? "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100" : "bg-muted text-strong")}>{row.direction === "inbound" ? "Simulated reply" : "Simulated send"}</span>
              <span>{row.channel === "email" ? "Email" : "Text"}</span>
              <span>{row.direction === "inbound" ? "from" : "to"} {row.name ?? row.address}</span>
              <span className="ml-auto">{new Date(row.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
            </div>
            {row.subject ? <p className="text-xs font-medium text-strong">{row.subject}</p> : null}
            <Body text={row.body} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Readiness() {
  const result = useQuery(api.presenter.readiness, {});
  if (result === undefined) return <p className="text-muted-foreground">Checking…</p>;
  return (
    <div className="space-y-2">
      <p className={cn("rounded-md px-2 py-1.5 text-xs font-medium", result.ready ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100" : "bg-destructive/10 text-destructive")}>{result.ready ? "Ready to present." : "Not ready yet: fix the items marked below."}</p>
      <ul className="space-y-1.5">
        {result.checks.map((row) => (
          <li key={row.key} className="rounded-lg border border-border p-2">
            <div className="flex items-center gap-2">
              <span aria-hidden className={row.ok ? "text-emerald-600" : "text-destructive"}>{row.ok ? "✓" : "✕"}</span>
              <span className="font-medium text-strong">{row.label}</span>
              <span className="sr-only">{row.ok ? "passed" : "needs attention"}</span>
            </div>
            <p className="mt-0.5 pl-5 text-xs text-muted-foreground">{row.detail}</p>
            {row.fix ? <p className="mt-0.5 pl-5 text-xs text-strong">What to do: {row.fix}</p> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Builds a fresh demo and moves the browser into it. */
export function useResetDemo() {
  const reset = useAction(api.presenter.reset);
  return useCallback(async () => {
    const made = await reset({ confirm: "RESET" });
    try {
      window.localStorage.setItem(COMPANY_KEY, made.companyId);
    } catch {
      // The workspace opens on the first company anyway.
    }
    // A full page load on purpose: everything read for the retired company is dropped with it.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/app");
    return "The demo was reset. Opening the fresh workspace…";
  }, [reset]);
}

function RunPanel() {
  const session = useQuery(api.presenter.session, {});
  const resetDemo = useResetDemo();
  const { busy, said, run } = useActionRun();
  const [confirming, setConfirming] = useState(false);
  const info = session?.run ?? null;
  return (
    <div className="space-y-3">
      {info ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Company</dt>
          <dd className="text-strong">{info.companyName ?? "—"}</dd>
          <dt className="text-muted-foreground">Status</dt>
          <dd className="text-strong">{info.status}{info.problem ? `: ${info.problem}` : ""}</dd>
          <dt className="text-muted-foreground">Dataset</dt>
          <dd className="text-strong">{info.seedVersion}{session && info.seedVersion !== session.seedVersion ? " (out of date)" : ""}</dd>
          <dt className="text-muted-foreground">Built</dt>
          <dd className="text-strong">{new Date(info.readyAt ?? info.createdAt).toLocaleString()}</dd>
          {info.counts ? (
            <>
              <dt className="text-muted-foreground">Records</dt>
              <dd className="text-strong">{Object.entries(info.counts).map(([kind, n]) => `${n} ${kind.replace(/([A-Z])/g, " $1").toLowerCase()}`).join(", ")}</dd>
            </>
          ) : null}
        </dl>
      ) : (
        <p className="text-muted-foreground">No demo company yet.</p>
      )}
      <div className="rounded-lg border border-border p-2.5 text-xs text-muted-foreground">
        A reset builds a fresh Juniper Cleaning Co. and closes your current demo company for good: its links stop working, its scheduled work is cancelled, and its records are removed. Only your own demo company is touched.
      </div>
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="destructive" loading={busy === "reset"} onClick={() => run("reset", resetDemo)}>
            Yes, reset the demo
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirming(false)} disabled={busy === "reset"}>
            Cancel
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
          Reset demo
        </Button>
      )}
      {busy === "reset" ? <p className="text-xs text-muted-foreground">Building the company through the product. This takes up to a minute.</p> : null}
      {said ? <p className={cn("rounded-md px-2 py-1.5 text-xs", said.ok ? "bg-muted text-strong" : "bg-destructive/10 text-destructive")}>{said.words}</p> : null}
    </div>
  );
}

// ── Before the workspace ──────────────────────────────────────────────────────────────────────────

/** A presenter with no demo company yet: one button builds it. */
export function PresenterStart() {
  const resetDemo = useResetDemo();
  const { busy, said, run } = useActionRun();
  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted/50 p-6">
      <div className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-6 shadow-sm">
        <p className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-950">Demo workspace</p>
        <h1 className="text-xl font-semibold text-strong">Build the presenter demo</h1>
        <p className="text-sm text-muted-foreground">This builds Juniper Cleaning Co., a fictional company, through the real product on this private demo backend. Messages, payments and outside services are simulated. It takes up to a minute.</p>
        <Button variant="primary" loading={busy === "reset"} onClick={() => run("reset", resetDemo)}>
          Build the demo
        </Button>
        {said && !said.ok ? <p className="rounded-md bg-destructive/10 px-2 py-1.5 text-sm text-destructive">{said.words}</p> : null}
      </div>
    </main>
  );
}
