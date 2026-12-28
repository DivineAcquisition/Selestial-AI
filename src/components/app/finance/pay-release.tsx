"use client";

/**
 * Finance › Team Pay › Pay run. For a pay period: what each contractor earned, what still waits for approval,
 * what is ready, paused, in flight and paid, and why anything can't be paid with how to fix it. The Owner
 * selects people and reviews exactly what would be paid; any change after the review refuses it. Approving
 * reserves the jobs at once. Paid outside Selestial: each payment is then confirmed as it arrives. The test
 * provider (development only) proves the provider path with no real money; Stripe ACH requires company enrollment.
 * The review reminder never pays anything.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { useNow } from "@/components/app/use-now";
import { AlertTriangle, Bell, CheckCircle2, Clock, Pause, Play, RotateCcw } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/fields";
import { Checkbox, RadioGroup, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { calendarDate, clientKey, todayKey, usd } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Chip, Notice, eyebrow } from "./kit";

type View = FunctionReturnType<typeof api.payRelease.view>;
type Worker = View["contractors"][number];
type Route = "outside" | "test_provider" | "live_provider";

const addDays = (date: string, days: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
};

const STATE_WORDS: Record<string, { label: string; tone: "success" | "info" | "warning" | "muted" | "danger" | "progress" }> = {
  ready: { label: "Ready", tone: "success" },
  held: { label: "Paused", tone: "warning" },
  review: { label: "Waiting for approval", tone: "info" },
  in_flight: { label: "Payment started", tone: "progress" },
  paid: { label: "Paid", tone: "muted" },
  excluded: { label: "Can't be paid yet", tone: "danger" },
};

export function PayRelease({ period, onPeriod }: { period: { from: string; to: string } | null; onPeriod: (period: { from: string; to: string }) => void }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const today = todayKey(timezone);
  const chosen = period ?? { from: addDays(today, -14), to: addDays(today, -1) };
  const data = useQuery(api.payRelease.view, now ? { companyId, ...chosen, asOf: now } : "skip");
  // Selection is the Owner's alone: nothing is ever selected for them, and resuming a pause selects nobody.
  const [selected, setSelected] = useState<Id<"cleaners">[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [pausing, setPausing] = useState<Worker | null>(null);
  const [resuming, setResuming] = useState<{ holdId: Id<"payHolds">; name: string } | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const dismiss = useMutation(api.payRelease.dismissReminder);
  const { error: dismissError, run: runDismiss } = useRun();

  if (!data) return <Skeleton className="h-96 rounded-2xl" />;
  const t = data.totals;
  const selectable = data.contractors.filter((w) => w.eligible && w.readyCents > 0);
  const chosenReady = data.contractors.filter((w) => selected.includes(w.cleanerId)).reduce((s, w) => s + w.readyCents, 0);
  return (
    <div className="grid gap-5">
      {data.reminder ? (
        <Notice
          tone="info"
          title={`Time to review team pay for ${calendarDate(data.reminder.period.from, false)} to ${calendarDate(data.reminder.period.to, false)}`}
          action={
            <span className="flex gap-2">
              <Button size="xs" variant="outline" onClick={() => onPeriod(data.reminder!.period)}>
                Review this period
              </Button>
              <Button size="xs" variant="ghost" onClick={() => void runDismiss(() => dismiss({ companyId, reminderId: data.reminder!.reminderId }))}>
                Dismiss
              </Button>
            </span>
          }
        >
          Your reminder. Nothing is selected or paid until you choose to.
          <FormError message={dismissError} />
        </Notice>
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="From">
            <TextInput type="date" value={chosen.from} max={chosen.to} onChange={(e) => e.target.value && onPeriod({ ...chosen, from: e.target.value })} />
          </Field>
          <Field label="To">
            <TextInput type="date" value={chosen.to} min={chosen.from} onChange={(e) => e.target.value && onPeriod({ ...chosen, to: e.target.value })} />
          </Field>
        </div>
        <div className="text-right text-xs text-muted-foreground">
          <p>Days on your clock ({data.timezone}).</p>
          {data.schedule.next ? (
            <p>
              Next review {data.schedule.next.words}.{" "}
              <button type="button" className="font-medium text-brand-300 underline-offset-4 hover:underline" onClick={() => setScheduling(true)}>
                Change
              </button>
            </p>
          ) : (
            <button type="button" className="inline-flex items-center gap-1 font-medium text-brand-300 underline-offset-4 hover:underline" onClick={() => setScheduling(true)}>
              <Bell className="size-3.5" aria-hidden /> Remind me to pay
            </button>
          )}
        </div>
      </div>

      <section aria-label="Pay period summary" className="grid grid-cols-2 overflow-hidden rounded-2xl border border-border bg-card lg:grid-cols-5">
        {[
          { label: "Earned in period", value: t.periodCents, sub: "Jobs done in these days" },
          { label: "Outstanding", value: t.outstandingCents, sub: "Everything not yet paid" },
          { label: "Waiting for approval", value: t.pendingReviewCents, sub: "Approve in Jobs first" },
          { label: "Ready to pay", value: t.readyCents, sub: "Approved, verified, not paused", strong: true },
          { label: "Paid in period", value: t.paidCents, sub: t.inFlightCents ? `${usd(t.inFlightCents)} started, not confirmed` : "Payments you confirmed" },
        ].map((cell, i) => (
          <div key={cell.label} className={cn("px-4 py-4 sm:px-5", i > 0 && "border-l border-border", i >= 2 && "max-lg:border-t", i === 2 && "max-lg:border-l-0")}>
            <span className={eyebrow}>{cell.label}</span>
            <span className={cn("mt-2 block font-heading text-2xl leading-none tracking-tight tabular-nums", cell.strong ? "text-brand-300" : "text-strong")}>{usd(cell.value)}</span>
            <span className="mt-2 block text-xs text-muted-foreground">{cell.sub}</span>
          </div>
        ))}
      </section>

      {data.others.length ? (
        <Notice tone="info" title="Not in a contractor pay run">
          {data.others.map((o) => `${o.name}: ${o.reasons[0]?.words ?? ""}`).join(" ")}
        </Notice>
      ) : null}

      <section aria-label="Contractors" className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <Checkbox checked={selectable.length > 0 && selectable.every((w) => selected.includes(w.cleanerId))} disabled={!selectable.length} onCheckedChange={(next) => setSelected(next ? selectable.map((w) => w.cleanerId) : [])} />
            Select everyone ready ({selectable.length})
          </label>
          <Button variant="primary" size="sm" disabled={selected.length === 0} onClick={() => setReviewing(true)}>
            Review selected{selected.length ? ` · ${usd(chosenReady)}` : ""}
          </Button>
        </div>
        {data.contractors.length === 0 ? <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">No contractor pay in these days.</p> : null}
        <ul className="grid gap-2">
          {data.contractors.map((w) => (
            <WorkerRow key={w.cleanerId} worker={w} selected={selected.includes(w.cleanerId)} onSelect={(on) => setSelected(on ? [...selected, w.cleanerId] : selected.filter((id) => id !== w.cleanerId))} onPause={() => setPausing(w)} onResume={(holdId) => setResuming({ holdId, name: w.name })} />
          ))}
        </ul>
      </section>

      <Batches />

      {reviewing ? <ReviewDialog period={chosen} cleanerIds={selected} routes={data.routes} methods={data.methods} onClose={() => setReviewing(false)} onDone={() => { setSelected([]); setReviewing(false); }} /> : null}
      {pausing ? <PauseDialog worker={pausing} onClose={() => setPausing(null)} onDone={() => { setSelected(selected.filter((id) => id !== pausing.cleanerId)); setPausing(null); }} /> : null}
      {resuming ? <ResumeDialog hold={resuming} onClose={() => setResuming(null)} /> : null}
      {scheduling ? <ScheduleDialog current={data.schedule} onClose={() => setScheduling(false)} /> : null}
    </div>
  );
}

function WorkerRow({ worker: w, selected, onSelect, onPause, onResume }: { worker: Worker; selected: boolean; onSelect: (on: boolean) => void; onPause: () => void; onResume: (holdId: Id<"payHolds">) => void }) {
  const can = w.eligible && w.readyCents > 0;
  return (
    <li className={cn("rounded-2xl border bg-card", selected ? "border-brand-500 shadow-[inset_2px_0_0_var(--color-brand-500)]" : "border-border")}>
      <div className="grid gap-3 px-4 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
        <Checkbox checked={selected} disabled={!can} onCheckedChange={onSelect} aria-label={`Select ${w.name}`} className="max-sm:hidden" />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-strong">{w.name}</span>
            <span className="text-xs text-muted-foreground">{w.method ? `${w.method.label}${w.method.verified ? " · verified" : " · not verified"}` : "No pay method"}</span>
            {w.overdue ? <Chip tone="warning">Overdue</Chip> : null}
          </p>
          {w.reasons.map((r) => (
            <p key={r.code} className="mt-0.5 text-xs">
              <span className="text-destructive-foreground">{r.words}</span> <span className="text-muted-foreground">{r.resolve}</span>
            </p>
          ))}
          {w.holds.map((h) => (
            <p key={h.holdId} className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
              <span className="text-warning-foreground">
                Paused ({h.scope}): {h.reason}
              </span>
              <span className="text-muted-foreground">
                {h.reviewer} reviews by {calendarDate(h.reviewOn, false)}
                {h.overdue ? " (overdue)" : ""}
              </span>
              <button type="button" className="font-medium text-brand-300 underline-offset-4 hover:underline" onClick={() => onResume(h.holdId)}>
                Resume
              </button>
            </p>
          ))}
          {w.warnings.map((line) => (
            <p key={line} className="mt-0.5 text-xs text-muted-foreground">
              {line}
            </p>
          ))}
        </div>
        <div className="flex items-center justify-between gap-3 sm:justify-end">
          <label className="flex min-h-11 items-center gap-2 text-sm sm:hidden">
            <Checkbox checked={selected} disabled={!can} onCheckedChange={onSelect} /> Select
          </label>
          <span className="text-right">
            <span className="block font-heading text-lg tabular-nums text-strong">{usd(w.readyCents)}</span>
            <span className="block text-xs text-muted-foreground">ready of {usd(w.outstandingCents)}</span>
          </span>
          {w.route === "contractor" ? (
            <Button variant="ghost" size="sm" onClick={onPause} aria-label={`Pause paying ${w.name}`}>
              <Pause aria-hidden /> Pause
            </Button>
          ) : null}
        </div>
      </div>
      <Disclosure variant="plain" title="Jobs" summary={`${w.items.length} job${w.items.length === 1 ? "" : "s"}`}>
        <ul className="grid gap-1 px-4 pb-3 text-sm">
          {w.items.map((i) => (
            <li key={i.earningId} className="grid grid-cols-[6rem_minmax(0,1fr)_auto] items-start gap-x-3 border-t border-border pt-1.5">
              <span className="text-xs text-muted-foreground tabular-nums">{calendarDate(i.date, false)}</span>
              <span className="min-w-0">
                <span className="text-strong">{i.service}</span> <Chip tone={STATE_WORDS[i.state].tone}>{STATE_WORDS[i.state].label}</Chip>
                <span className="block text-xs text-muted-foreground">
                  {i.basis}
                  {i.tipCents ? ` · tips ${usd(i.tipCents)}` : ""}
                  {i.lateTipCents ? ` · ${usd(i.lateTipCents)} in tips arrived later` : ""}
                  {i.adjustmentCents ? ` · adjustments ${usd(i.adjustmentCents)}` : ""}
                </span>
                {i.why && i.state !== "ready" ? <span className="block text-xs text-muted-foreground">{i.why}</span> : null}
              </span>
              <span className="tabular-nums text-strong">{usd(i.state === "paid" || i.state === "in_flight" || i.state === "review" ? (i.totalCents ?? 0) : i.owedCents)}</span>
            </li>
          ))}
        </ul>
      </Disclosure>
    </li>
  );
}

function ReviewDialog({ period, cleanerIds, routes, methods, onClose, onDone }: { period: { from: string; to: string }; cleanerIds: Id<"cleaners">[]; routes: View["routes"]; methods: View["methods"]; onClose: () => void; onDone: () => void }) {
  const { companyId } = useCompany();
  const [asOf] = useState(() => Date.now());
  const [route, setRoute] = useState<Route>("outside");
  const [method, setMethod] = useState<(typeof methods)[number]>("zelle");
  const [consent, setConsent] = useState<string | null>(null);
  const [when, setWhen] = useState("");
  const scheduledFor = route === "live_provider" && when ? new Date(when).getTime() : undefined;
  const invalidTime = scheduledFor !== undefined && (!Number.isFinite(scheduledFor) ||
    scheduledFor <= asOf || scheduledFor > asOf + 30 * 86_400_000);
  const [key] = useState(() => clientKey());
  const preview = useQuery(api.payRelease.preview, { companyId, cleanerIds, ...period, route, asOf, scheduledFor: invalidTime ? undefined : scheduledFor });
  const confirmed = !!preview && consent === preview.bindsTo && !invalidTime;
  const release = useMutation(api.payRelease.release);
  const { busy, error, run } = useRun();
  const [done, setDone] = useState<{ recipients: number; totalCents: number } | null>(null);
  const options = [
    { value: "outside", label: "I'll pay them myself", description: "Selestial records each payment as started; you confirm each one when it arrives." },
    ...(routes.test.ok ? [{ value: "test_provider", label: "Test mode provider", description: "Development only. No real money moves." }] : []),
    { value: "live_provider", label: routes.sandbox ? "Stripe ACH sandbox" : "Bank transfer · ACH",
      description: routes.live.ok ? routes.sandbox ? "Simulate transfers with Stripe test funds." : "Send automatically from your company’s prefunded Stripe balance, now or later." : routes.live.words,
      disabled: !routes.live.ok },
  ];
  return (
    <Modal open onClose={onClose} title="Review this pay run" description={`${calendarDate(period.from, false)} to ${calendarDate(period.to, false)}. Approving reserves these jobs. Anything that changes before you approve refuses it.`}>
      {done ? (
        <div className="grid gap-3">
          <Notice tone="success" title={`${usd(done.totalCents)} to ${done.recipients} contractor${done.recipients === 1 ? "" : "s"} started`}>
            {route === "live_provider" ? routes.sandbox ? "Stripe sandbox run scheduled. No real money moves." :
              "ACH run approved. Follow each transfer below. Confirm receipt only after the bank credits the contractor." :
              route === "test_provider" ? "Sent to the test provider at the time shown. No real money moves." : "Pay them now. Each payment counts as paid only once you confirm it arrived."}
          </Notice>
          <div className="flex justify-end">
            <Button variant="primary" onClick={onDone}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid max-h-[72vh] gap-4 overflow-y-auto">
          <Field label="How they're paid">
            <RadioGroup value={route} onValueChange={(next) => { setConsent(null); setRoute(next as Route); }} options={options} />
          </Field>
          {route === "outside" ? (
            <Field label="Method">
              <Select value={method} options={methods.filter((m) => m !== "payroll").map((m) => ({ value: m, label: m.replace("_", " ") }))} onValueChange={(next) => next && setMethod(next)} />
            </Field>
          ) : null}
          {route === "live_provider" ? (
            <div className="grid gap-2 rounded-xl border border-border bg-muted/30 p-3">
              <Field label="Automatic transfer time (optional)">
                <input type="datetime-local" className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  value={when} onChange={(event) => { setConsent(null); setWhen(event.target.value); }} />
              </Field>
              <p className="text-xs text-muted-foreground">Use your device’s time zone. Leave blank to send after approval. The review shows company time.</p>
              {invalidTime ? <FormError message="Choose a future time within 30 days." /> : null}
            </div>
          ) : null}
          {!preview ? (
            <Skeleton className="h-32" />
          ) : (
            <>
              {preview.testMode ? <Chip tone="warning">Test mode</Chip> : null}
              <ul className="grid gap-1.5">
                {preview.recipients.map((r) => (
                  <li key={r.cleanerId} className="rounded-xl border border-border px-3 py-2 text-sm">
                    <span className="flex justify-between gap-2">
                      <span className="font-medium text-strong">{r.name}</span>
                      <span className="tabular-nums text-strong">{usd(r.amountCents)}</span>
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {r.lines.length} job{r.lines.length === 1 ? "" : "s"} · {r.method ?? "no method"}
                      {r.lines.some((l) => l.lateTipCents) ? " · includes tips that arrived later" : ""}
                    </span>
                  </li>
                ))}
              </ul>
              {preview.excluded.length ? (
                <div className="grid gap-1 rounded-xl border border-warning/40 bg-warning/6 px-3 py-2 text-sm">
                  <p className="font-medium text-strong">Left out</p>
                  {preview.excluded.map((x) => (
                    <p key={`${x.cleanerId}-${x.name}`} className="text-xs">
                      <span className="text-strong">{x.name}:</span> <span className="text-muted-foreground">{x.words} {x.resolve ?? ""}</span>
                    </p>
                  ))}
                </div>
              ) : null}
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Total</dt>
                <dd className="text-right font-medium tabular-nums text-strong">{usd(preview.totalCents)} {preview.currency}</dd>
                <dt className="text-muted-foreground">Fees</dt>
                <dd className="text-right text-xs text-muted-foreground">{preview.feesWords}</dd>
                <dt className="text-muted-foreground">Paid from</dt>
                <dd className="text-right text-xs text-muted-foreground">{preview.funding}</dd>
                <dt className="text-muted-foreground">When</dt>
                <dd className="text-right text-xs text-muted-foreground">{preview.when.words}. {preview.when.arrival}</dd>
              </dl>
              {!preview.gate.ok ? <FormError message={preview.gate.words} /> : null}
              <label className="flex items-start gap-2 text-sm">
                <Checkbox className="mt-0.5" checked={confirmed} disabled={invalidTime || !preview.gate.ok || preview.recipients.length === 0} onCheckedChange={(checked) => setConsent(checked ? preview.bindsTo : null)} />
                <span>{preview.lines.join(" ")}</span>
              </label>
            </>
          )}
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!preview || !confirmed || !preview.gate.ok}
              onClick={() => void run(async () => setDone(await release({ companyId, cleanerIds, ...period, route, asOf, scheduledFor, method: route === "outside" ? method : undefined, bindsTo: preview!.bindsTo, clientKey: key, confirmed })))}
            >
              <CheckCircle2 aria-hidden /> {route === "live_provider" ? routes.sandbox ? "Test ACH" : when ? "Schedule ACH" : "Send ACH" : "Approve"} {preview ? usd(preview.totalCents) : ""}
            </Button>
          </div>
        </div>
      )}
    </Modal>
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

function ScheduleDialog({ current, onClose }: { current: View["schedule"]; onClose: () => void }) {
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

const PAYOUT_TONE: Record<string, "success" | "info" | "warning" | "muted" | "danger" | "progress"> = { reserved: "muted", submitted: "progress", uncertain: "warning", not_found: "warning", arrived: "success", failed: "danger", returned: "danger", canceled: "muted" };

function Batches() {
  const { companyId } = useCompany();
  const rows = useQuery(api.payRelease.batches, { companyId });
  const check = useMutation(api.payRelease.checkPayout);
  const resolve = useMutation(api.payRelease.resolveNotFound);
  const cancel = useMutation(api.payRelease.cancelScheduled);
  const { error, run } = useRun();
  const shown = useMemo(() => rows ?? [], [rows]);
  if (!shown.length) return null;
  return (
    <section aria-label="Recent pay runs" className="grid gap-2">
      <h3 className="text-sm font-semibold text-strong">Recent pay runs</h3>
      <FormError message={error} />
      <ul className="grid gap-2">
        {shown.map((b) => (
          <li key={b.batchId} className="rounded-2xl border border-border bg-card px-4 py-3 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-strong">
                {calendarDate(b.period.from, false)} to {calendarDate(b.period.to, false)} · {usd(b.totalCents)}
              </span>
              {b.testMode ? <Chip tone="warning">Test mode</Chip> : b.route === "live_provider" ? <Chip tone="progress">Company ACH</Chip> : <Chip tone="muted">Paid outside Selestial</Chip>}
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
                  {b.route === "live_provider" && r.payout?.ref ? <span>Stripe {r.payout.ref}</span> : null}
                  {b.route === "live_provider" && r.status === "paid" && r.payout?.state === "submitted" ? <Chip tone="success">Receipt confirmed</Chip> : null}
                  {(b.route === "live_provider" ? r.payout?.ref && ["uncertain", "submitted"].includes(r.payout.state) : r.payout?.state === "uncertain") ? (
                    <Button size="xs" variant="outline" onClick={() => void run(() => check({ companyId, paymentId: r.paymentId }))}>
                      <RotateCcw aria-hidden /> Check status
                    </Button>
                  ) : null}
                  {r.payout?.state === "not_found" ? (
                    <>
                      <Button size="xs" variant="outline" onClick={() => void run(() => resolve({ companyId, paymentId: r.paymentId, action: "resend" }))}>
                        Send again (same request)
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => void run(() => resolve({ companyId, paymentId: r.paymentId, action: "release" }))}>
                        Release the jobs
                      </Button>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Clock className="size-3.5" aria-hidden /> Started isn&apos;t arrived. A payment counts as paid only once you confirm the cleaner received it.
        <AlertTriangle className="hidden" aria-hidden />
      </p>
    </section>
  );
}
