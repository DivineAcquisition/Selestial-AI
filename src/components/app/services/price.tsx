"use client";

/**
 * What a service costs: each amount in a box with what it buys, and a job to try beside it. The way it is priced decides which
 * boxes there are; all ten ways are here. When a price is different from what is live, its line says what it was.
 */
import { useMemo, useState, type ReactNode } from "react";

import { Row } from "@/components/app/buildings/look";
import { Box, Pills, Small } from "@/components/app/clients/look";
import { Clock, Plus, PriceTagIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { aboutHours, roundDollars } from "@/lib/app/service-words";
import { millicentsFrom, newId, rateText, SERVICES_ROOT } from "@/lib/app/services";
import { cn } from "@/lib/utils";
import { useCompany } from "@/components/app/company";
import { todayKey } from "@/lib/app/finance";

import { shortCents, usualJob } from "../../../../convex/lib/services/card";
import { quote, scheduleFacts, type QuoteInput } from "../../../../convex/lib/services/engine";
import { profitability } from "../../../../convex/lib/services/profit";
import { SCHEDULES, type PricingMethod, type Spec } from "../../../../convex/lib/services/spec";
import { hasPrice } from "../../../../convex/lib/services/store";
import { areaWord, scheduleLabel } from "../../../../convex/lib/services/words";
import { useDesk, type Edit } from "./desk";
import { Big, FIG, Fold, Line, MoneyRow, NumberRow, Off, StepRow, SwitchLine, Words } from "./look";
import { CHANGES, changesOn } from "./moves";
import { ScheduleCalendar } from "./preview";

type P<M extends PricingMethod> = Extract<Spec["pricing"], { method: M }>;
const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
const minutesOf = (value: number | null) => (value === null ? 0 : Math.max(0, Math.round(value * 60)));
const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** How it is priced, as the page's own answer. */
export function methodSays(spec: Spec): string {
  const p = spec.pricing;
  switch (p.method) {
    case "fixed": return "One set price.";
    case "bed_bath": return "By bedrooms and bathrooms.";
    case "size_bands": return "By size.";
    case "per_area": return `A rate for each ${areaWord(p.unit, 1)}.`;
    case "hourly_per_cleaner": return "By the hour, each cleaner.";
    case "hourly_per_crew": return "By the hour, for the crew.";
    case "per_unit": return `A price for each ${p.unitWord.trim() || "one"}.`;
    case "spaces": return "The rooms they pick.";
    case "recurring_package": return "By the month.";
    case "custom_quote": return "After you look.";
  }
}

/** What the live version has for the same amount, when it is priced the same way. */
function useWas<M extends PricingMethod>(p: P<M>) {
  const { live } = useDesk();
  const before = live && live.pricing.method === p.method ? (live.pricing as P<M>) : null;
  function was(key: keyof P<M>, otherwise?: ReactNode): ReactNode {
    const old = before?.[key];
    return typeof old === "number" && old !== p[key] ? <span className="font-medium text-brand-700 dark:text-brand-300">was {shortCents(old)}</span> : otherwise;
  }
  return was;
}
const adds = (minutes: number) => (minutes ? `Adds ${minutes} minutes` : undefined);

type Fields = { spec: Spec; edit: Edit; off: boolean };
const setter = (edit: Edit) => (patch: Partial<Spec["pricing"]>) => edit((s) => ({ ...s, pricing: { ...s.pricing, ...patch } as Spec["pricing"] }));

/** The amounts, for whichever way it is priced. The same boxes finish a draft (./finish.tsx). */
export function Amounts({ spec, edit, off }: Fields) {
  const p = spec.pricing;
  switch (p.method) {
    case "fixed": return <Fixed p={p} {...{ spec, edit, off }} />;
    case "bed_bath": return <BedBath p={p} {...{ spec, edit, off }} />;
    case "size_bands": return <Bands p={p} {...{ spec, edit, off }} />;
    case "per_area": return <Area p={p} {...{ spec, edit, off }} />;
    case "hourly_per_cleaner":
    case "hourly_per_crew": return <Hourly p={p} {...{ spec, edit, off }} />;
    case "per_unit": return <Each p={p} {...{ spec, edit, off }} />;
    case "spaces": return <Spaces p={p} {...{ spec, edit, off }} />;
    case "recurring_package": return <Monthly p={p} {...{ spec, edit, off }} />;
    case "custom_quote": return <Quoted p={p} {...{ spec, edit, off }} />;
  }
}

function Fixed({ p, spec, edit, off }: Fields & { p: P<"fixed"> }) {
  const set = setter(edit);
  const was = useWas(p);
  return (
    <ul>
      <MoneyRow label={`Each ${spec.visitWord}`} detail={was("amountCents")} cents={p.amountCents || null} none="0" disabled={off} onCents={(c) => set({ amountCents: c ?? 0 })} />
      <NumberRow label="Cleaning time" detail="Every cleaner’s time, added up" unit="hours" step={0.25} disabled={off} value={hours(p.laborMinutes)} onValue={(h) => set({ laborMinutes: minutesOf(h) })} />
    </ul>
  );
}

function BedBath({ p, edit, off }: Fields & { p: P<"bed_bath"> }) {
  const set = setter(edit);
  const was = useWas(p);
  return (
    <>
      <ul>
        <MoneyRow label={`${p.includedBedrooms} bed, ${p.includedBathrooms} bath`} detail={was("baseCents", "Where the price starts")} cents={p.baseCents || null} none="0" disabled={off} onCents={(c) => set({ baseCents: c ?? 0 })} />
        <MoneyRow label="Each extra bedroom" detail={was("perBedroomCents", adds(p.perBedroomMinutes))} cents={p.perBedroomCents} disabled={off} onCents={(c) => set({ perBedroomCents: c ?? 0 })} />
        <MoneyRow label="Each extra bathroom" detail={was("perBathroomCents", adds(p.perBathroomMinutes))} cents={p.perBathroomCents} disabled={off} onCents={(c) => set({ perBathroomCents: c ?? 0 })} />
        <MoneyRow label="Each half bath" detail={was("perHalfBathCents", adds(p.perHalfBathMinutes))} cents={p.perHalfBathCents} disabled={off} onCents={(c) => set({ perHalfBathCents: c ?? 0 })} />
      </ul>
      <Time detail={`${aboutHours(p.baseLaborMinutes)} for ${p.includedBedrooms} bed, ${p.includedBathrooms} bath`}>
        <StepRow label="Bedrooms in the first price" value={p.includedBedrooms} max={20} disabled={off} onValue={(includedBedrooms) => set({ includedBedrooms })} />
        <StepRow label="Bathrooms in the first price" value={p.includedBathrooms} max={20} disabled={off} onValue={(includedBathrooms) => set({ includedBathrooms })} />
        <ul>
          <NumberRow label={`${p.includedBedrooms} bed, ${p.includedBathrooms} bath takes`} detail="Every cleaner’s time, added up" unit="hours" step={0.25} disabled={off} value={hours(p.baseLaborMinutes)} onValue={(h) => set({ baseLaborMinutes: minutesOf(h) })} />
          <NumberRow label="Each extra bedroom adds" unit="min" disabled={off} value={p.perBedroomMinutes} onValue={(v) => set({ perBedroomMinutes: v ?? 0 })} />
          <NumberRow label="Each extra bathroom adds" unit="min" disabled={off} value={p.perBathroomMinutes} onValue={(v) => set({ perBathroomMinutes: v ?? 0 })} />
          <NumberRow label="Each half bath adds" unit="min" disabled={off} value={p.perHalfBathMinutes} onValue={(v) => set({ perHalfBathMinutes: v ?? 0 })} />
        </ul>
      </Time>
    </>
  );
}

const Time = ({ detail, children }: { detail: string; children: ReactNode }) => (
  <Fold icon={Clock} title="How long it takes" detail={detail}>
    {children}
  </Fold>
);
const UNITS = [{ id: "sq_ft", label: "Square feet" }, { id: "sq_m", label: "Square meters" }] as const;

function Bands({ p, edit, off }: Fields & { p: P<"size_bands"> }) {
  const { live } = useDesk();
  const before = live?.pricing.method === "size_bands" ? live.pricing.bands : null;
  const set = setter(edit);
  const unit = areaWord(p.unit);
  const put = (index: number, patch: Partial<(typeof p.bands)[number]>) => set({ bands: p.bands.map((band, i) => (i === index ? { ...band, ...patch } : band)) });
  const add = () => {
    const last = p.bands[p.bands.length - 1];
    const from = last?.to ?? (last ? last.from + 1000 : 0);
    set({ bands: [...p.bands.map((band, i) => (i === p.bands.length - 1 && band.to === null ? { ...band, to: from } : band)), { from, to: from + 1000, amountCents: last?.amountCents ?? 0, laborMinutes: last?.laborMinutes ?? 120 }] });
  };
  return (
    <>
      <ul className="grid gap-1">
        {p.bands.map((band, i) => {
          const old = before?.[i];
          return (
            <MoneyRow key={i} label={band.to === null ? `${band.from.toLocaleString("en-US")} ${unit} and up` : `${band.from.toLocaleString("en-US")} to ${band.to.toLocaleString("en-US")} ${unit}`} detail={old && old.amountCents !== band.amountCents ? <span className="font-medium text-brand-700 dark:text-brand-300">was {shortCents(old.amountCents)}</span> : `${hours(band.laborMinutes)} hours of cleaning`} cents={band.amountCents || null} none="0" disabled={off} onCents={(c) => put(i, { amountCents: c ?? 0 })}>
              <Off label={`Remove ${band.from} and up`} disabled={off || p.bands.length === 1} onPress={() => set({ bands: p.bands.filter((_, j) => j !== i) })} />
            </MoneyRow>
          );
        })}
      </ul>
      {off ? null : (
        <Button variant="outline" className="justify-self-start" onClick={add}>
          <Plus aria-hidden /> Add a size
        </Button>
      )}
      <Time detail="The sizes, and the time each takes">
        <Pills label="Measured in" items={UNITS} at={p.unit} onPick={(next) => !off && set({ unit: next })} />
        {p.bands.map((band, i) => (
          <ul key={i} className="rounded-2xl bg-brand-500/[.05] px-3.5 dark:bg-brand-500/12">
            <NumberRow label="From" unit={unit} disabled={off} value={band.from} onValue={(v) => put(i, { from: v ?? 0 })} />
            <NumberRow label="Up to" detail={i === p.bands.length - 1 ? "Empty means every bigger one too" : undefined} none="No end" unit={band.to === null ? undefined : unit} disabled={off} value={band.to} onValue={(v) => put(i, { to: v })} />
            <NumberRow label="Takes" unit="hours" step={0.25} disabled={off} value={hours(band.laborMinutes)} onValue={(h) => put(i, { laborMinutes: minutesOf(h) })} />
          </ul>
        ))}
        <Small>Bigger than your last size means you look first.</Small>
      </Time>
    </>
  );
}

/** A rate for each square foot keeps fractions of a cent, so it is typed as dollars: 0.085 is eight and a half cents. */
function Area({ p, edit, off }: Fields & { p: P<"per_area"> }) {
  const { live } = useDesk();
  const set = setter(edit);
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? rateText(p.rateMillicents);
  const was = live?.pricing.method === "per_area" && live.pricing.rateMillicents !== p.rateMillicents ? live.pricing.rateMillicents : null;
  return (
    <>
      <ul>
        <Line label={`Each ${areaWord(p.unit, 1)}`} detail={was !== null ? <span className="font-medium text-brand-700 dark:text-brand-300">was ${rateText(was)}</span> : `$${rateText(p.rateMillicents)} is ${Math.round(p.rateMillicents) / 1000}¢`}>
          <label className={cn("inline-flex h-11 items-center rounded-xl px-3 text-lg", !off && "bg-white shadow-[0_0_0_1px_rgb(33_26_53/.13)] focus-within:shadow-[0_0_0_2px_#6838ef] dark:bg-white/10 dark:shadow-[0_0_0_1px_rgb(255_255_255/.16)]")}>
            <span aria-hidden className={cn("font-semibold", FIG)}>$</span>
            <input
              aria-label={`Dollars for each ${areaWord(p.unit, 1)}`}
              inputMode="decimal"
              disabled={off}
              value={shown}
              style={{ width: `${Math.max(1, shown.length) + 0.5}ch` }}
              className={cn("h-full bg-transparent text-right font-semibold tracking-[-0.03em] tabular-nums outline-none", FIG)}
              onChange={(event) => {
                setText(event.target.value);
                const value = millicentsFrom(event.target.value);
                if (value !== null) set({ rateMillicents: value });
              }}
              onBlur={() => setText(null)}
            />
          </label>
        </Line>
        <NumberRow label="You look first at" detail={`That many ${areaWord(p.unit)}, or more`} none="Never" disabled={off} value={p.walkthroughAbove} onValue={(v) => set({ walkthroughAbove: v })} />
      </ul>
      <Time detail={`${p.laborMinutesPer1000} minutes for 1,000 ${areaWord(p.unit)}`}>
        <Pills label="Measured in" items={UNITS} at={p.unit} onPick={(next) => !off && set({ unit: next })} />
        <ul>
          <NumberRow label={`1,000 ${areaWord(p.unit)} takes`} detail="Every cleaner’s time, added up" unit="min" disabled={off} value={p.laborMinutesPer1000} onValue={(v) => set({ laborMinutesPer1000: v ?? 0 })} />
        </ul>
      </Time>
    </>
  );
}

const ROUNDS = [{ id: "15", label: "15 min" }, { id: "30", label: "30 min" }, { id: "60", label: "1 hour" }] as const;
function Hourly({ p, edit, off }: Fields & { p: P<"hourly_per_cleaner"> | P<"hourly_per_crew"> }) {
  const set = setter(edit);
  const was = useWas(p as P<"hourly_per_cleaner">);
  const crew = p.method === "hourly_per_crew";
  return (
    <>
      <ul>
        <MoneyRow label="An hour" detail={was("rateCents", crew ? `For all ${p.crewSize} together` : "For each cleaner")} cents={p.rateCents || null} none="0" disabled={off} onCents={(c) => set({ rateCents: c ?? 0 })} />
        <NumberRow label="At least" detail={crew ? "Hours there" : "Cleaner hours"} unit="hours" step={0.5} disabled={off} value={p.minimumHours} onValue={(v) => set({ minimumHours: v ?? 0 })} />
        {crew ? <NumberRow label="It usually takes" detail="Time there" unit="hours" step={0.25} disabled={off} value={hours(p.estimatedElapsedMinutes)} onValue={(h) => set({ estimatedElapsedMinutes: minutesOf(h) })} /> : <NumberRow label="It usually takes" detail="Every cleaner’s time, added up" unit="hours" step={0.25} disabled={off} value={hours(p.estimatedLaborMinutes)} onValue={(h) => set({ estimatedLaborMinutes: minutesOf(h) })} />}
      </ul>
      {crew ? <StepRow label="Cleaners in that price" value={p.crewSize} min={1} max={12} disabled={off} onValue={(crewSize) => set({ crewSize })} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-semibold tracking-[-0.02em] text-strong">Time rounds up to</p>
        <Pills label="Time rounds up to" items={ROUNDS} at={String(p.incrementMinutes) as "15"} onPick={(next) => !off && set({ incrementMinutes: Number(next) })} />
      </div>
    </>
  );
}

function Each({ p, spec, edit, off }: Fields & { p: P<"per_unit"> }) {
  const set = setter(edit);
  const was = useWas(p);
  const word = p.unitWord.trim() || "one";
  return (
    <>
      <Words label="What do you count?" value={p.unitWord} max={30} disabled={off} placeholder="window, room, load" onChange={(unitWord) => set({ unitWord })} />
      <ul>
        <MoneyRow label={`Each ${word}`} detail={was("unitCents")} cents={p.unitCents || null} none="0" disabled={off} onCents={(c) => set({ unitCents: c ?? 0 })} />
        <MoneyRow label="Plus, to come out" detail={was("baseCents", `Once a ${spec.visitWord}`)} cents={p.baseCents || null} disabled={off} onCents={(c) => set({ baseCents: c ?? 0 })} />
      </ul>
      <StepRow label={`The fewest you’d charge for`} value={p.minimumUnits} max={1000} disabled={off} onValue={(minimumUnits) => set({ minimumUnits })} />
      <Time detail={`${p.laborMinutesPerUnit} minutes a ${word}`}>
        <ul>
          <NumberRow label={`Each ${word} takes`} unit="min" disabled={off} value={p.laborMinutesPerUnit} onValue={(v) => set({ laborMinutesPerUnit: v ?? 0 })} />
          <NumberRow label="Setting up takes" unit="min" disabled={off} value={p.baseLaborMinutes} onValue={(v) => set({ baseLaborMinutes: v ?? 0 })} />
        </ul>
      </Time>
    </>
  );
}

/** The spaces a customer picks from: what each costs and takes, how many, whether the home's condition changes it, and which tasks go with it. */
function Spaces({ p, spec, edit, off }: Fields & { p: P<"spaces"> }) {
  const set = setter(edit);
  const sections = [...new Set(spec.included.map((item) => item.section?.trim()).filter((s): s is string => Boolean(s)))];
  const put = (index: number, patch: Partial<(typeof p.spaces)[number]>) => set({ spaces: p.spaces.map((space, i) => (i === index ? { ...space, ...patch } : space)) });
  const [at, setAt] = useState<string | null>(null);
  const add = () => {
    const id = newId("space", p.spaces.map((space) => space.id));
    set({ spaces: [...p.spaces, { id, label: "", unitCents: 0, laborMinutes: 30, maxQuantity: 1, section: null, conditionApplies: true }] });
    setAt(id);
  };
  return (
    <>
      <Small>They pick at least one.</Small>
      <ul>
        {p.spaces.map((space, i) => (
          <MoneyRow key={space.id} label={space.label || "New room"} detail={`${space.laborMinutes} minutes${space.maxQuantity > 1 ? `, up to ${space.maxQuantity}` : ""}`} cents={space.unitCents || null} none="0" disabled={off} onOpen={() => setAt(at === space.id ? null : space.id)} onCents={(c) => put(i, { unitCents: c ?? 0 })}>
            <Off label={`Remove ${space.label || "this room"}`} disabled={off} onPress={() => set({ spaces: p.spaces.filter((_, n) => n !== i) })} />
            {at === space.id ? (
              <div className="grid basis-full gap-3 rounded-2xl bg-brand-500/[.05] p-3.5 dark:bg-brand-500/12">
                <Words label="Its name" value={space.label} max={40} disabled={off} placeholder="Kitchen" onChange={(label) => put(i, { label })} />
                <StepRow label="Most in one visit" value={space.maxQuantity} min={1} max={50} disabled={off} onValue={(maxQuantity) => put(i, { maxQuantity })} />
                <ul>
                  <NumberRow label="Takes" unit="min" disabled={off} value={space.laborMinutes} onValue={(v) => put(i, { laborMinutes: v ?? 0 })} />
                  <SwitchLine label="Costs more when it’s dirty" detail="Follows how dirty it is" on={space.conditionApplies} disabled={off} onChange={(conditionApplies) => put(i, { conditionApplies })} />
                </ul>
                <label className="grid gap-2">
                  <span className="font-semibold tracking-[-0.02em] text-strong">Its tasks</span>
                  <Select value={space.section ?? ""} disabled={off} onValueChange={(next) => put(i, { section: next || null })} options={[...new Set([...sections, ...(space.section ? [space.section] : [])])].map((s) => ({ value: s, label: s }))} emptyLabel="None listed" placeholder="None listed" searchable="auto" />
                </label>
              </div>
            ) : null}
          </MoneyRow>
        ))}
      </ul>
      {off || p.spaces.length >= 20 ? null : (
        <Button variant="outline" className="justify-self-start" onClick={add}>
          <Plus aria-hidden /> Add a room
        </Button>
      )}
    </>
  );
}

function Monthly({ p, edit, off }: Fields & { p: P<"recurring_package"> }) {
  const set = setter(edit);
  const was = useWas(p);
  const facts = scheduleFacts(p.schedule);
  const { timezone } = useCompany();
  const [today] = useState(() => todayKey(timezone));
  return (
    <>
      <ul>
        <MoneyRow label="Each month" detail={was("monthlyCents")} cents={p.monthlyCents || null} none="0" disabled={off} onCents={(c) => set({ monthlyCents: c ?? 0 })} />
        <MoneyRow label="One more visit" detail="On top of the plan" none="Not offered" cents={p.extraVisitCents} disabled={off} onCents={(c) => set({ extraVisitCents: c })} />
        <NumberRow label="Each visit takes" detail="Every cleaner’s time, added up" unit="hours" step={0.25} disabled={off} value={hours(p.laborMinutesPerVisit)} onValue={(h) => set({ laborMinutesPerVisit: minutesOf(h) })} />
      </ul>
      <Pills label="How visits are counted" items={[{ id: "schedule", label: "On a schedule" }, { id: "included", label: "A set number" }]} at={p.basis} onPick={(basis) => !off && set({ basis })} />
      {p.basis === "schedule" ? (
        <>
          <label className="grid gap-2">
            <span className="font-semibold tracking-[-0.02em] text-strong">How often</span>
            <Select value={p.schedule} disabled={off} onValueChange={(next) => set({ schedule: (next ?? p.schedule) as typeof p.schedule })} options={SCHEDULES.map((s) => ({ value: s, label: scheduleLabel(s) }))} />
          </label>
          <Fold icon={Clock} title={`${facts.visitsPerMonthRange.join(" or ")} visits a month`} detail={`About ${Math.round(facts.visitsPerYear)} a year`}>
            <ScheduleCalendar schedule={p.schedule} start={today} />
          </Fold>
        </>
      ) : (
        <StepRow label="Visits each month" value={p.includedVisits} min={1} max={31} disabled={off} onValue={(includedVisits) => set({ includedVisits })} />
      )}
    </>
  );
}

function Quoted({ p, edit, off }: Fields & { p: P<"custom_quote"> }) {
  const set = setter(edit);
  const was = useWas(p);
  return (
    <ul>
      <MoneyRow label="Starts from" detail={was("fromCents", "Shown as “from”. You give the real price")} none="Not shown" cents={p.fromCents} disabled={off} onCents={(c) => set({ fromCents: c })} />
      <NumberRow label="It usually takes" detail="Every cleaner’s time, added up" unit="hours" step={0.25} disabled={off} value={p.laborMinutes === null ? null : hours(p.laborMinutes)} onValue={(h) => set({ laborMinutes: h === null ? null : minutesOf(h) })} />
    </ul>
  );
}

// ── Try a job ────────────────────────────────────────────────────────────────────────────────────

/** The few things that change this service's price, as presses. */
export function TryFields({ spec, input, onInput }: { spec: Spec; input: QuoteInput; onInput: (input: QuoteInput) => void }) {
  const p = spec.pricing;
  const set = (patch: Partial<QuoteInput>) => onInput({ ...input, ...patch });
  if (p.method === "bed_bath")
    return (
      <>
        <StepRow label="Bedrooms" value={input.bedrooms ?? 0} max={20} onValue={(bedrooms) => set({ bedrooms })} />
        <StepRow label="Bathrooms" value={input.bathrooms ?? 0} max={20} onValue={(bathrooms) => set({ bathrooms })} />
        {input.halfBaths || p.perHalfBathCents ? <StepRow label="Half baths" value={input.halfBaths ?? 0} max={10} onValue={(halfBaths) => set({ halfBaths })} /> : null}
      </>
    );
  if (p.method === "size_bands" || p.method === "per_area") return <NumberRow as="div" label="Its size" unit={areaWord(p.unit)} value={input.area ?? null} onValue={(area) => set({ area: area ?? undefined })} />;
  if (p.method === "per_unit") return <StepRow label={`${cap(p.unitWord.trim() || "one")}s`} value={input.units ?? 0} max={500} onValue={(units) => set({ units })} />;
  if (p.method === "spaces") return <>{p.spaces.map((space) => <StepRow key={space.id} label={space.label || "Room"} max={space.maxQuantity} value={input.spaces?.find((row) => row.id === space.id)?.quantity ?? 0} onValue={(quantity) => set({ spaces: [...(input.spaces ?? []).filter((row) => row.id !== space.id), ...(quantity ? [{ id: space.id, quantity }] : [])] })} />)}</>;
  if (p.method === "hourly_per_cleaner") return <NumberRow as="div" label="Cleaning time" unit="hours" step={0.5} value={input.laborMinutes === undefined ? null : input.laborMinutes / 60} onValue={(h) => set({ laborMinutes: h === null ? undefined : Math.round(h * 60) })} />;
  if (p.method === "hourly_per_crew") return <NumberRow as="div" label="Time there" unit="hours" step={0.5} value={input.elapsedMinutes === undefined ? null : input.elapsedMinutes / 60} onValue={(h) => set({ elapsedMinutes: h === null ? undefined : Math.round(h * 60) })} />;
  return null;
}

/** "3 bed, 2 bath", "2,000 sq ft", "10 windows": the job in the reader's own words. */
export function jobSays(spec: Spec, input: QuoteInput): string {
  const p = spec.pricing;
  if (p.method === "bed_bath") return `${input.bedrooms ?? 0} bed, ${input.bathrooms ?? 0} bath${input.halfBaths ? `, ${input.halfBaths} half` : ""}`;
  if ((p.method === "size_bands" || p.method === "per_area") && input.area) return `${input.area.toLocaleString("en-US")} ${areaWord(p.unit)}`;
  if (p.method === "per_unit" && input.units) return `${input.units} ${p.unitWord.trim() || "unit"}${input.units === 1 ? "" : "s"}`;
  if (p.method === "hourly_per_cleaner" && input.laborMinutes) return `${hours(input.laborMinutes)} cleaner hours`;
  if (p.method === "hourly_per_crew" && input.elapsedMinutes) return `${hours(input.elapsedMinutes)} hours there`;
  if (p.method === "spaces") return p.spaces.flatMap((space) => { const n = input.spaces?.find((row) => row.id === space.id)?.quantity ?? 0; return n ? [`${n} ${space.label.toLowerCase()}`] : []; }).join(", ") || "Pick a room";
  return usualJob(spec).label;
}

function TryIt() {
  const { spec, live, costs, view, editing } = useDesk();
  const [input, setInput] = useState<QuoteInput>(() => usualJob(spec).input);
  const result = useMemo(() => quote(spec, input), [spec, input]);
  const before = useMemo(() => (editing && live && live.pricing.method === spec.pricing.method ? quote(live, input).totalCents : null), [editing, input, live, spec.pricing.method]);
  const profit = view.canPublish && costs?.pay && hasPrice(spec) ? profitability(result, costs) : null;
  return (
    <Box trace label="Try a job" className="grid content-start gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1" aria-live="polite">
        <Big className={result.totalCents === null || !hasPrice(spec) ? "text-2xl" : undefined}>{!hasPrice(spec) ? "No price yet" : result.totalCents === null ? "You look first" : shortCents(result.totalCents)}</Big>
        <span className="text-sm text-muted-foreground">{jobSays(spec, input)}</span>
      </div>
      <TryFields spec={spec} input={input} onInput={setInput} />
      {before !== null && result.totalCents !== null && before !== result.totalCents ? <Small>It is {shortCents(before)} today.</Small> : null}
      {profit ? <Small>{profit.contributionCents >= 0 ? `You keep ${roundDollars(profit.contributionCents)} after its costs.` : `It costs you ${shortCents(-profit.contributionCents)} more than that.`}</Small> : null}
      <a href={`${SERVICES_ROOT}/studio?service=${view.service.id}`} className="w-fit text-sm font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300">
        Try more
      </a>
    </Box>
  );
}

/** 9.1 */
export function PriceBody() {
  const { spec, edit, editing, href } = useDesk();
  const on = changesOn(spec);
  return (
    <div className="grid items-start gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="grid gap-3">
        <Box label="The price" className="grid gap-4">
          <Amounts spec={spec} edit={edit} off={!editing} />
        </Box>
        <Row icon={PriceTagIcon} title="When the price changes" detail={on.length ? on.map((id, i) => (i ? CHANGES[id].title.toLowerCase() : CHANGES[id].title)).join(", ") : "Never, right now"} href={href("when")} />
      </div>
      <TryIt />
    </div>
  );
}
