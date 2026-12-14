"use client";

/**
 * Staff › Growth: the frame every Growth page sits in (its sub-navigation and the emergency stop), and the small
 * pieces the pages share. Showing a control is a courtesy: every read and write is checked again on the server
 * against the Growth capabilities (convex/lib/support/catalog.ts).
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { AlertTriangle, PauseCircleIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

export const GROWTH_TABS = [
  { href: "/staff/growth", label: "Overview" },
  { href: "/staff/growth/contacts", label: "Contacts" },
  { href: "/staff/growth/pipeline", label: "Pipeline" },
  { href: "/staff/growth/inbox", label: "Inbox" },
  { href: "/staff/growth/journeys", label: "Journeys" },
  { href: "/staff/growth/campaigns", label: "Campaigns" },
  { href: "/staff/growth/revenue", label: "Revenue" },
  { href: "/staff/growth/partners", label: "Partners" },
  { href: "/staff/growth/search", label: "Search" },
] as const;

function activeTab(path: string) {
  // Settings and Data rights are secondary: each has its own link, and no tab is current there.
  if (path.startsWith("/staff/growth/settings") || path.startsWith("/staff/growth/data-rights")) return null;
  let best: string | null = null;
  for (const tab of GROWTH_TABS) if ((path === tab.href || path.startsWith(`${tab.href}/`)) && (!best || tab.href.length > best.length)) best = tab.href;
  return best;
}

const MODE_WORDS = { off: "Automation off", dry_run: "Dry run: nothing is sent", live: "Live sending" } as const;

/** The stop and resume control. Stopping needs growth.edit; lifting it needs growth.publish. */
function StopControl({ status }: { status: NonNullable<ReturnType<typeof useQuery<typeof api.growthSettings.status>>> }) {
  const stop = useMutation(api.growthSettings.stopAll);
  const resume = useMutation(api.growthSettings.resumeAll);
  const { run, busy, error } = useRun();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (status.stopped) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-destructive/45 bg-destructive/8 px-4 py-3 text-sm">
        <AlertTriangle className="size-4 text-destructive-foreground" aria-hidden />
        <p className="min-w-0 flex-1 text-strong">
          <span className="font-semibold">Every Growth message is stopped.</span> {status.stopped.reason}. Nothing goes out, a person&apos;s message included, until the stop is lifted.
        </p>
        <FormError message={error} />
        {status.can.resume ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => resume({}))}>
            Lift the stop
          </Button>
        ) : null}
      </div>
    );
  }
  if (!status.can.stop) return null;
  if (!open)
    return (
      <Button size="xs" variant="ghost" className="text-destructive-foreground" onClick={() => setOpen(true)}>
        <PauseCircleIcon className="size-3.5" aria-hidden /> Stop all sending
      </Button>
    );
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await stop({ reason });
          setOpen(false);
        });
      }}
    >
      <Input aria-label="Why sending is stopped" placeholder="Why (shown to everyone)" value={reason} onChange={(e) => setReason(e.target.value)} className="h-8 w-56" autoFocus />
      <Button size="xs" type="submit" variant="destructive-outline" disabled={busy}>
        Stop now
      </Button>
      <Button size="xs" type="button" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
      <FormError message={error} />
    </form>
  );
}

export function GrowthFrame({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const status = useQuery(api.growthSettings.status, {});
  const active = activeTab(path);
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <nav aria-label="Growth" className="-mb-3 flex max-w-full gap-1 overflow-x-auto [scrollbar-width:none]">
          {GROWTH_TABS.map((tab) => {
            const on = tab.href === active;
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={on ? "page" : undefined}
                className={cn("shrink-0 border-b-2 px-3 pt-1 pb-3 text-sm whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-brand-500", on ? "border-brand-500 font-semibold text-strong" : "border-transparent text-muted-foreground hover:text-strong")}
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>
        <div className="flex flex-wrap items-center gap-2">
          {status && !status.stopped ? <Badge variant={status.automation === "live" ? "success" : status.automation === "dry_run" ? "info" : "outline"}>{MODE_WORDS[status.automation]}</Badge> : null}
          {status && !status.stopped ? <StopControl status={status} /> : null}
          <Link href="/staff/growth/data-rights" aria-current={path.startsWith("/staff/growth/data-rights") ? "page" : undefined} className="rounded-lg px-2 py-1 text-xs text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 aria-[current=page]:font-semibold aria-[current=page]:text-strong">
            Data rights
          </Link>
          <Link href="/staff/growth/settings" aria-current={path.startsWith("/staff/growth/settings") ? "page" : undefined} className="rounded-lg px-2 py-1 text-xs text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 aria-[current=page]:font-semibold aria-[current=page]:text-strong">
            Growth settings
          </Link>
        </div>
      </div>
      {status?.stopped ? <StopControl status={status} /> : null}
      {children}
    </div>
  );
}

// ── Shared words and pieces ─────────────────────────────────────────────────────────────────────

export const SOURCE_OPTIONS = [
  { value: "meta", label: "Meta ads" },
  { value: "loom", label: "Loom outreach" },
  { value: "facebook_group", label: "Facebook group" },
  { value: "referral", label: "Referral" },
  { value: "direct_outreach", label: "Direct outreach" },
  { value: "website", label: "Website" },
  { value: "booking", label: "Booking" },
  { value: "other", label: "Other" },
] as const;
export type SourceValue = (typeof SOURCE_OPTIONS)[number]["value"] | "import";

export const LEVEL_WORDS: Record<string, { label: string; variant: "success" | "info" | "outline" | "warning" }> = {
  high: { label: "High", variant: "success" },
  medium: { label: "Medium", variant: "info" },
  low: { label: "Low", variant: "warning" },
  unknown: { label: "Unknown", variant: "outline" },
};

export const IMPLEMENTATION_WORDS: Record<string, string> = {
  none: "Not started",
  scoping: "Scoping",
  scope_review: "Scope in review",
  scope_agreed: "Scope agreed",
  onboarding: "Onboarding",
  migrating: "Migrating",
  activating: "Activating",
  active: "Active",
  blocked: "Blocked",
};

export const CONSENT_WORDS: Record<string, { label: string; variant: "success" | "outline" | "error" }> = {
  granted: { label: "Opted in", variant: "success" },
  unknown: { label: "Not known", variant: "outline" },
  revoked: { label: "Opted out", variant: "error" },
};

/** Consent per channel, as a pair of small badges. Unknown is shown as unknown, never as permission. */
export function ConsentBadges({ consent }: { consent: { sms: string; email: string } | undefined }) {
  const of = (channel: "sms" | "email") => consent?.[channel] ?? "unknown";
  return (
    <span className="inline-flex flex-wrap gap-1">
      {(["sms", "email"] as const).map((channel) => {
        const words = CONSENT_WORDS[of(channel)] ?? CONSENT_WORDS.unknown!;
        return (
          <Badge key={channel} size="sm" variant={words.variant}>
            {channel === "sms" ? "Text" : "Email"}: {words.label}
          </Badge>
        );
      })}
    </span>
  );
}

export function money(cents: number | null | undefined, currency = "USD") {
  if (cents === null || cents === undefined) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: Math.abs(cents) >= 100_000 ? 0 : 2 }).format(cents / 100);
}

/** Start and end of today in the viewer's own time zone, for "calls today". */
export function today() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setHours(23, 59, 59, 999);
  return { dayStart: start.getTime(), dayEnd: end.getTime() };
}

/** A datetime-local value for an epoch, in local time. */
export function localInput(at: number) {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const selectClass = "h-9 rounded-lg border border-border bg-card px-2.5 text-sm text-strong focus-visible:outline-2 focus-visible:outline-brand-500";

/** A small section heading inside a panel. */
export function Kicker({ children, className }: { children: React.ReactNode; className?: string }) {
  return <h3 className={cn("text-[11px] font-semibold tracking-wide text-muted-foreground uppercase", className)}>{children}</h3>;
}
