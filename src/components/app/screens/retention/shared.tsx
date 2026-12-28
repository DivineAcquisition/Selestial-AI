"use client";

/**
 * The words and marks every Retention screen shares (the rows themselves are in ./rows.tsx). A status is words with a mark,
 * never a colour alone, and nothing here is a score: "No known open issues" is a statement about the record.
 */
import { StatusPill as Pill, type StatusTone } from "@/components/app/agentic/status";
import type { FunctionReturnType } from "convex/server";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

import { CheckCircle2, CircleDashed, Eye, Hand, Hourglass, LightningIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

import type { api } from "../../../../../convex/_generated/api";

export type Overview = FunctionReturnType<typeof api.retentionAgent.overview>;
export type CaseCard = Overview["needsOwner"][number];
export type Status = CaseCard["status"];
export type Detail = FunctionReturnType<typeof api.retentionAgent.caseDetail>;
export type Signal = FunctionReturnType<typeof api.retentionAgent.signals>[number];
export type ActionRow = Detail["actions"][number];
export type Entry = Detail["timeline"][number];
export type Measure = FunctionReturnType<typeof api.retentionAgent.outcomes>["measures"][number];

export const RETENTION_PATH = "/app/agents/retention";
/** Dates the server writes as 2027-03-27 (an agreement's terms, a schedule's day), as a person says them. */
export const plainDates = (words: string) =>
  words.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (iso) => {
    const at = Date.parse(`${iso}T12:00:00Z`);
    return Number.isNaN(at) ? iso : new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  });
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const STATUS_LOOK: Record<Status, { icon: typeof Hand; tone: StatusTone; dot: string }> = {
  needs_attention: { icon: Hand, tone: "attention", dot: "bg-warning" },
  needs_context: { icon: CircleDashed, tone: "neutral", dot: "bg-muted-foreground" },
  action_underway: { icon: LightningIcon, tone: "info", dot: "bg-brand-500" },
  waiting_on_customer: { icon: Hourglass, tone: "neutral", dot: "bg-info" },
  monitoring: { icon: Eye, tone: "neutral", dot: "bg-info" },
  closed: { icon: CheckCircle2, tone: "neutral", dot: "bg-muted-foreground/50" },
};

/** A status as words with a mark. The words carry the meaning; the mark and tint only help the eye find it. */
export function StatusPill({ status, words, className }: { status: Status; words: string; className?: string }) {
  const look = STATUS_LOOK[status];
  return <Pill tone={look.tone} icon={look.icon} label={words} className={cn("whitespace-nowrap", className)} />;
}

const BASIS: Record<"fact" | "customer_stated" | "hypothesis", { label: string; tone: string }> = {
  fact: { label: "Fact", tone: "border-success/30 bg-success/10 text-success-foreground" },
  customer_stated: { label: "Customer said", tone: "border-brand-500/30 bg-brand-500/10 text-brand-300" },
  hypothesis: { label: "Hypothesis", tone: "border-dashed border-border bg-background text-muted-foreground" },
};

/** What a statement rests on. A hypothesis is drawn differently on purpose: it is never read as a fact. */
export function BasisTag({ basis }: { basis: "fact" | "customer_stated" | "hypothesis" }) {
  const look = BASIS[basis];
  return <span className={cn("inline-flex h-5 shrink-0 items-center rounded-md border px-1.5 text-2xs font-medium", look.tone)}>{look.label}</span>;
}

export function Flag({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "warn" | "danger" }) {
  return (
    <span className={cn("inline-flex h-5 items-center gap-1 rounded-md border px-1.5 text-2xs font-medium", tone === "danger" ? "border-destructive/30 bg-destructive/10 text-destructive-foreground" : tone === "warn" ? "border-warning/40 bg-warning/10 text-warning-foreground" : "border-border bg-muted text-muted-foreground")}>
      {children}
    </span>
  );
}

/** Opens one case in the panel over whatever Retention page the person is on, and keeps it in the address. */
export function useCaseParam() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get("case");
  const set = useCallback(
    (id: string | null) => {
      const next = new URLSearchParams(params.toString());
      if (id) next.set("case", id);
      else next.delete("case");
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );
  return { openId, open: (id: string) => set(id), close: () => set(null) };
}

export const STATE_WORDS: Record<Overview["state"], string> = { paused: "Paused", working: "Working", needs_you: "Waiting on you", waiting: "Waiting on customers", clear: "No open cases" };

/** What Selestial does not hold, said plainly where a number would otherwise be expected. */
export function NotConnected({ items }: { items: { key: string; title: string; words: string }[] }) {
  if (!items.length) return null;
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-xl border border-dashed border-border bg-card">
      {items.map((item) => (
        <li key={item.key} className="px-3.5 py-2 text-[13px] leading-snug text-muted-foreground">
          <span className="font-medium text-strong">{item.title}</span>, not connected. {item.words}
        </li>
      ))}
    </ul>
  );
}
