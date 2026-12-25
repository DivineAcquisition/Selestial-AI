"use client";

/**
 * "Review your workspace": a private preview for every outcome the Owner chose, made from their own details. The first one
 * is open; the rest open in place. Each shows what its agent will make, where the details came from, what is still open,
 * what it won't do, and the way to change it. Nothing here is a record, and it is marked as a preview throughout.
 */
import { useState } from "react";

import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { ChevronDown, PenLine } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import type { FunctionReturnType } from "convex/server";
import type { api } from "../../../../convex/_generated/api";
import { OUTCOMES } from "../../../../convex/lib/setup/outcomes";

type Preview = NonNullable<FunctionReturnType<typeof api.setup.preview>>;
type Row = Preview["selections"][number];

const COVERAGE: Record<Row["state"], (row: Row) => string> = {
  prepared: (row) => (row.planName ? `With ${row.planName}` : "On your plan"),
  needs_plan: (row) => (row.planName ? `Needs ${row.planName}` : "Not available today"),
  paused: () => "Paused",
  deferred: () => "Set aside",
};

function PreviewCard({ row, open, onToggle, onEdit, onAside }: { row: Row; open: boolean; onToggle: () => void; onEdit: (step: Row["editStep"]) => void; onAside: (row: Row) => void }) {
  const id = `preview-${row.outcome}`;
  return (
    <li className={cn("rounded-2xl border", open ? "border-brand-500/35 bg-brand-subtle" : "border-border bg-card")}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className="flex w-full items-start gap-3 rounded-2xl px-4 py-3.5 text-left focus-visible:outline-2 focus-visible:outline-brand-500">
        <AgentAvatar agent={OUTCOMES[row.outcome].agent as AgentId} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-strong">{row.title}</span>
            {row.primary ? <span className="text-2xs font-semibold text-brand-700">First</span> : null}
            <span className={cn("rounded-full px-2 py-0.5 text-2xs font-medium", row.state === "prepared" ? "bg-state-selected text-brand-700" : "bg-muted text-muted-foreground")}>{COVERAGE[row.state](row)}</span>
          </span>
          <span className="mt-0.5 block text-sm text-muted-foreground">{row.makes}</span>
        </span>
        <ChevronDown className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
      </button>
      {open ? (
        <div id={id} className="grid gap-3 px-4 pb-4">
          {row.sections.length ? (
            <>
              <p className="text-xs font-semibold text-brand-700">Preview from your details</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {row.sections.map((section) => (
                  <div key={section.heading} className={cn("rounded-xl border border-border bg-card px-3.5 py-3", section.heading === "Draft message" && "sm:col-span-2")}>
                    <h4 className="text-xs font-semibold text-muted-foreground">{section.heading}</h4>
                    <ul className="mt-1.5 grid gap-1 text-sm break-words text-strong">
                      {section.lines.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </>
          ) : null}
          {row.decisions.length ? (
            <div className="rounded-xl bg-warning/10 px-3.5 py-3 text-sm">
              <p className="font-medium text-strong">{row.decisions.length === 1 ? "1 decision still open" : `${row.decisions.length} decisions still open`}</p>
              <ul className="mt-1 grid list-disc gap-0.5 pl-4 text-muted-foreground">
                {row.decisions.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {row.uses.length ? (
            <dl className="grid gap-1 text-xs text-muted-foreground">
              {row.uses.map((use) => (
                <div key={use.label} className="flex flex-wrap gap-x-1.5">
                  <dt className="font-medium text-strong">{use.label}:</dt>
                  <dd className="min-w-0 break-words">{use.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          <p className="text-xs text-muted-foreground">{row.limits.join(" ")}</p>
          <div className="flex flex-wrap gap-2">
            {row.state !== "deferred" ? (
              <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => onEdit(row.editStep)}>
                <PenLine aria-hidden />
                Edit details
              </Button>
            ) : null}
            {!row.primary ? (
              <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={() => onAside(row)}>
                {row.state === "deferred" ? "Take it up again" : "Set aside for later"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

export function SelectionPreview({ preview, stale, onEdit, onAside }: { preview: Preview | null | undefined; stale: boolean; onEdit: (step: Row["editStep"]) => void; onAside: (row: Row) => void }) {
  const [open, setOpen] = useState<string | null>("first");
  if (preview === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  if (!preview) return null;
  return (
    <section className="grid gap-3" aria-label="Your preview">
      {stale ? (
        <p className="rounded-xl bg-muted/50 px-3 py-2 text-xs text-strong" role="status">
          Updating the preview with your latest answers…
        </p>
      ) : null}
      <ul className="grid gap-2.5">
        {preview.selections.map((row) => (
          <PreviewCard key={row.outcome} row={row} open={open === row.outcome || (open === "first" && row.primary)} onToggle={() => setOpen(open === row.outcome || (open === "first" && row.primary) ? null : row.outcome)} onEdit={onEdit} onAside={onAside} />
        ))}
      </ul>
    </section>
  );
}
