"use client";

/**
 * What Prospector can do right now, area by area, from the one readiness result the server computes
 * (convex/lib/prospector/readiness.ts): the status, the reason, who resolves it and the next step. A status the
 * server couldn't establish shows as Unknown; nothing here is inferred on the client.
 */
import Link from "next/link";

import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { CheckCircle2, Clock, Info, TriangleAlert } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

export type ReadinessView = {
  checkedAt: number;
  works: string;
  can: { draft: boolean; find: boolean; import: boolean; verify: boolean; send: boolean; book: boolean };
  checks: { area: string; label: string; status: string; reason: string; next: { label: string; href?: string } | null; owner: string; checkedAt: number; note?: string }[];
};

export const STATUS_WORDS: Record<string, { label: string; tone: "success" | "warning" | "info" | "outline" | "error" }> = {
  ready: { label: "Ready", tone: "success" },
  limited: { label: "Limited", tone: "info" },
  needs_setup: { label: "Needs setup", tone: "warning" },
  waiting_on_selestial: { label: "Waiting on Selestial", tone: "outline" },
  paused: { label: "Paused", tone: "warning" },
  unavailable: { label: "Unavailable", tone: "error" },
  unknown: { label: "Unknown", tone: "outline" },
};

const PARTY_WORDS: Record<string, string> = { owner: "The Owner resolves this", manager: "An Owner or manager resolves this", selestial: "Selestial resolves this; nothing for you to do", nobody: "" };

/** Adds where to come back to, so a fix made elsewhere returns here and readiness is read again. */
export function withReturn(href: string, back: string): string {
  if (href.includes("return=")) return href;
  return `${href}${href.includes("?") ? "&" : "?"}return=${encodeURIComponent(back)}`;
}

export function ReadinessList({ readiness, back, compact = false }: { readiness: ReadinessView; back: string; compact?: boolean }) {
  const { timezone } = useCompany();
  const now = useNow();
  return (
    <div className="grid gap-3">
      <ul className="grid gap-2" aria-label="What Prospector can do now">
        {readiness.checks.map((check) => {
          const words = STATUS_WORDS[check.status] ?? STATUS_WORDS.unknown!;
          const Icon = check.status === "ready" ? CheckCircle2 : check.status === "waiting_on_selestial" || check.status === "unknown" ? Clock : check.status === "limited" ? Info : TriangleAlert;
          return (
            <li key={check.area} className={cn("grid gap-1 rounded-xl border border-border bg-background/60 px-3.5 py-3", compact && "py-2.5")}>
              <div className="flex flex-wrap items-center gap-2">
                <Icon className={cn("size-4 shrink-0", check.status === "ready" ? "text-success-foreground" : check.status === "limited" || check.status === "waiting_on_selestial" || check.status === "unknown" ? "text-muted-foreground" : "text-warning-foreground")} aria-hidden />
                <span className="text-sm font-medium text-strong">{check.label}</span>
                <Badge variant={words.tone} size="sm">
                  {words.label}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">{check.reason}</p>
              {!compact && check.note ? <p className="text-xs text-muted-foreground">{check.note}</p> : null}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {check.next?.href ? (
                  <Link className="text-sm font-medium text-brand-300 hover:underline" href={withReturn(check.next.href, back)}>
                    {check.next.label}
                  </Link>
                ) : check.next ? (
                  <span className="text-sm text-foreground">{check.next.label}</span>
                ) : null}
                {check.status !== "ready" && PARTY_WORDS[check.owner] ? <span>{PARTY_WORDS[check.owner]}.</span> : null}
                <span>Checked {whenLabel(check.checkedAt, now, timezone)}.</span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
