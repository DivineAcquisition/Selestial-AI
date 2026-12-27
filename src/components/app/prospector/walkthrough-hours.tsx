"use client";

/**
 * "Set up walkthroughs": the hours a prospect may book a walkthrough from a Prospector email's link, who goes, how
 * long one takes, the buffer between them and days off. Every booking is checked again, in the same transaction that
 * saves it, against that person's walkthroughs, held bookings and Calendar events.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Headline } from "@/components/app/one-answer";
import { Panel, ReturnBanner } from "@/components/app/shell";
import { CheckCircle2, ChevronRight, Info } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SwitchRow } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";
import type { FunctionReturnType } from "convex/server";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const toTime = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const fromTime = (value: string) => {
  const [h, m] = value.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

type Data = FunctionReturnType<typeof api.salesWalkthroughs.get>;

/** Hours as a person says them: which days, and from when to when. Days can differ behind "Different hours each day". */
export function WalkthroughHours() {
  const { companyId } = useCompany();
  const data = useStableQuery(api.salesWalkthroughs.get, { companyId });
  return data ? <HoursForm data={data} /> : <Skeleton className="h-96 rounded-[1.75rem]" />;
}

/** On its own only while Prospector isn't confirmed yet, so its Playbook can't open (strategy.tsx). */
export function WalkthroughHoursScreen() {
  return (
    <div className="min-w-0">
      <ReturnBanner />
      <Headline over="Prospector" title="When can someone come?" />
      <WalkthroughHours />
    </div>
  );
}

const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const timeBox = "h-control-lg rounded-xl border border-field bg-(--field-bg) px-3 text-base text-strong focus-visible:outline-2 focus-visible:outline-brand-500";

function HoursForm({ data }: { data: Data }) {
  const { companyId } = useCompany();
  const save = useMutation(api.salesWalkthroughs.save);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState(data.schedule);
  const [done, setDone] = useState(false);
  const same = form.hours.every((row) => row.start === form.hours[0]?.start && row.end === form.hours[0]?.end);
  const [each, setEach] = useState(!same);
  const change = (next: Partial<typeof form>) => {
    setForm({ ...form, ...next });
    setDone(false);
  };
  const base = form.hours[0] ?? { start: 9 * 60, end: 17 * 60 };
  const dayHours = (weekday: number) => form.hours.find((h) => h.weekday === weekday) ?? null;
  const setDay = (weekday: number, next: { start: number; end: number } | null) => change({ hours: [...form.hours.filter((h) => h.weekday !== weekday), ...(next ? [{ weekday, start: next.start, end: next.end }] : [])].sort((a, b) => a.weekday - b.weekday) });
  const setAll = (next: { start: number; end: number }) => change({ hours: form.hours.map((row) => ({ weekday: row.weekday, ...next })) });
  const range = (label: string, value: { start: number; end: number }, set: (next: { start: number; end: number }) => void) => (
    <span className="flex flex-wrap items-center gap-2 text-base text-foreground">
      <input aria-label={`${label} from`} type="time" step={900} className={timeBox} value={toTime(value.start)} onChange={(e) => set({ start: fromTime(e.target.value), end: value.end })} />
      to
      <input aria-label={`${label} until`} type="time" step={900} className={timeBox} value={toTime(value.end)} onChange={(e) => set({ start: value.start, end: fromTime(e.target.value) })} />
    </span>
  );

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await save({ companyId, ...form, memberId: form.memberId as Id<"members"> });
          setDone(true);
          // Back to where the fix was asked for, which reads readiness again.
          const back = new URLSearchParams(window.location.search).get("return");
          if (back && back.startsWith("/app/") && !back.startsWith("//")) window.location.assign(back);
        });
      }}
    >
      <Panel>
        <fieldset disabled={!data.canManage} className="grid gap-6">
          <SwitchRow title="Let them pick a time from the email" description="Off, they ask and your team answers with a time." checked={form.enabled} onChange={(enabled) => change({ enabled })} />
          <div className="grid gap-3">
            <p className="text-base font-semibold text-strong">Which days?</p>
            <div className="flex flex-wrap gap-2">
              {SHORT.map((day, weekday) => {
                const on = dayHours(weekday) !== null;
                return (
                  <button key={day} type="button" aria-pressed={on} aria-label={`Walkthroughs on ${DAYS[weekday]}`} onClick={() => setDay(weekday, on ? null : base)} className={cn("min-h-12 min-w-14 rounded-2xl px-3.5 text-base font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", on ? "bg-[#6838ef] text-white" : "bg-muted text-muted-foreground hover:text-strong")}>
                    {day}
                  </button>
                );
              })}
            </div>
          </div>
          {form.hours.length ? (
            <div className="grid gap-3">
              <p className="text-base font-semibold text-strong">What hours?</p>
              {each ? (
                <ul className="grid gap-2.5">
                  {form.hours.map((row) => (
                    <li key={row.weekday} className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                      <span className="w-28 text-base text-strong">{DAYS[row.weekday]}</span>
                      {range(DAYS[row.weekday]!, row, (next) => setDay(row.weekday, next))}
                    </li>
                  ))}
                </ul>
              ) : (
                range("Every day", base, setAll)
              )}
              <button
                type="button"
                className="min-h-9 w-fit text-sm font-semibold text-brand-300 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500"
                onClick={() => {
                  if (each) setAll({ start: base.start, end: base.end });
                  setEach(!each);
                }}
              >
                {each ? "Same hours every day" : "Different hours each day"}
              </button>
              <p className="text-sm text-muted-foreground">Times are in {data.timezone.replace(/_/g, " ")}.</p>
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Who goes?" hint="Their Calendar is kept clear.">
              <select className={timeBox} value={form.memberId} onChange={(e) => change({ memberId: e.target.value as Id<"members"> })}>
                {data.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="How long is one? (minutes)">
              <TextInput type="number" inputMode="numeric" min={15} max={240} step={15} value={form.durationMinutes} onChange={(e) => change({ durationMinutes: Number(e.target.value) || 45 })} />
            </Field>
          </div>
          <details className="group">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-semibold text-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
              Travel time, notice and days off <ChevronRight className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
            </summary>
            <div className="mt-3 grid gap-4 sm:grid-cols-3">
              <Field label="Travel between two (minutes)">
                <TextInput type="number" inputMode="numeric" min={0} max={120} step={5} value={form.bufferMinutes} onChange={(e) => change({ bufferMinutes: Number(e.target.value) || 0 })} />
              </Field>
              <Field label="Earliest booking (hours ahead)">
                <TextInput type="number" inputMode="numeric" min={1} max={168} value={form.minNoticeHours} onChange={(e) => change({ minNoticeHours: Number(e.target.value) || 24 })} />
              </Field>
              <Field label="How far ahead (days)">
                <TextInput type="number" inputMode="numeric" min={3} max={60} value={form.horizonDays} onChange={(e) => change({ horizonDays: Number(e.target.value) || 14 })} />
              </Field>
              <Field label="Days off" hint="One date per line, as 2026-12-24." className="sm:col-span-3">
                <TextArea rows={3} value={form.exceptions.join("\n")} onChange={(e) => change({ exceptions: e.target.value.split(/\s+/).filter(Boolean) })} />
              </Field>
            </div>
          </details>
        </fieldset>
      </Panel>
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" size="lg" variant="primary" loading={busy} disabled={!data.canManage}>
          Save the hours
        </Button>
        <span className="flex items-center gap-1.5 text-sm text-foreground" role="status">
          {data.ready.ok ? <CheckCircle2 className="size-4 text-success-foreground" aria-hidden /> : <Info className="size-4 text-muted-foreground" aria-hidden />}
          {done ? "Saved. " : ""}
          {data.ready.ok ? `${data.openNextTwoWeeks.toLocaleString()} open times in the next two weeks.` : data.ready.why}
        </span>
      </div>
    </form>
  );
}
