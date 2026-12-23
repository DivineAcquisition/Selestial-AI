"use client";

/**
 * The connections that matter for what the Owner chose, each with what it enables and its real, checked state from the
 * integrations registry (convex/integrations.ts overview). Only connections that exist are listed; one Selestial can't
 * offer yet has no button and names what to do instead. None is required: drafts are prepared without any of them.
 */
import { useQuery } from "convex/react";

import { relative } from "@/components/app/activation/shared";
import { StatusPill, type StatusTone } from "@/components/app/agentic/status";
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { ArrowUpRight, ChevronDown } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import { connectionsFor } from "../../../../convex/lib/setup/path";
import type { Priority } from "../../../../convex/lib/setup/schema";

/** Setup's connection → the registry's card. */
const CARD: Record<string, string> = { "google-calendar": "google-calendar", gmail: "gmail", "google-business": "google-business-profile", "google-ads": "google-ads", quo: "quo", stripe: "stripe", "google-drive": "google-drive", texting: "texting-number", quickbooks: "quickbooks-online" };
type State = "connected" | "in_progress" | "ready" | "not_set_up";
const LOOK: Record<State, { tone: StatusTone; label: string }> = { connected: { tone: "done", label: "Connected" }, in_progress: { tone: "attention", label: "Not finished" }, ready: { tone: "neutral", label: "Not connected" }, not_set_up: { tone: "neutral", label: "Not available yet" } };
/** What to do without it. */
const MANUAL: Record<string, string> = {
  "google-calendar": "Add visits on the Schedule page, or import a file.",
  gmail: "Add applicants by hand in Recruiter.",
  "google-business": "Paste your review link in Retention’s Playbook.",
  "google-ads": "Add inquiries by hand in Sales.",
  quo: "Selestial can text from its own number instead.",
  stripe: "Record payments by hand in Revenue.",
  "google-drive": "Upload the files you need instead.",
  texting: "Agents still prepare messages; you send them yourself.",
  quickbooks: "Export invoices as a file from Revenue.",
};

export function Connections({ priority, secondary, onLeave, open = false }: { priority: Priority; secondary: Priority[]; onLeave: (href: string) => void; open?: boolean }) {
  const { companyId } = useCompany();
  const now = useNow();
  const live = useQuery(api.integrations.overview, { companyId });
  const rows = connectionsFor(priority, secondary, 5);
  if (!rows.length) return null;
  const cards = live?.live as Record<string, { state: State; detail: string | null; notice: { words?: string } | string | null; lastSuccessAt: number | null }> | undefined;
  return (
    <details className="group rounded-2xl border border-border bg-white" open={open || undefined}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-2xl px-4 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
        Connect your tools <span className="text-xs font-normal text-muted-foreground">Optional. Drafts are prepared without them.</span>
        <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <ul className="grid gap-2 border-t border-border p-3 sm:grid-cols-2">
        {rows.map((row) => {
          const card = cards?.[CARD[row.id] ?? row.id];
          const look = card ? LOOK[card.state] : null;
          const available = card ? card.state !== "not_set_up" : true;
          return (
            <li key={row.id} className="grid content-start gap-1.5 rounded-xl border border-border px-3.5 py-3 text-sm" data-connection={row.id}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 font-medium text-strong">{row.title}</span>
                {look ? <StatusPill tone={look.tone} label={card?.state === "in_progress" && card.detail === "Reconnect needed" ? "Reconnect needed" : look.label} /> : live === undefined ? <Skeleton className="h-5 w-20" /> : null}
              </div>
              <span className="text-muted-foreground">{row.does}</span>
              {card?.detail && card.detail !== "Reconnect needed" ? <span className="text-xs text-muted-foreground">{card.detail}</span> : null}
              {card?.lastSuccessAt && now ? <span className="text-xs text-muted-foreground">Last read {relative(card.lastSuccessAt, now)}</span> : null}
              {card && available ? (
                <Button variant="outline" size="sm" className="min-h-11 justify-self-start sm:min-h-8" onClick={() => onLeave(row.href)}>
                  {card.state === "connected" ? "Open" : card.state === "in_progress" ? (card.detail === "Reconnect needed" ? "Reconnect" : "Finish setting up") : "Connect"}
                  <ArrowUpRight aria-hidden className="size-3.5" />
                </Button>
              ) : card ? (
                <span className="text-xs text-strong">{MANUAL[row.id] ?? "Not available yet."}</span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="px-4 pb-3 text-xs text-muted-foreground">If a connection fails or you change your mind, setup carries on without it. Being connected isn’t permission to send: each agent still follows the choices below.</p>
    </details>
  );
}
