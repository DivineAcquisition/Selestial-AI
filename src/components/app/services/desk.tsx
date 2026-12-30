"use client";

/**
 * One service on the desk: what is on screen, whether it can be changed right now, and the saving behind it. Every page and window
 * of a service reads this, so a change made on one shows on the others at once.
 *
 * Edits land on screen at once and are saved after a short pause, naming the revision they started from. If someone (a person, or
 * Selestial) saved first, the save is refused and both versions are kept until the person chooses. A newer draft from elsewhere is
 * adopted by itself only when nothing here is unsaved, so Selestial's edits appear without ever replacing what a person is typing.
 */
import { useMutation } from "convex/react";
import { useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { SaveIndicator } from "@/components/app/save-indicator";
import { messageOf } from "@/lib/app/request-error";
import type { View } from "@/lib/app/service-words";
import { olderPlace, partPath, PARTS, WINDOWS, type PartId, type WindowId } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Costs } from "../../../../convex/lib/services/profit";
import type { Spec } from "../../../../convex/lib/services/spec";
import { canonical, describeChanges, keptTemplateAmounts, type KeptAmount } from "../../../../convex/lib/services/store";
import { TEMPLATES } from "../../../../convex/lib/services/templates";
import { gapsOf, type Gap } from "./gaps";

export type SaveState = { kind: "saved"; at: number } | { kind: "saving" } | { kind: "unsaved" } | { kind: "conflict"; by: string; at: number; revision: number } | { kind: "error"; message: string };
/** Why nothing can be typed right now: not theirs to change, live until they press Change it, sent for the Owner's yes, or two versions to pick from. */
export type Lock = "read" | "live" | "waiting" | "conflict" | null;
export type Edit = (change: (spec: Spec) => Spec) => void;

export type Desk = {
  view: View;
  costs: Costs | null;
  /** What is on screen: the draft for someone who can change it, otherwise what is live. */
  spec: Spec;
  live: Spec | null;
  lock: Lock;
  editing: boolean;
  edit: Edit;
  /** Starts a draft of what is live, or takes the lock off one that was sent. */
  start: () => Promise<void>;
  state: SaveState | null;
  dirty: boolean;
  revision: number | null;
  settle: () => Promise<number | null>;
  /** Two people changed it: keep what is on screen, or take what was saved. */
  keepMine: () => void;
  loadTheirs: () => void;
  /** What is different from the live version, in words. Everything, for a service that was never live. */
  changes: string[];
  gaps: Gap[];
  /** Amounts still the template's examples. */
  kept: KeptAmount[];
  part: PartId | null;
  open: WindowId | null;
  href: (part?: PartId | null, open?: WindowId | null) => string;
  /** `words` are put in Selestial's box, never sent. */
  go: (part?: PartId | null, open?: WindowId | null, words?: string) => void;
  close: () => void;
  words: { text: string; n: number };
};

const DeskValue = createContext<Desk | null>(null);
export function useDesk(): Desk {
  const desk = useContext(DeskValue);
  if (!desk) throw new Error("A service's pages are drawn inside its desk.");
  return desk;
}

const pick = <T extends string>(list: readonly T[], value: string | null | undefined): T | null => (value && (list as readonly string[]).includes(value) ? (value as T) : null);

/** Which page of the service is open, and which window over it. Both are in the address, so Back works and a link can open them. */
function usePlace(serviceId: string) {
  const router = useRouter();
  const params = useSearchParams();
  const part = pick(PARTS, params?.get("part"));
  const open = pick(WINDOWS, params?.get("open"));
  const href = useCallback((next?: PartId | null, window?: WindowId | null) => partPath(serviceId, next, window), [serviceId]);
  const [words, setWords] = useState({ text: "", n: 0 });
  const go = useCallback(
    (next?: PartId | null, window?: WindowId | null, text?: string) => {
      if (text !== undefined) setWords((last) => ({ text, n: last.n + 1 }));
      router.push(href(next, window), { scroll: !window });
    },
    [href, router],
  );
  const close = useCallback(() => router.push(href(part), { scroll: false }), [href, part, router]);
  // An address from before these pages (a section of one long page, a panel beside it) opens the page that does it now.
  useEffect(() => {
    const older = params ? olderPlace(window.location.hash, params) : null;
    if (older) router.replace(href(older.part, older.open));
  }, [href, params, router]);
  return useMemo(() => ({ part, open, href, go, close, words }), [close, go, href, open, part, words]);
}

const none = async () => null;
const nothing = () => undefined;

/** The service as this person may use it: open to change while there is a draft, otherwise as it is live. */
export function DeskProvider({ view, costs, children }: { view: View; costs: Costs | null; children: ReactNode }) {
  const place = usePlace(view.service.id);
  // After "Change it", the first thing that can be typed in gets the focus, as the button that had it is gone.
  const asked = useRef(false);
  const drafting = Boolean(view.draft && view.canDraft);
  useEffect(() => {
    if (!drafting || !asked.current) return;
    asked.current = false;
    document.querySelector<HTMLElement>("[data-service-part] :is(input, textarea, button):not(:disabled)")?.focus();
  }, [drafting]);
  const onStart = useCallback(() => {
    asked.current = true;
  }, []);
  if (view.draft && view.canDraft)
    return (
      <Draft key={view.service.id} view={view} draft={view.draft} costs={costs} place={place}>
        {children}
      </Draft>
    );
  return (
    <Reading view={view} costs={costs} place={place} onStart={onStart}>
      {children}
    </Reading>
  );
}

type Place = ReturnType<typeof usePlace>;

function Reading({ view, costs, place, onStart, children }: { view: View; costs: Costs | null; place: Place; onStart: () => void; children: ReactNode }) {
  const { companyId } = useCompany();
  const editLive = useMutation(api.services.editLive);
  const spec = view.live?.spec ?? null;
  const start = useCallback(async () => {
    onStart();
    await editLive({ companyId, serviceId: view.service.id });
  }, [companyId, editLive, onStart, view.service.id]);
  const value = useMemo<Desk | null>(
    () => (spec ? { view, costs, spec, live: spec, lock: view.canDraft ? "live" : "read", editing: false, edit: nothing, start, state: null, dirty: false, revision: null, settle: none, keepMine: nothing, loadTheirs: nothing, changes: [], gaps: [], kept: [], ...place } : null),
    [costs, place, spec, start, view],
  );
  return value ? <DeskValue.Provider value={value}>{children}</DeskValue.Provider> : null;
}

const PAUSE_MS = 900;

function Draft({ view, draft, costs, place, children }: { view: View; draft: NonNullable<View["draft"]>; costs: Costs | null; place: Place; children: ReactNode }) {
  const { companyId } = useCompany();
  const save = useMutation(api.services.saveDraft);
  const serviceId = view.service.id;
  const [spec, setSpec] = useState<Spec>(draft.spec);
  const [base, setBase] = useState({ revision: draft.revision, spec: draft.spec });
  const [seen, setSeen] = useState(draft.revision);
  const [state, setState] = useState<SaveState>({ kind: "saved", at: draft.updatedAt });
  const [unlocked, setUnlocked] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** What is on screen, what the server last had from here, and the revision it had it at. Read when a save starts, not when it was planned. */
  const latest = useRef({ spec: draft.spec, saved: canonical(draft.spec), revision: draft.revision, stopped: false });
  const queue = useRef<Promise<number | null>>(Promise.resolve(null));
  const dirty = canonical(spec) !== canonical(base.spec);

  // Someone else saved (Selestial, another tab, a teammate). With nothing unsaved here, show theirs at once.
  if (draft.revision !== seen) {
    setSeen(draft.revision);
    if (!dirty && draft.revision !== base.revision) {
      setBase({ revision: draft.revision, spec: draft.spec });
      setSpec(draft.spec);
      setState({ kind: "saved", at: draft.updatedAt });
    }
  }
  useEffect(() => {
    latest.current = { ...latest.current, revision: base.revision, saved: canonical(base.spec) };
  }, [base]);
  // What was adopted above is what a later edit starts from.
  useEffect(() => {
    if (!timer.current) latest.current.spec = spec;
  }, [spec]);

  /** One save at a time, each from what is on screen when its turn comes, so a slow save is never mistaken for someone else's. */
  const flush = useCallback((): Promise<number | null> => {
    const run = async (): Promise<number | null> => {
      const now = latest.current;
      if (now.stopped) return null;
      const next = now.spec;
      if (canonical(next) === now.saved) return now.revision;
      setState({ kind: "saving" });
      try {
        const result = await save({ companyId, serviceId, expectedRevision: now.revision, spec: next, step: draft.step });
        if (!result.ok) {
          latest.current.stopped = true;
          setState({ kind: "conflict", by: result.conflict.by, at: result.conflict.at, revision: result.conflict.revision });
          return null;
        }
        latest.current = { ...latest.current, revision: result.revision, saved: canonical(next) };
        setBase({ revision: result.revision, spec: next });
        setState(timer.current ? { kind: "unsaved" } : { kind: "saved", at: Date.now() });
        return result.revision;
      } catch (error) {
        setState({ kind: "error", message: messageOf(error) });
        return null;
      }
    };
    queue.current = queue.current.then(run, run);
    return queue.current;
  }, [companyId, draft.step, save, serviceId]);

  /** Saves anything waiting now. The revision the screen shows afterwards, or null when it couldn't save. */
  const settle = useCallback(async (): Promise<number | null> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    return flush();
  }, [flush]);

  // Closing the tab with something unsaved asks first; going to another page saves it on the way out.
  useEffect(() => {
    if (!dirty) return;
    const stop = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", stop);
    return () => window.removeEventListener("beforeunload", stop);
  }, [dirty]);
  const leave = useRef(flush);
  useEffect(() => {
    leave.current = flush;
  }, [flush]);
  useEffect(
    () => () => {
      if (!timer.current) return;
      clearTimeout(timer.current);
      timer.current = null;
      void leave.current();
    },
    [],
  );

  const waiting = view.waiting?.kind === "publish" && !view.waiting.moved ? view.waiting : null;
  const lock: Lock = state.kind === "conflict" ? "conflict" : waiting && !unlocked && !dirty ? "waiting" : null;

  const edit = useCallback<Edit>(
    (change) => {
      if (latest.current.stopped) return;
      const next = change(latest.current.spec);
      latest.current.spec = next;
      setSpec(next);
      setState((s) => (s.kind === "saving" ? s : { kind: "unsaved" }));
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        void flush();
      }, PAUSE_MS);
    },
    [flush],
  );
  const start = useCallback(async () => setUnlocked(true), []);
  const loadTheirs = useCallback(() => {
    latest.current = { spec: draft.spec, saved: canonical(draft.spec), revision: draft.revision, stopped: false };
    setSpec(draft.spec);
    setBase({ revision: draft.revision, spec: draft.spec });
    setState({ kind: "saved", at: draft.updatedAt });
  }, [draft]);
  const keepMine = useCallback(() => {
    if (state.kind !== "conflict") return;
    latest.current = { ...latest.current, revision: state.revision, saved: "", stopped: false };
    void flush();
  }, [flush, state]);

  const template = useMemo(() => TEMPLATES.find((t) => t.id === view.service.templateId)?.spec ?? null, [view.service.templateId]);
  const live = view.live?.spec ?? null;
  const changes = useMemo(() => (live && canonical(live) === canonical(spec) ? [] : describeChanges(live, spec)), [live, spec]);
  const gaps = useMemo(() => gapsOf(spec), [spec]);
  const kept = useMemo(() => (spec.illustrative && template ? keptTemplateAmounts(spec, template) : []), [spec, template]);
  const value = useMemo<Desk>(
    () => ({ view, costs, spec, live, lock, editing: lock === null, edit, start, state, dirty: dirty || state.kind === "saving", revision: base.revision, settle, keepMine, loadTheirs, changes, gaps, kept, ...place }),
    [base.revision, changes, costs, dirty, edit, gaps, keepMine, kept, live, loadTheirs, lock, place, settle, spec, start, state, view],
  );
  return <DeskValue.Provider value={value}>{children}</DeskValue.Provider>;
}

/** Saved, saving, or what went wrong. Nothing while there is nothing to save. */
export function Saved({ className }: { className?: string }) {
  const { state, settle } = useDesk();
  if (!state) return null;
  const at = state.kind === "conflict" || state.kind === "error" ? "attention" : state.kind;
  return (
    <span className={cn("flex items-center gap-2 text-sm", className)}>
      <SaveIndicator state={at} saved="Saved" detail={state.kind === "conflict" ? "two versions" : state.kind === "error" ? state.message : null} className="text-sm" />
      {state.kind === "error" ? (
        <button type="button" onClick={() => void settle()} className="cursor-pointer font-semibold text-brand-700 underline underline-offset-4 dark:text-brand-300">
          Save again
        </button>
      ) : null}
    </span>
  );
}
