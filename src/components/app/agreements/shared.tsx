"use client";

import { StatusPill, type StatusTone } from "@/components/app/agentic/status";
import { Lock } from "@/components/icons";
import { ACCESS, LIFECYCLE, READINESS, WORKFLOW, type Tone } from "@/lib/app/agreements";
import { cn } from "@/lib/utils";

const TONE: Record<Tone, StatusTone> = { neutral: "neutral", info: "info", warning: "attention", success: "done", error: "failed" };

/** An agreement or knowledge state in the shared StatusPill: an icon and words, never colour alone. */
export function ToneBadge({ tone, children, title, icon }: { tone: Tone; children: React.ReactNode; title?: string; icon?: typeof Lock }) {
  return <StatusPill tone={TONE[tone]} label={children} title={title} icon={icon} />;
}

export function WorkflowBadge({ workflow }: { workflow: string }) {
  const look = WORKFLOW[workflow] ?? { label: workflow, tone: "neutral" as const, meaning: "" };
  return (
    <ToneBadge tone={look.tone} title={look.meaning}>
      {look.label}
    </ToneBadge>
  );
}

export function LifecycleBadge({ status }: { status: string }) {
  if (status === "none") return null;
  const look = LIFECYCLE[status] ?? { label: status, tone: "neutral" as const };
  return <ToneBadge tone={look.tone}>{look.label}</ToneBadge>;
}

export function ReadinessBadge({ readiness }: { readiness: string }) {
  const look = READINESS[readiness];
  return (
    <ToneBadge tone={readiness === "specialist_review" ? "warning" : readiness === "template" ? "success" : "info"} title={look?.meaning}>
      {look?.label ?? readiness}
    </ToneBadge>
  );
}

export function AccessBadge({ access }: { access: string }) {
  if (access === "company") return null;
  return (
    <ToneBadge tone="neutral" icon={Lock} title={ACCESS[access]}>
      {access === "restricted" ? "Owner only" : "Owners & Managers"}
    </ToneBadge>
  );
}

export function Notice({ tone = "info", children, className }: { tone?: "info" | "warning" | "error"; children: React.ReactNode; className?: string }) {
  const style = tone === "error" ? "border-destructive/30 bg-destructive/5" : tone === "warning" ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15" : "border-border bg-muted/50";
  return (
    <p role={tone === "info" ? "note" : "alert"} className={cn("rounded-xl border px-3.5 py-2.5 text-sm text-strong", style, className)}>
      {children}
    </p>
  );
}
