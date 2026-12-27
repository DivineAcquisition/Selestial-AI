"use client";

/**
 * Content Studio for the presenter demo (docs/presenter/05-content-studio.md): the small "Demo workspace" strip that
 * is always shown, and a floating, collapsible studio beside the real product with Scenes, Companies, Activity,
 * Recording, Outbox, Readiness, Reset, and for Founders Access and Health. Shown only when the backend says it is the
 * presenter demo and the signed-in person may use it (api.presenter.status); the build flag alone shows nothing.
 * Every tab is offered by the person's role, and every button calls a function the backend checks again.
 */
import { useAction, useQuery } from "convex/react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { messageOf } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { presenterDemoBuild } from "@/lib/app/presenter-demo";
import { cn } from "@/lib/utils";
import { api } from "../../../../convex/_generated/api";
import type { ScenarioId } from "../../../../convex/lib/presenter/schema";
import { applyPreset, PRESETS, RecordingEffects, useRecording, useRecordingSettings } from "./recording";
import { AccessPanel } from "./studio-access";
import { HealthPanel } from "./studio-health";
import { RecordingPanel } from "./studio-recording";

export { useRecording };

export const COMPANY_KEY = "selestial.company";
const OPEN_KEY = "selestial.presenter.console";
const SIDE_KEY = "selestial.presenter.side";

/** The backend's answer about the demo, or undefined while it loads. Off a demo build it never asks. */
export function usePresenterStatus() {
  return useQuery(api.presenter.status, presenterDemoBuild() ? {} : "skip");
}

export function usePresenting(): boolean {
  const status = usePresenterStatus();
  return status?.state === "demo" && status.presenter === true;
}

function useCapabilities(): Set<string> {
  const status = usePresenterStatus();
  return useMemo(() => new Set(status && "capabilities" in status && status.capabilities ? status.capabilities : []), [status]);
}

// ── Small settings kept per browser ──────────────────────────────────────────────────────────────

const listeners = new Set<() => void>();
function readValue(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}
function useStored(key: string, fallback: string): [string, (value: string) => void] {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      window.addEventListener("storage", listener);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", listener);
      };
    },
    () => readValue(key, fallback),
    () => fallback,
  );
  const set = useCallback(
    (next: string) => {
      try {
        window.localStorage.setItem(key, next);
      } catch {
        // Not kept across visits.
      }
      for (const listener of listeners) listener();
    },
    [key],
  );
  return [value, set];
}

// ── The strip ─────────────────────────────────────────────────────────────────────────────────────

export function DemoIndicator() {
  const [recording, setRecording] = useRecording();
  return (
    <div role="status" className="flex items-center justify-center gap-2 border-b border-amber-300/60 bg-amber-50 px-app-gutter py-1 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-100">
      <span className="inline-flex items-center gap-1.5 font-semibold">
        <span aria-hidden className="size-1.5 rounded-full bg-amber-500" />
        Demo workspace
      </span>
      <span className="hidden text-amber-900/80 sm:inline dark:text-amber-100/80">Fictional company. Messages, payments and outside services are simulated.</span>
      {recording ? (
        <button type="button" onClick={() => setRecording(false)} className="ml-1 rounded-md px-1.5 py-0.5 font-medium underline underline-offset-2 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-amber-600 dark:hover:bg-amber-900/50">
          Show Content Studio
        </button>
      ) : null}
    </div>
  );
}

// ── The studio ────────────────────────────────────────────────────────────────────────────────────

type Tab = "scenes" | "companies" | "activity" | "recording" | "outbox" | "readiness" | "reset" | "access" | "health";

const TABS: { key: Tab; label: string; capability: string }[] = [
  { key: "scenes", label: "Scenes", capability: "present" },
  { key: "companies", label: "Companies", capability: "companies" },
  { key: "activity", label: "Activity", capability: "present" },
  { key: "recording", label: "Recording", capability: "record" },
  { key: "outbox", label: "Outbox", capability: "present" },
  { key: "readiness", label: "Readiness", capability: "present" },
  { key: "reset", label: "Reset", capability: "reset_own" },
  { key: "access", label: "Access", capability: "manage_access" },
  { key: "health", label: "Health", capability: "health" },
];

const WHO: Record<string, { label: string; className: string }> = {
  external: { label: "Outside event", className: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100" },
  agent: { label: "Agent", className: "bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-100" },
  presenter: { label: "You", className: "bg-amber-100 text-amber-950 dark:bg-amber-900/40 dark:text-amber-100" },
};

export function PresenterConsole() {
  const [recording] = useRecording();
  return (
    <>
      <RecordingEffects />
      {recording ? null : <Studio />}
    </>
  );
}

function Studio() {
  const status = usePresenterStatus();
  const capabilities = useCapabilities();
  const [open, setOpen] = useStored(OPEN_KEY, "1");
  const [side, setSide] = useStored(SIDE_KEY, "left");
  const [, updateRecording] = useRecordingSettings();
  const [tab, setTab] = useState<Tab>("scenes");
  const tabs = TABS.filter((row) => capabilities.has(row.capability));
  const place = side === "right" ? "right-4 xl:right-[calc(var(--app-panel-width)+1rem)]" : "left-4 lg:left-[calc(var(--app-sidebar-width)+1rem)]";
  if (open !== "1") {
    return (
      <div className={cn("fixed bottom-4 z-50", place)}>
        <Button size="sm" variant="outline" onClick={() => setOpen("1")} className="border-brand-200 shadow-lg">
          <span aria-hidden className="mr-1 size-2 rounded-full bg-brand-500" />
          Content Studio
        </Button>
      </div>
    );
  }
  const roleName = status && "role" in status && status.role ? ROLE_NAMES[status.role] ?? status.role : "";
  return (
    <section aria-label="Content Studio" className={cn("fixed bottom-4 z-50 flex max-h-[min(44rem,calc(100dvh-6rem))] w-[min(27rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-brand-200 bg-card text-sm shadow-2xl dark:border-brand-800", place)}>
      <header className="border-b border-border bg-[#F8F9FC] px-3 py-2 dark:bg-transparent">
        <div className="flex items-center gap-2">
          <span aria-hidden className="size-2 rounded-full bg-brand-500" />
          <span className="whitespace-nowrap font-semibold text-strong">Content Studio</span>
          {roleName ? <span className="rounded bg-brand-50 px-1.5 py-0.5 text-2xs font-medium text-brand-700 dark:bg-brand-900/40 dark:text-brand-100">{roleName}</span> : null}
          <div className="ml-auto flex items-center gap-1">
            {capabilities.has("record") ? (
              <Button size="xs" variant="primary" onClick={() => updateRecording({ on: true })} title="Hide this studio and record with your Recording settings. Shift+Alt+P or the demo strip brings it back.">
                Record
              </Button>
            ) : null}
            <Button size="xs" variant="ghost" onClick={() => setSide(side === "right" ? "left" : "right")} aria-label={side === "right" ? "Move the studio to the left" : "Move the studio to the right"}>
              {side === "right" ? "←" : "→"}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setOpen("0")} aria-label="Collapse Content Studio">
              Collapse
            </Button>
          </div>
        </div>
        <p className="mt-0.5 text-2xs text-muted-foreground">
          Only you see this · Fictional company ·{" "}
          <span title="Agent wording comes from prepared, scenario-specific responses on this backend, not a live AI model, so every run reads the same and works when a model provider is down.">AI: prepared responses, not a live model</span>
        </p>
      </header>
      <nav className="flex flex-wrap gap-1 border-b border-border px-2 py-1.5" aria-label="Content Studio sections">
        {tabs.map((row) => (
          <button key={row.key} type="button" onClick={() => setTab(row.key)} aria-pressed={tab === row.key} className={cn("rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500", tab === row.key && "bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-100")}>
            {row.label}
          </button>
        ))}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {tab === "scenes" ? (
          <Scenes onPreset={(preset) => updateRecording(applyPreset(preset))} onCapture={(preset) => updateRecording({ ...applyPreset(preset), on: true })} canRecord={capabilities.has("record")} />
        ) : tab === "companies" ? (
          <Companies />
        ) : tab === "activity" ? (
          <Activity />
        ) : tab === "recording" ? (
          <RecordingPanel />
        ) : tab === "outbox" ? (
          <Outbox canReply={capabilities.has("simulate")} />
        ) : tab === "readiness" ? (
          <Readiness />
        ) : tab === "reset" ? (
          <RunPanel />
        ) : tab === "access" ? (
          <AccessPanel canResetOthers={capabilities.has("reset_others")} canAudit={capabilities.has("view_audit")} />
        ) : (
          <HealthPanel />
        )}
      </div>
    </section>
  );
}

const ROLE_NAMES: Record<string, string> = { founder: "Founder", developer: "Developer", editor: "Video editor", presenter: "Sales presenter" };

export function useActionRun() {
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

export function Said({ said }: { said: { ok: boolean; words: string } | null }) {
  if (!said) return null;
  return <p className={cn("rounded-md px-2 py-1.5 text-xs", said.ok ? "bg-muted text-strong" : "bg-destructive/10 text-destructive")}>{said.words}</p>;
}

// ── Scenes ────────────────────────────────────────────────────────────────────────────────────────

const PACES = [4, 6, 9] as const;

function Scenes({ onPreset, onCapture, canRecord }: { onPreset: (preset: keyof typeof PRESETS) => void; onCapture: (preset: keyof typeof PRESETS) => void; canRecord: boolean }) {
  const session = useQuery(api.presenter.session, {});
  const start = useAction(api.presenter.startScenario);
  const advance = useAction(api.presenter.advance);
  const { busy, said, run } = useActionRun();
  const [chosen, setChosen] = useState<ScenarioId | null>(null);
  const [view, setView] = useState<"scenes" | "stories">("scenes");
  const [playing, setPlaying] = useState(false);
  const [pace, setPace] = useState<(typeof PACES)[number]>(6);
  const stepping = useRef(false);

  const current = session?.scenarios.find((row) => row.id === chosen) ?? null;
  const state = current?.state ?? null;
  const waitingOnYou = current && state && state.status !== "done" ? current.steps[state.step]?.who === "presenter" : false;

  // Play: Advance on its own at a steady pace, and stop where the presenter must act or at the end.
  const autoplay = playing && current !== null && state !== null && state.status !== "done" && !waitingOnYou;
  useEffect(() => {
    if (!autoplay || !current) return;
    const timer = window.setTimeout(async () => {
      if (stepping.current) return;
      stepping.current = true;
      try {
        const result = await advance({ scenario: current.id });
        if (result.done || !result.moved) setPlaying(false);
      } catch {
        setPlaying(false);
      } finally {
        stepping.current = false;
      }
    }, pace * 1000);
    return () => window.clearTimeout(timer);
  }, [autoplay, current, state, pace, advance]);

  if (session === undefined) return <p className="text-muted-foreground">Loading…</p>;
  if (!session.run || session.run.status !== "ready") return <p className="text-muted-foreground">Build the demo first: open Reset and press Reset demo.</p>;

  if (!current) {
    return (
      <div className="space-y-2">
        <div className="flex gap-1" role="tablist" aria-label="Scenes or stories">
          {(["scenes", "stories"] as const).map((key) => (
            <button key={key} type="button" role="tab" aria-selected={view === key} onClick={() => setView(key)} className={cn("rounded-md px-2 py-0.5 text-xs font-medium capitalize text-muted-foreground", view === key && "bg-muted text-strong")}>
              {key}
            </button>
          ))}
        </div>
        {view === "scenes" ? (
          <ul className="space-y-2">
            {session.scenarios.map((row) => (
              <li key={row.id}>
                <button type="button" onClick={() => setChosen(row.id)} className="w-full rounded-lg border border-border p-2.5 text-left hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
                  <span className="flex items-center gap-2 font-medium text-strong">
                    <span className="rounded bg-brand-50 px-1.5 py-0.5 text-2xs font-medium text-brand-700 dark:bg-brand-900/40 dark:text-brand-100">{row.scene.department}</span>
                    {row.title}
                    <span className="ml-auto shrink-0 whitespace-nowrap text-2xs font-normal text-muted-foreground">{row.state ? (row.state.status === "done" ? "Complete" : `Step ${row.state.step + 1} of ${row.steps.length}`) : `~${row.scene.minutes} min`}</span>
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{row.scene.outcome}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="space-y-2">
            {session.stories.map((story) => (
              <li key={story.id} className={cn("rounded-lg border border-border p-2.5", !story.available && "opacity-70")}>
                <p className="flex items-center gap-2 font-medium text-strong">
                  {story.title}
                  <span className="ml-auto text-2xs font-normal text-muted-foreground">{story.available ? `~${story.minutes} min` : "Not available"}</span>
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">{story.summary}</p>
                {story.chain.length ? (
                  <ol className="mt-1.5 flex flex-wrap gap-1">
                    {story.chain.map((id, index) => (
                      <li key={id}>
                        <button type="button" onClick={() => setChosen(id)} className="rounded border border-border px-1.5 py-0.5 text-2xs text-strong hover:border-brand-500/50">
                          {index + 1}. {session.scenarios.find((row) => row.id === id)?.scene.department ?? id}
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : null}
                <p className="mt-1.5 text-2xs text-muted-foreground">{story.note}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  const scene = current.scene;
  return (
    <div className="space-y-3">
      <button type="button" onClick={() => (setChosen(null), setPlaying(false))} className="text-xs text-muted-foreground hover:text-strong">
        ← All scenes
      </button>
      <div>
        <h3 className="font-semibold text-strong">{current.title}</h3>
        <p className="text-xs text-muted-foreground">{scene.outcome}</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Department</dt>
        <dd className="text-strong">{scene.department}</dd>
        <dt className="text-muted-foreground">Length</dt>
        <dd className="text-strong">About {scene.minutes} minutes</dd>
        <dt className="text-muted-foreground">Camera</dt>
        <dd className="text-strong">{scene.focus}</dd>
        <dt className="text-muted-foreground">Your decisions</dt>
        <dd className="text-strong">{current.decisions.length ? current.decisions.join("; ") : "None: it runs on its own"}</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={state ? "outline" : "primary"} loading={busy === "start"} onClick={() => (setPlaying(false), run("start", async () => (await start({ scenario: current.id })).words))}>
          {state ? "Restart" : "Prepare"}
        </Button>
        {state && state.status !== "done" ? (
          <>
            <Button size="sm" variant="primary" loading={busy === "advance"} disabled={autoplay} onClick={() => run("advance", async () => (await advance({ scenario: current.id })).words)}>
              Advance
            </Button>
            <Button size="sm" variant="outline" onClick={() => setPlaying(!autoplay)} disabled={waitingOnYou}>
              {autoplay ? "Pause" : "Play"}
            </Button>
          </>
        ) : null}
        {state?.status === "done" ? (
          <Button size="sm" variant="outline" loading={busy === "replay"} onClick={() => run("replay", async () => { const words = (await start({ scenario: current.id })).words; setPlaying(true); return words; })}>
            Replay
          </Button>
        ) : null}
        <Link href={scene.startPage} className="inline-flex h-8 items-center rounded-md px-2 text-xs font-medium text-brand-600 underline underline-offset-2">
          Open start page
        </Link>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
        <label className="inline-flex items-center gap-1">
          Play pace
          <select value={pace} onChange={(event) => setPace(Number(event.target.value) as (typeof PACES)[number])} className="rounded border border-border bg-card px-1 py-0.5 text-2xs">
            {PACES.map((value) => (
              <option key={value} value={value}>
                every {value}s
              </option>
            ))}
          </select>
        </label>
        {canRecord ? (
          <button type="button" onClick={() => onPreset(scene.preset)} className="rounded border border-border px-1.5 py-0.5 text-strong hover:border-brand-500/50">
            Use the {PRESETS[scene.preset].label} recording preset
          </button>
        ) : null}
        <span>Restore: Reset tab</span>
      </div>
      {waitingOnYou ? <p className="rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">Your turn: Play stops here. Do the step below in the product, then Advance.</p> : null}
      <Said said={said} />
      <ol className="space-y-1.5">
        {current.steps.map((step, index) => {
          const position = !state ? "todo" : state.status === "done" || index < state.step ? "done" : index === state.step ? "now" : "todo";
          return (
            <li key={step.key} className={cn("rounded-lg border p-2", position === "now" ? "border-brand-500/60 bg-brand-500/5" : "border-border", position === "done" && "opacity-70")}>
              <div className="flex items-center gap-2">
                <span aria-hidden className="w-4 text-xs text-muted-foreground">{position === "done" ? "✓" : index + 1}</span>
                <span className="font-medium text-strong">{step.title}</span>
                <span className={cn("ml-auto shrink-0 rounded px-1.5 py-0.5 text-2xs font-medium", WHO[step.who].className)}>{WHO[step.who].label}</span>
              </div>
              {position === "now" ? <p className="mt-1 pl-6 text-xs text-muted-foreground">{step.explain}</p> : null}
              {position === "now" && step.open ? (
                <div className="mt-1 ml-6 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <Link href={step.open} className="font-medium text-brand-600 underline underline-offset-2">
                    Open where this happens
                  </Link>
                  {canRecord ? (
                    <>
                      {/* Focus on the current artifact: the page alone, larger. Display only; the studio comes back with Shift+Alt+P. */}
                      <Link href={step.open} onClick={() => onCapture("focus")} className="text-muted-foreground underline underline-offset-2 hover:text-strong">
                        Open in focus
                      </Link>
                      <Link href={step.open} onClick={() => onCapture("mobile")} className="text-muted-foreground underline underline-offset-2 hover:text-strong">
                        Open in 9:16
                      </Link>
                    </>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      {scene.narration.length ? (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">Narration ({scene.narration.length} lines)</summary>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-strong">
            {scene.narration.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
          <p className="mt-1 text-2xs text-muted-foreground">Fictional company. Say or caption it as a demonstration, never as a customer result.</p>
        </details>
      ) : null}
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

// ── Companies ─────────────────────────────────────────────────────────────────────────────────────

const COMPANY_PRESETS = [
  { key: "juniper", name: "Juniper Cleaning Co.", shape: "Established single-location company in Austin, TX: clients, cleaners, applicants and a week of visits.", built: true },
  { key: "startup", name: "Startup preset", shape: "A new company with a handful of clients and two cleaners.", built: false },
  { key: "multi", name: "Multi-location preset", shape: "Two service areas with their own crews.", built: false },
];

function Companies() {
  const session = useQuery(api.presenter.session, {});
  const info = session?.run ?? null;
  return (
    <div className="space-y-3">
      <p className="rounded-md bg-muted px-2 py-1.5 text-xs text-muted-foreground">Every demo company is fictional and built through the real product on this private backend. No customer, partner or production record is ever copied here.</p>
      <ul className="space-y-2">
        {COMPANY_PRESETS.map((row) => (
          <li key={row.key} className={cn("rounded-lg border border-border p-2.5", !row.built && "opacity-70")}>
            <p className="flex items-center gap-2 font-medium text-strong">
              {row.name}
              <span className="ml-auto text-2xs font-normal text-muted-foreground">{row.built ? (info?.companyName === row.name ? "Your current company" : "Available") : "Not built yet"}</span>
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">{row.shape}</p>
            {row.built && info?.counts ? <p className="mt-1 text-2xs text-muted-foreground">{Object.entries(info.counts).map(([kind, n]) => `${n} ${kind.replace(/([A-Z])/g, " $1").toLowerCase()}`).join(" · ")}</p> : null}
          </li>
        ))}
      </ul>
      <p className="text-2xs text-muted-foreground">Juniper is rebuilt the same way on every reset (dataset {session?.seedVersion ?? "…"}), so recordings match from one take to the next. Other presets and a custom builder are planned and not available yet.</p>
    </div>
  );
}

// ── Activity ──────────────────────────────────────────────────────────────────────────────────────

function Activity() {
  const session = useQuery(api.presenter.session, {});
  const outbox = useQuery(api.presenter.outbox, { limit: 40 });
  if (session === undefined || outbox === undefined) return <p className="text-muted-foreground">Loading…</p>;
  const rows = [
    ...session.scenarios.flatMap((scenario) => (scenario.state?.log ?? []).map((row) => ({ at: row.at, who: scenario.scene.department, words: row.words, kind: row.kind as string }))),
    ...outbox.map((row) => ({ at: row.at, who: row.direction === "inbound" ? `${row.name ?? row.address} (simulated)` : `To ${row.name ?? row.address}`, words: row.subject ? `${row.subject}: ${row.body}` : row.body, kind: row.direction })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 80);
  if (rows.length === 0) return <p className="text-muted-foreground">Nothing yet. Start a scene to see each step and message here as it happens.</p>;
  return (
    <ul className="space-y-1.5">
      {rows.map((row, index) => (
        <li key={index} className="rounded-lg border border-border p-2 text-xs">
          <div className="flex items-center gap-2 text-2xs text-muted-foreground">
            <span className="font-medium text-strong">{row.who}</span>
            <span className="ml-auto">{new Date(row.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}</span>
          </div>
          <p className="mt-0.5 line-clamp-3 text-strong">{row.words}</p>
        </li>
      ))}
    </ul>
  );
}

// ── Outbox and Reply as ───────────────────────────────────────────────────────────────────────────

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

const digits = (value: string) => value.replace(/\D/g, "").slice(-10);

function Outbox({ canReply }: { canReply: boolean }) {
  const rows = useQuery(api.presenter.outbox, { limit: 80 });
  const [person, setPerson] = useState<string>("");
  const cleanerPage = useMemo(() => rows?.find((row) => row.direction === "outbound" && /\/c\/(job|offer)\//.test(row.body)) ?? null, [rows]);
  if (rows === undefined) return <p className="text-muted-foreground">Loading…</p>;
  const link = cleanerPage?.body.match(/https?:\/\/[^\s]+\/c\/(job|offer)\/[^\s]+/)?.[0]?.replace(/[.,)]+$/, "");
  const shown = person ? rows.filter((row) => !row.address.includes("@") && digits(row.address) === digits(person)).slice().reverse() : rows;
  return (
    <div className="space-y-2">
      <p className="rounded-md bg-muted px-2 py-1.5 text-xs text-muted-foreground">Simulated outbox. Nothing here was sent to a phone or a mailbox.</p>
      {canReply ? <ReplyAs person={person} onPerson={setPerson} /> : null}
      {link ? (
        <div className="flex items-center gap-2 rounded-md border border-border p-2 text-xs">
          <span className="text-muted-foreground">Cleaner view:</span>
          <a href={link} target="_blank" rel="noreferrer" className="font-medium text-brand-600 underline underline-offset-2">
            Open the newest cleaner page
          </a>
        </div>
      ) : null}
      {shown.length === 0 ? <p className="text-muted-foreground">{person ? "No messages with this person yet." : "No messages yet."}</p> : null}
      <ul className={cn("space-y-1.5", person && "flex flex-col")}>
        {shown.map((row) => (
          <li key={row.id} className={cn("rounded-lg border border-border p-2", person && (row.direction === "inbound" ? "mr-8 bg-sky-50 dark:bg-sky-950/30" : "ml-8 bg-brand-50/60 dark:bg-brand-950/30"))}>
            <div className="mb-1 flex items-center gap-1.5 text-2xs text-muted-foreground">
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

const KIND_WORDS = { customer: "Client", cleaner: "Cleaner", applicant: "Applicant" } as const;

/** The presenter texts the company as one of its fictional people; the thread view shows both sides. */
function ReplyAs({ person, onPerson }: { person: string; onPerson: (phone: string) => void }) {
  const people = useQuery(api.presenter.participants, {});
  const reply = useAction(api.presenter.simulateReply);
  const { busy, said, run } = useActionRun();
  const [body, setBody] = useState("");
  return (
    <div className="space-y-1.5 rounded-lg border border-border p-2">
      <label className="flex items-center gap-2 text-xs">
        <span className="shrink-0 font-medium text-strong">Reply as</span>
        <select value={person} onChange={(event) => onPerson(event.target.value)} className="min-w-0 flex-1 rounded border border-border bg-card px-1.5 py-1 text-xs">
          <option value="">Everyone (all messages)</option>
          {(people ?? []).map((row) => (
            <option key={`${row.kind}-${row.phone}`} value={row.phone}>
              {KIND_WORDS[row.kind]}: {row.name}
            </option>
          ))}
        </select>
      </label>
      {person ? (
        <>
          <textarea value={body} onChange={(event) => setBody(event.target.value)} rows={2} maxLength={640} placeholder="Type what this person texts the company…" className="w-full rounded border border-border bg-card px-2 py-1 text-xs" />
          <div className="flex items-center gap-2">
            <Button size="xs" variant="primary" loading={busy === "reply"} disabled={!body.trim()} onClick={() => run("reply", async () => { const result = await reply({ phone: person, body }); setBody(""); return result.words; })}>
              Send as this person
            </Button>
            <span className="text-2xs text-muted-foreground">Arrives through the same door as a real text. Nothing reaches a phone.</span>
          </div>
        </>
      ) : null}
      <Said said={said} />
    </div>
  );
}

// ── Readiness and Reset ───────────────────────────────────────────────────────────────────────────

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
              <span aria-hidden className={row.ok ? "text-success-foreground" : "text-destructive"}>{row.ok ? "✓" : "✕"}</span>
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
      <Said said={said} />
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
        <p className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-950 dark:bg-amber-900/40 dark:text-amber-100">Demo workspace</p>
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
