"use client";

/**
 * Finance › Team Pay › Pay run › Past runs. Where every run and every transfer in it stands, worked out by the
 * server from the payments themselves, with the next safe thing to do. "Sent" means it left the company's account;
 * "Receipt confirmed" is only ever the Owner's word. Nothing here can send a transfer a second time.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { CheckCircle2, Clock, RotateCcw, Search, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { CentsField, Disclosure } from "@/components/ui/fields";
import { Checkbox } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { calendarDate, moment, todayKey, usd } from "@/lib/app/finance";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Chip, Sandbox, STAGE_LOOK, type Tone } from "./ach-parts";
import { MoneySteps } from "./connect-parts";

export type Batch = FunctionReturnType<typeof api.payRelease.batches>[number];
type Recipient = Batch["recipients"][number];
const PAYOUT_TONE: Record<string, Tone> = { reserved: "muted", submitted: "progress", uncertain: "warning", not_found: "warning", arrived: "success", failed: "danger", returned: "danger", canceled: "muted" };

export type Asking = { kind: "receipt" | "link" | "stop"; paymentId: Id<"teamPayments">; name: string; amountCents: number } | { kind: "cancel" | "fees"; batch: Batch } | null;

export function PayRuns() {
  const { companyId } = useCompany();
  const rows = useQuery(api.payRelease.batches, { companyId });
  const [asking, setAsking] = useState<Asking>(null);
  if (rows === undefined) return <Skeleton className="h-24 rounded-2xl" />;
  return (
    <section aria-label="Past runs" className="grid gap-2">
      {rows.length === 0 ? <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">No pay runs yet. Each one you approve shows here, with where every payment stands.</p> : null}
      <ul className="grid gap-2">
        {rows.map((b) => (b.run ? <TransferRun key={b.batchId} batch={b} run={b.run} ask={setAsking} /> : <OutsideRun key={b.batchId} batch={b} />))}
      </ul>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden /> Sent isn&apos;t received. A payment counts as paid only once you confirm the contractor got it.</p>
      {asking ? <Ask asking={asking} onClose={() => setAsking(null)} /> : null}
    </section>
  );
}

const periodWords = (b: Batch) => `${calendarDate(b.period.from, false)} to ${calendarDate(b.period.to, false)}`;

function TransferRun({ batch: b, run, ask }: { batch: Batch; run: NonNullable<Batch["run"]>; ask: (a: Asking) => void }) {
  const { timezone } = useCompany();
  const look = STAGE_LOOK[run.stage];
  return (
    <li className="rounded-2xl border border-border bg-card px-4 py-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-heading text-lg leading-none tabular-nums text-strong">{usd(b.totalCents)}</span>
            <Chip tone={look.tone}>{look.label}</Chip>
            {b.testMode ? <Sandbox /> : null}
            {run.autopay ? <Chip tone="muted">Autopay</Chip> : null}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {periodWords(b)} · {b.recipients.length} contractor{b.recipients.length === 1 ? "" : "s"}. {run.words}
          </p>
          {run.next ? <p className="mt-0.5 text-xs text-strong">{run.shortfallCents ? `Short by ${usd(run.shortfallCents)}. ` : ""}{run.next}</p> : null}
        </div>
        {run.canCancel ? (
          <Button size="sm" variant="outline" onClick={() => ask({ kind: "cancel", batch: b })}>
            <X aria-hidden /> {b.status === "scheduled" || run.collection ? "Cancel run" : "Cancel unsent"}
          </Button>
        ) : null}
      </div>
      {run.collection ? <MoneySteps collection={run.collection} /> : null}
      <ul className="mt-2 grid gap-0">
        {b.recipients.map((r) => <TransferRow key={r.paymentId} row={r} ask={ask} />)}
      </ul>
      <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
        <div className="flex gap-1"><dt>{run.autopay ? "Autopay authorized by" : "Approved by"}</dt><dd className="text-strong">{run.autopay ? `${run.approvedBy}, version ${run.autopay.revision}` : `${run.approvedBy}, ${moment(b.approvedAt, timezone, true)}`}</dd></div>
        {run.startedAt ? <div className="flex gap-1"><dt>Started</dt><dd className="text-strong">{moment(run.startedAt, timezone, true)}</dd></div> : null}
        {run.collection ? null : <div className="flex gap-1"><dt>Fee buffer</dt><dd className="tabular-nums text-strong">{usd(run.bufferCents)}, not charged</dd></div>}
        {run.startedAt && !run.collection ? (
          <div className="flex flex-wrap items-center gap-1">
            <dt>Actual Stripe fees</dt>
            <dd className="text-strong">
              {run.actualFees ? <span className="tabular-nums">{usd(run.actualFees.cents)} ({run.actualFees.reference})</span> : <>Not known yet{run.estimatedFeesCents !== null ? <span className="tabular-nums">, Stripe estimated {usd(run.estimatedFeesCents)}</span> : null}</>}
              <button type="button" className="ml-1.5 min-h-6 font-medium text-brand-600 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500" onClick={() => ask({ kind: "fees", batch: b })}>
                {run.actualFees ? "Correct" : "Enter from statement"}
              </button>
            </dd>
          </div>
        ) : null}
      </dl>
    </li>
  );
}

function TransferRow({ row: r, ask }: { row: Recipient; ask: (a: Asking) => void }) {
  const { companyId, timezone } = useCompany();
  const check = useMutation(api.payRelease.checkPayout);
  const { busy, error, run } = useRun();
  const t = r.transfer!;
  const look = STAGE_LOOK[t.stage];
  const one = { paymentId: r.paymentId, name: r.name, amountCents: r.amountCents };
  const checking = () => void run(() => check({ companyId, paymentId: r.paymentId }));
  return (
    <li className="grid gap-x-4 gap-y-1.5 border-t border-border py-2.5 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-strong">{r.name}</span>
          <span className="tabular-nums text-strong">{usd(r.amountCents)}</span>
          <Chip tone={look.tone}>{look.label}</Chip>
          {r.payout?.ref ? <span className="text-xs tabular-nums text-muted-foreground">Stripe {r.payout.ref}</span> : null}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">{t.words}</p>
        {t.next ? <p className="text-xs text-strong">{t.next}</p> : null}
        <p className="text-xs text-muted-foreground">
          {[t.requestedAt ? `Requested ${moment(t.requestedAt, timezone, true)}` : null, t.checkedAt ? `checked ${moment(t.checkedAt, timezone, true)}` : null, r.status === "paid" && r.paidOn ? `you confirmed ${calendarDate(r.paidOn, false)}` : null].filter(Boolean).join(" · ")}
        </p>
        {r.payout && r.payout.history.length > 1 ? (
          <Disclosure variant="plain" title="History" summary={`${r.payout.history.length} steps`}>
            <ol className="grid gap-1 pb-1 text-xs text-muted-foreground">
              {r.payout.history.map((h, i) => (
                <li key={`${h.at}-${i}`}><span className="tabular-nums text-strong">{moment(h.at, timezone, true)}</span> {h.words}</li>
              ))}
            </ol>
          </Disclosure>
        ) : null}
        <FormError message={error} />
      </div>
      <div className="flex flex-wrap items-start gap-2 sm:justify-end">
        {t.action === "confirm_receipt" ? (
          <Button size="sm" variant="secondary" onClick={() => ask({ kind: "receipt", ...one })}><CheckCircle2 aria-hidden /> Confirm receipt</Button>
        ) : null}
        {t.action === "stop_in_stripe" ? <Button size="sm" variant="secondary" onClick={() => ask({ kind: "stop", ...one })}>Stop for good</Button> : null}
        {t.action === "find" ? <Button size="sm" variant="secondary" onClick={() => ask({ kind: "link", ...one })}>I found it in Stripe</Button> : null}
        {t.action === "find" ? <Button size="sm" variant="outline" loading={busy} onClick={checking}><Search aria-hidden /> Look for it</Button> : null}
        {t.action === "check" || t.action === "confirm_receipt" || t.action === "stop_in_stripe" ? <Button size="sm" variant="ghost" loading={busy} onClick={checking}><RotateCcw aria-hidden /> Check status</Button> : null}
      </div>
    </li>
  );
}

export function Ask({ asking, onClose }: { asking: NonNullable<Asking>; onClose: () => void }) {
  const { companyId, timezone } = useCompany();
  const today = todayKey(timezone);
  const confirmPaid = useMutation(api.teamPay.confirmPaid);
  const link = useMutation(api.payRelease.linkPayout);
  const stop = useMutation(api.payRelease.stopFailedPayout);
  const cancel = useMutation(api.payRelease.cancelScheduled);
  const fees = useMutation(api.payAch.recordFees);
  const { busy, error, run } = useRun();
  const [sure, setSure] = useState(false);
  const [paidOn, setPaidOn] = useState(today);
  const [text, setText] = useState("");
  const [cents, setCents] = useState<number | null>(asking.kind === "fees" ? asking.batch.run?.actualFees?.cents ?? null : null);
  const done = (work: () => Promise<unknown>) => void run(async () => { await work(); onClose(); });
  const who = "name" in asking ? `${usd(asking.amountCents)} to ${asking.name}` : "";
  const look = {
    receipt: { title: `Confirm ${who}`, description: "Only once they tell you it is in their bank. Stripe can't confirm that.", action: "They received it", go: () => confirmPaid({ companyId, paymentId: (asking as { paymentId: Id<"teamPayments"> }).paymentId, paidOn, confirmedPaid: sure }) },
    link: { title: `Match ${who}`, description: "Copy the payout ID from your Stripe Dashboard. Selestial links it only if the account, person, bank, amount and reference all match.", action: "Match it", go: () => link({ companyId, paymentId: (asking as { paymentId: Id<"teamPayments"> }).paymentId, ref: text }) },
    stop: { title: `Stop ${who} for good`, description: "Stripe cancels this failed transfer so it can't be retried. No money moves. Their pay is owed again, and paused until you review it.", action: "Stop this transfer", go: () => stop({ companyId, paymentId: (asking as { paymentId: Id<"teamPayments"> }).paymentId, confirmed: sure }) },
    cancel: { title: asking.kind === "cancel" && asking.batch.run?.collection ? "Cancel this run?" : "Cancel what hasn't been sent?", description: asking.kind === "cancel" && asking.batch.run?.collection ? "Anyone not paid yet is owed again. If your bank was already charged, what isn't paid out goes back to it after the money clears." : "Everyone whose transfer Stripe hasn't been asked for is owed again. Anything already requested carries on, and its status shows here.", action: asking.kind === "cancel" && asking.batch.run?.collection ? "Cancel the run" : "Cancel unsent transfers", go: () => cancel({ companyId, batchId: (asking as { batch: Batch }).batch.batchId, reason: text || "Canceled before it was sent." }) },
    fees: { title: "What Stripe charged", description: "Copy the fees for this run from your Stripe statement. This is a record only: it changes no pay and moves no money.", action: "Save", go: () => fees({ companyId, batchId: (asking as { batch: Batch }).batch.batchId, cents: cents!, reference: text }) },
  }[asking.kind];
  const needsSure = asking.kind === "receipt" || asking.kind === "stop";
  const ready = needsSure ? sure : asking.kind === "link" ? text.trim().length > 4 : asking.kind === "fees" ? cents !== null && text.trim().length >= 3 : true;
  return (
    <Modal open onClose={onClose} title={look.title} description={look.description}>
      <form className="grid gap-4" onSubmit={(e) => (e.preventDefault(), done(look.go))}>
        {asking.kind === "receipt" ? <Field label="Day it arrived"><TextInput type="date" value={paidOn} max={today} onChange={(e) => setPaidOn(e.target.value)} /></Field> : null}
        {asking.kind === "link" ? <Field label="Stripe payout ID" hint="It starts with poi_."><TextInput value={text} autoComplete="off" spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field> : null}
        {asking.kind === "cancel" ? <Field label="Reason (optional)"><TextInput value={text} onChange={(e) => setText(e.target.value)} /></Field> : null}
        {asking.kind === "fees" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Stripe fees"><CentsField cents={cents} onCents={setCents} /></Field>
            <Field label="From"><TextInput value={text} placeholder="March 2027 statement" onChange={(e) => setText(e.target.value)} /></Field>
          </div>
        ) : null}
        {needsSure ? (
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <Checkbox className="mt-0.5" checked={sure} onCheckedChange={(next) => setSure(next === true)} />
            <span>{asking.kind === "receipt" ? "They told me the money is in their bank account." : "Cancel this transfer in Stripe. I'll find out what went wrong before paying them again."}</span>
          </label>
        ) : null}
        <FormError message={error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Back</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!ready}>{look.action}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** A run paid outside Selestial, or one the development test provider sent. */
function OutsideRun({ batch: b }: { batch: Batch }) {
  const { companyId } = useCompany();
  const check = useMutation(api.payRelease.checkPayout);
  const resolve = useMutation(api.payRelease.resolveNotFound);
  const cancel = useMutation(api.payRelease.cancelScheduled);
  const { error, run } = useRun();
  return (
    <li className="rounded-2xl border border-border bg-card px-4 py-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-strong">
          {periodWords(b)} · {usd(b.totalCents)}
        </span>
        {b.testMode ? <Sandbox words="Test mode" /> : <Chip tone="muted">Paid outside Selestial</Chip>}
        <span className="text-xs text-muted-foreground">{b.status === "scheduled" ? `Sends ${b.scheduledWords}` : b.status === "canceled" ? "Canceled" : `Approved, ${b.scheduledWords}`}</span>
        {b.status === "scheduled" ? (
          <Button size="xs" variant="ghost" onClick={() => void run(() => cancel({ companyId, batchId: b.batchId, reason: "Canceled before sending." }))}>
            Cancel
          </Button>
        ) : null}
      </p>
      <ul className="mt-1.5 grid gap-1">
        {b.recipients.map((r) => (
          <li key={r.paymentId} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-strong">{r.name}</span>
            <span className="tabular-nums">{usd(r.amountCents)}</span>
            {r.payout ? <Chip tone={PAYOUT_TONE[r.payout.state]}>{r.payout.words}</Chip> : <Chip tone={r.status === "paid" ? "success" : "progress"}>{r.status === "paid" ? "Confirmed paid" : r.status === "canceled" ? "Canceled" : "Started: confirm it in the cleaner's pay when it arrives"}</Chip>}
            {r.payout?.state === "uncertain" ? (
              <Button size="xs" variant="outline" onClick={() => void run(() => check({ companyId, paymentId: r.paymentId }))}>
                <RotateCcw aria-hidden /> Check status
              </Button>
            ) : null}
            {r.payout?.state === "not_found" ? (
              <>
                <Button size="xs" variant="outline" onClick={() => void run(() => resolve({ companyId, paymentId: r.paymentId, action: "resend" }))}>
                  Send again
                </Button>
                <Button size="xs" variant="ghost" onClick={() => void run(() => resolve({ companyId, paymentId: r.paymentId, action: "release" }))}>
                  Release the jobs
                </Button>
              </>
            ) : null}
          </li>
        ))}
      </ul>
      <FormError message={error} />
    </li>
  );
}
