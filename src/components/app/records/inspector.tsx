"use client";

/**
 * One record opened from its list (docs/ux/layout-system.md). Where the page has room it stands at the right of the list, which
 * keeps its place, its filters and the row in use. Where it hasn't, the same record takes the screen as a sheet with the way back
 * at its top. Closed, it takes no room at all. Which record is open is in the address, so Back closes it and a link opens it.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { RecordGuard } from "@/components/app/agentic/record-split";
import { FOCUS, WHITE } from "@/components/app/glass";
import { ChevronLeft, X } from "@/components/icons";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

import type { Agent } from "../../../../convex/lib/statuses";
import { Discard, type Unsaved } from "./unsaved";

/**
 * Whether the page has room for a record beside its list: the page's own width, so a folded sidebar and an open chat count.
 * Null until it is known, so nothing is drawn in the wrong place first.
 */
export function useRoom(): { room: boolean | null; marker: ReactNode } {
  // Kept as state and not a ref: a page that is still loading draws its marker later, and is measured when it does.
  const [node, setNode] = useState<HTMLSpanElement | null>(null);
  const [room, setRoom] = useState<boolean | null>(null);
  useEffect(() => {
    const page = node?.closest("main") ?? node?.parentElement;
    if (!node || !page) return;
    const read = () => setRoom(getComputedStyle(node).display !== "none");
    read();
    const watch = new ResizeObserver(read);
    watch.observe(page);
    return () => watch.disconnect();
  }, [node]);
  return { room, marker: <span ref={setNode} aria-hidden className="pointer-events-none absolute hidden @4xl/main:block" /> };
}

/** A row says which record it opens. Conversations had a name of their own for it first. */
const ROWS = "[data-record], [data-conversation]";
const idOf = (row: HTMLElement) => row.dataset.record ?? row.dataset.conversation;

/** Where the keyboard goes when a record closes: its row, or the one that took its place, or what the list says instead. */
function rowFor(list: HTMLElement | null, was: { id: string; index: number }): HTMLElement | null {
  if (!list) return null;
  const rows = [...list.querySelectorAll<HTMLElement>(ROWS)];
  return rows.find((row) => idOf(row) === was.id) ?? rows[Math.min(was.index, rows.length - 1)] ?? list.querySelector<HTMLElement>("[data-record-search]");
}

export const SPLIT = "@4xl/main:grid-cols-[minmax(0,1fr)_minmax(21.5rem,25.5rem)]";

const SPLIT_WIDE = "@4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]";

/**
 * The list with its open record. `bare` is for a record that draws its own top, with its own way to close. `sheet={false}` is for
 * a page that has a sheet of its own where there is no room.
 */
export function RecordSplitView({ openId, label, back, onClose, list, children, bare, sheet = true, room, marker, left, returnTo, focusIn, unsaved, wide, extra, flush }: { /** The record has columns of its own, so it has the larger share. */ wide?: boolean; /** What goes beside Close, such as a link to it. */ extra?: ReactNode; /** The record brings its own edges. */ flush?: boolean; openId: string | null; /** What one is, such as "Client". */ label: string; /** The list's name, for the way back. */ back: string; onClose: () => void; list: ReactNode; children: ReactNode; bare?: boolean; sheet?: boolean; room: boolean | null; marker: ReactNode; /** The open record isn't among the rows shown: why, and the way to see it there again. */ left?: { words: string; action?: { label: string; go: () => void } } | null; /** Where the keyboard goes back to, when the page knows better than the rows do: a pin on a map. */ returnTo?: (id: string) => HTMLElement | null; /** Takes the keyboard to what the record opens on. Its panel, unless told. */ focusIn?: () => void; /** Asks about words half written before the record goes. The page guards its own ways out with the same one. */ unsaved?: Unsaved }) {
  const listing = useRef<HTMLDivElement>(null);
  const aside = useRef<HTMLElement>(null);
  const was = useRef<{ id: string; index: number } | null>(null);
  const beside = Boolean(openId) && room === true;

  // Where the open one is among the rows, kept so closing it after it has left the list goes on to the next.
  useEffect(() => {
    if (!openId) return;
    const index = [...(listing.current?.querySelectorAll<HTMLElement>(ROWS) ?? [])].findIndex((row) => idOf(row) === openId);
    was.current = { id: openId, index: index >= 0 ? index : was.current?.id === openId ? was.current.index : 0 };
  });
  /** What was pressed to open it, for a list whose rows don't say which record they are. */
  const opener = useRef<HTMLElement | null>(null);
  const finish = useCallback(() => (was.current ? (returnTo?.(was.current.id) ?? rowFor(listing.current, was.current) ?? (opener.current?.isConnected ? opener.current : null)) : null), [returnTo]);
  // A record a person opens takes the keyboard to it, so it can be read and worked at once. One already open when the page
  // arrives, or moved to from inside itself, leaves the keyboard where it is.
  const shown = useRef(openId);
  useEffect(() => {
    const opened = !shown.current && openId;
    shown.current = openId;
    if (opened && listing.current?.contains(document.activeElement)) opener.current = document.activeElement as HTMLElement;
    if (!opened || !beside) return;
    if (focusIn) focusIn();
    else aside.current?.focus({ preventScroll: true });
  }, [openId, beside, focusIn]);
  const before = useRef(false);
  useEffect(() => {
    const closed = before.current && !beside && !openId;
    before.current = beside;
    if (!closed) return;
    const at = document.activeElement;
    // Somebody already working in the list, or anywhere else, is left where they are.
    if (at && at !== document.body) return;
    const row = finish();
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  }, [beside, openId, finish]);

  // As tall as what is left of the screen under the page's heading, so its last button is in sight without moving the page.
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    const node = listing.current;
    if (!node || !beside) return;
    const page = node.closest("main") ?? document.body;
    const read = () => setTop(Math.round(node.getBoundingClientRect().top + window.scrollY));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(page);
    return () => watch.disconnect();
  }, [beside]);

  // Escape closes what is open beside the list, after everything inside it has had its say: a form that puts itself away stops
  // it there, and one pressed in a dialog, a menu or a sheet over the page is theirs alone. In the list's search it clears that.
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = frame.current;
    if (!node || !beside) return;
    const press = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const at = event.target as HTMLElement | null;
      // Nowhere in particular counts as the page, as long as nothing is open over it.
      const nowhere = at === document.body && !document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
      if (!at || !(nowhere || node.contains(at)) || (!aside.current?.contains(at) && at.closest("input, textarea, select, [contenteditable=true]"))) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, [beside, onClose]);

  const body = openId ? (
    <>
      {unsaved?.asking ? <Discard asking={unsaved.asking} className="mx-4 mt-3" /> : null}
      {left ? (
        <p role="status" className="mx-4 mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-brand-500/[.07] px-3 py-2 text-sm text-strong dark:bg-brand-500/20">
          {left.words}
          {left.action ? (
            <button type="button" onClick={left.action.go} className={cn("min-h-8 rounded font-medium text-brand-700 underline underline-offset-4 dark:text-brand-300", FOCUS)}>
              {left.action.label}
            </button>
          ) : null}
        </p>
      ) : null}
      {/* Named as the page is, so what is drawn for a whole page lays itself out for the room it has here. */}
      <div className={cn("@container/main min-w-0 [overflow-wrap:anywhere]", bare ? "h-full" : flush ? "pb-(--record-clear,0px)" : "p-4 pb-[max(1.5rem,var(--record-clear,0px))]")} onFocusCapture={unsaved?.note}>
        {/* One that draws its own top moves from record to record itself, and keeps the keyboard on its own buttons. */}
        <RecordGuard key={bare ? label : openId} onClose={onClose}>
          {children}
        </RecordGuard>
      </div>
    </>
  ) : null;

  return (
    <div ref={frame} className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-4 @6xl/main:gap-5", beside && (wide ? SPLIT_WIDE : SPLIT))}>
      {marker}
      <div ref={listing} onClickCapture={unsaved?.holdList} className="min-w-0">
        {list}
      </div>
      {beside ? (
        <aside ref={aside} tabIndex={-1} aria-label={label} data-testid="record-panel" className={cn("top-app-sticky sticky min-w-0 overflow-hidden rounded-3xl outline-none", WHITE)}>
          <div
            style={{ "--record-top": top === null ? "var(--app-sticky-top)" : `max(var(--app-sticky-top), ${top}px)` } as CSSProperties}
            // The round Chat button floats over the page's corner, so the end of the record scrolls clear of it.
            className={cn("[--record-clear:var(--app-dock-clearance,0px)] [--record-room:max(26rem,calc(100dvh-var(--record-top)-var(--app-sticky-gap)-var(--app-bottom-bar)))]", bare ? "h-(--record-room)" : "max-h-(--record-room) overflow-y-auto overscroll-contain")}
          >
            {bare ? null : (
              <div className="flex items-center justify-between gap-2 px-4 pt-3.5">
                <p className="text-sm font-semibold text-strong">{label} details</p>
                <span className="ml-auto">{extra}</span>
                <button type="button" onClick={onClose} aria-label={`Close the ${label.toLowerCase()}`} className={cn("grid size-9 place-items-center rounded-xl border border-control text-strong hover:bg-state-hover pointer-coarse:size-11", FOCUS)}>
                  <X aria-hidden className="size-4" />
                </button>
              </div>
            )}
            {body}
          </div>
        </aside>
      ) : null}
      {sheet ? (
        <Sheet open={Boolean(openId) && room === false} onOpenChange={(next) => (next ? undefined : onClose())}>
          <SheetPopup side="right" showCloseButton={false} finalFocus={() => finish() ?? true} className="w-full max-w-none bg-background sm:max-w-xl" data-testid="record-sheet">
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex shrink-0 items-center gap-2 border-b border-border px-2 py-1.5">
                <button type="button" onClick={onClose} className={cn("inline-flex min-h-11 items-center gap-1 rounded-xl pr-3 pl-1.5 text-sm font-semibold text-strong hover:bg-state-hover", FOCUS)}>
                  <ChevronLeft aria-hidden className="size-4.5" /> {back}
                </button>
                <SheetTitle className="ml-auto pr-3 text-sm font-medium text-muted-foreground">{label} details</SheetTitle>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">{body}</div>
            </div>
          </SheetPopup>
        </Sheet>
      ) : null}
    </div>
  );
}

/** Whose next step it is. A suggestion asks for a yes, work under way is the agent's, and only what the record says is done is done. */
export type StepState = "suggestion" | "working" | "waiting" | "done" | "clear";
const SAID: Record<StepState, (who: string) => string> = { suggestion: (who) => `${who} suggests`, working: (who) => `${who} is on it`, waiting: () => "Waiting", done: () => "Done", clear: (who) => who };

/** Who is responsible, what comes next, and the one press for it. */
export function NextStep({ agent, name, state, title, children, action }: { agent?: Agent | null; /** The agent's name, or whose step it is when nobody's. */ name: string; state: StepState; title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <section aria-label="Next step" data-step={state} className="grid gap-3 rounded-2xl border border-brand-500/25 bg-brand-500/[.06] p-4 dark:bg-brand-500/15">
      <p className="flex items-center gap-2 text-sm font-semibold text-brand-700 dark:text-brand-200">
        {agent ? <AgentAvatar agent={agent} size="xs" /> : null}
        {SAID[state](name)}
      </p>
      <div>
        <p className="text-base leading-snug font-semibold tracking-[-0.02em] text-strong">{title}</p>
        {children ? <div className="mt-1 text-sm leading-relaxed text-muted-foreground">{children}</div> : null}
      </div>
      {action}
    </section>
  );
}
