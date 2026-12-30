"use client";

/**
 * When a service's price changes: regular visits, a first clean, a far-away home, short notice and the rest. What is on comes first
 * with what it does; the others wait behind a switch. Each opens its own window with its figures.
 */
import { useMemo, useState, type ReactNode } from "react";

import { IconTile, PRESS, FOCUS } from "@/components/app/agreements/look";
import { HAIR } from "@/components/app/buildings/look";
import { Box, H2, Pills, Small } from "@/components/app/clients/look";
import { OpenButton } from "@/components/app/open-button";
import { BroomIcon, CalendarIcon, ChevronRight, HomeLineIcon, MapPin, MoonIcon, PercentIcon, Plus, ScaleIcon, Square, TrendingUp, Zap, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ListInput, zipProblem } from "@/components/ui/fields";
import { ChoiceChips, Switch } from "@/components/ui/selection";
import { newId } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import { shortCents, usualJob } from "../../../../convex/lib/services/card";
import { quote } from "../../../../convex/lib/services/engine";
import { SCHEDULES, type Adjustment, type Spec } from "../../../../convex/lib/services/spec";
import { scheduleLabel } from "../../../../convex/lib/services/words";
import { useDesk } from "./desk";
import { FIG, MoneyRow, NumberRow, Off, SwitchLine, Win, Words } from "./look";

type Mods = Spec["modifiers"];
export type ChangeId = "recurring" | "firstClean" | "minimum" | "sales" | "area" | "rush" | "afterHours" | "condition" | "demand" | "rounding";
type Change = {
  title: string;
  icon: LucideIcon;
  /** What it is, for someone who hasn't switched it on. */
  what: string;
  on: (m: Mods) => boolean;
  /** What it does now, in a figure. */
  says: (m: Mods) => string;
  detail?: (m: Mods) => string;
  /** Null: nothing to switch, it is set by filling it in. */
  flip: ((m: Mods, on: boolean) => Mods) | null;
  body: () => ReactNode;
  lead?: string;
};

const amount = (a: Adjustment, sign: "+" | "−" = "+") => (a.kind === "percent" ? `${sign}${a.value}%` : `${sign}${shortCents(Math.abs(a.value))}`);

/** Reads and writes one group of the price's changes on the desk. */
function useMods() {
  const { spec, edit, editing } = useDesk();
  return { spec, m: spec.modifiers, off: !editing, put: (change: (m: Mods) => Mods) => edit((s) => ({ ...s, modifiers: change(s.modifiers) })) };
}

/** A percent or an amount. */
function Adjust({ label, value, onChange, off, detail }: { label: string; value: Adjustment; onChange: (value: Adjustment) => void; off: boolean; detail?: string }) {
  return (
    <div className="grid gap-2">
      <Pills label={`${label}, as`} items={[{ id: "percent", label: "A percent" }, { id: "fixed", label: "An amount" }]} at={value.kind} onPick={(kind) => !off && kind !== value.kind && onChange({ kind, value: 0 })} />
      {value.kind === "percent" ? <NumberRow as="div" label={label} detail={detail} unit="%" step={0.5} min={-100} disabled={off} value={value.value} onValue={(v) => onChange({ kind: "percent", value: v ?? 0 })} /> : <MoneyRow as="div" label={label} detail={detail} none="0" disabled={off} cents={value.value} onCents={(c) => onChange({ kind: "fixed", value: c ?? 0 })} />}
    </div>
  );
}

function Recurring() {
  const { spec, m, off, put } = useMods();
  const usual = useMemo(() => usualJob(spec), [spec]);
  const set = (options: Mods["recurring"]["options"]) => put((x) => ({ ...x, recurring: { ...x.recurring, options } }));
  return (
    <>
      <ul>
        {SCHEDULES.map((schedule) => {
          const option = m.recurring.options.find((o) => o.schedule === schedule);
          const pays = option ? quote(spec, { ...usual.input, schedule }).totalCents : null;
          return (
            <SwitchLine key={schedule} label={scheduleLabel(schedule)} detail={pays !== null ? `${usual.label} pays ${shortCents(pays)}` : undefined} on={Boolean(option)} disabled={off} onChange={(on) => set(on ? [...m.recurring.options, { schedule, discount: { kind: "percent", value: 0 } }] : m.recurring.options.filter((o) => o.schedule !== schedule))}>
              {option ? (
                option.discount.kind === "percent" ? <NumberRow as="div" label="They save" unit="%" step={0.5} disabled={off} value={option.discount.value} onValue={(v) => set(m.recurring.options.map((o) => (o.schedule === schedule ? { ...o, discount: { kind: "percent", value: v ?? 0 } } : o)))} /> : <MoneyRow as="div" label="They save" none="0" disabled={off} cents={option.discount.value} onCents={(c) => set(m.recurring.options.map((o) => (o.schedule === schedule ? { ...o, discount: { kind: "fixed", value: c ?? 0 } } : o)))} />
              ) : null}
            </SwitchLine>
          );
        })}
      </ul>
      <Together />
    </>
  );
}

/** A regular visit and a sale at the same time, and the most a visit is ever taken down by. */
function Together() {
  const { m, off, put } = useMods();
  return (
    <div className="grid gap-2">
      <H2>With a sale on too</H2>
      <Pills label="With a sale on too" items={[{ id: "best_only", label: "The bigger one" }, { id: "stack", label: "Both" }]} at={m.discounts.stacking} onPick={(stacking) => !off && put((x) => ({ ...x, discounts: { ...x.discounts, stacking } }))} />
      <NumberRow as="div" label="Never more off than" unit="%" max={100} disabled={off} value={m.discounts.maxTotalPercent} onValue={(v) => put((x) => ({ ...x, discounts: { ...x.discounts, maxTotalPercent: v ?? 0 } }))} />
    </div>
  );
}

function FirstClean() {
  const { m, off, put } = useMods();
  return (
    <>
      <Adjust label="The first visit adds" value={m.firstClean.price} off={off} onChange={(price) => put((x) => ({ ...x, firstClean: { ...x.firstClean, price } }))} />
      <NumberRow as="div" label="And takes longer by" unit="%" disabled={off} value={m.firstClean.timePercent} onValue={(v) => put((x) => ({ ...x, firstClean: { ...x.firstClean, timePercent: v ?? 0 } }))} />
    </>
  );
}

function Minimum() {
  const { spec, m, off, put } = useMods();
  return <MoneyRow as="div" label={`The least for one ${spec.visitWord}`} detail="After any discount" disabled={off} cents={m.minimumCents} onCents={(minimumCents) => put((x) => ({ ...x, minimumCents }))} />;
}

function Rounding() {
  const { m, off, put } = useMods();
  return (
    <div className="grid gap-3">
      <Pills label="Round the price" items={[{ id: "0", label: "Don’t" }, { id: "100", label: "To $1" }, { id: "500", label: "To $5" }]} at={String(m.rounding.stepCents) as "0"} onPick={(v) => !off && put((x) => ({ ...x, rounding: { ...x.rounding, stepCents: Number(v) } }))} />
      {m.rounding.stepCents ? <Pills label="Which way" items={[{ id: "nearest", label: "The nearest" }, { id: "up", label: "Always up" }]} at={m.rounding.mode} onPick={(mode) => !off && put((x) => ({ ...x, rounding: { ...x.rounding, mode } }))} /> : null}
    </div>
  );
}

const card = "grid gap-3 rounded-2xl bg-brand-500/[.05] p-3.5 dark:bg-brand-500/12";
function Sales() {
  const { m, off, put } = useMods();
  const set = (id: string, patch: Partial<Mods["promotions"][number]>) => put((x) => ({ ...x, promotions: x.promotions.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
  return (
    <>
      {m.promotions.map((sale) => (
        <div key={sale.id} className={card}>
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Words label="Its name" value={sale.label} max={80} disabled={off} onChange={(label) => set(sale.id, { label })} />
            </div>
            <Off label={`Remove ${sale.label || "this sale"}`} disabled={off} onPress={() => put((x) => ({ ...x, promotions: x.promotions.filter((p) => p.id !== sale.id) }))} />
          </div>
          <Adjust label="Takes off" value={sale.discount} off={off} onChange={(discount) => set(sale.id, { discount })} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Words label="Starts" type="date" value={sale.startsOn ?? ""} disabled={off} onChange={(v) => set(sale.id, { startsOn: v || null })} />
            <Words label="Ends" type="date" value={sale.endsOn ?? ""} disabled={off} onChange={(v) => set(sale.id, { endsOn: v || null })} />
          </div>
          <ul>
            <SwitchLine label="Use this sale" detail="Starts once you publish it" on={sale.approved} disabled={off} onChange={(approved) => set(sale.id, { approved })} />
          </ul>
        </div>
      ))}
      {off ? null : (
        <Button variant="outline" className="justify-self-start" onClick={() => put((x) => ({ ...x, promotions: [...x.promotions, { id: newId("promo", x.promotions.map((p) => p.id)), label: "New customer offer", discount: { kind: "percent", value: 10 }, startsOn: null, endsOn: null, approved: false }] }))}>
          <Plus aria-hidden /> Add a sale
        </Button>
      )}
      <Together />
    </>
  );
}

function FarAway() {
  const { m, off, put } = useMods();
  const set = (id: string, patch: Partial<Mods["area"]["zones"][number]>) => put((x) => ({ ...x, area: { ...x.area, zones: x.area.zones.map((z) => (z.id === id ? { ...z, ...patch } : z)) } }));
  return (
    <>
      {m.area.zones.map((zone) => (
        <div key={zone.id} className={card}>
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Words label="Its name" value={zone.label} max={80} disabled={off} onChange={(label) => set(zone.id, { label })} />
            </div>
            <Off label={`Remove ${zone.label || "this area"}`} disabled={off} onPress={() => put((x) => ({ ...x, area: { ...x.area, zones: x.area.zones.filter((z) => z.id !== zone.id) } }))} />
          </div>
          <div className="grid gap-2">
            <p className="font-semibold tracking-[-0.02em] text-strong">ZIP codes</p>
            <ListInput disabled={off} value={zone.postalCodes} onChange={(postalCodes) => set(zone.id, { postalCodes })} validate={zipProblem} noun="ZIP code" placeholder="Type or paste them" />
          </div>
          <Adjust label="Adds" value={zone.adjustment} off={off} onChange={(adjustment) => set(zone.id, { adjustment })} />
        </div>
      ))}
      {off ? null : (
        <Button variant="outline" className="justify-self-start" onClick={() => put((x) => ({ ...x, area: { ...x.area, zones: [...x.area.zones, { id: newId("area", x.area.zones.map((z) => z.id)), label: "Outer area", postalCodes: [], adjustment: { kind: "fixed", value: 0 } }] } }))}>
          <Plus aria-hidden /> Add an area
        </Button>
      )}
      <div className="grid gap-2">
        <H2>Anywhere else</H2>
        <Pills label="Anywhere else" items={[{ id: "standard", label: "Pays the usual price" }, { id: "refuse", label: "You look first" }]} at={m.area.outside} onPick={(outside) => !off && put((x) => ({ ...x, area: { ...x.area, outside } }))} />
      </div>
    </>
  );
}

function Rush() {
  const { m, off, put } = useMods();
  return <Adjust label="Short notice adds" value={m.rush.adjustment} off={off} onChange={(adjustment) => put((x) => ({ ...x, rush: { ...x.rush, adjustment } }))} />;
}
function AfterHours() {
  const { m, off, put } = useMods();
  return <Adjust label="After hours adds" value={m.afterHours.adjustment} off={off} onChange={(adjustment) => put((x) => ({ ...x, afterHours: { ...x.afterHours, adjustment } }))} />;
}

function Condition() {
  const { m, off, put } = useMods();
  const set = (id: string, patch: Partial<Mods["condition"]["levels"][number]>) => put((x) => ({ ...x, condition: { ...x.condition, levels: x.condition.levels.map((l) => (l.id === id ? { ...l, ...patch } : l)) } }));
  return (
    <>
      {m.condition.levels.map((level, i) => (
        <div key={level.id} className={card}>
          <Words label={i === 0 ? "The usual" : "Its name"} value={level.label} max={60} disabled={off} onChange={(label) => set(level.id, { label })} />
          <ul>
            <NumberRow label="Changes the price by" unit="%" min={-100} disabled={off || level.requiresWalkthrough} value={level.pricePercent} onValue={(v) => set(level.id, { pricePercent: v ?? 0 })} />
            <NumberRow label="Changes the time by" unit="%" min={-100} disabled={off || level.requiresWalkthrough} value={level.timePercent} onValue={(v) => set(level.id, { timePercent: v ?? 0 })} />
            <SwitchLine label="You look first" detail="No price until you do" on={level.requiresWalkthrough} disabled={off} onChange={(requiresWalkthrough) => set(level.id, { requiresWalkthrough })} />
          </ul>
        </div>
      ))}
    </>
  );
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function Busy() {
  const { m, off, put } = useMods();
  const d = m.demand;
  const demand = (patch: Partial<Mods["demand"]>) => put((x) => ({ ...x, demand: { ...x.demand, ...patch } }));
  const set = (id: string, patch: Partial<Mods["demand"]["peakDays"][number]>) => put((x) => ({ ...x, demand: { ...x.demand, peakDays: x.demand.peakDays.map((row) => (row.id === id ? { ...row, ...patch } : row)) } }));
  return (
    <>
      <NumberRow as="div" label="Never adds more than" unit="%" max={100} disabled={off} value={d.capPercent} onValue={(v) => demand({ capPercent: v ?? 0 })} />
      {d.peakDays.map((row) => (
        <div key={row.id} className={card}>
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Words label="Its name" value={row.label} max={60} disabled={off} onChange={(label) => set(row.id, { label })} />
            </div>
            <Off label={`Remove ${row.label || "these days"}`} disabled={off} onPress={() => demand({ peakDays: d.peakDays.filter((x) => x.id !== row.id) })} />
          </div>
          <ChoiceChips aria-label="Days of the week" density="compact" disabled={off} options={DAYS.map((label, i) => ({ value: String(i), label }))} value={row.weekdays.map(String)} onValueChange={(next) => set(row.id, { weekdays: next.map(Number).sort((a, b) => a - b) })} />
          <NumberRow as="div" label="Adds" unit="%" disabled={off} value={row.percent} onValue={(v) => set(row.id, { percent: v ?? 0 })} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Words label="From" type="date" value={row.from ?? ""} disabled={off} onChange={(v) => set(row.id, { from: v || null })} />
            <Words label="To" type="date" value={row.to ?? ""} disabled={off} onChange={(v) => set(row.id, { to: v || null })} />
          </div>
        </div>
      ))}
      {off ? null : (
        <Button variant="outline" className="justify-self-start" onClick={() => demand({ peakDays: [...d.peakDays, { id: newId("peak", d.peakDays.map((x) => x.id)), label: "Fridays", weekdays: [5], from: null, to: null, percent: 10 }] })}>
          <Plus aria-hidden /> Pick days
        </Button>
      )}
      <ul>
        <SwitchLine label="When a day is nearly full" detail="From your own calendar" on={d.busyDay.enabled} disabled={off} onChange={(enabled) => demand({ busyDay: { ...d.busyDay, enabled } })}>
          {d.busyDay.enabled ? (
            <>
              <NumberRow as="div" label="Nearly full means" unit="% booked" max={100} disabled={off} value={d.busyDay.thresholdPercent} onValue={(v) => demand({ busyDay: { ...d.busyDay, thresholdPercent: v ?? 85 } })} />
              <NumberRow as="div" label="Adds" unit="%" max={100} disabled={off} value={d.busyDay.percent} onValue={(v) => demand({ busyDay: { ...d.busyDay, percent: v ?? 0 } })} />
            </>
          ) : null}
        </SwitchLine>
      </ul>
      <Words label="Stop on" type="date" value={d.endsOn ?? ""} disabled={off} onChange={(v) => demand({ endsOn: v || null })} detail="Leave it empty to keep going." />
      <Small>It never looks at who the customer is.</Small>
    </>
  );
}

const list = (words: string[]) => words.filter(Boolean).join(", ");
/** Every way a price can change, in the order they are shown. */
export const CHANGES: Record<ChangeId, Change> = {
  recurring: { title: "Regular visits", icon: CalendarIcon, what: "They save when they come back", lead: "What they save when they come back", on: (m) => m.recurring.enabled, says: (m) => (m.recurring.options.length ? list(m.recurring.options.map((o) => amount(o.discount, "−"))) : "Pick how often"), detail: (m) => list(m.recurring.options.map((o, i) => (i ? scheduleLabel(o.schedule).toLowerCase() : scheduleLabel(o.schedule)))) || "None picked yet", flip: (m, enabled) => ({ ...m, recurring: { ...m.recurring, enabled } }), body: Recurring },
  firstClean: { title: "First clean", icon: HomeLineIcon, what: "The first visit takes longer", on: (m) => m.firstClean.enabled, says: (m) => amount(m.firstClean.price), detail: (m) => (m.firstClean.timePercent ? `Takes ${m.firstClean.timePercent}% longer` : "The first visit only"), flip: (m, enabled) => ({ ...m, firstClean: { ...m.firstClean, enabled } }), body: FirstClean },
  minimum: { title: "The least you’d take", icon: ScaleIcon, what: "No visit goes under it", on: (m) => m.minimumCents !== null, says: (m) => shortCents(m.minimumCents ?? 0), detail: () => "Any visit", flip: null, body: Minimum },
  sales: { title: "Sales", icon: PercentIcon, what: "Between two dates", on: (m) => m.promotions.length > 0, says: (m) => `${m.promotions.filter((p) => p.approved).length} of ${m.promotions.length} on`, detail: (m) => list(m.promotions.map((p) => p.label)), flip: null, body: Sales },
  area: { title: "Far away", icon: MapPin, what: "By ZIP code", on: (m) => m.area.enabled, says: (m) => (m.area.zones.length ? list(m.area.zones.map((z) => amount(z.adjustment))) : "Add an area"), detail: (m) => list(m.area.zones.map((z) => z.label)) || "No areas yet", flip: (m, enabled) => ({ ...m, area: { ...m.area, enabled } }), body: FarAway },
  rush: { title: "Short notice", icon: Zap, what: "Booked last minute", on: (m) => m.rush.enabled, says: (m) => amount(m.rush.adjustment), detail: () => "Booked last minute", flip: (m, enabled) => ({ ...m, rush: { ...m.rush, enabled } }), body: Rush },
  afterHours: { title: "After hours", icon: MoonIcon, what: "Outside your usual hours", on: (m) => m.afterHours.enabled, says: (m) => amount(m.afterHours.adjustment), detail: () => "Outside your usual hours", flip: (m, enabled) => ({ ...m, afterHours: { ...m.afterHours, enabled } }), body: AfterHours },
  condition: { title: "How dirty it is", icon: BroomIcon, what: "Light, usual or heavy", on: (m) => m.condition.enabled, says: (m) => `${m.condition.levels.length} levels`, detail: (m) => list(m.condition.levels.map((l) => l.label)), flip: (m, enabled) => ({ ...m, condition: { ...m.condition, enabled } }), body: Condition },
  demand: { title: "Busy days", icon: TrendingUp, what: "Days you pick, or nearly full ones", on: (m) => m.demand.enabled, says: (m) => `Up to +${m.demand.capPercent}%`, detail: (m) => list([...m.demand.peakDays.map((d) => d.label), m.demand.busyDay.enabled ? "nearly full days" : ""]) || "No days picked yet", flip: (m, enabled) => ({ ...m, demand: { ...m.demand, enabled } }), body: Busy },
  rounding: { title: "Round the price", icon: Square, what: "To the nearest $1 or $5", on: (m) => m.rounding.stepCents > 0, says: (m) => `To ${shortCents(m.rounding.stepCents)}`, detail: (m) => (m.rounding.mode === "up" ? "Always up" : "The nearest"), flip: (m, on) => ({ ...m, rounding: { ...m.rounding, stepCents: on ? 100 : 0 } }), body: Rounding },
};
const ORDER = Object.keys(CHANGES) as ChangeId[];
export const changesOn = (spec: Spec): ChangeId[] => ORDER.filter((id) => CHANGES[id].on(spec.modifiers));

/** 9.4 */
export function MovesBody() {
  const { spec, m, off, put } = useMods();
  const [at, setAt] = useState<ChangeId | null>(null);
  const on = changesOn(spec);
  const rest = ORDER.filter((id) => !on.includes(id));
  const flip = (id: ChangeId, next: boolean) => {
    const change = CHANGES[id].flip;
    if (change) put((x) => change(x, next));
    else if (!next && id === "minimum") put((x) => ({ ...x, minimumCents: null }));
    if (next) setAt(id);
  };
  const shown = at ? CHANGES[at] : null;
  const Body = shown?.body;
  return (
    <>
      {on.length ? (
        <Box label="On" className="grid gap-1">
          <H2>On</H2>
          <ul>
            {on.map((id) => {
              const change = CHANGES[id];
              return (
                <li key={id} className={cn("flex items-center gap-3 py-2", HAIR)}>
                  <OpenButton onClick={() => setAt(id)} className={cn("flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl py-1 text-left leading-tight", FOCUS)}>
                    <IconTile icon={change.icon} />
                    {/* What it adds sits beside its name, or under it where a phone is too narrow for both. */}
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span className="min-w-32 flex-1">
                        <span className="block font-semibold tracking-[-0.02em] text-strong">{change.title}</span>
                        <span className="block text-sm text-muted-foreground @2xl/main:truncate">{change.detail?.(m)}</span>
                      </span>
                      <span className={cn("font-semibold tracking-[-0.03em] tabular-nums", FIG)}>{change.says(m)}</span>
                    </span>
                  </OpenButton>
                  {change.flip || id === "minimum" ? <Switch checked disabled={off} onChange={() => flip(id, false)} label={change.title} /> : <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" />}
                </li>
              );
            })}
          </ul>
        </Box>
      ) : null}
      {rest.length ? (
        <section aria-label="Off" className="grid gap-2.5">
          <H2 className="px-1">{on.length ? "Off" : "Switch on what you need"}</H2>
          <ul className="grid gap-2.5 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
            {rest.map((id) => {
              const change = CHANGES[id];
              return (
                <li key={id} className={cn("flex items-center gap-2 rounded-2xl pr-4", PRESS)}>
                  <OpenButton onClick={() => setAt(id)} className={cn("flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-2xl py-3 pl-4 text-left leading-tight", FOCUS)}>
                    <IconTile icon={change.icon} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold tracking-[-0.02em] text-strong">{change.title}</span>
                      <span className="block text-sm text-muted-foreground">{change.what}</span>
                    </span>
                  </OpenButton>
                  {change.flip ? <Switch checked={false} disabled={off} onChange={() => flip(id, true)} label={change.title} /> : <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" />}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <Win
        open={shown !== null}
        onClose={() => setAt(null)}
        title={shown?.title ?? ""}
        lead={shown?.lead ?? shown?.what}
        foot={
          <Button variant="primary" size="lg" className="flex-1" onClick={() => setAt(null)}>
            Done
          </Button>
        }
      >
        {shown && at && shown.flip ? (
          <ul>
            <SwitchLine label={shown.on(m) ? "It’s on" : "It’s off"} on={shown.on(m)} disabled={off} onChange={(next) => put((x) => shown.flip!(x, next))} />
          </ul>
        ) : null}
        {Body ? <Body /> : null}
      </Win>
    </>
  );
}
