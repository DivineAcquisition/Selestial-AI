"use client";

/**
 * The workflow editor (docs/workflows/16-workspace-build.md, "The editor"): steps on a canvas, what can be added on the
 * left, the chosen step's settings on the right, and Selestial at the foot. On a phone, or by choice, the same steps
 * are a numbered list that does everything the canvas does.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useDescribeChatPage } from "@/components/app/chat/chat-context";
import { ActionMenu } from "@/components/app/clients/menu";
import { useCompany } from "@/components/app/company";
import { SaveIndicator } from "@/components/app/save-indicator";
import { ArrowLeft, HistoryIcon, ListChecks, Play, Plus, RedoIcon, UndoIcon, Workflow as WorkflowIcon, X } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetPanel, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { messageOf } from "@/lib/app/request-error";
import { addEdit, changedSteps, connectEdit, copySteps, openEnds, pasteSteps, recordOf, TRIGGER, type Clip } from "@/lib/app/studio/canvas";
import { paletteFor, standsStill, type PaletteItem } from "@/lib/app/studio/palette";
import { pathOf } from "@/lib/app/studio/playback";
import { insideOf, stateLook } from "@/lib/app/studio/status";
import { useOnline } from "@/lib/app/use-online";
import { workflowHref } from "@/lib/app/workflows";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { checkDefinition } from "../../../../../convex/lib/workflows/custom/check";
import { changesBetween, stepWords } from "../../../../../convex/lib/workflows/custom/describe";
import type { Edit } from "../../../../../convex/lib/workflows/custom/edit";
import type { TestResult } from "../../../../../convex/lib/workflows/custom/simulate";
import { exitsOf, stepById, type Definition } from "../../../../../convex/lib/workflows/custom/types";
import { AskBar } from "./ask";
import { ChangeList } from "./changes";
import { ConflictSheet } from "./conflict";
import { useWorkflowControls } from "./controls";
import type { Spot, StepMark } from "./drag";
import { Inspector, LiveText } from "./inspector";
import { Outline } from "./outline";
import { StepPalette } from "./palette";
import { ReviewSheet } from "./review";
import { RevisionsSheet } from "./revisions";
import { TestPanel } from "./test-panel";
import { lockedFor, useDraft, useLayout, type WorkflowView } from "./use-draft";

const StudioCanvas = lazy(() => import("./canvas"));
/** Wide enough for the canvas with settings beside it; below it the steps are a list. */
const WIDE = 880;
/** Wide enough for the drawer as well. */
const ROOMY = 1140;

type Side = "settings" | "test" | "add" | null;

/** `startAsking`: it was just asked for on the Workflows page, so the conversation is open and goes on here. */
export function WorkflowEditor({ view, back, startAsking = false }: { view: WorkflowView; back: string; startAsking?: boolean }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const online = useOnline();
  const availability = useQuery(api.workflowStudio.availability, { companyId });
  const setLocked = useMutation(api.workflowStudio.setLocked);
  const runTest = useMutation(api.workflowStudio.test);
  const create = useMutation(api.workflowStudio.create);
  const { session, state, phase } = useDraft(companyId, view);
  const canEdit = view.powers.includes("draft");
  const canTest = view.powers.includes("test");
  const canPublish = view.powers.includes("publish");
  const { layout, change: setLayout } = useLayout(companyId, view, canEdit);
  const def = state.now.definition;
  const record = recordOf(def);

  const frame = useRef<HTMLDivElement>(null);
  const width = useWidth(frame);
  const wide = width === null ? null : width >= WIDE;
  const [asList, setAsList] = useState(false);
  const canvas = wide === true && !asList;

  const [picked, setPicked] = useState<string[]>([]);
  const [side, setSide] = useState<Side>("settings");
  // Open for a workflow with nothing in it. Otherwise the canvas gets the room, and each + opens the list.
  const [drawer, setDrawer] = useState<boolean | null>(() => (view.draft.steps.length ? false : null));
  const [spot, setSpot] = useState<Spot | null>(null);
  const [asking, setAsking] = useState(startAsking);
  const [reviewing, setReviewing] = useState(false);
  const [history, setHistory] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const controls = useWorkflowControls((kind) => kind === "delete" && router.push(back));
  const live = picked.filter((id) => id === TRIGGER || stepById(def, id));
  const selected = live.length === 1 ? live[0] : null;
  const drawerOpen = canEdit && canvas && (drawer ?? (width ?? 0) >= ROOMY);

  // ── Changing it ──
  const edit = useCallback(
    (edits: Edit[]) => {
      const problem = canEdit ? session.change(edits) : "Your Owner decides who can change workflows. You can read this one.";
      setSaid(problem);
      return problem === null;
    },
    [session, canEdit],
  );
  const settle = useCallback(() => session.flush(), [session]);
  const items = useMemo(() => paletteFor(def, availability ?? []), [def, availability]);
  const nameOf = useCallback((id: string) => (id === TRIGGER ? "the start" : record && stepById(def, id) ? `“${stepWords(stepById(def, id)!, record).title}”` : "that step"), [def, record]);
  // With nowhere chosen, a step goes after the selected one, or on the first way that leads nowhere.
  const nextSpot = useMemo<Spot | null>(() => {
    if (spot && "from" in spot && (spot.from === TRIGGER || stepById(def, spot.from))) return spot;
    if (selected === TRIGGER) return { from: TRIGGER, exit: "start" };
    const step = stepById(def, selected);
    if (step && exitsOf(step).length === 1) return { from: step.id, exit: exitsOf(step)[0].key };
    const open = openEnds(def);
    const own = step ? open.find((one) => one.from === step.id) : null;
    return own ?? open[0] ?? null;
  }, [spot, selected, def]);
  const place = useMemo(() => {
    if (!record) return "Choose what starts the workflow first.";
    if (!nextSpot || !("from" in nextSpot)) return "It is added on its own, to connect where you like.";
    const step = stepById(def, nextSpot.from);
    const way = step ? exitsOf(step).find((exit) => exit.key === nextSpot.exit)?.label : "";
    return `Goes after ${nameOf(nextSpot.from)}${way ? `, when ${way.toLowerCase()}` : ""}.`;
  }, [record, nextSpot, def, nameOf]);

  const addItem = (item: PaletteItem, where: Spot | null) => {
    const step = item.make(def);
    const at = where && "from" in where ? where : null;
    if (!edit([addEdit(step, at)])) return;
    if (where && "at" in where) setLayout({ ...layout, positions: { ...layout.positions, [step.id]: where.at } });
    setSpot(null);
    setPicked([step.id]);
    setSide("settings");
  };
  const removeSteps = (ids: string[]) => {
    const real = ids.filter((id) => stepById(def, id));
    if (real.length && edit(real.map((stepId) => ({ op: "remove_step", stepId })))) {
      setPicked([]);
      setSaid(`${real.length === 1 ? "Took out one step" : `Took out ${real.length} steps`}. Undo brings ${real.length === 1 ? "it" : "them"} back.`);
    }
  };
  const clip = useRef<Clip | null>(null);
  const paste = (from: Clip | null) => {
    if (!from?.steps.length) return;
    const made = pasteSteps(state.now, from);
    if (made.edits.length && edit(made.edits)) setPicked(made.ids);
    if (made.left.length) setSaid(made.left[0]);
    else if (made.ids.length) setSaid(`Pasted ${made.ids.length === 1 ? "a copy" : `${made.ids.length} steps`}. Connect ${made.ids.length === 1 ? "it" : "them"} where you want.`);
  };
  const lock = (stepId: string, on: boolean) => {
    const steps = on ? [...new Set([...view.locked, stepId])] : view.locked.filter((id) => id !== stepId);
    void settle().then((version) => (version === null ? setSaid("Save your latest changes first, then lock it.") : setLocked({ companyId, workflowId: view.id, steps }).catch((caught: unknown) => setSaid(messageOf(caught)))));
  };

  // ── Testing ──
  const [test, setTest] = useState<{ result: TestResult; version: number } | null>(null);
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<{ id: string; upTo: number } | null>(null);
  const testNow = async () => {
    setSide("test");
    setPicked([]);
    setTestError(null);
    setTesting(true);
    try {
      const version = await settle();
      if (version === null) return setTestError("Your latest changes aren’t saved yet, so there is nothing new to test. See to the save at the top first.");
      const answer = await runTest({ companyId, workflowId: view.id, version });
      if (!answer.ok) return setTestError(answer.words);
      setTest({ result: answer.result, version });
      const first = answer.result.cases.find((row) => !row.passed) ?? answer.result.cases[0];
      setPlaying(first ? { id: first.id, upTo: first.trail.length } : null);
    } catch (caught) {
      setTestError(messageOf(caught));
    } finally {
      setTesting(false);
    }
  };
  const watched = side === "test" && playing ? test?.result.cases.find((row) => row.id === playing.id) : undefined;
  const run = useMemo(() => (watched && playing ? pathOf(def, watched.trail, playing.upTo) : null), [watched, playing, def]);
  const choose = useCallback((id: string | null, upTo: number) => setPlaying(id ? { id, upTo } : null), []);

  // ── What to point out ──
  const problems = useMemo(() => checkDefinition(def, state.now.name), [def, state.now.name]);
  const marks = useMemo(() => {
    const out = new Map<string, StepMark>();
    for (const step of def.steps) {
      const still = standsStill(step, availability ?? []);
      if (still) out.set(step.id, { tone: "warning", words: still.words });
    }
    for (const row of problems) if (row.stepId && (row.level === "error" || !out.has(row.stepId))) out.set(row.stepId, { tone: row.level === "error" ? "problem" : "warning", words: row.words });
    if (!def.trigger.key) out.set(TRIGGER, { tone: "problem", words: "Choose what starts it" });
    return out;
  }, [def, problems, availability]);
  const outside = state.outside;
  const changed = useMemo(() => (outside ? changedSteps(outside.before.definition, outside.after.definition).filter((id) => stepById(def, id)) : []), [outside, def]);
  const outsideChanges = useMemo(() => (outside ? changesBetween(outside.before.definition, outside.after.definition) : []), [outside]);

  // ── Keys ──
  const press = useRef<(event: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    press.current = (event) => {
      const at = event.target as HTMLElement | null;
      if (at?.closest("input, textarea, select, [contenteditable=true], [role=dialog]") || !(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "z" || key === "y") {
        event.preventDefault();
        if (key === "y" || event.shiftKey) session.redo();
        else session.undo();
      }
      const steps = live.filter((id) => id !== TRIGGER);
      if (key === "c" && steps.length && !window.getSelection()?.toString()) clip.current = copySteps(def, steps);
      if (key === "v" && canEdit && clip.current) {
        event.preventDefault();
        paste(clip.current);
      }
    };
  });
  useEffect(() => {
    const on = (event: KeyboardEvent) => press.current(event);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  useDescribeChatPage({ path: workflowHref(view.id), label: `Workflows › ${state.now.name}` });

  // The phone's sheet for a step gives focus back to the step it was opened from.
  const sheet = !canvas && (side === "add" || side === "test" || (side === "settings" && choosing));
  const closeSheet = () => {
    const from = picked[0];
    setChoosing(false);
    setSide("settings");
    if (from) requestAnimationFrame(() => frame.current?.querySelector<HTMLElement>(`[data-step="${CSS.escape(from)}"]`)?.focus());
  };
  const select = (id: string | null) => {
    setPicked(id ? [id] : []);
    setSpot(null);
    setSide("settings");
    setChoosing(true);
  };
  const openAdd = (where: Spot) => {
    setSpot(where);
    if (canvas) setDrawer(true);
    else setSide("add");
  };

  const look = stateLook(view.state, view.live ? !view.live.same : false);
  const inside = insideOf(view.runs);
  const saveState = phase === "saved" ? "saved" : phase === "saving" ? "saving" : phase === "unsaved" ? "unsaved" : "attention";
  const controlled = { id: view.id, name: state.now.name, state: view.state, runs: view.runs };

  const inspector = (
    <Inspector
      definition={def}
      selected={selected}
      edit={edit}
      canEdit={canEdit}
      canLock={canPublish}
      locked={view.locked}
      holds={lockedFor(view)}
      onLock={lock}
      onRemove={(id) => {
        removeSteps([id]);
        setChoosing(false);
      }}
      onSelect={select}
      problems={problems}
      availability={availability ?? []}
      company={view.company.name}
      ai={view.ai}
    />
  );
  const testPanel = (
    <TestPanel
      result={test?.result ?? null}
      stale={Boolean(test && (test.version !== view.version || phase !== "saved"))}
      busy={testing}
      error={testError}
      earlier={phase === "saved" ? view.test : null}
      canTest={canTest}
      timezone={view.company.timezone}
      chosen={playing?.id ?? null}
      upTo={playing?.upTo ?? 0}
      onChoose={choose}
      onRun={() => void testNow()}
      onClose={() => {
        setSide("settings");
        setChoosing(false);
      }}
    />
  );
  const palette = <StepPalette items={items} place={place} focus={Boolean(spot) || side === "add"} draggable={canvas} onPick={(item) => addItem(item, nextSpot)} />;

  return (
    <div ref={frame} data-page="full" data-testid="workflow-editor" className="-mx-app-gutter -mt-5 -mb-[calc(var(--app-dock-clearance)+var(--app-bottom-bar))] flex h-[calc(100dvh-var(--app-chrome-height))] min-h-96 flex-col overflow-hidden bg-background sm:-mt-6">
      <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border bg-card px-2 py-2 sm:px-3">
        <Button size="icon-sm" variant="ghost" aria-label="Back to Workflows" render={<Link href={back} />}>
          <ArrowLeft aria-hidden />
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-2 max-lg:basis-[calc(100%-3rem)]">
          <h1 className="min-w-0">
            <span className="sr-only">Workflow: {state.now.name}</span>
            <LiveText aria-label="Workflow name" value={state.now.name} maxLength={80} disabled={!canEdit} onValue={(name) => edit([{ op: "rename", name }])} className="field-sizing-content h-8 max-w-full min-w-24 truncate border-transparent bg-transparent px-1.5 text-sm font-semibold shadow-none hover:border-field sm:text-[15px]" />
          </h1>
          <Badge variant={look.tone}>{look.label}</Badge>
          {look.more ? <span className="hidden truncate text-xs text-muted-foreground lg:inline">{look.more}</span> : null}
          <SaveIndicator state={saveState} saved={`Saved${view.updated.mine ? "" : ` · ${view.updated.via === "ai" ? "Selestial" : view.updated.by}`}`} detail={phase === "conflict" ? "Two versions" : state.problem} className="shrink-0 max-sm:hidden" />
        </div>
        <div className="flex items-center gap-1 max-lg:w-full max-lg:justify-end">
          {canEdit ? (
            <>
              <Button size="icon-sm" variant="ghost" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!state.past.length || phase === "conflict"} onClick={() => session.undo()}>
                <UndoIcon aria-hidden />
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!state.future.length || phase === "conflict"} onClick={() => session.redo()}>
                <RedoIcon aria-hidden />
              </Button>
            </>
          ) : null}
          <Button size="icon-sm" variant="ghost" aria-label="Results and versions" title="Results and versions" onClick={() => setHistory(true)}>
            <HistoryIcon aria-hidden />
          </Button>
          {wide ? (
            <Button size="icon-sm" variant="ghost" aria-label={asList ? "Show the canvas" : "Show as a list"} title={asList ? "Show the canvas" : "Show as a list"} onClick={() => setAsList(!asList)}>
              {asList ? <WorkflowIcon aria-hidden /> : <ListChecks aria-hidden />}
            </Button>
          ) : null}
          <ActionMenu
            label="More for this workflow"
            actions={[
              { label: "Rules for the whole workflow", onSelect: () => select(null) },
              { label: `See its runs${inside ? ` (${inside}${view.runs.more ? "+" : ""} inside)` : ""}`, href: `/app/workflows?view=runs&workflow=${view.id}` },
              ...(canEdit ? [{ label: "Make a copy", onSelect: () => void settle().then(() => create({ companyId, copyOf: view.id })).then((made) => router.push(workflowHref(made.id, { from: back }))).catch((caught: unknown) => setSaid(messageOf(caught))) }] : []),
              ...controls.actionsFor(controlled, view.powers),
            ]}
          />
          <Button size="sm" variant="outline" disabled={!canTest} loading={testing} onClick={() => void testNow()}>
            <Play aria-hidden /> <span>Test<span className="max-sm:sr-only"> run</span></span>
          </Button>
          <Button size="sm" variant="primary" onClick={() => void settle().then(() => setReviewing(true))}>
            {/* A phone keeps the whole name for a screen reader and shows "Review", so Undo stays on the screen beside it. */}
            <span>Review{canPublish ? <span className="max-sm:sr-only"> and publish</span> : null}</span>
          </Button>
        </div>
      </header>

      <div aria-live="polite" className="shrink-0 empty:hidden">
        {state.conflict ? (
          <Strip tone="warning" words={`${state.conflict.via === "ai" ? "Selestial" : state.conflict.by} saved a change while yours was unsaved. Nothing was written over.`}>
            <Button size="xs" variant="outline" onClick={() => setComparing(true)}>
              Compare and choose
            </Button>
          </Strip>
        ) : state.problem ? (
          <Strip tone="warning" words={online ? `Not saved: ${state.problem}` : "You’re offline. Your changes are kept here and save when you’re back."}>
            <Button size="xs" variant="outline" onClick={() => void session.retry()}>
              Try now
            </Button>
          </Strip>
        ) : null}
        {outside && !state.conflict ? (
          <OutsideStrip who={outside.via === "ai" ? "Selestial" : outside.mine ? "You, in another tab," : outside.by} changes={outsideChanges.length} onUndo={canEdit && state.past.length ? () => (session.undo(), session.seen()) : null} onKeep={() => session.seen()}>
            <ChangeList changes={outsideChanges} />
          </OutsideStrip>
        ) : null}
        {view.state === "held" ? <Strip tone="warning" words={`On hold. ${inside ? `${inside}${view.runs.more ? "+" : ""} inside won’t move, and nothing goes out until someone resumes it.` : "Nothing goes out until someone resumes it."}`} /> : null}
        {!canEdit ? <Strip tone="quiet" words="You can read this workflow. Your Owner decides who can change it." /> : null}
        {controls.said ? <Strip tone={controls.said.ok ? "quiet" : "warning"} words={controls.said.words} onClose={controls.clear} /> : null}
        {said ? <Strip tone="quiet" words={said} onClose={() => setSaid(null)} /> : null}
      </div>

      <div className="flex min-h-0 flex-1">
        {drawerOpen ? (
          <aside aria-label="Add a step" className="flex w-66 shrink-0 flex-col border-e border-border bg-card">
            <div className="flex items-center justify-between px-3 pt-3">
              <h2 className="text-sm font-semibold text-strong">Add a step</h2>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Close the list of steps"
                onClick={() => {
                  setDrawer(false);
                  setSpot(null);
                }}
              >
                <X aria-hidden />
              </Button>
            </div>
            {palette}
          </aside>
        ) : null}
        <div className="relative min-w-0 flex-1 bg-surface-canvas">
          {wide === null ? (
            <Skeleton className="m-6 h-64 rounded-2xl" />
          ) : canvas ? (
            <Suspense fallback={<Skeleton className="m-6 h-64 rounded-2xl" />}>
              <StudioCanvas
                label={`${state.now.name}, drawn as steps`}
                definition={def}
                layout={layout}
                canEdit={canEdit}
                selected={live}
                onSelect={(ids) => {
                  setPicked(ids);
                  if (ids.length) {
                    setSide("settings");
                    setSpot(null);
                  }
                }}
                onLayout={setLayout}
                onAdd={openAdd}
                onDropItem={(key, where) => {
                  const item = items.find((one) => one.key === key);
                  if (item) addItem(item, where);
                }}
                onRemove={removeSteps}
                onConnect={(from, exit, to) => edit([connectEdit(from, exit, to)])}
                marks={marks}
                locked={view.locked}
                changed={changed}
                run={run}
              />
            </Suspense>
          ) : (
            <div className="h-full overflow-y-auto">
              <Outline
                definition={def}
                selected={selected}
                onSelect={select}
                canEdit={canEdit}
                onAdd={openAdd}
                onMove={(stepId, direction) => edit([{ op: "move_step", stepId, direction }])}
                onCopy={(id) => paste(copySteps(def, [id]))}
                onRemove={(id) => removeSteps([id])}
                marks={marks}
                locked={view.locked}
                changed={changed}
                run={run}
              />
            </div>
          )}
          {canvas && canEdit && !drawerOpen ? (
            <Button size="sm" variant="outline" className="absolute top-3 left-3 z-10" onClick={() => setDrawer(true)}>
              <Plus aria-hidden /> Add a step
            </Button>
          ) : null}
          {canEdit ? (
            <div className={cn("pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center p-3", canvas && "ps-16")}>
              <AskBar workflowId={view.id} settle={settle} starters={startersFor(def)} open={asking} onOpenChange={setAsking} className="pointer-events-auto w-full max-w-2xl" />
            </div>
          ) : null}
        </div>
        {canvas ? (
          <aside aria-label={side === "test" ? "Test" : "Settings"} className="relative w-90 shrink-0 overflow-y-auto overscroll-contain border-s border-border bg-card">
            {side === "test" ? testPanel : inspector}
          </aside>
        ) : null}
      </div>

      {!canvas && wide !== null ? (
        <Sheet open={sheet} onOpenChange={(next) => !next && closeSheet()}>
          <SheetPopup side="bottom" className="max-h-[85dvh]">
            <SheetTitle className="sr-only">{side === "add" ? "Add a step" : side === "test" ? "Test" : "Settings"}</SheetTitle>
            <SheetPanel className="p-0">
              {side === "add" ? (
                <div className="flex max-h-[80dvh] flex-col pt-4">
                  <h2 className="px-3 text-base font-semibold text-strong">Add a step</h2>
                  {palette}
                </div>
              ) : side === "test" ? (
                testPanel
              ) : (
                inspector
              )}
            </SheetPanel>
          </SheetPopup>
        </Sheet>
      ) : null}

      <ReviewSheet
        workflowId={view.id}
        version={phase === "saved" ? view.version : null}
        open={reviewing}
        onOpenChange={setReviewing}
        mayPublish={canPublish}
        mayTest={canTest}
        testing={testing}
        onTest={() => {
          setReviewing(false);
          void testNow();
        }}
        onStep={(id) => {
          setReviewing(false);
          select(id);
        }}
        onPublished={(revision) => setSaid(`Version ${revision} is live. New records go through it from now.`)}
      />
      <RevisionsSheet workflowId={view.id} open={history} onOpenChange={setHistory} canEdit={canEdit} timezone={view.company.timezone} settle={settle} onRestored={(revision) => setSaid(`Version ${revision} is back in the draft. Test and publish it to make it live.`)} />
      <ConflictSheet state={state} open={comparing} onOpenChange={setComparing} onResolve={(which) => session.resolve(which)} />
      {controls.element}
    </div>
  );
}

/** Things worth asking for, from what the draft is. */
function startersFor(def: Definition): string[] {
  if (!def.trigger.key || !def.steps.length) return ["Remind applicants who didn’t finish, 24 hours after they started", "Follow up commercial quotes twice, then hand them to me", "When someone calls out, find cover before the visit"];
  return ["Explain what this does, step by step", "Make the first message friendlier", "Wait a day longer before the last step", "Hand it to me instead of ending"];
}

function Strip({ tone, words, onClose, children }: { tone: "warning" | "quiet"; words: string; onClose?: () => void; children?: React.ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-2 text-xs text-strong", tone === "warning" ? "bg-brand-500/[.06] dark:bg-brand-500/15" : "bg-muted/60")}>
      <p className="min-w-0 flex-1">{words}</p>
      {children}
      {onClose ? (
        <Button size="xs" variant="ghost" aria-label="Dismiss" onClick={onClose}>
          <X aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}

/** A change made elsewhere, most often by Selestial from the bar below: what it was, and a way back. */
function OutsideStrip({ who, changes, onUndo, onKeep, children }: { who: string; changes: number; onUndo: (() => void) | null; onKeep: () => void; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-brand-soft bg-brand-subtle" data-testid="outside-change">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-xs text-strong">
        <p className="min-w-0 flex-1">
          {who} changed this draft{changes ? `: ${changes} ${changes === 1 ? "thing" : "things"}` : ""}. Nothing live has changed.
        </p>
        {changes ? (
          <Button size="xs" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide" : "See what changed"}
          </Button>
        ) : null}
        {onUndo ? (
          <Button size="xs" variant="outline" onClick={onUndo}>
            Undo
          </Button>
        ) : null}
        <Button size="xs" variant="ghost" onClick={onKeep}>
          Keep it
        </Button>
      </div>
      {open ? <div className="max-h-72 overflow-y-auto px-4 pb-3">{children}</div> : null}
    </div>
  );
}

/** The editor's own width: the chat beside the page takes from it, so the screen's width isn't what counts. */
function useWidth(ref: React.RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(Math.round(element.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
