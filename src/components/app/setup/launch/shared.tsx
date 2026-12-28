"use client";

/** What the launch screens share: how a state is worded, one page frame, one section, and a link with copy and open. */
import Link from "next/link";
import type React from "react";

import { StatusPill, type StatusTone } from "@/components/app/agentic/status";
import { ArrowLeft, ArrowUpRight, Copy } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { copiedLabel, useCopy } from "@/lib/app/clipboard";
import { cn } from "@/lib/utils";

import type { FunctionReturnType } from "convex/server";
import type { api } from "../../../../../convex/_generated/api";
import type { ItemState, RowState } from "../../../../../convex/lib/launch/checklist";

export type Review = FunctionReturnType<typeof api.launch.review>;
export type Status = NonNullable<FunctionReturnType<typeof api.launch.status>>;
export type StatusItem = Status["rows"][number]["items"][number];

export const ITEM_TONE: Record<ItemState, StatusTone> = { queued: "neutral", working: "working", done: "done", held: "attention", needs_you: "attention", in_review: "info", waiting: "neutral", not_on_plan: "neutral", private: "neutral", failed: "failed", undone: "neutral" };
export const ROW_LOOK: Record<RowState, { tone: StatusTone; words: string }> = {
  ready: { tone: "done", words: "Ready" }, working: { tone: "working", words: "Working on it" }, partly: { tone: "info", words: "Partly ready" }, blocked: { tone: "attention", words: "Not ready yet" }, not_applicable: { tone: "neutral", words: "Not part of this" },
};

export function RowPill({ state }: { state: RowState }) {
  return <StatusPill tone={ROW_LOOK[state].tone} label={ROW_LOOK[state].words} />;
}

export function Frame({ eyebrow, title, lead, back, aside, children }: { eyebrow: string; title: string; lead: React.ReactNode; back: { label: string; href: string }; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <main className="mx-auto grid w-full max-w-4xl min-w-0 gap-5 px-4 py-6 sm:px-6 sm:py-8">
      <header className="grid gap-2">
        <Link href={back.href} className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded text-xs font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 sm:min-h-0">
          <ArrowLeft className="size-3.5" aria-hidden />
          {back.label}
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1 basis-72">
            <p className="text-xs font-medium text-brand-300">{eyebrow}</p>
            <h1 className="font-heading text-2xl tracking-tight break-words text-strong">{title}</h1>
          </div>
          {aside}
        </div>
        <div className="max-w-prose text-sm text-muted-foreground">{lead}</div>
      </header>
      {children}
    </main>
  );
}

export function Section({ id, title, lead, aside, children, className }: { id: string; title: string; lead?: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cn("glass-card grid min-w-0 scroll-mt-20 gap-3 rounded-2xl p-4 sm:p-5", className)}>
      <header className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1 basis-56">
          <h2 id={`${id}-title`} className="text-base font-semibold text-strong">
            {title}
          </h2>
          {lead ? <p className="text-sm text-muted-foreground">{lead}</p> : null}
        </div>
        {aside}
      </header>
      {children}
    </section>
  );
}

/** Copies text and says whether it worked. `label` names what is copied, for a screen reader. */
export function CopyText({ value, label, idle = "Copy" }: { value: string; label: string; idle?: string }) {
  const { state, copy } = useCopy();
  return (
    <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => void copy(value)} aria-label={state === "idle" ? `${idle} ${label}` : undefined}>
      <Copy className="size-3.5" aria-hidden />
      <span aria-live="polite">{copiedLabel(state, idle)}</span>
    </Button>
  );
}

/** An address people outside can open: the words on it, the address itself, copy and open. */
export function PublicLink({ title, url, note, children }: { title: string; url: string; note?: string | null; children?: React.ReactNode }) {
  return (
    <li className="grid min-w-0 gap-2 rounded-xl border border-border px-3.5 py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="min-w-0 basis-full">
          <span className="block text-sm font-medium text-strong">{title}</span>
          <span className="block text-xs break-all text-muted-foreground">{url.replace(/^https?:\/\//, "")}</span>
        </span>
        <CopyText value={url} label={`the ${title.toLowerCase()} link`} idle="Copy link" />
        <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" render={<a href={url} target="_blank" rel="noopener noreferrer" />} aria-label={`Open ${title.toLowerCase()} in a new tab`}>
          Open
          <ArrowUpRight className="size-3.5" aria-hidden />
        </Button>
      </div>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      {children}
    </li>
  );
}

export const when = (at: number, timezone?: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...(timezone ? { timeZone: timezone } : {}) }).format(new Date(at));
