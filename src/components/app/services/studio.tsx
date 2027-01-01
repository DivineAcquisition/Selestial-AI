"use client";

/**
 * 9.14: try a job, side by side. Every number comes from the same engine that prices real visits, run here in the browser, so it is
 * instant and uses no credits. Nothing here changes a price or books anything.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { Answer, FOCUS } from "@/components/app/agreements/look";
import { HAIR } from "@/components/app/buildings/look";
import { Box, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { CalendarIcon, ListChecks, Plus, ScaleIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { aboutHours, plainMoney, priceSays, roundDollars } from "@/lib/app/service-words";
import { SERVICES_ROOT } from "@/lib/app/services";
import { cn } from "@/lib/utils";
import { todayKey } from "@/lib/app/finance";

import { api } from "../../../../convex/_generated/api";
import { shortCents } from "../../../../convex/lib/services/card";
import { CALCULATION_ORDER, quote as runQuote, type QuoteInput } from "../../../../convex/lib/services/engine";
import { profitability, type Costs } from "../../../../convex/lib/services/profit";
import type { Spec } from "../../../../convex/lib/services/spec";
import { hasPrice } from "../../../../convex/lib/services/store";
import { scheduleLabel } from "../../../../convex/lib/services/words";
import { Big, FIG, Fold, Off, TellSelestial, Words } from "./look";
import { defaultInput, JobInputs, ScheduleCalendar, Warnings } from "./preview";
import { jobSays } from "./price";

type Services = NonNullable<ReturnType<typeof useQuery<typeof api.services.studio>>>["services"];
type Job = { key: number; label: string; serviceId: string; source: "live" | "draft"; input: QuoteInput };

/** One more job beside the others, four at most, under a number none of them has. A preset used to take the number the next job added also got. */
export const withJob = <S extends { key: number }>(list: S[], job: Omit<S, "key">): S[] => [...list, { ...job, key: Math.max(0, ...list.map((row) => row.key)) + 1 } as S].slice(0, 4);

const specOf = (services: Services, job: Job): Spec | null => {
  const row = services.find((s) => s.id === job.serviceId);
  return (job.source === "draft" ? row?.draft?.spec : row?.live?.spec) ?? row?.live?.spec ?? row?.draft?.spec ?? null;
};
const HOME = { href: SERVICES_ROOT, label: "Services" };

export function PricingStudio() {
  const { companyId, role } = useCompany();
  const asked = useSearchParams()?.get("service");
  const data = useQuery(api.services.studio, { companyId });
  const profile = useQuery(api.services.profile, role === "owner" ? { companyId } : "skip");
  if (!data)
    return (
      <div className="grid gap-4" role="status" aria-label="Opening">
        <Skeleton className="h-10 w-64 rounded-2xl" />
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    );
  if (!data.services.length)
    return (
      <div className="grid justify-items-start gap-4">
        <Answer back={HOME} title="Nothing to try yet." />
        <Small>Add a service first, live or not.</Small>
        {role === "office" ? null : (
          <Link href={`${SERVICES_ROOT}/new`} className={buttonClasses({ variant: "primary" })}>
            Add a service
          </Link>
        )}
      </div>
    );
  const first = data.services.find((row) => row.id === asked) ?? data.services.find((row) => row.live?.spec.modifiers.recurring.enabled) ?? data.services.find((row) => row.live) ?? data.services[0]!;
  return <Studio key={first.id} services={data.services} first={first} costs={data.canSeeCosts ? (profile?.costs ?? null) : null} office={role === "office"} />;
}

function Studio({ services, first, costs, office }: { services: Services; first: Services[number]; costs: Costs | null; office: boolean }) {
  // It opens on the service asked for. When it is sold to regular clients, one visit and the most often one are side by side at once.
  const [jobs, setJobs] = useState<Job[]>(() => {
    const spec = (first.live?.spec ?? first.draft?.spec)!;
    const input = defaultInput(spec);
    const one: Job = { key: 1, label: "One time", serviceId: first.id, source: first.live ? "live" : "draft", input: { ...input, schedule: undefined } };
    const often = spec.modifiers.recurring.enabled ? spec.modifiers.recurring.options[0] : undefined;
    return !office && often ? [one, { ...one, key: 2, label: scheduleLabel(often.schedule), input: { ...input, schedule: often.schedule } }] : [{ ...one, label: first.name }];
  });
  const [open, setOpen] = useState<number | null>(jobs.length === 1 ? 1 : null);
  const base = jobs[0]!;
  const spec = specOf(services, base);
  const row = services.find((s) => s.id === base.serviceId);
  const next = base.key + 1;
  const other = services.find((s) => s.id !== base.serviceId);
  const put = (list: Job[]) => {
    setJobs(list);
    setOpen(null);
  };
  const often = spec?.modifiers.recurring.enabled ? spec.modifiers.recurring.options : [];
  const pairs = [
    row?.live && row.draft ? { label: "Live and changed", run: () => put([{ ...base, label: "Live", source: "live" }, { ...base, key: next, label: "Changed", source: "draft" }]) } : null,
    often.length ? { label: "One time and regular", run: () => put([{ ...base, label: "One time", input: { ...base.input, schedule: undefined } }, ...often.slice(0, 3).map((o, i) => ({ ...base, key: next + i, label: scheduleLabel(o.schedule), input: { ...base.input, schedule: o.schedule } }))]) } : null,
    { label: "As usual and longer", run: () => put([{ ...base, label: "As usual", input: { ...base.input, timePercent: 100 } }, { ...base, key: next, label: "Takes 30% longer", input: { ...base.input, timePercent: 130 } }]) },
    other ? { label: "Two services", run: () => put([base, { ...base, key: next, label: other.name, serviceId: other.id, source: other.live ? "live" : "draft", input: defaultInput((other.live?.spec ?? other.draft?.spec)!) }]) } : null,
  ].filter((pair): pair is { label: string; run: () => void } => pair !== null);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer
        back={HOME}
        title={office ? "Price a job." : jobs.length > 1 ? "Try a job, side by side." : "Try a job."}
        actions={
          jobs.length < 4 ? (
            <Button
              variant="outline"
              onClick={() => {
                const list = withJob(jobs, { ...base, label: `Job ${jobs.length + 1}` });
                setJobs(list);
                setOpen(list[list.length - 1]!.key);
              }}
            >
              <Plus aria-hidden /> Add another
            </Button>
          ) : null
        }
      />
      <div role="group" aria-label="Compare" className="flex gap-2 overflow-x-auto px-0.5 py-1 [scrollbar-width:none]">
        {pairs.map((pair) => (
          <button key={pair.label} type="button" onClick={pair.run} className={cn("min-h-9 shrink-0 cursor-pointer rounded-full bg-brand-500/[.08] px-3.5 text-sm font-medium text-strong pointer-coarse:min-h-11 dark:bg-brand-500/25", FOCUS)}>
            {pair.label}
          </button>
        ))}
      </div>
      <div className={cn("grid items-start gap-4", jobs.length > 1 && "@3xl/main:grid-cols-2", jobs.length > 2 && "@6xl/main:grid-cols-4")}>
        {jobs.map((job, i) => (
          <JobCard
            key={job.key}
            services={services}
            job={job}
            costs={costs}
            trace={jobs.length === 1 || i === 1}
            open={open === job.key}
            onOpen={(on) => setOpen(on ? job.key : null)}
            onChange={(change) => setJobs((list) => list.map((x) => (x.key === job.key ? change : x)))}
            onRemove={jobs.length > 1 ? () => setJobs((list) => list.filter((x) => x.key !== job.key)) : undefined}
          />
        ))}
      </div>
      <Small className="px-1">Nothing here is booked or saved.</Small>
      <Fold icon={ListChecks} title="How a price is worked out" detail={`${CALCULATION_ORDER.length} steps, always in this order`}>
        <ol className="grid list-decimal gap-1 pl-5 text-strong">
          {CALCULATION_ORDER.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <Small>Each line is rounded to the cent, and the total is what the lines add up to.</Small>
      </Fold>
      {office ? null : <TellSelestial chips={["Weekly against one time", "What if it takes longer?"]} />}
    </div>
  );
}

function JobCard({ services, job, costs, trace, open, onOpen, onChange, onRemove }: { services: Services; job: Job; costs: Costs | null; trace: boolean; open: boolean; onOpen: (open: boolean) => void; onChange: (job: Job) => void; onRemove?: () => void }) {
  const row = services.find((s) => s.id === job.serviceId);
  const spec = specOf(services, job);
  const result = useMemo(() => (spec ? runQuote(spec, job.input) : null), [job.input, spec]);
  const profit = useMemo(() => (result && spec && costs?.pay && hasPrice(spec) ? profitability(result, costs) : null), [costs, result, spec]);
  const says = profit && costs ? priceSays(profit, costs) : null;
  const { timezone } = useCompany();
  const [today] = useState(() => todayKey(timezone));
  if (!spec || !result) return <Box label={job.label}><Small>There is nothing to price here.</Small></Box>;
  const counted = result.lines.filter((line) => line.kind !== "info" && line.kind !== "billed_later");
  const notes = result.lines.filter((line) => line.kind === "info" || line.kind === "billed_later");
  const priced = hasPrice(spec) && result.totalCents !== null;
  const year = !priced ? null : result.per === "month" ? result.totalCents! * 12 : result.schedule ? Math.round(result.totalCents! * result.schedule.visitsPerYear) : null;
  return (
    <Box trace={trace} label={job.label} className="grid content-start gap-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 leading-tight">
          <h2 className="font-semibold tracking-[-0.02em] text-strong [overflow-wrap:anywhere]">{job.label}</h2>
          <p className="text-sm text-muted-foreground">
            {row?.name}
            {job.source === "draft" && row?.live ? ", changed" : ""}. {jobSays(spec, job.input)}
          </p>
        </div>
        <Button variant="outline" aria-expanded={open} onClick={() => onOpen(!open)}>
          {open ? "Done" : "Change"}
        </Button>
        {onRemove ? <Off label={`Remove ${job.label}`} onPress={onRemove} /> : null}
      </div>
      <div aria-live="polite">
        <Big className={priced ? undefined : "text-2xl"}>{!hasPrice(spec) ? "No price yet" : result.totalCents === null ? (result.outcome === "incomplete" ? "Needs more" : "You look first") : shortCents(result.totalCents)}</Big>
        <Small className="mt-1">
          {priced ? (result.outcome === "firm" ? `A firm price for one ${result.per}` : result.outcome === "estimate" ? `About, for one ${result.per}` : "To start from. You look first") : result.outcome === "incomplete" ? `Missing: ${result.missing.join(", ")}` : (result.reasons[0] ?? "")}
        </Small>
      </div>
      {open ? (
        <div className="grid gap-4 rounded-2xl bg-brand-500/[.05] p-4 dark:bg-brand-500/12">
          <label className="grid gap-2">
            <span className="font-semibold tracking-[-0.02em] text-strong">Service</span>
            <Select
              value={job.serviceId}
              onValueChange={(picked) => {
                const to = services.find((s) => s.id === picked);
                if (!to) return;
                onChange({ ...job, serviceId: to.id, label: job.label === row?.name ? to.name : job.label, source: to.live ? "live" : "draft", input: defaultInput((to.live?.spec ?? to.draft?.spec)!) });
              }}
              options={services.map((s) => ({ value: s.id, label: s.name }))}
              searchable="auto"
            />
          </label>
          {row?.live && row.draft ? (
            <label className="grid gap-2">
              <span className="font-semibold tracking-[-0.02em] text-strong">Which prices</span>
              <Select value={job.source} onValueChange={(picked) => onChange({ ...job, source: picked === "draft" ? "draft" : "live" })} options={[{ value: "live", label: "What’s live" }, { value: "draft", label: "The changes, not live yet" }]} />
            </label>
          ) : null}
          <JobInputs spec={spec} input={job.input} onInput={(input) => onChange({ ...job, input })} compact />
          <label className="grid gap-2">
            <span className="flex justify-between font-semibold tracking-[-0.02em] text-strong">
              How long it takes
              <span className={FIG}>{job.input.timePercent ?? 100}%</span>
            </span>
            <input type="range" min={70} max={180} step={5} value={job.input.timePercent ?? 100} onChange={(event) => onChange({ ...job, input: { ...job.input, timePercent: Number(event.target.value) } })} aria-valuetext={`${job.input.timePercent ?? 100}% of the usual time`} className="h-6 w-full accent-brand-500" />
          </label>
          <Words label="What to call it" value={job.label} max={60} onChange={(label) => onChange({ ...job, label })} />
        </div>
      ) : null}
      {counted.length ? (
        <ul aria-label="How it adds up">
          {counted.map((line) => (
            <li key={line.key} className={cn("flex items-start justify-between gap-3 py-2", HAIR)}>
              <span className="min-w-0 leading-tight">
                <span className="block text-strong">{line.label}</span>
                {line.detail ? <span className="block text-sm text-muted-foreground">{plainMoney(line.detail)}</span> : null}
              </span>
              <span className="shrink-0 font-semibold text-strong tabular-nums">{line.amountCents < 0 ? `−${shortCents(-line.amountCents)}` : shortCents(line.amountCents)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {notes.map((line) => (
        <Small key={line.key}>
          {line.label}: {line.detail}
        </Small>
      ))}
      <Warnings warnings={result.warnings} />
      <div className="grid gap-1 border-t border-[rgb(33_26_53/.09)] pt-3 dark:border-white/10">
        <p className="flex justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Who goes</span>
          <span className="text-right text-strong">
            {result.time.crewSize} {result.time.crewSize === 1 ? "cleaner" : "cleaners"}, {aboutHours(result.time.elapsedMinutes).toLowerCase()}
          </span>
        </p>
        {year !== null ? (
          <p className="flex justify-between gap-3 text-sm">
            <span className="text-muted-foreground">In a year</span>
            <span className="text-right text-strong">About {shortCents(Math.round(year / 1000) * 1000)}</span>
          </p>
        ) : null}
        {profit ? (
          <p className="flex justify-between gap-3">
            <span className="text-muted-foreground">You keep</span>
            <span className={cn("font-semibold tabular-nums", FIG)}>
              {roundDollars(profit.contributionCents)}
              {profit.contributionMarginPercent !== null ? `, ${Math.round(profit.contributionMarginPercent)}%` : ""}
            </span>
          </p>
        ) : null}
      </div>
      {profit ? (
        <Fold icon={ScaleIcon} title="What it costs you" detail={`${shortCents(profit.directCents)} in all`}>
          <ul>
            {profit.costs.map((line) => (
              <li key={line.key} className={cn("flex justify-between gap-3 py-2", HAIR)}>
                <span className="min-w-0 leading-tight">
                  <span className="block text-strong">{line.label}</span>
                  <span className="block text-sm text-muted-foreground">{plainMoney(line.detail)}</span>
                </span>
                <span className="font-semibold text-strong tabular-nums">{shortCents(line.cents)}</span>
              </li>
            ))}
          </ul>
          <Small>
            {says?.low ? `${says.title}. ` : ""}
            {says?.share ? `${says.share} ` : ""}
            {profit.visits !== 1 ? `One price covers about ${Math.round(profit.visits * 10) / 10} visits. ` : ""}
            {profit.floorCents !== null ? `The least to charge is ${shortCents(profit.floorCents)}. ` : ""}
            {profit.targetCents !== null ? `You aim for ${shortCents(profit.targetCents)}. ` : ""}
            {profit.missing.length ? `Not entered: ${profit.missing.join(", ").toLowerCase()}.` : ""}
          </Small>
        </Fold>
      ) : costs && !costs.pay ? (
        <Link href={`${SERVICES_ROOT}/setup`} className="w-fit text-sm font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300">
          Add your costs to see what you keep
        </Link>
      ) : null}
      {result.schedule ? (
        <Fold icon={CalendarIcon} title="How the visits fall" detail={scheduleLabel(result.schedule.schedule)}>
          <ScheduleCalendar schedule={result.schedule.schedule} start={job.input.date ?? today} />
        </Fold>
      ) : null}
    </Box>
  );
}
