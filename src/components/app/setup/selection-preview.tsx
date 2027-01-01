"use client";

/**
 * "Here's what they'll make": one sheet for each agent the Owner chose, on one line, marked ready or with the one thing it
 * waits for. Pressing a sheet opens the preview itself, made from the Owner's own details: where they came from, what is
 * still open, what the agent won't do, and the way to change it. Nothing here is a record.
 */
import { useState } from "react";

import { Modal } from "@/components/app/modal";
import { THREAD } from "@/components/art/threads";
import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { PenLine } from "@/components/icons";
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

/** In a word or two, what stands between this sheet and a draft. */
function standing(row: Row): { words: string; tone: "ready" | "open" | "off" } {
  if (row.state !== "prepared") return { words: COVERAGE[row.state](row), tone: "off" };
  if (row.decisions.length) return { words: row.decisions.length === 1 ? "1 thing still open" : `${row.decisions.length} things still open`, tone: "open" };
  return { words: "Ready to make", tone: "ready" };
}

function Sheet({ row, onOpen }: { row: Row; onOpen: () => void }) {
  const agent = OUTCOMES[row.outcome].agent as AgentId;
  const at = standing(row);
  const colour = THREAD[agent];
  return (
    <li className="relative">
      {/* This sheet's stretch of the line they all hang on. */}
      <span aria-hidden className="absolute inset-x-0 top-6 h-1" style={{ backgroundColor: colour, opacity: 0.55 }} />
      <button type="button" onClick={onOpen} className="group relative grid w-full justify-items-center px-2 text-center focus-visible:outline-none sm:px-3">
        <span className="relative z-10 inline-flex rounded-full bg-card" style={{ boxShadow: `0 0 0 3px ${colour}` }}>
          <AgentAvatar agent={agent} size="md" />
        </span>
        <span className={cn("-mt-5 grid w-full content-start gap-2.5 rounded-2xl border bg-card px-4 pt-10 pb-5 shadow-(--panel-shadow) transition-transform group-hover:-translate-y-1 group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-brand-500 motion-reduce:transform-none sm:px-5", at.tone === "off" ? "border-dashed border-border" : "border-border")} aria-hidden>
          {[70, 96, 84, 100, 62].map((width, i) => (
            <span key={i} className="block h-1.5 rounded-full" style={{ width: `${width}%`, backgroundColor: at.tone === "off" ? "var(--border)" : colour, opacity: i === 0 || at.tone === "off" ? 1 : 0.28 }} />
          ))}
        </span>
        <span className="mt-3 text-[15px] leading-tight font-semibold text-strong sm:text-base">{row.title}</span>
        <span className={cn("mt-1 text-[13px] font-medium", at.tone === "ready" ? "text-success-foreground" : at.tone === "open" ? "text-warning-foreground" : "text-muted-foreground")}>{at.words}</span>
      </button>
    </li>
  );
}

export function PreviewDetail({ row, onEdit, onAside }: { row: Row; onEdit: (step: Row["editStep"]) => void; onAside: (row: Row) => void }) {
  return (
    <div className="grid gap-3">
      {row.sections.length ? (
        <>
          <p className="text-xs font-semibold text-brand-700">Preview from your details</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {row.sections.map((section) => (
              <div key={section.heading} className={cn("rounded-xl white-box px-3.5 py-3", section.heading === "Draft message" && "sm:col-span-2")}>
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
        <div className="rounded-xl bg-brand-500/[.06] dark:bg-brand-500/15 px-3.5 py-3 text-sm">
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
  );
}

export function SelectionPreview({ preview, stale, onEdit, onAside }: { preview: Preview | null | undefined; stale: boolean; onEdit: (step: Row["editStep"]) => void; onAside: (row: Row) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  if (preview === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  if (!preview) return null;
  const row = preview.selections.find((item) => item.outcome === open) ?? null;
  return (
    <section className="grid gap-3" aria-label="Your preview">
      {stale ? (
        <p className="text-center text-sm text-muted-foreground" role="status">
          Updating with your latest answers…
        </p>
      ) : null}
      <ul className="mx-auto grid w-full grid-cols-2 gap-y-8 sm:flex sm:flex-wrap sm:justify-center sm:[&>li]:w-52">
        {preview.selections.map((item) => (
          <Sheet key={item.outcome} row={item} onOpen={() => setOpen(item.outcome)} />
        ))}
      </ul>
      <Modal open={row !== null} onClose={() => setOpen(null)} title={row?.title ?? ""} description={row?.makes}>
        {row ? (
          <PreviewDetail
            row={row}
            onEdit={(step) => {
              setOpen(null);
              onEdit(step);
            }}
            onAside={(item) => {
              setOpen(null);
              onAside(item);
            }}
          />
        ) : null}
      </Modal>
    </section>
  );
}
