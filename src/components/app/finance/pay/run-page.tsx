"use client";

/**
 * One pay run: who it pays and where each one stands, beside where the money is. Used while a run is on its way and for any
 * run before it. "Sent" is never called paid, and "got it" is only the Owner's own word.
 */
import { useMutation } from "convex/react";
import { useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Answer, FIGURE, PAPER, TRACE, WHITE } from "@/components/app/white-glass";
import { AlertTriangle, Check, CheckCircle2, Hand, MessageSquareText, RotateCcw, Search } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/fields";
import { calendarDate, moment, todayKey, usd } from "@/lib/app/finance";
import { runStep } from "@/lib/app/pay-books";
import { runAnswer } from "@/lib/app/pay-flow";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { Chip, Sandbox, STAGE_LOOK } from "../ach-parts";
import { PayFace, periodWords } from "../pay-shared";
import { Ask, type Asking, type Batch } from "../pay-runs";
import { stageOf, stagesOf } from "./data";
import { NoteDialog } from "./dialogs";
import { Faces, first, StepLine } from "./look";

type Recipient = Batch["recipients"][number];
type Collection = NonNullable<NonNullable<Batch["run"]>["collection"]>;
/** How many of the three dots are filled: with the bank, sent, received. */
const DOTS: Record<string, number> = { scheduled: 0, checking_funds: 0, collecting: 1, clearing: 1, processing: 1, sent: 2, started: 2, receipt_confirmed: 3 };

/** What the run says first. A run that is over says how it ended, in the server's words. */
export function runTitle(b: Batch): string {
  const stages = stagesOf(b);
  if (b.run?.collection?.steps.some((s) => s.id === "bounced")) return stages.some((s) => s === "sent" || s === "receipt_confirmed") ? "Your bank took this money back." : "Your bank said no.";
  // Stopped by itself: nobody canceled it, and the Owner has to know payday didn't happen.
  if (b.run?.stage === "failed") return "Nobody was paid.";
  if (b.status === "canceled" || stages.every((s) => s === "canceled")) return "This run was canceled.";
  if (stages.every((s) => s === "receipt_confirmed")) return stages.length === 1 ? "They got it." : "Everyone got it.";
  return runAnswer(stages, b.status === "scheduled" ? b.scheduledWords : null);
}

export function RunPage({ batch: b, banner, back, again }: { batch: Batch; banner?: ReactNode; back: { label: string; go: () => void }; /** Back to who gets paid, for a run nobody was paid from. */ again?: () => void }) {
  const { timezone } = useCompany();
  const [asking, setAsking] = useState<Asking>(null);
  const [note, setNote] = useState<{ paymentId: Id<"teamPayments">; name: string } | null>(null);
  const stages = stagesOf(b), over = stages.every((s) => ["receipt_confirmed", "canceled", "failed", "returned"].includes(s));
  const names = b.recipients.map((r) => r.name);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Answer
        over={<span className="flex flex-wrap items-center gap-x-2 gap-y-1">Pay run, {periodWords(b.period)} {b.testMode ? <Sandbox words={b.run ? "Sandbox" : "Test mode"} /> : null}{b.run?.autopay ? <Chip tone="muted">Autopay</Chip> : null}</span>}
        title={runTitle(b)}
        back={back}
        actions={<><Faces names={names} />{stages.every((s) => s === "canceled" || s === "failed" || s === "returned") ? null : <StepLine byHand={!b.run && b.route === "outside"} className="hidden w-80 @3xl/main:grid" at={runStep(stages, b.status === "scheduled")} done={over && stages.includes("receipt_confirmed")} />}</>}
      />
      {banner}
      <div className="grid items-start gap-5 @4xl/main:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <ul aria-label="Who is paid" className={cn("order-2 overflow-hidden rounded-3xl @4xl/main:order-1", WHITE)}>
          {b.recipients.map((r) => <RecipientLine key={r.paymentId} row={r} ask={setAsking} write={(paymentId, name) => setNote({ paymentId, name })} />)}
        </ul>
        <section aria-label="This run" className={cn(PAPER, TRACE, "order-1 grid gap-4 p-5 @2xl/main:p-6 @4xl/main:order-2")}>
          <div>
            <p className="text-sm text-muted-foreground">{b.run?.collection ? `From ${b.run.collection.bank}` : b.run ? "From your Stripe balance" : "Paid by you"}</p>
            <p className={cn(FIGURE, "mt-2 text-[2.2rem] @2xl/main:text-[2.7rem]")}>{usd(b.run?.collection?.cents ?? b.totalCents)}</p>
            {b.run?.collection && !b.run.collection.own ? <p className="mt-2 text-sm text-muted-foreground tabular-nums">{usd(b.totalCents)} for contractors, {usd(b.run.collection.feeCents)} in fees</p> : null}
          </div>
          {b.run?.collection ? <MoneyLine collection={b.run.collection} /> : null}
          <div className="grid gap-1 text-sm leading-snug">
            <p className="text-muted-foreground">{b.run ? b.run.words : b.status === "scheduled" ? `Sends ${b.scheduledWords}.` : b.status === "canceled" ? "Canceled." : "Selestial didn't send this money. Confirm each one once it arrives."}</p>
            {b.run?.next ? <p className="font-medium text-strong">{b.run.shortfallCents ? `Short by ${usd(b.run.shortfallCents)}. ` : ""}{b.run.next}</p> : null}
          </div>
          {again && b.run?.stage === "failed" ? <Button variant="primary" size="lg" onClick={again}>Review it again</Button> : null}
          {b.run?.canCancel || (!b.run && b.status === "scheduled") ? <Button variant="outline" size="lg" onClick={() => setAsking({ kind: "cancel", batch: b })}><Hand aria-hidden /> {b.status === "scheduled" || b.run?.collection ? "Cancel this run" : "Cancel what hasn't been sent"}</Button> : null}
          <dl className="grid gap-1.5 border-t border-[#ece9f5] pt-3.5 text-[13px] dark:border-white/10">
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{b.run?.autopay ? "Autopay authorized by" : "Approved by"}</dt><dd className="text-right text-strong">{b.run ? (b.run.autopay ? `${b.run.approvedBy}, version ${b.run.autopay.revision}` : `${b.run.approvedBy}, ${moment(b.approvedAt, timezone, true)}`) : moment(b.approvedAt, timezone, true)}</dd></div>
            {b.run?.startedAt ? <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Started</dt><dd className="text-strong">{moment(b.run.startedAt, timezone, true)}</dd></div> : null}
            {b.run && !b.run.collection ? <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Fee buffer</dt><dd className="text-strong tabular-nums">{usd(b.run.bufferCents)}, not charged</dd></div> : null}
            {b.run?.startedAt && !b.run.collection ? (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><dt className="text-muted-foreground">Actual Stripe fees</dt><dd className="flex items-center gap-1.5 text-strong tabular-nums">{b.run.actualFees ? `${usd(b.run.actualFees.cents)} (${b.run.actualFees.reference})` : `Not known yet${b.run.estimatedFeesCents !== null ? `, Stripe estimated ${usd(b.run.estimatedFeesCents)}` : ""}`}<Button size="xs" variant="ghost" onClick={() => setAsking({ kind: "fees", batch: b })}>{b.run.actualFees ? "Correct" : "Enter from statement"}</Button></dd></div>
            ) : null}
          </dl>
        </section>
      </div>
      <p className="text-[13px] text-muted-foreground">Sent isn&apos;t received. A payment counts as paid only once you confirm the contractor got it.</p>
      {asking ? <Ask asking={asking} onClose={() => setAsking(null)} /> : null}
      {note ? <NoteDialog about={{ kind: "receipt", paymentId: note.paymentId }} title={`Ask ${first(note.name)} if it arrived`} onClose={() => setNote(null)} /> : null}
    </div>
  );
}

function RecipientLine({ row: r, ask, write }: { row: Recipient; ask: (a: Asking) => void; write: (paymentId: Id<"teamPayments">, name: string) => void }) {
  const { companyId, timezone } = useCompany();
  const check = useMutation(api.payRelease.checkPayout);
  const resolve = useMutation(api.payRelease.resolveNotFound);
  const { busy, error, run } = useRun();
  const stage = stageOf(r), t = r.transfer, dots = DOTS[stage];
  const look = !t && r.payout ? { label: r.payout.words, tone: r.payout.state === "failed" || r.payout.state === "returned" ? ("danger" as const) : ("info" as const) } : STAGE_LOOK[stage] ?? { label: "Payment started", tone: "progress" as const };
  const bad = look.tone === "danger" || stage === "needs_attention" || stage === "unknown";
  const one = { paymentId: r.paymentId, name: r.name, amountCents: r.amountCents };
  // A payment the Owner made by hand is confirmed the same way as one that was sent.
  const action = t ? t.action : r.status === "started" && !r.payout ? "confirm_receipt" : null;
  const checking = () => void run(() => check({ companyId, paymentId: r.paymentId }));
  return (
    <li className="border-t border-[#ece9f5] px-4 py-3.5 first:border-t-0 @2xl/main:px-6 dark:border-white/10">
      <div className="flex items-center gap-3.5">
        <PayFace name={r.name} size="md" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold tracking-[-0.015em] text-strong">{r.name}</p>
          <p className={cn("flex items-center gap-2 text-sm font-medium", bad ? "text-destructive-foreground" : stage === "canceled" ? "text-muted-foreground" : "text-brand-300")}>
            {dots === undefined ? <AlertTriangle aria-hidden className={cn("size-4", !bad && "hidden")} /> : (
              <span aria-hidden className="flex gap-1">{[0, 1, 2].map((i) => <span key={i} className={cn("size-2 rounded-full", i < dots ? "bg-brand-500" : i === dots ? "border-2 border-brand-500" : "border-2 border-[#cfc3f7] dark:border-brand-400/40")} />)}</span>
            )}
            {look.label}
          </p>
        </div>
        <span className="text-base font-semibold text-strong tabular-nums @2xl/main:text-lg">{usd(r.amountCents)}</span>
      </div>
      <div className="mt-1.5 grid gap-1.5 pl-[3.4rem]">
        <p className="text-[13px] leading-snug text-muted-foreground">
          {t?.words ?? (r.status === "paid" ? "You confirmed they received it." : r.payout ? "" : r.status === "started" ? "It counts as paid when you confirm it arrived." : "")} {t?.next ? <span className="font-medium text-strong">{t.next}</span> : null}
          {[t?.requestedAt ? `Asked for ${moment(t.requestedAt, timezone, true)}` : null, t?.checkedAt ? `checked ${moment(t.checkedAt, timezone, true)}` : null, r.status === "paid" && r.paidOn ? `you confirmed ${calendarDate(r.paidOn, false)}` : null, r.payout?.ref ? `Stripe ${r.payout.ref}` : null].filter(Boolean).map((x, i) => <span key={x}>{i ? ", " : " "}{x}</span>)}
        </p>
        <div className="flex flex-wrap gap-2 empty:hidden">
          {action === "confirm_receipt" ? <><Button size="sm" variant="secondary" aria-label={`It arrived: ${r.name}, ${usd(r.amountCents)}`} onClick={() => ask({ kind: "receipt", ...one })}><CheckCircle2 aria-hidden /> It arrived</Button><Button size="sm" variant="outline" onClick={() => write(r.paymentId, r.name)}><MessageSquareText aria-hidden /> Ask {first(r.name)}</Button></> : null}
          {action === "stop_in_stripe" ? <Button size="sm" variant="secondary" onClick={() => ask({ kind: "stop", ...one })}>Stop for good</Button> : null}
          {action === "find" ? <><Button size="sm" variant="secondary" onClick={() => ask({ kind: "link", ...one })}>I found it in Stripe</Button><Button size="sm" variant="outline" loading={busy} onClick={checking}><Search aria-hidden /> Look for it</Button></> : null}
          {t && (action === "check" || action === "confirm_receipt" || action === "stop_in_stripe") ? <Button size="sm" variant="ghost" loading={busy} onClick={checking}><RotateCcw aria-hidden /> Check status</Button> : null}
          {!t && r.payout?.state === "uncertain" ? <Button size="sm" variant="outline" loading={busy} onClick={checking}><RotateCcw aria-hidden /> Check status</Button> : null}
          {!t && r.payout?.state === "not_found" ? <><Button size="sm" variant="outline" onClick={() => void run(() => resolve({ companyId, paymentId: r.paymentId, action: "resend" }))}>Send again</Button><Button size="sm" variant="ghost" onClick={() => void run(() => resolve({ companyId, paymentId: r.paymentId, action: "release" }))}>Release the jobs</Button></> : null}
        </div>
        {r.payout && r.payout.history.length > 1 ? (
          <Disclosure variant="plain" title="History" summary={`${r.payout.history.length} steps`}>
            <ol className="grid gap-1 pb-1 text-xs text-muted-foreground">{r.payout.history.map((h, i) => <li key={`${h.at}-${i}`}><span className="text-strong tabular-nums">{moment(h.at, timezone, true)}</span> {h.words}</li>)}</ol>
          </Disclosure>
        ) : null}
        <FormError message={error} />
      </div>
    </li>
  );
}

/** Where one run's money is: what has happened, with when, and what is still to come, with about when. */
function MoneyLine({ collection: c }: { collection: Collection }) {
  const { timezone } = useCompany();
  const next = c.steps.findIndex((s) => !s.done);
  return (
    <ol aria-label="Where the money is" className="grid">
      {c.steps.map((s, i) => {
        const bad = s.id === "bounced" || (s.id === "returned" && !s.done && s.words?.startsWith("Stripe couldn't"));
        const about = s.done ? null : s.id === "cleared" ? c.about.clears : s.id === "paid" ? (c.payFrom ?? c.about.pays) : null;
        return (
          <li key={s.id} className="relative flex gap-3.5 pb-5 last:pb-0">
            {i < c.steps.length - 1 ? <span aria-hidden className={cn("absolute top-7 bottom-0 left-3 w-0 border-l-[3px]", c.steps[i + 1].done ? "border-solid border-brand-500" : "border-dotted border-[#b79ff9] dark:border-brand-400/50")} /> : null}
            <span aria-hidden className={cn("relative grid size-[1.6rem] shrink-0 place-items-center rounded-full", bad ? "bg-destructive text-white" : s.done ? "bg-brand-500 text-white" : i === next ? "border-4 border-brand-500 bg-white dark:bg-transparent" : "bg-[#e3daff] dark:bg-[#4a3d78]")}>{bad ? <AlertTriangle className="size-3.5" /> : s.done ? <Check className="size-3.5" /> : null}</span>
            <span className="min-w-0 flex-1">
              <span className={cn("block text-base leading-tight font-semibold tracking-[-0.02em]", bad ? "text-destructive-foreground" : "text-strong")}>{s.label}<span className="sr-only">{s.done ? ", done" : ", not yet"}</span></span>
              <span className="mt-0.5 block text-[13px] text-muted-foreground">{s.words ?? (s.at ? moment(s.at, timezone, true) : about ? `about ${calendarDate(todayKey(timezone, about), false)}` : s.done ? "" : "Not yet")}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
