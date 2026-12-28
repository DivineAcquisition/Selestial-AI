"use client";

/**
 * HQ › Sales › Partners: Selestial Partners administration (convex/partners.ts). Applications, partners and their
 * ledgers, payout batches, holds and program switches. Every change asks for a reason and is recorded in partnerAudit.
 * Viewing needs growth.partners; review, ledger, rules and payouts each need their own capability, and the money
 * actions a recent second factor. Nothing here edits a commission: corrections are new ledger lines.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, FilterTabs, ListSkeleton, StatTile, formatWhen } from "@/components/staff/ui";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { money } from "./shared";

type Status = "applied" | "changes_requested" | "active" | "rejected" | "suspended";
const FILTERS = [
  { value: "applied", label: "Applications" },
  { value: "active", label: "Active" },
  { value: "changes_requested", label: "Changes requested" },
  { value: "suspended", label: "Suspended" },
  { value: "rejected", label: "Rejected" },
] as const;

/** A reason, then the action. Every partner change needs one. */
function ReasonAction({ label, onSubmit, variant = "outline" }: { label: string; onSubmit: (reason: string) => Promise<unknown>; variant?: "outline" | "default" | "destructive-outline" }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const { run, busy, error } = useRun();
  if (!open)
    return (
      <Button size="xs" variant={variant} onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await onSubmit(reason);
          setOpen(false);
          setReason("");
        });
      }}
    >
      <Input aria-label={`Reason: ${label}`} placeholder="Reason (recorded)" value={reason} onChange={(e) => setReason(e.target.value)} className="h-8 w-56" autoFocus />
      <Button size="xs" type="submit" disabled={busy || !reason.trim()}>
        {label}
      </Button>
      <Button size="xs" type="button" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
      <FormError message={error} />
    </form>
  );
}

function PartnerDetail({ partnerId, onClose }: { partnerId: Id<"partners">; onClose: () => void }) {
  const data = useQuery(api.partners.staffPartner, { partnerId });
  const hold = useMutation(api.partners.setHold);
  const approvePayout = useMutation(api.partners.approveForPayout);
  const adjust = useMutation(api.partners.adjust);
  const [cents, setCents] = useState("");
  // One id for each thing asked for: pressed again after a lost answer, it is recorded once.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const record = async (kind: "manual" | "write_off", amount: number, reason: string) => {
    await adjust({ partnerId, kind, cents: amount, reason, requestId });
    setRequestId(crypto.randomUUID());
    setCents("");
  };
  const amount = /^[+-]?\d+$/.test(cents.trim()) ? Number(cents) : 0;
  if (!data) return <ListSkeleton rows={4} />;
  const p = data.partner;
  return (
    <Panel flush title={`${p.name} · ${p.code}`} action={<Button size="xs" variant="ghost" onClick={onClose}>Close</Button>}>
      <div className="grid gap-4 p-4 text-sm sm:p-5">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <StatTile label="Pending" value={money(data.totals.pendingCents)} />
          <StatTile label="Available" value={money(data.totals.availableCents)} tone={data.totals.availableCents < 0 ? "warning" : "neutral"} />
          <StatTile label="Processing" value={money(data.totals.processingCents)} />
          <StatTile label="Paid" value={money(data.totals.paidCents)} />
          <StatTile label="Reversed" value={money(data.totals.reversedCents)} />
        </div>
        <div className="flex flex-wrap gap-2">
          {!p.approvedForPayout && p.status === "active" ? <ReasonAction label="Approve for payouts" variant="default" onSubmit={(reason) => approvePayout({ partnerId, reason })} /> : null}
          <ReasonAction label={p.hold ? "Lift payout hold" : "Hold payouts"} variant="destructive-outline" onSubmit={(reason) => hold({ partnerId, hold: !p.hold, reason })} />
          <Input aria-label="Adjustment in cents" placeholder="Cents (+/−)" value={cents} onChange={(e) => setCents(e.target.value)} className="h-8 w-32" inputMode="numeric" />
          <ReasonAction label={amount ? `Add adjustment of ${amount > 0 ? "+" : ""}${exact(amount)}` : "Add adjustment"} onSubmit={(reason) => record("manual", amount, reason)} />
          {data.totals.availableCents < 0 ? <ReasonAction label="Write off negative balance" onSubmit={(reason) => record("write_off", -data.totals.availableCents, reason)} /> : null}
        </div>
        {p.hold ? <p className="text-warning-foreground">On hold: {p.hold.reason}</p> : null}
        <p className="text-muted-foreground">
          {p.email} · {p.country} · {p.source === "customer" ? "Customer partner" : "External partner"} · Payouts {p.payoutsEnabled ? "ready in Stripe" : "not set up"}
          {p.website ? ` · ${p.website}` : ""}
        </p>
        <h3 className="font-semibold">Referrals ({data.referrals.length})</h3>
        <ul className="grid gap-1">
          {data.referrals.map((r) => (
            <li key={r._id} className="flex justify-between gap-2">
              <span>
                {r.label} <span className="text-muted-foreground">· {r.method} · {formatWhen(r.lockedAt)}</span>
              </span>
              <Badge variant={r.status === "ineligible" ? "outline" : "info"}>{r.status}</Badge>
            </li>
          ))}
        </ul>
        <h3 className="font-semibold">Ledger</h3>
        <ul className="grid gap-1 font-mono text-xs">
          {data.commissions.map((c) => (
            <li key={c._id}>
              {formatWhen(c.earnedAt)} commission #{c.ordinal} {money(c.cents)} on {money(c.eligibleCents)} ({c.invoiceRef}) {c.reversedCents ? `reversed ${money(c.reversedCents)}` : ""} {c.payoutStatus ?? ""}
            </li>
          ))}
          {data.adjustments.filter((a) => a.cents !== 0).map((a) => (
            <li key={a._id}>
              {formatWhen(a.at)} {a.kind} {money(a.cents)} · {a.reason}
            </li>
          ))}
        </ul>
        <h3 className="font-semibold">Audit</h3>
        <ul className="grid gap-1 text-xs text-muted-foreground">
          {data.audit.map((a) => (
            <li key={a._id}>
              {formatWhen(a.at)} · {a.kind} · {a.reason}
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

/** To the cent, whatever the size: these amounts are sent. */
const exact = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const monthName = (period: string) => new Date(`${period}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const partners = (n: number) => `${n} ${n === 1 ? "partner" : "partners"}`;

type Batch = FunctionReturnType<typeof api.partners.batches>[number];
const PAYOUT: Record<Batch["payouts"][number]["status"], { label: string; variant: "outline" | "info" | "success" | "error" }> = {
  reserved: { label: "Reserved", variant: "outline" },
  processing: { label: "Confirming with Stripe", variant: "info" },
  transferred: { label: "Sent", variant: "success" },
  paid: { label: "Paid", variant: "success" },
  failed: { label: "Not sent", variant: "error" },
  returned: { label: "Returned", variant: "error" },
};

function BatchRow({ batch }: { batch: Batch }) {
  const release = useMutation(api.partners.releaseBatch);
  const cancel = useMutation(api.partners.cancelBatch);
  const waiting = batch.payouts.filter((p) => p.status === "reserved");
  const total = waiting.reduce((sum, p) => sum + p.cents, 0);
  const sent = batch.payouts.filter((p) => p.status === "transferred" || p.status === "paid");
  return (
    <li data-batch={batch.period} className="grid gap-3 border-t border-border p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold text-strong">{monthName(batch.period)}</h3>
        <Badge variant={batch.status === "released" ? "success" : batch.status === "draft" ? "warning" : "outline"}>{batch.status === "draft" ? "Prepared, not sent" : batch.status === "released" ? "Released" : "Canceled"}</Badge>
        <span className="text-xs text-muted-foreground">
          {batch.status === "released" && batch.releasedAt ? `${formatWhen(batch.releasedAt)} · ${exact(sent.reduce((sum, p) => sum + p.cents, 0))} sent to ${partners(sent.length)}` : `Prepared ${formatWhen(batch.createdAt)}`}
        </span>
      </div>
      {batch.payouts.length === 0 ? (
        <p className="text-muted-foreground">No partner had a payout this month.</p>
      ) : batch.status === "canceled" ? (
        <p className="text-muted-foreground">Nothing was sent. The balances went back to {partners(batch.payouts.length)}.</p>
      ) : (
        <ul className="grid gap-2">
          {batch.payouts.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="min-w-0 [overflow-wrap:anywhere]">{p.name}</span>
              <span className="flex items-center gap-2">
                <span className="tabular-nums text-strong">{exact(p.cents)}</span>
                <Badge variant={PAYOUT[p.status].variant}>{PAYOUT[p.status].label}</Badge>
              </span>
              {p.problem ? <span className="w-full text-xs text-muted-foreground [overflow-wrap:anywhere]">{p.problem}</span> : null}
            </li>
          ))}
        </ul>
      )}
      {batch.status === "draft" ? (
        <div className="flex flex-wrap gap-2">
          {waiting.length ? <ReasonAction label={`Send ${exact(total)} to ${partners(waiting.length)}`} variant="default" onSubmit={(reason) => release({ batchId: batch.id, reason })} /> : null}
          <ReasonAction label="Cancel batch" variant="destructive-outline" onSubmit={(reason) => cancel({ batchId: batch.id, reason })} />
        </div>
      ) : null}
    </li>
  );
}

function Batches() {
  const prepare = useMutation(api.partners.prepareBatch);
  const list = useQuery(api.partners.batches, {});
  const { run, busy, error } = useRun();
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [result, setResult] = useState<(FunctionReturnType<typeof api.partners.prepareBatch> & { period: string }) | null>(null);
  return (
    <Panel flush title="Monthly payout batch">
      <div className="grid gap-3 p-4 text-sm sm:p-5">
        <p className="text-muted-foreground">Preparing reserves each eligible partner&rsquo;s available balance. Nothing is sent until the batch is released.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Input aria-label="Month" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} className="h-8 w-48" />
          <Button size="xs" disabled={busy || !period} onClick={() => void run(async () => setResult({ ...(await prepare({ period })), period }))}>
            Prepare batch
          </Button>
        </div>
        <FormError message={error} />
        {result ? (
          <div role="status" className="grid gap-1">
            <p>
              {result.already
                ? `${monthName(result.period)} was already ${result.already === "draft" ? "prepared" : "released"}. Nothing new was reserved.`
                : `${partners(result.payouts)} reserved for ${monthName(result.period)}. ${result.skipped.length ? `${partners(result.skipped.length)} skipped:` : "Nobody was skipped."}`}
            </p>
            {result.skipped.length ? (
              <ul className="text-xs text-muted-foreground">
                {result.skipped.slice(0, 20).map((s) => (
                  <li key={s.partnerId}>
                    {s.name}: {s.reason}
                  </li>
                ))}
                {result.skipped.length > 20 ? <li>And {result.skipped.length - 20} more.</li> : null}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
      {list?.length ? (
        <ul className="text-sm">
          {list.map((batch) => (
            <BatchRow key={batch.id} batch={batch} />
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}

export function GrowthPartners() {
  const [status, setStatus] = useState<Status>("applied");
  const [open, setOpen] = useState<Id<"partners"> | null>(null);
  const data = useQuery(api.partners.staffOverview, { status });
  const queue = useQuery(api.partners.reviewQueue, {});
  const review = useMutation(api.partners.review);
  const program = useMutation(api.partners.setProgram);
  return (
    <div className="grid gap-5">
      <PageHeader title="Partners" lead="Selestial Partners: applications, referrals, commissions and payouts. Every change needs a reason and is recorded." />
      {data ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-sm">
          <Badge variant={data.published ? "success" : "warning"}>{data.published ? "Terms published" : "Terms in draft: no payouts"}</Badge>
          {data.globalHold ? <Badge variant="error">All payouts paused: {data.globalHold.reason}</Badge> : null}
          <span className="text-muted-foreground">
            Rules v{data.rules.version}: {data.rules.rateBps / 100}% of the first {data.rules.paidInvoices} paid invoices · {data.rules.holdDays}-day hold · {money(data.rules.minimumPayoutCents)} minimum
          </span>
          <span className="flex-1 max-sm:hidden" />
          <ReasonAction label={data.published ? "Return terms to draft" : "Publish terms (after legal review)"} onSubmit={(reason) => program({ published: !data.published, reason })} />
          <ReasonAction label={data.globalHold ? "Resume all payouts" : "Pause all payouts"} variant="destructive-outline" onSubmit={(reason) => program({ globalHold: !data.globalHold, reason })} />
        </div>
      ) : null}
      {queue && (queue.negative.length > 0 || queue.firstPayout.length > 0) ? (
        <Panel flush title="Needs review">
          <ul className="grid gap-1 p-4 text-sm sm:p-5">
            {queue.firstPayout.map((q) => (
              <li key={q.partnerId}>
                <button type="button" className="text-left underline" onClick={() => setOpen(q.partnerId)}>
                  {q.name}
                </button>{" "}
                has {money(q.availableCents)} available and needs its first-payout review.
              </li>
            ))}
            {queue.negative.map((q) => (
              <li key={q.partnerId}>
                <button type="button" className="text-left underline" onClick={() => setOpen(q.partnerId)}>
                  {q.name}
                </button>{" "}
                has been negative ({money(q.availableCents)}) since {formatWhen(q.since)}.
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {open ? <PartnerDetail partnerId={open} onClose={() => setOpen(null)} /> : null}
      <FilterTabs label="Partner status" value={status} onChange={setStatus} options={FILTERS} />
      {data === undefined ? (
        <ListSkeleton rows={4} />
      ) : data.partners.length === 0 ? (
        <EmptyState title="Nothing here" body="No partners with this status." />
      ) : (
        <Panel>
          <ul className="divide-y divide-border">
            {data.partners.map((p) => (
              <li key={p.id} className="grid gap-2 p-4 text-sm md:grid-cols-[1fr_auto] md:items-center">
                <div>
                  <button type="button" className="font-medium text-strong hover:underline" onClick={() => setOpen(p.id)}>
                    {p.name}
                    {p.publicName ? ` (${p.publicName})` : ""}
                  </button>
                  <p className="text-xs text-muted-foreground">
                    {p.email} · {p.country} · {p.channels.join(", ")} · joined {formatWhen(p.createdAt)} · pending {money(p.totals.pendingCents)} · available {money(p.totals.availableCents)}
                  </p>
                  {p.audience ? <p className="mt-1 text-xs">{p.audience}</p> : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {p.status === "applied" || p.status === "changes_requested" ? (
                    <>
                      <ReasonAction label="Approve" variant="default" onSubmit={(reason) => review({ partnerId: p.id, decision: "approve", reason })} />
                      {p.status === "applied" ? <ReasonAction label="Request changes" onSubmit={(reason) => review({ partnerId: p.id, decision: "request_changes", reason })} /> : null}
                      <ReasonAction label="Reject" variant="destructive-outline" onSubmit={(reason) => review({ partnerId: p.id, decision: "reject", reason })} />
                    </>
                  ) : null}
                  {p.status === "active" ? <ReasonAction label="Suspend" variant="destructive-outline" onSubmit={(reason) => review({ partnerId: p.id, decision: "suspend", reason })} /> : null}
                  {p.status === "suspended" ? <ReasonAction label="Reinstate" onSubmit={(reason) => review({ partnerId: p.id, decision: "reinstate", reason })} /> : null}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <Batches />
    </div>
  );
}
