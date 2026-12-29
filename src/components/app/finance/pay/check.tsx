"use client";

/**
 * Finance › Team Pay › jobs to check. The jobs on one side; on the other the open one, with the money it made falling to who
 * gets it. Approving agrees the amount and adds it to what they're owed: it is never a payment. Everything that can change a
 * job's pay is under "Change it", and each change keeps its reason.
 */
import { useMutation, useQuery } from "convex/react";
import { useMemo, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { OpenButton } from "@/components/app/open-button";
import { Answer, FIGURE, FOCUS, PAPER, TRACE, WHITE } from "@/components/app/white-glass";
import { Check, ChevronRight, Clock, HandCoinsIcon, PlusMinusIcon, RefreshCw, RotateCcw, Wallet, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/fields";
import { SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { calendarDate, moment, usd } from "@/lib/app/finance";
import { byMethod } from "@/lib/app/pay-books";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { Chip, PayNote, type Tone } from "../ach-parts";
import { jobs, PayFace } from "../pay-shared";
import { goTo, type PayNav } from "./data";
import { AdjustDialog, ApproveAllDialog, hours, HoursDialog, PaymentDialog, ReasonDialog, TipDialog, type JobRow } from "./dialogs";
import { first, TimeBars } from "./look";
import { SplitRibbons } from "./split";

const TONE: Record<JobRow["status"], Tone> = { calculated: "info", needs_review: "warning", approved: "progress", payment_started: "progress", paid: "success", void: "muted" };
const FILTERS = [
  { id: "review", label: "To check" },
  { id: "approved", label: "Approved" },
  { id: "started", label: "On its way" },
  { id: "paid", label: "Paid" },
  { id: "all", label: "All" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];
/** How many jobs show at once before "Show more": the totals always count them all. */
const FIRST = 40;

export function PayCheck({ nav }: { nav: PayNav }) {
  const { companyId } = useCompany();
  const open = nav.params.get("earning") as Id<"earnings"> | null;
  const asked = FILTERS.find((f) => f.id === nav.params.get("filter"))?.id;
  // A job opened from somewhere else may be in any state: every job is listed beside it.
  const filter: Filter = asked ?? (open && nav.params.get("view") !== "check" ? "all" : "review");
  const data = useQuery(api.teamPay.overview, { companyId, filter });
  const paper = useRef<HTMLDivElement>(null);
  const [many, setMany] = useState(false);
  const [more, setMore] = useState(1);
  const ready = useMemo(() => (data?.rows ?? []).filter((r) => r.status === "calculated" && r.bindsTo), [data]);
  if (!data) return <div aria-busy className="grid gap-5"><Skeleton className="h-12 w-64 rounded-xl" /><Skeleton className="h-[30rem] rounded-3xl" /></div>;
  // What needs a look comes first; the rest keep their order.
  const sorted = filter === "review" ? [...data.rows].sort((a, b) => Number(b.flags.length > 0) - Number(a.flags.length > 0)) : data.rows;
  const rows = sorted.slice(0, FIRST * more), selected = open ?? rows[0]?.id ?? null;
  const count = data.counts.review;
  const pick = (id: Id<"earnings">) => {
    goTo(nav, { view: "check", earning: id, ...(filter === "review" ? {} : { filter }) }, false);
    // On a phone the open job is above the list: pressing one further down has to bring it into view, or nothing seems to happen.
    const el = paper.current;
    if (!el || el.getBoundingClientRect().top >= 0) return;
    el.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    el.focus({ preventScroll: true });
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Answer
        over="Team pay"
        title={count ? `${jobs(count)} to check.` : "Every job is checked."}
        back={{ label: "Back to Team pay", go: () => goTo(nav, {}) }}
        actions={filter === "review" && ready.length > 1 ? <Button variant="outline" size="lg" onClick={() => setMany(true)}><Check aria-hidden /> {ready.length === 2 ? "Approve both" : `Approve ${ready.length}`}</Button> : null}
      />
      {data.hasEmployees ? <PayNote title="Employees are paid through your payroll">For employees, Selestial records hours and gross pay for your payroll provider. It doesn&apos;t calculate or withhold taxes or file payroll.</PayNote> : null}
      <div className="grid items-start gap-5 @4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <div className="order-2 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3.5 @4xl/main:order-1">
          <div className="max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <SegmentedControl label="Which jobs" hideLabel density="compact" className="w-max [&>div]:flex-nowrap" value={filter} options={FILTERS.map((f) => ({ id: f.id, label: <>{f.label}<span className="ml-1.5 text-xs text-muted-foreground tabular-nums">{data.counts[f.id]}</span></> }))} onChange={(id) => (setMore(1), goTo(nav, { view: "check", ...(id === "review" ? {} : { filter: id }) }, false))} />
          </div>
          <ul aria-label="Jobs" className={cn("overflow-hidden rounded-3xl", WHITE)}>
            {rows.map((r) => <JobLine key={r.id} row={r} on={r.id === selected} onPick={() => pick(r.id)} />)}
            {rows.length ? null : <li className="px-6 py-9 text-center text-sm text-muted-foreground"><span className="block text-base font-semibold text-strong">Nothing here</span>{filter === "review" ? "When a job is finished, each cleaner's pay for it comes here for you to check." : "No jobs in this state right now."}</li>}
          </ul>
          {data.rows.length > rows.length ? <Button variant="outline" onClick={() => setMore(more + 1)}>Show more jobs</Button> : null}
          {data.rows.length >= 500 && data.rows.length < data.counts[filter] ? <p className="text-xs text-muted-foreground">The newest {data.rows.length} of {data.counts[filter]} are listed. The totals count them all.</p> : null}
        </div>
        <div ref={paper} tabIndex={-1} className="order-1 min-w-0 scroll-mt-24 outline-none empty:hidden @4xl/main:order-2">{selected ? <JobPaper key={selected} earningId={selected} nav={nav} onDone={() => goTo(nav, { view: "check", ...(filter === "review" ? {} : { filter }) }, false)} /> : null}</div>
      </div>
      <ApproveAllDialog rows={ready} open={many} onClose={() => setMany(false)} />
    </div>
  );
}

function JobLine({ row: r, on, onPick }: { row: JobRow; on: boolean; onPick: () => void }) {
  const waits = r.status === "calculated" || r.status === "needs_review";
  return (
    <li className="border-t border-[#ece9f5] first:border-t-0 dark:border-white/10">
      <OpenButton onClick={onPick} aria-current={on || undefined} className={cn("flex min-h-18 w-full items-center gap-3 px-4 py-3 text-left hover:bg-brand-500/[.04]", FOCUS, "focus-visible:-outline-offset-2", on && "bg-brand-500/[.08] hover:bg-brand-500/[.08] dark:bg-brand-500/20")}>
        <PayFace name={r.cleaner} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold tracking-[-0.015em] text-strong">{r.cleaner}</span>
          <span className="block truncate text-[13px] text-muted-foreground">{r.service}, {r.day}</span>
          <span className={cn("line-clamp-2 block text-[13px] leading-snug", r.flags.length ? "font-medium text-brand-300" : "text-muted-foreground")}>{r.flags[0] ?? (waits ? "Nothing unusual" : r.statusWords)}</span>
        </span>
        <span className="shrink-0 text-right text-base font-semibold text-strong tabular-nums">{r.totalCents === null ? <span className="text-sm font-normal text-muted-foreground">Not worked out</span> : usd(r.totalCents)}</span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300 @4xl/main:hidden" />
      </OpenButton>
    </li>
  );
}

const TIMELINE: Record<string, string> = {
  "earning.calculated": "Worked out from the job", "earning.approved": "Approved", "earning.unapproved": "Approval undone", "earning.reopened": "Changed after approval", "earning.adjusted": "Adjusted",
  "earning.adjustment_reversed": "Adjustment reversed", "earning.hours_corrected": "Hours corrected", "earning.recalculated": "Worked out with current pay", "earning.voided": "Set aside",
};

function JobPaper({ earningId, nav, onDone }: { earningId: Id<"earnings">; nav: PayNav; onDone: () => void }) {
  const { companyId, timezone } = useCompany();
  const e = useQuery(api.teamPay.earning, { companyId, earningId });
  const approve = useMutation(api.teamPay.approve);
  const unapprove = useMutation(api.teamPay.unapprove);
  const recalculate = useMutation(api.teamPay.useCurrentPay);
  const reverse = useMutation(api.teamPay.reverseAdjustment);
  const { busy, error, run, setError } = useRun();
  const [dialog, setDialog] = useState<null | "change" | "hours" | "adjust" | "pay" | "tip">(null);
  const [reversing, setReversing] = useState<{ id: string; cents: number; reason: string } | null>(null);
  if (!e) return <Skeleton className="h-[34rem] rounded-2xl" />;
  const frozen = e.status === "payment_started" || e.status === "paid", canEdit = !frozen && e.status !== "void", waits = canEdit && e.status !== "approved";
  const adjustments = e.adjustments.filter((a) => !a.reversed);
  const change: { icon: LucideIcon; label: string; note: string; go: () => void }[] = [
    { icon: PlusMinusIcon, label: "Add or take off pay", note: "With a reason they can see", go: () => setDialog("adjust") },
    ...(e.method === "hourly" ? [{ icon: Clock, label: "Correct the hours", note: `${hours(e.facts.paidMinutes)} paid now`, go: () => setDialog("hours") }] : []),
    { icon: HandCoinsIcon, label: "Record a tip", note: "Given outside the pay page", go: () => setDialog("tip") },
    ...(e.payUsedDiffers ? [{ icon: RefreshCw, label: "Use their pay as it is now", note: e.currentPay, go: () => void run(async () => { await recalculate({ companyId, earningId: e.id }); setDialog(null); }) }] : []),
    ...(e.status === "approved" ? [{ icon: RotateCcw, label: "Undo the approval", note: "It comes back to be checked", go: () => void run(async () => { await unapprove({ companyId, earningId: e.id }); setDialog(null); }) }] : []),
  ];
  const say = () => run(async () => {
    const result = await approve({ companyId, earningId: e.id, bindsTo: e.bindsTo! });
    if (result.ok) onDone(); else setError(result.words);
  });
  return (
    <section aria-label={`${e.cleaner}, ${e.service}`} className={cn(PAPER, TRACE, "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5 p-4.5 @2xl/main:p-6")}>
      <header className="flex items-center gap-3">
        <PayFace name={e.cleaner} size="md" />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-tight font-semibold tracking-[-0.03em] text-strong">
            <OpenButton onClick={() => goTo(nav, { view: "person", cleaner: e.cleanerId })} className={cn("rounded text-left underline-offset-4 hover:underline", FOCUS)}>{first(e.cleaner)}’s {e.service.toLowerCase()}</OpenButton>
          </h2>
          <p className="truncate text-sm text-muted-foreground">{calendarDate(e.date)}, for {e.customer}</p>
        </div>
        {waits ? null : <Chip tone={TONE[e.status]}>{e.statusWords}</Chip>}
      </header>
      {e.flags.length ? <PayNote title="Look at this first"><ul className="grid gap-1">{e.flags.map((f) => <li key={f}>{f}</li>)}</ul></PayNote> : null}
      {e.voidReason ? <PayNote title="Set aside">{e.voidReason}</PayNote> : null}
      {e.split ? <SplitRibbons split={e.split} mine={e.id} how={`${e.basis}${e.tipCents ? ", and their tip" : ""}`} /> : (
        <div className="rounded-2xl bg-[#f7f5fd] px-4.5 py-4 dark:bg-[#26213a]">
          <p className="text-[0.95rem] text-muted-foreground">{first(e.cleaner)} gets</p>
          <p className={cn(FIGURE, "mt-2 text-[2.1rem]")}>{e.totalCents === null ? "Not worked out" : usd(e.totalCents)}</p>
          <p className="mt-2 text-[13px] text-muted-foreground">{e.basis}{e.facts.priceCents === null ? ". This job has no price, so what you keep isn't known." : ""}</p>
        </div>
      )}
      {adjustments.length || e.lateTipCents ? (
        <ul aria-label="Changes to this pay" className="grid gap-1.5 text-sm">
          {adjustments.map((a) => (
            <li key={a.id} className="flex items-center gap-2"><span className="min-w-0 flex-1 text-muted-foreground"><span className="font-medium text-strong">{a.cents > 0 ? "Added" : "Taken off"} {usd(Math.abs(a.cents))}</span>, {a.reason}</span>{canEdit ? <Button size="xs" variant="ghost" aria-label={`Reverse the ${usd(a.cents)} adjustment`} onClick={() => setReversing(a)}><RotateCcw aria-hidden /> Reverse</Button> : null}</li>
          ))}
          {e.lateTipCents ? <li className="font-medium text-strong">{usd(e.lateTipCents)} in tips came after this was paid, and is still owed.</li> : null}
        </ul>
      ) : null}
      {e.facts.workedMinutes === null ? <p className="text-sm text-muted-foreground">Time on the job wasn&apos;t recorded. {hours(e.facts.scheduledMinutes)} was planned.</p> : <TimeBars planned={e.facts.scheduledMinutes} worked={e.facts.workedMinutes} say={hours} />}
      <div className="grid gap-2">
        {canEdit ? (
          <div className="flex gap-2.5">
            {waits ? <Button variant="primary" size="xl" className="flex-1" loading={busy} disabled={!e.bindsTo} onClick={() => void say()}>Approve {e.totalCents === null ? "" : usd(e.totalCents)}</Button> : <Button variant="primary" size="xl" className="flex-1" onClick={() => setDialog("pay")}><Wallet aria-hidden /> Record a payment</Button>}
            <Button variant="outline" size="xl" onClick={() => setDialog("change")}>Change it</Button>
          </div>
        ) : e.lateTipCents ? <Button variant="primary" size="xl" onClick={() => setDialog("pay")}>Pay the {usd(e.lateTipCents)} tip</Button> : null}
        {waits ? <p className="text-center text-[13px] text-muted-foreground">Added to what {first(e.cleaner)} is owed. Nothing is sent yet.</p> : null}
        <FormError message={error} />
      </div>
      {e.payment ? <p className="text-sm text-muted-foreground"><span className="font-medium text-strong">{e.payment.status === "paid" ? "Paid" : e.payment.status === "started" ? "Payment started" : "Payment canceled"}, {usd(e.payment.amountCents)} by {byMethod(e.payment.method)}.</span> {e.payment.paidOn ? `You confirmed it on ${calendarDate(e.payment.paidOn)}.` : e.payment.status === "started" ? `Started ${moment(e.payment.startedAt, timezone)}. It counts as paid when you confirm it arrived.` : ""}{e.payment.reference ? ` Reference ${e.payment.reference}.` : ""}</p> : null}
      <Disclosure variant="plain" title="Times and history" summary={`${e.timeline.length} ${e.timeline.length === 1 ? "step" : "steps"}`}>
        <dl className="grid grid-cols-2 gap-3 pb-3 text-sm @2xl/main:grid-cols-3">
          <div><dt className="text-xs text-muted-foreground">Arrived</dt><dd className="text-strong">{e.facts.checkInAt ? moment(e.facts.checkInAt, timezone, true) : "Not recorded"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Marked complete</dt><dd className="text-strong">{e.facts.completedAt ? moment(e.facts.completedAt, timezone, true) : "Not recorded"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">{e.method === "hourly" ? "Paid hours" : "Paid by"}</dt><dd className="text-strong">{e.method === "hourly" ? `${hours(e.facts.paidMinutes)}, ${e.facts.minutesSource}` : "the job, not the time"}</dd></div>
        </dl>
        {e.hoursCorrection ? <p className="pb-2 text-xs text-muted-foreground">You corrected the hours: {e.hoursCorrection.reason}</p> : null}
        {e.approved ? <p className="pb-2 text-xs text-muted-foreground">Approved {usd(e.approved.totalCents)} by {e.approved.by}, {moment(e.approved.at, timezone, true)}</p> : null}
        <ol className="grid gap-1.5 pb-1 text-xs">
          {e.timeline.map((row) => <li key={row.id} className="flex justify-between gap-3"><span className="text-strong">{TIMELINE[row.type] ?? "Changed"}</span><span className="text-muted-foreground tabular-nums">{row.amountCents !== null ? `${usd(row.amountCents)}, ` : ""}{moment(row.at, timezone, true)}</span></li>)}
        </ol>
      </Disclosure>

      {dialog === "change" ? (
        <Modal open onClose={() => setDialog(null)} title="Change this pay" description={`${e.cleaner}, ${e.service}. Each change is kept, with its reason.`}>
          <ul className="grid gap-2">
            {change.map((c) => (
              <li key={c.label}>
                <button type="button" disabled={busy} onClick={c.go} className={cn("flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left hover:bg-brand-500/[.05] disabled:opacity-60", WHITE, FOCUS)}>
                  <c.icon aria-hidden className="size-5 shrink-0 text-brand-300" />
                  <span className="min-w-0 flex-1"><span className="block text-[0.95rem] font-semibold text-strong">{c.label}</span><span className="block text-[13px] text-muted-foreground">{c.note}</span></span>
                  <ChevronRight aria-hidden className="size-4 text-brand-300" />
                </button>
              </li>
            ))}
          </ul>
          <FormError message={error} />
        </Modal>
      ) : null}
      <HoursDialog open={dialog === "hours"} onClose={() => setDialog(null)} earningId={e.id} current={e.facts.paidMinutes} corrected={Boolean(e.hoursCorrection)} />
      <AdjustDialog open={dialog === "adjust"} onClose={() => setDialog(null)} earningId={e.id} />
      <TipDialog open={dialog === "tip"} onClose={() => setDialog(null)} jobId={e.jobId} />
      <ReasonDialog open={reversing !== null} onClose={() => setReversing(null)} title={reversing ? `Reverse the ${usd(reversing.cents)} adjustment` : "Reverse"} description={reversing ? `"${reversing.reason}". It stays in the history, marked reversed, with your reason.` : undefined} label="Why reverse it" action="Reverse it" onSubmit={(reason) => reverse({ companyId, earningId: e.id, adjustmentId: reversing!.id, reason })} />
      {dialog === "pay" ? <PaymentDialog cleanerId={e.cleanerId} preselect={[e.id]} open onClose={() => setDialog(null)} /> : null}
    </section>
  );
}
