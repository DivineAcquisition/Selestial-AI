"use client";

import { calendarDate, usd } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

/** The pieces the bank transfer screens share: how each stage reads and looks, and the money a run needs. */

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

/** What the run needs from the company's own account, line by line, and whether it is there. */
export function FundingTable({ plan, transfers, checked }: { plan: FundingPlan; transfers: number; checked: string | null }) {
  const short = plan.shortfallCents !== null && plan.shortfallCents > 0;
  return (
    <section aria-label="Funding" className="rounded-2xl border border-brand-500/20 bg-brand-500/5 px-4 py-2">
      <dl className="divide-y divide-border/70">
        <Line label="Contractor pay" note="Paid in full, never reduced">{usd(plan.contractorPayCents)}</Line>
        <Line label="Fee buffer (estimate)" note={`${usd(plan.bufferPerTransferCents)} for each of ${transfers} transfer${transfers === 1 ? "" : "s"}. It stays in your account; Stripe takes only its actual fees.`}>{usd(plan.feeBufferCents)}</Line>
        <Line label="Needed in your account" strong>{usd(plan.requiredAvailableCents)}</Line>
        {plan.heldCents ? <Line label="Set aside for other runs" note="Already approved, or waiting for an answer from Stripe">{usd(plan.heldCents)}</Line> : null}
        <Line label="Cleared balance" note={plan.clearedAvailableCents === null ? undefined : `${checked ? `Checked ${checked}. ` : ""}${plan.inboundPendingCents ? `${usd(plan.inboundPendingCents)} more is still clearing.` : ""}`.trim() || undefined}>
          {plan.clearedAvailableCents === null ? <span className="text-warning-foreground">Balance unavailable</span> : usd(plan.clearedAvailableCents)}
        </Line>
        {plan.shortfallCents === null ? null : (
          <Line label={plan.projected ? "Projected shortfall" : "Shortfall"} strong note={short && plan.projected ? "Checked again when it sends. If it is still short, nothing is sent." : undefined}>
            <span className={short ? "text-destructive-foreground" : "text-success-foreground"}>{short ? usd(plan.shortfallCents) : `${usd(0)} · covered`}</span>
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
