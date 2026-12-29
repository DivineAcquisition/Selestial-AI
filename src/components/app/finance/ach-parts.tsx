"use client";

import { useState } from "react";

import { AlertTriangle, CheckCircle2, ChevronDown, CircleDashed, Clock, Hand } from "@/components/icons";
import { calendarDate, usd } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

/**
 * The pieces the bank transfer screens share: how each stage reads and looks, and the money a run needs. By the owner's
 * choice (December 29, 2026) these screens are violet and glass: no orange or green. An icon and words say what needs a
 * person; red is kept for pay that did not go through.
 */

export type Tone = "success" | "info" | "warning" | "muted" | "danger" | "progress";

/** One look per stage. "Sent" is never shown as paid: only the Owner's own confirmation is. */
export const STAGE_LOOK: Record<string, { label: string; tone: Tone }> = {
  scheduled: { label: "Scheduled", tone: "info" },
  checking_funds: { label: "Checking funds", tone: "progress" },
  processing: { label: "Processing", tone: "progress" },
  sent: { label: "Sent", tone: "info" },
  receipt_confirmed: { label: "Receipt confirmed", tone: "success" },
  needs_attention: { label: "Needs attention", tone: "warning" },
  partial: { label: "Partly sent", tone: "warning" },
  canceled: { label: "Canceled", tone: "muted" },
  failed: { label: "Not sent", tone: "danger" },
  returned: { label: "Returned", tone: "danger" },
  unknown: { label: "No answer yet", tone: "warning" },
};

const CHIP_ICON = { success: CheckCircle2, info: Clock, progress: Clock, warning: Hand, danger: AlertTriangle, muted: CircleDashed } as const;
/** A state in a word and an icon. */
export function Chip({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  const Icon = CHIP_ICON[tone];
  return (
    <span className={cn("inline-flex h-5.5 shrink-0 items-center gap-1 rounded-md border px-1.5 text-2xs font-medium whitespace-nowrap", tone === "danger" ? "border-destructive/25 bg-destructive/6 text-destructive-foreground" : tone === "muted" ? "border-border bg-muted/50 text-muted-foreground" : "border-brand-500/20 bg-brand-soft text-(--state-selected-ink)")}>
      <Icon className="size-3" aria-hidden /> {children}
    </span>
  );
}
/** Said wherever pretend money could be taken for real money. */
export const Sandbox = ({ words = "Sandbox" }: { words?: string }) => <span className="inline-flex items-center rounded-full border border-brand-500/25 bg-brand-soft px-2 py-px text-xs font-semibold text-(--state-selected-ink)">{words}</span>;

/** The glass the cards are made of, in light and dark. */
export const GLASS =
  "border border-white/80 bg-[radial-gradient(75%_90%_at_100%_0%,rgb(140_104_250/.24),transparent_70%),linear-gradient(155deg,rgb(255_255_255/.94),rgb(238_232_255/.8))] shadow-[inset_0_1px_0_#fff,0_0_0_1px_rgb(104_56_239/.13),0_22px_34px_-26px_rgb(74_32_200/.5)] backdrop-blur-xl dark:border-white/10 dark:bg-[radial-gradient(75%_90%_at_100%_0%,rgb(140_104_250/.3),transparent_70%),linear-gradient(155deg,rgb(34_29_52/.96),rgb(26_21_44/.94))] dark:shadow-[inset_0_1px_0_rgb(255_255_255/.14)]";

/** Something to know before acting, in words. `alert` is for what stops the pay. */
export function PayNote({ title, children, action, alert }: { title: string; children?: React.ReactNode; action?: React.ReactNode; alert?: boolean }) {
  return (
    <div role={alert ? "alert" : "status"} className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-xl border border-brand-500/25 bg-brand-soft/55 px-3.5 py-3">
      <Hand aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-300" />
      <div className="min-w-0 flex-1 basis-56 text-sm">
        <p className="font-semibold text-strong">{title}</p>
        {children ? <div className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{children}</div> : null}
      </div>
      {action}
    </div>
  );
}

export type FundingPlan = {
  contractorPayCents: number;
  feeBufferCents: number;
  requiredAvailableCents: number;
  clearedAvailableCents: number | null;
  heldCents: number;
  shortfallCents: number | null;
  bufferPerTransferCents: number;
  inboundPendingCents: number | null;
  projected: boolean;
};

function Line({ label, note, children, strong, className }: { label: string; note?: string; children: React.ReactNode; strong?: boolean; className?: string }) {
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 py-1.5", className)}>
      <dt className={cn("min-w-0 text-sm", strong ? "font-medium text-strong" : "text-muted-foreground")}>
        {label}
        {note ? <span className="block text-xs font-normal text-muted-foreground">{note}</span> : null}
      </dt>
      <dd className={cn("text-right text-sm tabular-nums text-strong", strong && "font-semibold")}>{children}</dd>
    </div>
  );
}

/** Whether the company's own money covers the run, in one line. It opens to the whole sum. */
export function FundingLine({ plan, transfers, checked, fees }: { plan: FundingPlan; transfers: number; checked: string | null; fees: string }) {
  const [open, setOpen] = useState(false);
  const unknown = plan.shortfallCents === null, short = !unknown && plan.shortfallCents! > 0;
  const Icon = unknown || short ? Hand : CheckCircle2;
  return (
    <div className="rounded-xl border border-border bg-card px-3.5">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-13 w-full items-center gap-2.5 rounded-md py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
        <Icon aria-hidden className="size-4 shrink-0 text-brand-300" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-strong">{unknown ? "Balance unavailable" : short ? `${usd(plan.shortfallCents!)} short` : plan.projected ? "Your Stripe balance covers it today" : "Your Stripe balance covers it"}</span>
          <span className="block text-xs text-muted-foreground tabular-nums">{plan.clearedAvailableCents === null ? "" : `${usd(plan.clearedAvailableCents)} cleared, `}{usd(plan.requiredAvailableCents)} needed with a {usd(plan.feeBufferCents)} fee buffer</span>
        </span>
        <span className="sr-only">Show the whole sum</span>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      {open ? <div className="border-t border-border pb-1.5"><FundingTable plan={plan} transfers={transfers} checked={checked} /><p className="border-t border-border/70 pt-2 pb-1 text-xs leading-snug text-muted-foreground">{fees}</p></div> : null}
    </div>
  );
}

/** What the run needs from the company's own account, line by line, and whether it is there. */
export function FundingTable({ plan, transfers, checked }: { plan: FundingPlan; transfers: number; checked: string | null }) {
  const short = plan.shortfallCents !== null && plan.shortfallCents > 0;
  return (
    <section aria-label="Funding" className="px-0">
      <dl className="divide-y divide-border/70">
        <Line label="Contractor pay" note="Paid in full, never reduced">{usd(plan.contractorPayCents)}</Line>
        <Line label="Fee buffer (estimate)" note={`${usd(plan.bufferPerTransferCents)} for each of ${transfers} transfer${transfers === 1 ? "" : "s"}. It stays in your account; Stripe takes only its actual fees.`}>{usd(plan.feeBufferCents)}</Line>
        <Line label="Needed in your account" strong>{usd(plan.requiredAvailableCents)}</Line>
        {plan.heldCents ? <Line label="Set aside for other runs" note="Already approved, or waiting for an answer from Stripe">{usd(plan.heldCents)}</Line> : null}
        <Line label="Cleared balance" note={plan.clearedAvailableCents === null ? undefined : `${checked ? `Checked ${checked}. ` : ""}${plan.inboundPendingCents ? `${usd(plan.inboundPendingCents)} more is still clearing.` : ""}`.trim() || undefined}>
          {plan.clearedAvailableCents === null ? <span className="font-semibold">Balance unavailable</span> : usd(plan.clearedAvailableCents)}
        </Line>
        {plan.shortfallCents === null ? null : (
          <Line label={plan.projected ? "Projected shortfall" : "Shortfall"} strong note={short && plan.projected ? "Checked again when it sends. If it is still short, nothing is sent." : undefined}>
            <span className={short ? "text-destructive-foreground" : "text-(--state-selected-ink)"}>{short ? usd(plan.shortfallCents) : `${usd(0)} · covered`}</span>
          </Line>
        )}
        <Line label="From Selestial" note="Selestial never funds, holds or advances pay">{usd(0)}</Line>
      </dl>
    </section>
  );
}

export type JobLine = { earningId: string; date: string; service: string; basis: string; tipCents: number; adjustmentCents: number; lateTipCents: number; owedCents: number };

/** One contractor's jobs, each with what it adds. */
export function JobLines({ lines }: { lines: readonly JobLine[] }) {
  return (
    <ul className="mt-1.5 grid gap-1 border-t border-border pt-1.5">
      {lines.map((l) => (
        <li key={l.earningId} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 text-xs">
          <span className="min-w-0 text-muted-foreground">
            <span className="text-strong">{calendarDate(l.date, false)} · {l.service}</span> {l.basis}
            {l.tipCents && !l.lateTipCents ? ` · tips ${usd(l.tipCents)}` : ""}
            {l.lateTipCents ? ` · ${usd(l.lateTipCents)} in tips that came later` : ""}
            {l.adjustmentCents ? ` · adjustments ${usd(l.adjustmentCents)}` : ""}
          </span>
          <span className="tabular-nums text-strong">{usd(l.owedCents)}</span>
        </li>
      ))}
    </ul>
  );
}
