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
import { PageHeader, Panel } from "@/components/app/shell";
import { CheckCircle2, Info } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import type { FunctionReturnType } from "convex/server";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { PROSPECTOR_PATH } from "./shared";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const toTime = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const fromTime = (value: string) => {
  const [h, m] = value.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

type Data = FunctionReturnType<typeof api.salesWalkthroughs.get>;

export function WalkthroughHoursScreen() {
  const { companyId } = useCompany();
  const data = useStableQuery(api.salesWalkthroughs.get, { companyId });
  return (
    <>
      <PageHeader title="Walkthrough hours" lead="When prospects can book a walkthrough from your outreach emails" crumbs={[{ label: "Prospector", href: PROSPECTOR_PATH }, { label: "Walkthrough hours" }]} />
      {data ? <HoursForm data={data} /> : <Skeleton className="h-96 rounded-2xl" />}
    </>
  );
}

function HoursForm({ data }: { data: Data }) {
  const { companyId } = useCompany();
  const save = useMutation(api.salesWalkthroughs.save);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState(data.schedule);
  const [done, setDone] = useState(false);
  const dayHours = (weekday: number) => form.hours.find((h) => h.weekday === weekday) ?? null;
  const setDay = (weekday: number, next: { start: number; end: number } | null) =>
    setForm({ ...form, hours: [...form.hours.filter((h) => h.weekday !== weekday), ...(next ? [{ weekday, ...next }] : [])].sort((a, b) => a.weekday - b.weekday) });

  return (
    <form
      className="grid gap-5"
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
      <Panel title="Who goes, and for how long">
        <div className="grid gap-4">
          <label className="flex items-start gap-2 text-sm text-foreground">
            <Checkbox checked={form.enabled} onCheckedChange={(enabled) => setForm({ ...form, enabled })} aria-label="Let prospects book online" />
            <span>Let prospects choose a time from your outreach emails. Off, they send a request and your team replies with times.</span>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Who goes to walkthroughs" hint="Their Calendar events and walkthroughs are kept clear.">
              <select className="h-10 rounded-lg border border-field bg-(--field-bg) px-3 text-sm" value={form.memberId} onChange={(e) => setForm({ ...form, memberId: e.target.value as Id<"members"> })}>
                {data.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Length (minutes)">
              <TextInput type="number" inputMode="numeric" min={15} max={240} step={15} value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) || 45 })} />
            </Field>
            <Field label="Buffer between walkthroughs (minutes)" hint="For travel and notes.">
              <TextInput type="number" inputMode="numeric" min={0} max={120} step={5} value={form.bufferMinutes} onChange={(e) => setForm({ ...form, bufferMinutes: Number(e.target.value) || 0 })} />
            </Field>
            <Field label="Earliest booking (hours ahead)">
              <TextInput type="number" inputMode="numeric" min={1} max={168} value={form.minNoticeHours} onChange={(e) => setForm({ ...form, minNoticeHours: Number(e.target.value) || 24 })} />
            </Field>
            <Field label="How far ahead (days)">
              <TextInput type="number" inputMode="numeric" min={3} max={60} value={form.horizonDays} onChange={(e) => setForm({ ...form, horizonDays: Number(e.target.value) || 14 })} />
            </Field>
          </div>
        </div>
      </Panel>
      <Panel title={`Hours (${data.timezone.replace(/_/g, " ")})`}>
        <ul className="grid gap-2">
          {DAYS.map((day, weekday) => {
            const hours = dayHours(weekday);
            return (
              <li key={day} className="grid grid-cols-[7rem_1fr] items-center gap-3 sm:grid-cols-[9rem_auto_auto_1fr]">
                <label className="flex items-center gap-2 text-sm text-foreground">
                  <Checkbox checked={hours !== null} onCheckedChange={(on) => setDay(weekday, on ? { start: 9 * 60, end: 17 * 60 } : null)} aria-label={`Walkthroughs on ${day}`} />
                  {day}
                </label>
                {hours ? (
                  <div className="flex items-center gap-2 text-sm">
                    <input aria-label={`${day} from`} type="time" step={900} className="h-9 rounded-lg border border-field bg-(--field-bg) px-2" value={toTime(hours.start)} onChange={(e) => setDay(weekday, { ...hours, start: fromTime(e.target.value) })} />
                    <span className="text-muted-foreground">to</span>
                    <input aria-label={`${day} until`} type="time" step={900} className="h-9 rounded-lg border border-field bg-(--field-bg) px-2" value={toTime(hours.end)} onChange={(e) => setDay(weekday, { ...hours, end: fromTime(e.target.value) })} />
                  </div>
                ) : (
                  <span className="text-sm text-muted-foreground">No walkthroughs</span>
                )}
              </li>
            );
          })}
        </ul>
      </Panel>
      <Panel title="Days off">
        <Field label="Dates with no walkthroughs" hint="One per line, as 2026-12-24.">
          <TextArea rows={3} value={form.exceptions.join("\n")} onChange={(e) => setForm({ ...form, exceptions: e.target.value.split(/\s+/).filter(Boolean) })} />
        </Field>
      </Panel>
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={busy} disabled={!data.canManage}>
          Save walkthrough hours
        </Button>
        {done || data.ready.ok ? (
          <span className="flex items-center gap-1.5 text-sm text-foreground">
            <CheckCircle2 className="size-4 text-success-foreground" aria-hidden /> {data.openNextTwoWeeks} open times in the next two weeks.
          </span>
        ) : (
          <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Info className="size-4" aria-hidden /> {data.ready.ok ? "" : data.ready.why}
          </span>
        )}
      </div>
    </form>
  );
}
