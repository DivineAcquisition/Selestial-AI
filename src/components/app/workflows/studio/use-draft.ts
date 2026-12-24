"use client";

/** One workflow's draft on this screen: the saving is lib/app/studio/session.ts, joined to Convex and this browser. */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { messageOf } from "@/lib/app/request-error";
import { phaseOf, type Kept } from "@/lib/app/studio/draft";
import { DraftSession, type Arrival, type Shelf } from "@/lib/app/studio/session";
import type { Point } from "@/lib/app/workflow-graph";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { Layout } from "../../../../../convex/lib/workflows/custom/types";

export type WorkflowView = FunctionReturnType<typeof api.workflowStudio.get>;

const arrivalOf = (view: WorkflowView): Arrival => ({ version: view.version, draft: { name: view.name, definition: view.draft }, via: view.updated.via, by: view.updated.by, mine: view.updated.mine });
/** Steps the Owner locked hold for everyone who can't publish. */
export const lockedFor = (view: WorkflowView): readonly string[] => (view.powers.includes("publish") ? [] : view.locked);

/** Unsaved changes, in this browser only, for a week at most. */
const KEEP_MS = 7 * 86_400_000;
function shelfFor(key: string): Shelf {
  return {
    read: () => {
      try {
        const kept = JSON.parse(window.localStorage.getItem(key) ?? "null") as Kept | null;
        return kept && Array.isArray(kept.edits) && Date.now() - kept.at < KEEP_MS ? kept : null;
      } catch {
        return null;
      }
    },
    write: (kept) => {
      try {
        if (kept) window.localStorage.setItem(key, JSON.stringify(kept));
        else window.localStorage.removeItem(key);
      } catch {
        // Private windows and full storage: the draft still saves to the server.
      }
    },
  };
}

export function useDraft(companyId: Id<"companies">, view: WorkflowView) {
  const send = useMutation(api.workflowStudio.edit);
  const [session] = useState(
    () => new DraftSession(arrivalOf(view), (version, edits) => send({ companyId, workflowId: view.id, version, edits }), shelfFor(`selestial:workflow:${companyId}:${view.id}`), messageOf, lockedFor(view)),
  );
  const state = useSyncExternalStore(session.subscribe, session.read, session.read);
  useEffect(() => session.arrive(arrivalOf(view), lockedFor(view)), [session, view]);
  useEffect(() => {
    const back = () => void session.retry();
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, [session]);
  const phase = phaseOf(state);
  // Leaving with something unsaved asks first. It is kept in this browser either way.
  useEffect(() => {
    if (phase === "saved") return;
    const stop = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", stop);
    return () => window.removeEventListener("beforeunload", stop);
  }, [phase]);
  // Leaving the page inside the app sends what is left.
  useEffect(() => () => void session.flush(), [session]);
  return { session, state, phase };
}

const LAYOUT_AFTER_MS = 800;
/** Where the steps sit and which branches are folded. Saved apart from the draft, so it never touches a test. */
export function useLayout(companyId: Id<"companies">, view: WorkflowView, canEdit: boolean) {
  const save = useMutation(api.workflowStudio.saveLayout);
  const [layout, setLayout] = useState<Layout>(view.layout);
  const [seen, setSeen] = useState(view.layoutVersion);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waiting = useRef<Layout | null>(null);
  const [dirty, setDirty] = useState(false);
  // Someone else arranged it, and nothing here is waiting to be saved: show theirs.
  if (view.layoutVersion !== seen) {
    setSeen(view.layoutVersion);
    if (!dirty) setLayout(view.layout);
  }
  const push = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = waiting.current;
    waiting.current = null;
    if (!next) return;
    // Losing an arrangement loses no work, so a failed save is left for the next move to carry.
    save({ companyId, workflowId: view.id, layout: next }).then(
      () => setDirty(Boolean(waiting.current)),
      () => undefined,
    );
  }, [companyId, save, view.id]);
  useEffect(() => push, [push]);
  const change = useCallback(
    (next: Layout) => {
      setLayout(next);
      if (!canEdit) return;
      setDirty(true);
      waiting.current = next;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(push, LAYOUT_AFTER_MS);
    },
    [canEdit, push],
  );
  return { layout, change } as const;
}
export type Positions = Record<string, Point>;
