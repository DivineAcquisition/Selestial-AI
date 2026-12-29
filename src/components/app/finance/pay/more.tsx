"use client";

/** The smaller things around a pay run, each one press away and saying what is behind it: past runs, bank transfers, autopay, the numbers, the reminder and which days. */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { OpenButton } from "@/components/app/open-button";
import { PRESS } from "@/components/app/white-glass";
import { BankIcon, BarChart3, Bell, CalendarIcon, HistoryIcon, RefreshCw, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/selection";
import { todayKey, usd } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { PayNote } from "../ach-parts";
import { stepsLeft } from "../ach-setup";
import { Autopay } from "../autopay";
import { connectNote } from "../connect-setup";
import { PayFace, PaySheet, periodWords, type PayView, type Period } from "../pay-shared";
import { goTo, stageOf, type Pay, type PayNav } from "./data";

type More = { icon: LucideIcon; label: string; note?: string | null; flag?: boolean; go: () => void };

export function MoreLinks({ pay, nav }: { pay: Pay; nav: PayNav }) {
  const { setup, connect, runs, autopay, data } = pay;
  const [part, setPart] = useState<"autopay" | "numbers" | "reminder" | null>(null);
  const now = runs.flatMap((b) => b.recipients.map((r) => ({ stage: stageOf(r), action: r.transfer?.action ?? (r.status === "started" ? "confirm_receipt" : null) })));
  const fix = now.filter((s) => s.stage === "needs_attention" || s.stage === "unknown").length, confirm = now.filter((s) => s.action === "confirm_receipt").length;
  const next = autopay?.plan?.next[0];
  const links: More[] = [
    { icon: HistoryIcon, label: "Past runs", note: fix ? `${fix} to look at` : confirm ? `${confirm} to confirm` : runs.length ? null : "none yet", flag: fix + confirm > 0, go: () => goTo(nav, { view: "runs" }) },
    ...(connect ? [{ icon: BankIcon, label: "Bank transfers", ...connectNote(connect), go: () => goTo(nav, { view: "bank" }) }] : setup?.configured ? [{ icon: BankIcon, label: "Bank transfers", note: setup.ready && !stepsLeft(setup) ? "ready" : `${stepsLeft(setup)} to do`, flag: stepsLeft(setup) > 0, go: () => goTo(nav, { view: "bank" }) }] : []),
    ...(autopay && (autopay.connected || autopay.plan) ? [{ icon: RefreshCw, label: "Autopay", note: autopay.plan?.status === "active" ? (next ? `next ${next.words.split(",").slice(0, 2).join(",")}` : "on") : autopay.plan?.status === "paused" ? "paused" : "off", flag: autopay.plan?.status === "paused" || Boolean(autopay.plan?.warning), go: () => setPart("autopay") }] : []),
    { icon: BarChart3, label: "The numbers", go: () => setPart("numbers") },
    { icon: Bell, label: "Reminder", note: data.schedule.next ? data.schedule.next.words : "off", go: () => setPart("reminder") },
  ];
  return (
    <>
      <nav aria-label="More about pay" className="flex flex-wrap gap-2">
        {links.map(({ icon: Icon, label, note, flag, go }) => (
          <OpenButton key={label} onClick={go} className={cn("inline-flex min-h-10 items-center gap-2 rounded-xl px-3.5 text-sm font-semibold text-strong pointer-coarse:min-h-11", PRESS)}>
            <Icon aria-hidden className="size-4 text-brand-300" /> {label}
            {note ? <span className={flag ? "text-brand-300" : "font-normal text-muted-foreground"}>{note}</span> : null}
          </OpenButton>
        ))}
      </nav>
      {part === "autopay" ? <PaySheet wide title="Autopay" onClose={() => setPart(null)}><Autopay /></PaySheet> : null}
      {part === "numbers" ? <PaySheet over={<>Pay for {periodWords(pay.chosen)}</>} title="The numbers" onClose={() => setPart(null)}><Numbers data={data} open={(id) => goTo(nav, { view: "person", cleaner: id })} /></PaySheet> : null}
      {part === "reminder" ? <ScheduleDialog current={data.schedule} onClose={() => setPart(null)} /> : null}
    </>
  );
}

export function Numbers({ data, open }: { data: PayView; open: (id: Id<"cleaners">) => void }) {
  const t = data.totals;
  return (
    <>
      <dl className="divide-y divide-border rounded-xl border border-border bg-card px-3.5">
        {[
          { label: "Ready to pay", value: t.readyCents, sub: "Approved, verified, not paused" },
          { label: "Waiting for approval", value: t.pendingReviewCents, sub: "Approve in Jobs first" },
          { label: "Outstanding", value: t.outstandingCents, sub: "Everything not yet paid" },
          { label: "Earned in these days", value: t.periodCents, sub: "Jobs done in them" },
          { label: "Paid in these days", value: t.paidCents, sub: t.inFlightCents ? `${usd(t.inFlightCents)} started, not confirmed` : "Payments you confirmed" },
        ].map((x) => (
          <div key={x.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2.5">
            <dt><span className="block text-sm font-semibold text-strong">{x.label}</span><span className="block text-xs text-muted-foreground">{x.sub}</span></dt>
            <dd className="font-heading text-lg font-semibold tracking-[-0.02em] text-strong tabular-nums">{usd(x.value)}</dd>
          </div>
        ))}
      </dl>
      {data.contractors.length ? (
        <section aria-label="Everyone" className="grid gap-1.5">
          <h3 className="text-sm font-semibold text-strong">Everyone</h3>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {data.contractors.map((w) => (
              <li key={w.cleanerId}>
                <OpenButton onClick={() => open(w.cleanerId)} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
                  <PayFace name={w.name} />
                  <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-strong">{w.name}</span><span className="block text-xs text-muted-foreground tabular-nums">{[`${usd(w.outstandingCents)} owed`, w.inFlightCents ? `${usd(w.inFlightCents)} started` : null, w.paidCents ? `${usd(w.paidCents)} paid` : null].filter(Boolean).join(", ")}</span></span>
                  <span className="text-right text-sm font-semibold text-strong tabular-nums">{usd(w.readyCents)}<span className="block text-xs font-normal text-muted-foreground">ready</span></span>
                </OpenButton>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

export function Reminder({ reminder, onPeriod }: { reminder: NonNullable<PayView["reminder"]>; onPeriod: (period: Period) => void }) {
  const { companyId } = useCompany();
  const dismiss = useMutation(api.payRelease.dismissReminder);
  const { error, run } = useRun();
  return (
    <PayNote
      title={`Time to review team pay for ${periodWords(reminder.period)}`}
      action={
        <span className="flex gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => onPeriod(reminder.period)}>Review this period</Button>
          <Button size="sm" variant="ghost" onClick={() => void run(() => dismiss({ companyId, reminderId: reminder.reminderId }))}>Dismiss</Button>
        </span>
      }
    >
      Your reminder. Nothing is chosen or paid until you choose to.
      <FormError message={error} />
    </PayNote>
  );
}

export function DaysDialog({ chosen, timezone, onPeriod, onClose }: { chosen: Period; timezone: string; onPeriod: (period: Period) => void; onClose: () => void }) {
  const [from, setFrom] = useState(chosen.from);
  const [to, setTo] = useState(chosen.to);
  return (
    <Modal open onClose={onClose} title="Which days" description={`Days on your clock (${timezone}). Approved pay from before them still shows until it is paid.`}>
      <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), onPeriod({ from, to }), onClose())}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="From"><TextInput type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} required /></Field>
          <Field label="To"><TextInput type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required /></Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary"><CalendarIcon aria-hidden /> Show these days</Button>
        </div>
      </form>
    </Modal>
  );
}

function ScheduleDialog({ current, onClose }: { current: PayView["schedule"]; onClose: () => void }) {
  const { companyId, timezone } = useCompany();
  const save = useMutation(api.payRelease.saveSchedule);
  const { busy, error, run } = useRun();
  const [cadence, setCadence] = useState(current.cadence);
  const [startOn, setStartOn] = useState(current.startOn ?? todayKey(timezone));
  const [time, setTime] = useState(current.time);
  return (
    <Modal open onClose={onClose} title="Remind me to pay" description={`A reminder to review team pay, on your clock (${timezone}). It never selects, approves or pays anyone.`}>
      <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), void run(async () => (await save({ companyId, cadence, startOn: cadence === "manual" ? undefined : startOn, time }), onClose())))}>
        <Field label="How often">
            <RadioGroup value={cadence} onValueChange={(v) => setCadence(v as typeof cadence)} options={[{ value: "manual", label: "No reminder" }, { value: "once", label: "Once" }, { value: "weekly", label: "Every week" }, { value: "biweekly", label: "Every two weeks" }]} />
          </Field>
        {cadence !== "manual" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={cadence === "once" ? "On" : "Starting"}>
              <TextInput type="date" value={startOn} onChange={(e) => setStartOn(e.target.value)} />
            </Field>
            <Field label="At">
              <TextInput type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </Field>
          </div>
        ) : null}
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
