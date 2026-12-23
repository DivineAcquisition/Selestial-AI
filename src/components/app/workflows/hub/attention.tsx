"use client";

/** What is waiting on a person: why, for how many records, who can settle it, and the one next step. */
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";

import { EmptyState } from "@/components/app/agentic";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import type { api } from "../../../../../convex/_generated/api";

export type Needs = FunctionReturnType<typeof api.workflowStudio.attention>;
const KIND: Record<Needs[number]["kind"], { label: string; tone: "warning" | "error" | "info" | "outline" }> = {
  decision: { label: "Needs a decision", tone: "warning" },
  approval: { label: "Waiting for approval", tone: "info" },
  blocked: { label: "Something is missing", tone: "error" },
  held: { label: "On hold", tone: "warning" },
  waiting_agent: { label: "Agent paused", tone: "warning" },
  conflict: { label: "Another workflow has it", tone: "outline" },
};

export function Attention({ needs }: { needs: Needs | undefined }) {
  if (needs === undefined) return <Skeleton className="h-48 rounded-2xl" />;
  if (!needs.length) return <EmptyState caughtUp title="Nothing needs you" detail="When a step can’t go on, needs your approval or something it uses is disconnected, it shows up here." />;
  return (
    <ul className="grid gap-3" aria-label="What needs a person">
      {needs.map((need) => (
        <li key={need.key} className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <div className="grid min-w-0 gap-1 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              <Badge variant={KIND[need.kind].tone}>{KIND[need.kind].label}</Badge>
              <span className="font-medium break-words text-strong">{need.workflow}</span>
            </p>
            <p className="break-words text-strong">{need.words}</p>
            <p className="text-xs text-muted-foreground">
              {need.records ? `${need.records}${need.more ? "+" : ""} ${need.records === 1 ? "record" : "records"}` : "No records inside now"}
              {need.runs.length ? `: ${need.runs.map((run) => run.label).slice(0, 3).join(", ")}${need.records > 3 ? " and others" : ""}` : ""} · {need.who} can settle this
            </p>
          </div>
          <div>
            <Button size="sm" variant="outline" render={<Link href={need.next.href} />}>
              {need.next.label}
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
