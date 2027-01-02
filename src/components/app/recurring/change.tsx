"use client";

/**
 * Changing a plan: choose what and when, see exactly what it does, then say yes. The yes carries what was shown, and the server
 * refuses it if the plan or those visits changed meanwhile, so the person looks again at what is true now
 * (docs/recurring/02-changes.md). The change itself is the plan's own, the same one Clients and Sales make.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { ClientNoticeChoice, CrewTold, noticeOutcome, type ClientChoice, type ClientNoticeResult } from "@/components/app/client-notice";
import { Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { AlertTriangle } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { CADENCE_LABELS } from "@/lib/app/clients";
import { calendarDate, moment, todayKey, usd } from "@/lib/app/finance";
import { dayWords, many } from "@/lib/app/recurring";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { addDays } from "../../../../convex/lib/sales/cadence";
import type { Plan } from "./panel";

export type Asked = { kind: "skip"; jobId: Id<"jobs"> } | { kind: "move"; jobId: Id<"jobs">; day?: string } | { kind: "pause"; from?: string; until?: string } | { kind: "resume" } | { kind: "end"; lastDay?: string } | { kind: "series"; from?: string } | { kind: "price" };

const TITLE: Record<Asked["kind"], string> = { skip: "Skip one visit", move: "Move one visit", pause: "Pause the plan", resume: "Start the plan again", end: "End the plan", series: "Change the schedule", price: "Change the price" };
const DONE: Record<Asked["kind"], string> = { skip: "The visit is skipped. The rest of the plan stays as it is.", move: "The visit is moved. The rest of the plan stays as it is.", pause: "The plan is paused.", resume: "The plan is running again.", end: "The plan's last day is set.", series: "The visits are booked on the new schedule.", price: "The new price is set." };

export function ChangePlan({ plan, asked, onClose, onDone }: { plan: Plan; asked: Asked | null; onClose: () => void; /** Told once the change is made, before it closes. */ onDone?: () => void }) {
  const [told, setTold] = useState<{ words: string } | null>(null);
  const close = () => {
    setTold(null);
    onClose();
  };
  const finish = (kind: Asked["kind"], notice: ClientNoticeResult) => {
    setTold({ words: [DONE[kind], noticeOutcome(notice)].filter(Boolean).join(" ") });
    onDone?.();
  };
  return (
    <Modal open={asked !== null} onClose={close} title={asked ? TITLE[asked.kind] : ""} description={`${plan.client}, ${plan.service}`}>
      {told ? (
        <div className="grid gap-4">
          <p role="status" className="text-sm leading-relaxed text-strong">
            {told.words}
          </p>
          <Button variant="primary" className="justify-self-start" onClick={close}>
            Done
          </Button>
        </div>
      ) : asked?.kind === "move" ? (
        <Move plan={plan} jobId={asked.jobId} day={asked.day} onDone={(notice) => finish("move", notice)} onClose={close} />
      ) : asked?.kind === "price" ? (
        <Price plan={plan} onDone={() => finish("price", null)} onClose={close} />
      ) : asked ? (
        <Change plan={plan} asked={asked} onDone={(notice) => finish(asked.kind, notice)} onClose={close} />
      ) : null}
    </Modal>
  );
}

const good = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day);

function Change({ plan, asked, onDone, onClose }: { plan: Plan; asked: Exclude<Asked, { kind: "move" } | { kind: "price" }>; onDone: (notice: ClientNoticeResult) => void; onClose: () => void }) {
  const { companyId } = useCompany();
  const today = todayKey(plan.timezone);
  const service = plan.source === "service";
  const [from, setFrom] = useState(asked.kind === "pause" || asked.kind === "series" ? (asked.from ?? addDays(today, 1)) : today);
  const [until, setUntil] = useState(asked.kind === "pause" ? (asked.until ?? "") : "");
  const [lastDay, setLastDay] = useState(asked.kind === "end" ? (asked.lastDay ?? "") : "");
  const [reason, setReason] = useState("");
  const [time, setTime] = useState(`${String(Math.floor(plan.startMinute / 60)).padStart(2, "0")}:${String(plan.startMinute % 60).padStart(2, "0")}`);
  const [cadence, setCadence] = useState("");
  const [choice, setChoice] = useState<ClientChoice>("notify");
  const { busy, error, run } = useRun();
  const change =
    asked.kind === "skip"
      ? { kind: "skip" as const, jobId: asked.jobId }
      : asked.kind === "pause"
        ? good(from) && (!until || (good(until) && until > from))
          ? { kind: "pause" as const, from, ...(until ? { until } : {}) }
          : null
        : asked.kind === "resume"
          ? { kind: "resume" as const, from: service ? today : from }
          : asked.kind === "end"
            ? good(lastDay) && lastDay >= today
              ? { kind: "end" as const, lastDay }
              : null
            : good(from) && from >= today
              ? { kind: "series" as const, from }
              : null;
  const shown = useQuery(api.recurringChanges.preview, change ? { companyId, ref: plan.ref, change } : "skip");
  const visit = shown?.visits[0];
  const at = asked.kind === "end" ? (lastDay ? addDays(lastDay, 1) : "") : asked.kind === "skip" ? (visit?.day ?? "") : from;
  const arrivalMinute = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const fromClients = useQuery(
    api.servicePlans.changeNotice,
    service && plan.can.manage && shown && at ? { companyId, planId: plan.planId as Id<"servicePlans">, kind: asked.kind === "series" ? "change" : asked.kind, from: at, ...(asked.kind === "pause" && until ? { until } : {}), ...(asked.kind === "skip" ? { jobId: asked.jobId } : {}), ...(asked.kind === "series" ? { startTime: time, ...(cadence ? { cadence: cadence as "every_7_days" } : {}) } : {}) } : "skip",
  );
  const fromSales = useQuery(
    api.plans.changeNotice,
    !service && shown && at ? { companyId, planId: plan.planId as Id<"recurringPlans">, kind: asked.kind === "series" ? "change" : asked.kind, from: asked.kind === "end" ? lastDay : at, ...(asked.kind === "pause" && until ? { until: addDays(until, -1) } : {}), ...(asked.kind === "skip" && visit?.visitId ? { visitId: visit.visitId as Id<"planVisits"> } : {}), ...(asked.kind === "series" ? { arrivalMinute } : {}) } : "skip",
  );
  const notice = service ? fromClients : fromSales;
  const skipService = useMutation(api.servicePlans.skipVisit);
  const pauseService = useMutation(api.servicePlans.pause);
  const resumeService = useMutation(api.servicePlans.resume);
  const endService = useMutation(api.servicePlans.end);
  const seriesService = useMutation(api.servicePlans.changeSeries);
  const skipSales = useMutation(api.plans.skipVisit);
  const pauseSales = useMutation(api.plans.pause);
  const resumeSales = useMutation(api.plans.resume);
  const endSales = useMutation(api.plans.end);
  const seriesSales = useMutation(api.plans.changeFuture);

  const go = () =>
    run(async () => {
      if (!shown) return;
      const ids = shown.visits.map((row) => row.jobId);
      const words = reason.trim();
      if (service) {
        const base = { companyId, planId: plan.planId as Id<"servicePlans">, expectedRevision: shown.count!, client: choice };
        if (asked.kind === "skip") return onDone((await skipService({ ...base, jobId: asked.jobId, ...(words ? { reason: words } : {}) })).customerNotice);
        if (asked.kind === "pause") return onDone((await pauseService({ ...base, from, ...(until ? { until } : {}), shown: ids, ...(words ? { reason: words } : {}) })).customerNotice);
        if (asked.kind === "resume") return onDone((await resumeService(base)).customerNotice);
        if (asked.kind === "end") return onDone((await endService({ ...base, from: addDays(lastDay, 1), shown: ids, reason: words })).customerNotice);
        return onDone((await seriesService({ ...base, from, shown: ids, startTime: time, ...(cadence ? { cadence: cadence as "every_7_days" } : {}) })).customerNotice);
      }
      const planId = plan.planId as Id<"recurringPlans">;
      const prepared = { revision: shown.revision, shown: ids };
      if (asked.kind === "skip") return onDone((await skipSales({ companyId, visitId: visit!.visitId as Id<"planVisits">, reason: words, client: choice })).customerNotice);
      if (asked.kind === "pause") return onDone((await pauseSales({ companyId, planId, from, ...(until ? { until: addDays(until, -1) } : {}), reason: words, prepared, client: choice })).customerNotice);
      if (asked.kind === "resume") return onDone((await resumeSales({ companyId, planId, from, prepared, client: choice })).customerNotice);
      if (asked.kind === "end") return onDone((await endSales({ companyId, planId, lastDate: lastDay, reason: words, prepared, client: choice })).customerNotice);
      return onDone((await seriesSales({ companyId, planId, effectiveFrom: from, arrivalMinute, reason: words, prepared, client: choice })).customerNotice);
    });
  const needsReason = asked.kind === "end" || (!service && asked.kind !== "resume");
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void go();
      }}
    >
      {asked.kind === "pause" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="First day without service">
            <TextInput type="date" value={from} min={today} onChange={(event) => setFrom(event.target.value)} required />
          </Field>
          <Field label="Starts again on" hint="Leave empty to decide later.">
            <TextInput type="date" value={until} min={addDays(good(from) ? from : today, 1)} onChange={(event) => setUntil(event.target.value)} />
          </Field>
        </div>
      ) : null}
      {asked.kind === "resume" && !service ? (
        <Field label="Start again from">
          <TextInput type="date" value={from} min={today} onChange={(event) => setFrom(event.target.value)} required />
        </Field>
      ) : null}
      {asked.kind === "end" ? (
        <Field label="Last day of service">
          <TextInput type="date" value={lastDay} min={today} onChange={(event) => setLastDay(event.target.value)} required />
        </Field>
      ) : null}
      {asked.kind === "series" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="From" hint="Visits before this day stay as they are.">
            <TextInput type="date" value={from} min={today} onChange={(event) => setFrom(event.target.value)} required />
          </Field>
          <Field label="Start time">
            <TextInput type="time" value={time} onChange={(event) => setTime(event.target.value)} required />
          </Field>
          {service ? (
            <Field label="How often" hint="A new schedule counts from the day above.">
              <Select value={cadence} onValueChange={(next) => setCadence(next ?? "")} options={Object.entries(CADENCE_LABELS).map(([value, label]) => ({ value, label }))} emptyLabel={`Keep: ${plan.frequency}`} placeholder={`Keep: ${plan.frequency}`} />
            </Field>
          ) : (
            <Small className="self-end">To change the days or the service, open the full record.</Small>
          )}
        </div>
      ) : null}
      {asked.kind === "resume" ? null : (
        <Field label={needsReason ? "Why" : "Why (optional)"}>
          <TextArea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} required={needsReason} />
        </Field>
      )}
      {!change ? null : shown === undefined ? (
        <Skeleton className="h-32 rounded-2xl" />
      ) : (
        <section aria-label="What this does" aria-live="polite" className="grid gap-3">
          <h3 className="text-sm font-semibold text-strong">What this does</h3>
          <ul className="grid gap-1.5">
            {shown.effects.map((effect) => (
              <li key={effect.code} className="flex gap-2 text-sm leading-relaxed text-muted-foreground">
                {effect.stop ? <AlertTriangle aria-label="Important" className="mt-0.5 size-4 shrink-0 text-brand-500" /> : <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-300" />}
                <span className={effect.stop ? "font-medium text-strong" : undefined}>{effect.words}</span>
              </li>
            ))}
            {asked.kind === "series" && shown.visits.length ? <li className="text-sm text-muted-foreground">{many(shown.visits.length, "booked visit")} from that day {shown.visits.length === 1 ? "is" : "are"} booked again at the new time.</li> : null}
          </ul>
          {shown.visits.length && asked.kind !== "resume" ? (
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-strong">{asked.kind === "series" ? "Booked again" : "Taken off"}:</span> {shown.visits.slice(0, 8).map((row) => dayWords(row.day)).join("; ")}
              {shown.visits.length > 8 ? ` and ${shown.visits.length - 8} more` : ""}
            </p>
          ) : null}
          {shown.next.length ? (
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-strong">Next visits:</span> {shown.next.map(dayWords).join("; ")}
            </p>
          ) : null}
          <CrewTold crew={shown.crew} />
          <ClientNoticeChoice preview={notice?.client} value={choice} onChange={setChoice} disabled={busy} />
        </section>
      )}
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" variant={asked.kind === "end" ? "destructive" : "primary"} loading={busy} disabled={!change || !shown || (needsReason && !reason.trim())}>
          {TITLE[asked.kind]}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Move({ plan, jobId, day, onDone, onClose }: { plan: Plan; jobId: Id<"jobs">; day?: string; onDone: (notice: ClientNoticeResult) => void; onClose: () => void }) {
  const { companyId } = useCompany();
  const visits = useQuery(api.recurring.planVisits, { companyId, ref: plan.ref });
  const visit = visits?.ahead.find((row) => row.jobId === jobId) ?? visits?.behind.find((row) => row.jobId === jobId);
  const clock = (at: number) => new Intl.DateTimeFormat("en-GB", { timeZone: plan.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at));
  const [picked, setPicked] = useState<{ day: string; time: string } | null>(null);
  const at = picked ?? (visit ? { day: day ?? visit.day, time: clock(visit.startsAt) } : null);
  const startsAt = at && good(at.day) && /^\d{2}:\d{2}$/.test(at.time) ? instant(at.day, at.time, plan.timezone) : null;
  const moved = visit && startsAt !== null && startsAt !== visit.startsAt;
  const shown = useQuery(api.jobs.reschedulePreview, moved ? { companyId, jobId, startsAt, endsAt: startsAt + (visit.endsAt - visit.startsAt) } : "skip");
  const [choice, setChoice] = useState<ClientChoice>("notify");
  const move = useMutation(api.jobs.reschedule);
  const { busy, error, run } = useRun();
  if (!visits) return <Skeleton className="h-40 rounded-2xl" />;
  if (!visit || !at) return <Small>This visit isn&rsquo;t booked any more.</Small>;
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => onDone((await move({ companyId, jobId, startsAt: startsAt!, endsAt: startsAt! + (visit.endsAt - visit.startsAt), version: shown!.version, client: choice })).customerNotice));
      }}
    >
      <Small>Now {moment(visit.startsAt, plan.timezone, true)}. Only this visit moves.</Small>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="New day">
          <TextInput type="date" value={at.day} min={todayKey(plan.timezone)} onChange={(event) => setPicked({ ...at, day: event.target.value })} required />
        </Field>
        <Field label="Start time">
          <TextInput type="time" value={at.time} onChange={(event) => setPicked({ ...at, time: event.target.value })} required />
        </Field>
      </div>
      {moved ? (
        shown === undefined ? (
          <Skeleton className="h-28 rounded-2xl" />
        ) : (
          <div className="grid gap-3" aria-live="polite">
            {shown.problems.map((problem) => (
              <p key={problem} role="alert" className="text-sm font-medium text-destructive-foreground">
                {problem}
              </p>
            ))}
            {shown.crew.length ? <Small>{shown.crew.map((row) => `${row.name} ${row.outcome === "asked_again" ? "is asked again for the new time" : "can't come then, so the place opens"}`).join(". ")}.</Small> : null}
            <ClientNoticeChoice preview={shown.customerNotice} value={choice} onChange={setChoice} disabled={busy} />
          </div>
        )
      ) : null}
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy} disabled={!moved || !shown || shown.problems.length > 0}>
          Move the visit
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** A day and a clock time in a place, as a moment. Read back once, so an hour the clocks skipped isn't an hour off. */
export function instant(day: string, time: string, timezone: string): number {
  const wanted = Date.parse(`${day}T${time}:00Z`);
  const offset = (at: number) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(at)).map((part) => [part.type, part.value]));
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute)) - at;
  };
  const first = wanted - offset(wanted);
  return wanted - offset(first);
}

function Price({ plan, onDone, onClose }: { plan: Plan; onDone: () => void; onClose: () => void }) {
  const { companyId } = useCompany();
  const planId = plan.planId as Id<"servicePlans">;
  const [from, setFrom] = useState(addDays(todayKey(plan.timezone), 1));
  const [agreed, setAgreed] = useState("");
  const look = useQuery(api.servicePlans.newPrice, good(from) ? { companyId, planId, from } : "skip");
  const change = useMutation(api.servicePlans.changePrice);
  const { busy, error, run } = useRun();
  const unit = look?.now.monthCents != null ? "month" : "visit";
  const before = look ? (look.now.monthCents ?? look.now.visitCents) : null;
  const after = look ? (unit === "month" ? look.next.monthCents : look.next.visitCents) : null;
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await change({ companyId, planId, expectedRevision: look!.revision, from, visitCents: look!.next.visitCents, ...(look!.next.monthCents !== null ? { monthCents: look!.next.monthCents } : {}), agreed });
          onDone();
        });
      }}
    >
      <Field label="First day at the new price">
        <TextInput type="date" value={from} min={todayKey(plan.timezone)} onChange={(event) => setFrom(event.target.value)} required />
      </Field>
      {!look ? (
        <Skeleton className="h-24 rounded-2xl" />
      ) : !look.changes ? (
        <Small>Services gives {usd(after ?? 0)}, which is what this plan already pays. Change the service&rsquo;s price, or this address&rsquo;s own price, in Services first.</Small>
      ) : (
        <div className="grid gap-2" aria-live="polite">
          <p className="text-sm text-strong">
            <span className="text-muted-foreground tabular-nums line-through">{before === null ? "No price" : usd(before)}</span> <span className="text-lg font-semibold tabular-nums">{after === null ? "No price" : usd(after)}</span> a {unit} from {calendarDate(from)}
          </p>
          <Small>{look.visits ? `${many(look.visits, "booked visit")} from then on ${look.visits === 1 ? "takes" : "take"} the new price. ` : ""}Visits before that day, and anything already billed, stay as they are.</Small>
          {look.overPermission ? (
            <p className="flex gap-2 text-sm font-medium text-strong">
              <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-500" />
              The client allowed a lower amount on their card. Until they agree to the new one themselves, each bill goes out with a pay link instead.
            </p>
          ) : null}
        </div>
      )}
      {look?.changes ? (
        <Field label="How the client agreed" hint="For example: by email on March 1.">
          <TextInput value={agreed} onChange={(event) => setAgreed(event.target.value)} maxLength={300} required />
        </Field>
      ) : null}
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy} disabled={!look?.changes || !agreed.trim()}>
          Set the new price
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
