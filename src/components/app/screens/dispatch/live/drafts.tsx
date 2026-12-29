"use client";

/**
 * Something typed in the open visit and not saved yet. A form says so with `useDraft`; whoever is about to close the
 * visit or open another asks first, so a note half written is never lost to a click elsewhere.
 */
import { createContext, useCallback, useContext, useEffect, useId, useRef } from "react";

type Report = (key: string, unsaved: boolean) => void;
const Drafts = createContext<Report>(() => undefined);
export const DraftsProvider = Drafts.Provider;

/** Where the open visit keeps count of its unsaved forms. */
export function useDrafts(): { report: Report; any: () => boolean } {
  const held = useRef(new Set<string>());
  const report = useCallback<Report>((key, unsaved) => {
    if (unsaved) held.current.add(key);
    else held.current.delete(key);
  }, []);
  return { report, any: useCallback(() => held.current.size > 0, []) };
}

export function useDraft(unsaved: boolean) {
  const report = useContext(Drafts);
  const key = useId();
  useEffect(() => {
    report(key, unsaved);
    if (!unsaved) return;
    const leaving = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", leaving);
    return () => {
      window.removeEventListener("beforeunload", leaving);
      report(key, false);
    };
  }, [key, report, unsaved]);
}

/** Escape in a form with nothing typed puts the form away. With something typed, the visit asks before it goes. */
export const escapeForm = (unsaved: boolean, close: () => void) => (event: React.KeyboardEvent) => {
  if (event.key !== "Escape" || event.nativeEvent.isComposing || unsaved) return;
  event.stopPropagation();
  close();
};
