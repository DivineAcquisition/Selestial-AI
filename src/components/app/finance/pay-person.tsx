"use client";

/**
 * Finance › Team Pay › Pay run › one person: what they earned, what waits, what is on its way and paid, every job behind it,
 * why anything can't be paid and how to fix it, and pausing or resuming their pay. Pausing never changes what is owed.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Pause, Play } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, RadioGroup, Select } from "@/components/ui/selection";
import { calendarDate, todayKey, usd } from "@/lib/app/finance";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Chip } from "./ach-parts";
import type { AchSetupView } from "./ach-setup";
import { addDays, JOB_STATE, jobs, PayFace, PaySheet, periodWords, type Period, type Worker } from "./pay-shared";

export function PayPerson({ worker: w, period, bank, payable, onPay, onClose }: { worker: Worker; period: Period; /** What Stripe says about their bank, when the company pays by bank transfer. */ bank: AchSetupView["contractors"][number] | null; /** How they can be paid now: with everyone, only by the Owner's own hand, or not yet. */ payable: "run" | "yourself" | "no"; onPay: () => void; onClose: () => void }) {
  const [pausing, setPausing] = useState(false);
  const [resuming, setResuming] = useState<Id<"payHolds"> | null>(null);
  const first = w.name.split(" ")[0];
  const sums = [
    { label: "Ready to pay", cents: w.readyCents, always: true },
    { label: "Owed in all", cents: w.outstandingCents, always: true },
    { label: "Earned in these days", cents: w.periodCents, always: true },
    { label: "Waiting for approval", cents: w.pendingReviewCents },
    { label: "Paused", cents: w.heldCents },
    { label: "Payment started", cents: w.inFlightCents },
    { label: "Paid in these days", cents: w.paidCents },
  ].filter((s) => s.always || s.cents > 0);
  return (
    <PaySheet over={<>Pay run, {periodWords(period)}</>} title={<span className="flex items-center gap-3"><PayFace name={w.name} size="md" />{w.name}</span>} onClose={onClose}>
      <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        {w.method ? `${w.method.label}, ${w.method.verified ? "verified" : "not verified"}` : "No pay method"}
        {bank?.ready ? `. ${bank.bank}` : ""}
        {w.overdue ? <Chip tone="warning">Overdue</Chip> : null}
      </p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border border-border bg-card px-3.5 py-3 sm:grid-cols-3">
        {sums.map((s) => (
          <div key={s.label}><dt className="text-xs text-muted-foreground">{s.label}</dt><dd className="mt-0.5 font-heading text-lg font-semibold tracking-[-0.02em] text-strong tabular-nums">{usd(s.cents)}</dd></div>
        ))}
      </dl>
      {w.reasons.length || w.holds.length || w.warnings.length || (bank && !bank.ready) ? (
        <ul className="grid gap-2 text-sm">
          {w.reasons.map((r) => <li key={r.code}><span className="font-medium text-strong">{r.words}</span> <span className="text-muted-foreground">{r.resolve}</span></li>)}
          {bank && !bank.ready ? <li><span className="font-medium text-strong">{bank.words}</span> <span className="text-muted-foreground">{bank.next} You can still pay {first} yourself and record it.</span></li> : null}
          {w.holds.map((h) => (
            <li key={h.holdId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-500/25 bg-brand-soft/55 px-3.5 py-2.5">
              <span className="min-w-0 flex-1 basis-52">
                <span className="font-medium text-strong">Paused ({h.scope}): {h.reason}</span>
                <span className="block text-xs text-muted-foreground">{h.reviewer} reviews by {calendarDate(h.reviewOn, false)}{h.overdue ? " (overdue)" : ""}</span>
              </span>
              <Button size="sm" variant="secondary" onClick={() => setResuming(h.holdId)}>Resume</Button>
            </li>
          ))}
          {w.warnings.map((line) => <li key={line} className="text-[13px] text-muted-foreground">{line}</li>)}
        </ul>
      ) : null}
      <section aria-label={`${first}'s jobs`} className="grid gap-1.5">
        <h3 className="text-sm font-semibold text-strong">{jobs(w.items.length)}</h3>
        <ul className="divide-y divide-border rounded-xl border border-border bg-card px-3.5 text-sm">
          {w.items.map((i) => (
            <li key={i.earningId} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-2.5">
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2"><span className="font-medium text-strong">{calendarDate(i.date, false)}, {i.service}</span> <Chip tone={JOB_STATE[i.state].tone}>{JOB_STATE[i.state].label}</Chip></span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {i.basis}
                  {i.tipCents ? `, tips ${usd(i.tipCents)}` : ""}
                  {i.lateTipCents ? `, ${usd(i.lateTipCents)} in tips arrived later` : ""}
                  {i.adjustmentCents ? `, adjustments ${usd(i.adjustmentCents)}` : ""}
                </span>
                {i.why && i.state !== "ready" ? <span className="block text-xs text-muted-foreground">{i.why}</span> : null}
              </span>
              <span className="text-strong tabular-nums">{usd(i.state === "paid" || i.state === "in_flight" || i.state === "review" ? (i.totalCents ?? 0) : i.owedCents)}</span>
            </li>
          ))}
        </ul>
      </section>
      <div className="flex flex-wrap gap-2">
        {payable === "no" ? null : <Button variant="primary" size="lg" className="flex-1" onClick={onPay}>{payable === "run" ? `Pay just ${first}` : `Pay ${first} yourself`}, {usd(w.readyCents)}</Button>}
        {w.route === "contractor" ? <Button variant="outline" size="lg" onClick={() => setPausing(true)}><Pause aria-hidden /> Pause their pay</Button> : null}
      </div>
      {pausing ? <PauseDialog worker={w} onClose={() => setPausing(false)} onDone={() => setPausing(false)} /> : null}
      {resuming ? <ResumeDialog hold={{ holdId: resuming, name: w.name }} onClose={() => setResuming(null)} /> : null}
    </PaySheet>
  );
}

function PauseDialog({ worker, onClose, onDone }: { worker: Worker; onClose: () => void; onDone: () => void }) {
  const { companyId, timezone } = useCompany();
  const members = useQuery(api.members.list, { companyId });
  const pause = useMutation(api.payRelease.pause);
  const { busy, error, run } = useRun();
  const today = todayKey(timezone);
  const open = worker.items.filter((i) => i.state === "ready" || i.state === "excluded" || i.state === "review");
  const [scope, setScope] = useState<"all" | "jobs">("all");
  const [jobs, setJobs] = useState<Id<"earnings">[]>([]);
  const [category, setCategory] = useState<"verification" | "disputed_amount" | "other">("verification");
  const [reason, setReason] = useState("");
  const [reviewer, setReviewer] = useState<string>("");
  const [reviewOn, setReviewOn] = useState(addDays(today, 7));
  const owners = (members ?? []).filter((m) => m.role === "owner");
  return (
    <Modal open onClose={onClose} title={`Pause paying ${worker.name}`} description="What's owed stays owed. A pause is never automatic: it needs a reason, a reviewer and a review day.">
      <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), void run(async () => (await pause({ companyId, cleanerId: worker.cleanerId, earningIds: scope === "jobs" ? jobs : [], category, reason, reviewerId: (reviewer || owners[0]?.id) as Id<"members">, reviewOn }), onDone())))}>
        <Field label="Why">
            <RadioGroup value={category} onValueChange={(v) => setCategory(v as typeof category)} options={[{ value: "verification", label: "Checking something first" }, { value: "disputed_amount", label: "An amount is disputed" }, { value: "other", label: "Something else" }]} />
          </Field>
        <Field label="What">
            <RadioGroup value={category === "disputed_amount" ? "jobs" : scope} onValueChange={(v) => setScope(v as typeof scope)} options={[{ value: "all", label: "Everything owed", disabled: category === "disputed_amount" }, { value: "jobs", label: "Only some jobs" }]} />
          </Field>
        {scope === "jobs" || category === "disputed_amount" ? (
          <ul className="grid gap-1">
            {open.map((i) => (
              <li key={i.earningId}>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <Checkbox checked={jobs.includes(i.earningId)} onCheckedChange={(on) => setJobs(on ? [...jobs, i.earningId] : jobs.filter((id) => id !== i.earningId))} />
                  {calendarDate(i.date, false)} · {i.service} · {usd(i.owedCents || (i.totalCents ?? 0))}
                </label>
              </li>
            ))}
          </ul>
        ) : null}
        <Field label="Reason, as it will stay on the record">
          <TextArea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Reviewer">
            <Select value={reviewer || owners[0]?.id || ""} options={owners.map((m) => ({ value: m.id, label: m.name }))} onValueChange={(v) => setReviewer(v ?? "")} />
          </Field>
          <Field label="Review by" hint="Within 30 days.">
            <TextInput type="date" value={reviewOn} min={today} max={addDays(today, 30)} onChange={(e) => setReviewOn(e.target.value)} />
          </Field>
        </div>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!owners.length}>
            <Pause aria-hidden /> Pause
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ResumeDialog({ hold, onClose }: { hold: { holdId: Id<"payHolds">; name: string }; onClose: () => void }) {
  const { companyId } = useCompany();
  const resume = useMutation(api.payRelease.resume);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  return (
    <Modal open onClose={onClose} title={`Resume paying ${hold.name}`} description="The pause ends. They aren't selected for payment by this: choose them in the next review.">
      <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), void run(async () => (await resume({ companyId, holdId: hold.holdId, note }), onClose())))}>
        <Field label="What was resolved">
          <TextInput value={note} onChange={(e) => setNote(e.target.value)} required />
        </Field>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            <Play aria-hidden /> Resume
          </Button>
        </div>
      </form>
    </Modal>
  );
}
