"use client";

/**
 * HQ › Sales: whether messages go out and the emergency stop (drawn by the HQ shell on every page), and the small
 * pieces the pages share. Showing a control is a courtesy: every read and write is checked again on the server
 * against the Growth capabilities (convex/lib/support/catalog.ts).
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { AlertTriangle, PauseCircleIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

const MODE_WORDS = { off: "Automation off", dry_run: "Dry run: nothing is sent", live: "Live sending" } as const;

export type SendingStatus = NonNullable<ReturnType<typeof useQuery<typeof api.growthSettings.status>>>;

/** What automation is doing now, and the button that stops every message. Stopping needs growth.edit. */
export function SendingControl({ status, className }: { status: SendingStatus; className?: string }) {
  const stop = useMutation(api.growthSettings.stopAll);
  const { run, busy, error } = useRun();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (status.stopped) return null;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <Badge variant={status.automation === "live" ? "success" : status.automation === "dry_run" ? "info" : "outline"}>{MODE_WORDS[status.automation]}</Badge>
      {status.can.stop ? (
        <Button size="xs" variant="ghost" className="text-destructive-foreground" onClick={() => setOpen(true)}>
          <PauseCircleIcon className="size-3.5" aria-hidden /> Stop all sending
        </Button>
      ) : null}
      <Modal open={open} onClose={() => setOpen(false)} title="Stop all sending" description="Every sales text and email is held at once, a person’s own included, until someone lifts the stop.">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await stop({ reason });
              setReason("");
              setOpen(false);
            });
          }}
        >
          <label className="grid gap-1.5 text-sm font-medium text-strong">
            Why (shown to everyone)
            <Input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
          </label>
          <FormError message={error} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" type="submit" variant="destructive-outline" disabled={busy}>
              Stop now
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

/** Shown across the top of every page while the stop is on. Lifting it needs growth.publish. */
export function StoppedBanner({ status }: { status: SendingStatus }) {
  const resume = useMutation(api.growthSettings.resumeAll);
  const { run, busy, error } = useRun();
  if (!status.stopped) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-destructive/45 bg-destructive/8 px-4 py-3 text-sm">
      <AlertTriangle className="size-4 text-destructive-foreground" aria-hidden />
      <p className="min-w-0 flex-1 text-strong">
        <span className="font-semibold">Every sales message is stopped.</span> {status.stopped.reason}. Nothing goes out, a person&apos;s message included, until the stop is lifted.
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
