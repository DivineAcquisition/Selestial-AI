"use client";

/** The seven-day plan: the hours the week needs, the hours cleaners said they have, and what is short. Hours nobody has added yet are said to be not added yet. */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { CountField } from "@/components/ui/fields/number";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../../convex/_generated/api";
import { Frame, Section, when } from "./shared";

const NOT_YET = "Not added yet";
const hours = (minutes: number | null) => (minutes === null ? NOT_YET : `${Math.round(minutes / 6) / 10} h`);
const dayName = (day: string) => new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

function Workload({ homes, businesses }: { homes: number | null; businesses: number | null }) {
  const { companyId } = useCompany();
  const save = useMutation(api.launch.setWorkload);
  const { busy, error, run } = useRun();
  const [home, setHome] = useState(homes === null ? "" : String(homes));
  const [business, setBusiness] = useState(businesses === null ? "" : String(businesses));
  const count = (text: string) => (text.trim() === "" ? undefined : Number(text));
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => save({ companyId, residentialVisitsPerWeek: count(home), commercialVisitsPerWeek: count(business) }));
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Home visits a week">
          <CountField value={home} onChange={setHome} min={0} max={5000} noun={["visit", "visits"]} />
        </Field>
        <Field label="Commercial visits a week">
          <CountField value={business} onChange={setBusiness} min={0} max={5000} noun={["visit", "visits"]} />
        </Field>
      </div>
      <FormError message={error} />
      <Button type="submit" variant="outline" size="sm" className="min-h-11 w-fit sm:min-h-8" loading={busy}>
        Update the plan
      </Button>
    </form>
  );
}

export function StaffingPlanScreen() {
  const { companyId } = useCompany();
  const view = useQuery(api.launch.staffing, { companyId });
  if (view === undefined) return <Skeleton className="mx-auto mt-8 h-96 w-full max-w-4xl rounded-2xl" />;
  const { plan } = view;
  const short = plan.weeklyHaveMinutes !== null && plan.weeklyNeedMinutes > plan.weeklyHaveMinutes ? plan.weeklyNeedMinutes - plan.weeklyHaveMinutes : 0;
  return (
    <Frame
      eyebrow="Dispatch"
      title="Your next seven days"
      back={{ label: "Your launch", href: "/app/setup/launch" }}
      lead={plan.basis === "records" ? "Worked out from the visits, cleaners and hours on record right now." : plan.basis === "target" ? "You have no visits this week yet, so this is what the week you want would take." : "Say how much work you want to staff for, and this shows the people and hours it takes."}
    >
      <Section id="week" title="Cleaner-hours" lead="Two people for three hours is six cleaner-hours.">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Needed", hours(plan.weeklyNeedMinutes)],
            ["You have", hours(plan.weeklyHaveMinutes)],
            ["Short by", plan.weeklyHaveMinutes === null ? "Waiting for hours" : hours(short)],
            ["Cleaners on record", String(plan.cleaners)],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-lg font-semibold text-strong">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="flex flex-wrap items-center gap-3 text-sm text-strong">
          <span className="min-w-0 flex-1 basis-60">{plan.next.words}</span>
          <Button variant="primary" size="sm" className="min-h-11 sm:min-h-8" render={<Link href={plan.next.href} />}>
            {plan.next.label}
          </Button>
        </p>
      </Section>

      {plan.shifts.length ? (
        <Section id="people" title="People that week would take">
          <ul className="grid gap-1.5 text-sm text-strong">
            {plan.shifts.map((shift) => (
              <li key={shift.label}>
                {shift.label}: {shift.people} {shift.people === 1 ? "person" : "people"}, {shift.days} {shift.days === 1 ? "day" : "days"} a week, about {shift.hoursEach} hours a day each.
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section id="days" title="Day by day">
        <ul className="grid gap-2">
          {plan.days.map((day) => (
            <li key={day.day} className="grid gap-1.5 rounded-xl border border-border px-3.5 py-3 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="basis-28 font-medium text-strong">{dayName(day.day)}</span>
                <span className="text-muted-foreground">
                  {day.visits} {day.visits === 1 ? "visit" : "visits"}
                </span>
                <span className="text-muted-foreground">Needs {hours(day.neededMinutes)}</span>
                <span className="text-muted-foreground">Taken {hours(day.committedMinutes)}</span>
                {day.remainingMinutes === null ? null : <span className="text-muted-foreground">Free: {hours(day.remainingMinutes)}</span>}
                {!day.works ? <span className="text-xs text-muted-foreground">Closed</span> : null}
              </div>
              {day.uncovered.map((visit) => (
                <p key={visit.id} className="text-xs text-warning-foreground">
                  {visit.label}, {when(visit.startsAt, view.timezone)}: needs {visit.short} more {visit.short === 1 ? "person" : "people"}.{visit.offered ? ` Offered to ${visit.offered}, nobody has accepted yet.` : ""}
                </p>
              ))}
              {day.conflicts.map((row) => (
                <p key={row.words} className="text-xs text-warning-foreground">
                  {row.cleaner}: {row.words}
                </p>
              ))}
            </li>
          ))}
        </ul>
      </Section>

      {view.isOwner ? (
        <Section id="target" title="The week you want to staff for" lead="Used while there are no visits on record. It books nothing and changes nobody's schedule.">
          <Workload homes={view.workload.residentialVisitsPerWeek ?? null} businesses={view.workload.commercialVisitsPerWeek ?? null} />
        </Section>
      ) : null}

      <ul className="grid list-disc gap-1 pl-5 text-xs text-muted-foreground">
        {plan.assumptions.map((words) => (
          <li key={words}>{words}</li>
        ))}
        {view.savedAt ? <li>Last saved {when(view.savedAt, view.timezone)}.</li> : null}
      </ul>
    </Frame>
  );
}
