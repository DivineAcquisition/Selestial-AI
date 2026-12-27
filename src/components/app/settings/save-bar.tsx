"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { CheckCircle2, TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/fields/confirm";
import { StickyBar } from "@/components/app/layout";
import { cn } from "@/lib/utils";

/**
 * The one save area of a Settings form. It stays at the bottom of the screen while there is something
 * to save, so it is always reachable, and sits in the page flow otherwise, so it never covers content.
 * It says what is happening in words: unsaved, saving, saved, or what went wrong and that the edits are kept.
 */
export function SaveBar({
  canEdit,
  dirty,
  saving,
  error,
  notice,
  problems = [],
  stale = false,
  staleMessage = "Someone else saved changes here after you started editing. Your edits are kept below. Discard them to see the latest version.",
  saveLabel = "Save changes",
  quiet = false,
  onSave,
  onDiscard,
}: {
  canEdit: boolean;
  dirty: boolean;
  saving: boolean;
  error: string | null;
  notice?: string | null;
  problems?: readonly string[];
  stale?: boolean;
  staleMessage?: string;
  saveLabel?: string;
  /** One line while there is nothing to save, on a page that is mostly read (a Playbook). */
  quiet?: boolean;
  onSave: () => void;
  onDiscard: () => void;
}) {
  if (!canEdit) return null;
  const blocked = problems.length > 0 || stale;
  // Nothing to save, nothing to say: one quiet line, so a page doesn't end in a bar with two dead buttons.
  if (quiet && !dirty && !saving && !error && !stale)
    return (
      <p role="status" aria-live="polite" className="px-1 text-sm text-muted-foreground">
        {notice ? (
          <span className="inline-flex items-center gap-1.5 text-success">
            <CheckCircle2 aria-hidden className="size-4" />
            {notice}
          </span>
        ) : (
          "All changes saved."
        )}
      </p>
    );
  return (
    // Sticky only while there is something to save; the agent chat button rises above it meanwhile.
    <StickyBar active={dirty} className={cn("grid gap-2 rounded-2xl border bg-card px-4 py-3 transition-shadow sm:px-5", dirty ? "border-brand-500/40 shadow-lg shadow-black/5" : "border-border")}>
      {stale ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-strong">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          {staleMessage}
        </p>
      ) : null}
      {dirty && problems.length > 0 ? (
        <div role="alert" className="text-sm text-destructive-foreground">
          <p className="font-medium">Fix {problems.length === 1 ? "this" : "these"} before saving:</p>
          <ul className="mt-0.5 grid list-disc gap-0.5 pl-5">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-destructive-foreground">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {error} <span className="text-muted-foreground">Your edits are still here.</span>
          </span>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="primary" size="sm" loading={saving} disabled={!dirty || blocked || saving} onClick={onSave}>
          {saving ? "Saving…" : saveLabel}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={!dirty || saving} onClick={onDiscard}>
          Discard changes
        </Button>
        <span role="status" aria-live="polite" className="text-xs text-muted-foreground">
          {saving ? "Saving your changes…" : error && dirty ? "Not saved. Your changes are still here." : stale && dirty ? "Newer changes are available." : dirty ? "You have unsaved changes." : notice ? (
            <span className="inline-flex items-center gap-1 text-success">
              <CheckCircle2 aria-hidden className="size-3.5" />
              {notice}
            </span>
          ) : "All changes saved."}
        </span>
      </div>
    </StickyBar>
  );
}

/**
 * The words beside a small form's own Save button, for a form too small for a SaveBar: saving, not saved
 * after a failure, unsaved, or saved. Shown in text, never by colour alone, and read out as it changes.
 */
export function SaveLine({ saving, dirty, saved, failed = false, savedWords = "Saved.", className }: { saving: boolean; dirty: boolean; saved: boolean; failed?: boolean; savedWords?: string; className?: string }) {
  return (
    <span role="status" aria-live="polite" className={cn("text-xs text-muted-foreground", className)}>
      {saving ? "Saving…" : failed && dirty ? "Not saved. Your changes are still here." : dirty ? "You have unsaved changes." : saved ? (
        <span className="inline-flex items-center gap-1 text-success">
          <CheckCircle2 aria-hidden className="size-3.5" />
          {savedWords}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Asks before unsaved edits are lost. Closing or reloading the tab gets the browser's own warning (the
 * only one a browser allows there). Following an in-app link opens Selestial's dialog instead, naming
 * what would be lost; "Leave without saving" continues to the link the person chose. `keeps` says which
 * in-app links are safe (for example, other Settings pages when the draft lives above them). History
 * buttons are left alone. Render the returned element once in the form.
 */
export function useUnsavedWarning(dirty: boolean, keeps: (target: URL) => boolean = () => false, what = "this page") {
  const router = useRouter();
  const [leaving, setLeaving] = useState<URL | null>(null);
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank" || link.hasAttribute("download")) return;
      let target: URL;
      try {
        target = new URL(link.href, window.location.origin);
      } catch {
        return;
      }
      const here = target.origin === window.location.origin && target.pathname === window.location.pathname && target.search === window.location.search;
      if (here || (target.origin === window.location.origin && keeps(target))) return;
      event.preventDefault();
      event.stopPropagation();
      setLeaving(target);
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, keeps]);
  return (
    <ConfirmDialog
      open={leaving !== null}
      options={{ title: "Leave without saving?", body: `Your changes to ${what} have not been saved. If you leave now they are lost.`, confirmLabel: "Leave without saving", cancelLabel: "Keep editing", tone: "danger" }}
      onCancel={() => setLeaving(null)}
      onConfirm={() => {
        const target = leaving;
        setLeaving(null);
        if (!target) return;
        if (target.origin !== window.location.origin) window.location.assign(target.href);
        else router.push(`${target.pathname}${target.search}${target.hash}`);
      }}
    />
  );
}

/**
 * A form's edits held apart from what is saved. The saved value keeps updating live; edits are never
 * replaced by it. If it changes while there are edits, the form is "stale": the edits are kept and the
 * person is told, instead of either side silently winning.
 */
export function useSavedDraft<T>(saved: T | undefined) {
  const [edits, setEdits] = useState<{ value: T; base: string } | null>(null);
  const savedJson = saved === undefined ? undefined : JSON.stringify(saved);
  const value = edits?.value ?? saved;
  const dirty = Boolean(edits && JSON.stringify(edits.value) !== edits.base);
  const stale = Boolean(edits && dirty && savedJson !== undefined && savedJson !== edits.base);
  const change = useCallback(
    (update: (current: T) => T) => {
      if (saved === undefined) return;
      setEdits((current) => ({ value: update(current?.value ?? saved), base: current?.base ?? JSON.stringify(saved) }));
    },
    [saved],
  );
  const reset = useCallback(() => setEdits(null), []);
  return { value, dirty, stale, change, reset };
}
