"use client";

/**
 * Small pieces the setup workspace shares: the data it reads, status words, where a fact came from, and
 * how it saves. Status words are the real ones from the records (docs/recruiter/10-setup-workspace.md).
 */
import type { FunctionReturnType } from "convex/server";
import { useCallback, useState, useSyncExternalStore } from "react";

import { Check, CircleDashed, Info, Lightbulb, Pause, TriangleAlert } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

import type { api } from "../../../../convex/_generated/api";

export type Workspace = FunctionReturnType<typeof api.recruiterSetup.workspace>;
export type Setup = NonNullable<Extract<Workspace, { setup: unknown }>["setup"]>;
export type Known = Workspace["known"];
export type Role = NonNullable<Setup["role"]>;
export type Part = Role["parts"][number];
export type Tab = "role" | "application" | "messages" | "controls" | "brief";

export const TAB_LABELS: Record<Tab, string> = { role: "Hiring role", application: "Application", messages: "Messages", controls: "Recruiter controls", brief: "Setup brief" };

/** The words for an asset's state. "Ready to review" never means published. */
export const STATUS_WORDS: Record<string, { label: string; variant: "outline" | "info" | "warning" | "success" | "secondary" }> = {
  not_started: { label: "Not started", variant: "outline" },
  draft: { label: "Draft", variant: "secondary" },
  needs_info: { label: "Needs information", variant: "warning" },
  ready: { label: "Ready to review", variant: "info" },
  published: { label: "Published", variant: "success" },
  paused: { label: "Paused", variant: "outline" },
  optional: { label: "Optional", variant: "outline" },
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const entry = STATUS_WORDS[status] ?? STATUS_WORDS.draft;
  return (
    // A label can be a sentence ("Not connected. Optional: …"), so it wraps on a narrow screen instead of spilling.
    <Badge variant={entry.variant} size="default" className={label ? "h-auto max-w-full shrink whitespace-normal py-0.5 text-left" : undefined}>
      {status === "paused" ? <Pause aria-hidden /> : null}
      {label ?? entry.label}
    </Badge>
  );
}

const SOURCE_WORDS: Record<string, string> = { supplied: "Your answer", imported: "Imported", company: "Company profile", suggested: "Suggestion", missing: "Needs your input", optional: "Optional" };

/** Where a part of the role came from, so supplied, imported, suggested and missing are never mixed up. */
export function SourceChip({ state, note }: { state: string; note?: string | null }) {
  const Icon = state === "missing" ? TriangleAlert : state === "suggested" ? Lightbulb : state === "optional" ? CircleDashed : state === "imported" || state === "company" ? Info : Check;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium", state === "missing" ? "border-warning/40 bg-warning/8 text-warning-foreground" : state === "suggested" ? "border-brand-500/30 bg-brand-950 text-brand-300" : "border-border bg-muted/60 text-muted-foreground")} title={note ?? undefined}>
      <Icon className="size-3" aria-hidden />
      {state === "suggested" && note?.includes("accepted") ? "Suggestion, accepted" : (SOURCE_WORDS[state] ?? state)}
    </span>
  );
}

/** "Saved 2:14 pm", or "Saved just now". */
export function savedWords(at: number | null | undefined, now = Date.now()): string {
  if (!at) return "Not saved yet";
  if (now - at < 45_000) return "Saved just now";
  return `Saved ${new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

/** Runs a save, keeping the person's words on screen if it can't be done. */
export function useSaving() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ why: string; conflict: boolean } | null>(null);
  const run = useCallback(async <T extends { ok: boolean; why?: string; conflict?: boolean }>(work: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setProblem(null);
    try {
      const result = await work();
      if (!result.ok) setProblem({ why: result.why ?? "That couldn't be saved.", conflict: result.conflict === true });
      return result;
    } catch (caught) {
      const message = (caught as { data?: { message?: string } }).data?.message ?? (caught as Error).message ?? "That couldn't be saved.";
      setProblem({ why: /network|fetch|connect/i.test(message) ? "The connection dropped, so that wasn't saved. Your words are still here; try again." : message, conflict: false });
      return null;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, problem, run, clear: () => setProblem(null) };
}

export function Problem({ problem, onReview }: { problem: { why: string; conflict: boolean } | null; onReview?: () => void }) {
  if (!problem) return null;
  return (
    <p role="alert" className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/8 px-3 py-2 text-xs text-warning-foreground">
      <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{problem.why}</span>
      {problem.conflict && onReview ? (
        <button type="button" onClick={onReview} className="font-semibold underline underline-offset-2">
          Review the latest
        </button>
      ) : null}
    </p>
  );
}

/** Whether the viewport is the wide two-column layout. False on the server, so the first paint agrees. */
export function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia("(min-width: 1024px)");
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia("(min-width: 1024px)").matches,
    () => false,
  );
}

const listeners = new Set<() => void>();

/** A value kept in this browser only: a convenience (the split position), never state that matters. */
export function useLocalNumber(key: string, fallback: number): [number, (value: number) => void] {
  const read = () => {
    try {
      const stored = Number(window.localStorage.getItem(key));
      return Number.isFinite(stored) && stored > 0 ? stored : fallback;
    } catch {
      return fallback;
    }
  };
  const value = useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    read,
    () => fallback,
  );
  const save = useCallback(
    (next: number) => {
      try {
        window.localStorage.setItem(key, String(next));
      } catch {
        /* private window or blocked storage: the split just doesn't persist */
      }
      listeners.forEach((notify) => notify());
    },
    [key],
  );
  return [value, save];
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}
