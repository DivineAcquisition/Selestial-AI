"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, messageOf } from "@/components/app/form";
import { MoneyInput } from "@/components/app/services/shared";
import { Check, ChevronDown, Minus, Plus, Trash2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SegmentedControl, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { money } from "@/lib/app/format";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { bidProblems, compareBids, computeBid, MAX_MARGIN_PERCENT, type BidInput, type BidPrice, type BidResult, type BidTask, type BidTaskFrequency } from "../../../../convex/lib/commercial/bid";
import { readScope, type ScopeRow } from "../../../../convex/lib/commercial/scope";
import { Chip, fieldClass, hoursWords, SummaryRow } from "./kit";

type Listed = FunctionReturnType<typeof api.commercialBids.list>;
type Num = number | null;
type TaskForm = { id: string; label: string; basis: BidTask["basis"]; a: Num; b: Num; frequency: BidTaskFrequency };
type Form = {
  name: string;
  rateSource: string;
  mode: "quick" | "detailed";
  people: Num;
  hours: Num;
  tasks: TaskForm[];
  setup: Num;
  travelMinutes: Num;
  rateKind: "loaded" | "wage";
  hourly: Num;
  differential: Num;
  payroll: Num;
  costs: BidInput["costs"];
  margin: Num;
  round: number;
};

const EMPTY: Form = { name: "Base bid", rateSource: "", mode: "quick", people: null, hours: null, tasks: [], setup: null, travelMinutes: null, rateKind: "loaded", hourly: null, differential: null, payroll: null, costs: { suppliesCents: null, equipmentCents: null, travelCents: null, subcontractCents: null, overheadCents: null }, margin: null, round: 500 };
const newId = () => Math.random().toString(36).slice(2, 8);
const plain = (value: number) => String(Math.round(value * 100) / 100);

/** Blank numbers go in as 0, which the calculation refuses by name; they are never priced as nothing. */
function inputOf(form: Form, visitsPerWeek: number): BidInput {
  const people = form.people ?? 0;
  const tasks = form.tasks.map((task): BidTask => {
    const base = { id: task.id, label: task.label, frequency: task.frequency };
    if (task.basis === "area") return { ...base, basis: "area", area: task.a ?? 0, areaPerPersonHour: task.b ?? 0 };
    if (task.basis === "fixture") return { ...base, basis: "fixture", quantity: task.a ?? 0, minutesEach: task.b ?? 0 };
    return { ...base, basis: "minutes", minutes: task.a ?? 0 };
  });
  return {
    labor: form.mode === "quick" ? { mode: "quick", people, hoursPerVisit: form.hours ?? 0 } : { mode: "detailed", people, tasks, ...(form.setup ? { setupMinutes: form.setup } : {}), ...(form.travelMinutes ? { travelMinutes: form.travelMinutes } : {}) },
    visitsPerWeek,
    rate: form.hourly === null ? null : form.rateKind === "loaded" ? { kind: "loaded", loadedHourlyCents: form.hourly } : { kind: "wage", hourlyCents: form.hourly, payrollPercent: form.payroll ?? 0, ...(form.differential ? { differentialCents: form.differential } : {}) },
    costs: form.costs,
    targetMarginPercent: form.margin ?? -1,
    roundToCents: form.round,
  };
}

function formOf(bid: Listed["bids"][number]): Form {
  const { input } = bid;
  const labor = input.labor;
  return {
    ...EMPTY,
    name: bid.name,
    rateSource: bid.rateSource ?? "",
    mode: labor.mode,
    people: labor.people,
    hours: labor.mode === "quick" ? labor.hoursPerVisit : null,
    tasks: labor.mode === "detailed" ? labor.tasks.map((task) => ({ id: task.id, label: task.label, basis: task.basis, frequency: task.frequency, a: task.basis === "area" ? task.area : task.basis === "fixture" ? task.quantity : task.minutes, b: task.basis === "area" ? task.areaPerPersonHour : task.basis === "fixture" ? task.minutesEach : null })) : [],
    setup: labor.mode === "detailed" ? (labor.setupMinutes ?? null) : null,
    travelMinutes: labor.mode === "detailed" ? (labor.travelMinutes ?? null) : null,
    rateKind: input.rate?.kind ?? "loaded",
    hourly: input.rate ? (input.rate.kind === "loaded" ? input.rate.loadedHourlyCents : input.rate.hourlyCents) : null,
    differential: input.rate?.kind === "wage" ? (input.rate.differentialCents ?? null) : null,
    payroll: input.rate?.kind === "wage" ? input.rate.payrollPercent : null,
    costs: input.costs,
    margin: input.targetMarginPercent,
    round: input.roundToCents,
  };
}

/** A first draft from what the walkthrough counted. Speeds are left blank: they are the estimator's to give. */
function fromWalkthrough(walkthrough: Listed["walkthrough"]): TaskForm[] {
  const count = (key: string) => (typeof walkthrough?.[key] === "number" ? (walkthrough[key] as number) : null);
  const row = (label: string, basis: TaskForm["basis"], a: Num): TaskForm[] => (a ? [{ id: newId(), label, basis, a, b: null, frequency: { per: "visit" } }] : []);
  return [...row("Clean floors", "area", count("cleanableArea")), ...row("Clean restroom fixtures", "fixture", count("fixtures")), ...row("Empty bins", "fixture", count("trash"))];
}

/** The scope's tasks that have minutes, at the frequency promised to the client. */
function fromScope(rows: ScopeRow[], visitsPerWeek: number): TaskForm[] {
  return readScope(rows).tasks.flatMap((task): TaskForm[] => {
    if (!task.minutes) return [];
    const r = task.recurrence;
    const frequency: BidTaskFrequency | null = r.kind === "every_visit" ? { per: "visit" } : r.kind === "weekdays" ? { per: "week", times: Math.min(r.days.length, visitsPerWeek) } : r.kind === "first_of_month" ? { per: "month", times: 1 } : r.kind === "first_of_quarter" ? { per: "quarter", times: 1 } : null;
    return frequency ? [{ id: task.id, label: task.task, basis: "minutes", a: task.minutes, b: null, frequency }] : [];
  });
}

function NumberField({ label, value, onChange, unit, className }: { label: string; value: Num; onChange: (value: Num) => void; unit?: string; className?: string }) {
  return (
    <label className={`grid gap-1.5 text-sm ${className ?? ""}`}>
      <span className="font-medium text-strong">{label}</span>
      <span className="flex items-center gap-2">
        <input type="number" min={0} step="any" inputMode="decimal" className={fieldClass()} value={value ?? ""} onChange={(e) => onChange(e.target.value === "" || Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber)} />
        {unit ? <span className="shrink-0 text-xs text-muted-foreground">{unit}</span> : null}
      </span>
    </label>
  );
}

const BASES = [
  { value: "area", label: "By area" },
  { value: "fixture", label: "By count" },
  { value: "minutes", label: "By time" },
];
const PER = [
  { value: "visit", label: "Every visit" },
  { value: "week", label: "Times a week" },
  { value: "month", label: "Times a month" },
  { value: "quarter", label: "Times a quarter" },
];
const UNITS: Record<TaskForm["basis"], [string, string | null]> = { area: ["Square feet", "Sq ft one person cleans in an hour"], fixture: ["How many", "Minutes for each"], minutes: ["Person-minutes", null] };

function TaskRow({ task, onChange, onRemove }: { task: TaskForm; onChange: (patch: Partial<TaskForm>) => void; onRemove: () => void }) {
  const name = task.label.trim() || "Task";
  const [first, second] = UNITS[task.basis];
  return (
    <div role="group" aria-label={name} className="grid gap-2 rounded-xl border border-border p-3">
      <div className="flex gap-2">
        <input className={fieldClass()} aria-label="Task" placeholder="Task" value={task.label} onChange={(e) => onChange({ label: e.target.value })} />
        <Button size="icon-sm" variant="ghost" className="size-10" aria-label={`Remove ${name}`} onClick={onRemove}>
          <Trash2 aria-hidden className="size-4" />
        </Button>
      </div>
      <div className="grid items-end gap-2 @sm:grid-cols-2">
        <Select aria-label={`How ${name} is worked out`} value={task.basis} options={BASES} onValueChange={(next) => next && onChange({ basis: next as TaskForm["basis"], a: null, b: null })} />
        <NumberField label={first} value={task.a} onChange={(a) => onChange({ a })} />
        {second ? <NumberField label={second} value={task.b} onChange={(b) => onChange({ b })} /> : null}
        <div className="flex gap-2">
          <Select className="flex-1" aria-label={`How often: ${name}`} value={task.frequency.per} options={PER} onValueChange={(next) => next && onChange({ frequency: next === "visit" ? { per: "visit" } : { per: next as "week", times: 1 } })} />
          {task.frequency.per !== "visit" ? <input type="number" min={1} className={fieldClass("w-16")} aria-label={`Times: ${name}`} value={task.frequency.times || ""} onChange={(e) => onChange({ frequency: { per: (task.frequency as { per: "week" }).per, times: Number(e.target.value) } })} /> : null}
        </div>
      </div>
    </div>
  );
}

const leaves = (price: BidPrice, own: boolean) => (own ? "" : `Leaves ${money(price.profitCents)} after direct costs (${price.marginPercent}%)${price.afterOverheadCents !== null ? `, ${money(price.afterOverheadCents)} after overhead (${price.afterOverheadPercent}%)` : ""}.`);

/** What is left for the company, and after what. Overhead counts once it is known. */
const keepOf = (price: BidPrice) => (price.afterOverheadCents !== null ? { cents: price.afterOverheadCents, words: "you keep" } : { cents: price.profitCents, words: "before overhead" });

/** One line of the receipt. Pressing it opens the numbers behind it, in place. */
function ReceiptLine({ label, detail, cents, open, onToggle, children }: { label: string; detail: string; cents: Num; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <div className="border-b-2 border-dashed border-border">
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-14 w-full items-center gap-3 rounded-lg py-3 text-left focus-visible:outline-2 focus-visible:outline-brand-500">
        <span className="min-w-0 flex-1">
          <span className="block text-base leading-tight font-semibold tracking-[-0.015em] text-strong">{label}</span>
          <span className="block text-sm text-muted-foreground">{detail}</span>
        </span>
        <span className={cents === null ? "text-sm font-medium text-brand-300" : "text-lg font-semibold tracking-[-0.03em] text-strong tabular-nums"}>{cents === null ? "Add" : money(cents)}</span>
        <ChevronDown aria-hidden className={`size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? <div className="grid gap-4 pb-4">{children}</div> : null}
    </div>
  );
}

/** A number to press up and down, or type. */
function Stepper({ label, value, onChange, min, max, step = 1, unit, hideLabel = false }: { label: string; value: Num; onChange: (value: Num) => void; min: number; max: number; step?: number; unit?: string; hideLabel?: boolean }) {
  const move = (by: number) => onChange(Math.round(Math.min(max, Math.max(min, (value ?? min - by) + by)) * 100) / 100);
  const press = "grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-300 hover:brightness-95 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-45";
  return (
    <div role="group" aria-label={label} className="grid gap-1.5 text-sm">
      {hideLabel ? null : <span className="font-medium text-strong">{label}</span>}
      <span className="flex items-center gap-1.5">
        <button type="button" aria-label={`Less: ${label}`} disabled={value !== null && value <= min} onClick={() => move(-step)} className={press}>
          <Minus aria-hidden className="size-4" />
        </button>
        <span className="relative min-w-0 flex-1">
          <input type="number" min={0} step="any" inputMode="decimal" aria-label={label} className={fieldClass("h-11 w-full min-w-14 px-1 text-center text-lg font-semibold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none")} value={value ?? ""} onChange={(e) => onChange(e.target.value === "" || Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber)} />
        </span>
        {unit ? <span className="text-sm font-semibold text-strong">{unit}</span> : null}
        <button type="button" aria-label={`More: ${label}`} disabled={value !== null && value >= max} onClick={() => move(step)} className={press}>
          <Plus aria-hidden className="size-4" />
        </button>
      </span>
    </div>
  );
}

const CHOSEN = "radial-gradient(70% 120% at 30% 130%, rgb(150 122 250 / .7), transparent 62%), radial-gradient(60% 130% at 104% -12%, #170a45, transparent 66%), linear-gradient(112deg, #4a1fc4, #5a2bdc 50%, #3a1596)";

/** A price to choose. The chosen one is the panel; the others wait beside it. */
function PriceCard({ name, value, checked, onChange, title, words, detail, keep }: { name: string; value: string; checked: boolean; onChange: () => void; title: string; /** What a screen reader hears for the price. */ words: string; detail: string; keep: { cents: number; words: string } | null }) {
  return (
    <label className={`relative flex min-h-22 cursor-pointer items-center gap-3 rounded-[1.5rem] px-4 py-4 @3xl:gap-4 @3xl:px-5 transition-shadow has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-500 motion-reduce:transition-none ${checked ? "text-white shadow-[0_24px_38px_-24px_rgb(58_21_150/.9)]" : "border border-border bg-card text-strong hover:border-brand-500/50"}`} style={checked ? { background: CHOSEN } : undefined}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="sr-only" aria-label={`${words}: ${detail}${keep ? `, ${money(keep.cents)} ${keep.words}` : ""}`} />
      <span className="min-w-0 flex-1">
        <span className={`block font-heading leading-none font-semibold tracking-[-0.055em] tabular-nums ${checked ? "text-[2.1rem] @3xl:text-[2.75rem]" : "text-[1.75rem] @3xl:text-[2rem]"}`}>{title}</span>
        <span className={`mt-1.5 block text-sm leading-snug ${checked ? "text-white" : "text-muted-foreground"}`}>{detail}</span>
      </span>
      {keep ? (
        <span className="text-right">
          <span className="block text-lg leading-tight font-semibold tracking-[-0.03em] tabular-nums">{money(keep.cents)}</span>
          <span className={`block text-sm ${checked ? "text-white" : "text-muted-foreground"}`}>{keep.words}</span>
        </span>
      ) : null}
      <span aria-hidden className={`grid size-8 shrink-0 place-items-center rounded-full ${checked ? "bg-white text-[#5a2bdc]" : "ring-2 ring-border ring-inset"}`}>{checked ? <Check className="size-4.5" strokeWidth={3} /> : null}</span>
    </label>
  );
}

function Working({ result }: { result: BidResult }) {
  const cents = (value: Num) => (value === null ? "Not known" : money(value));
  return (
    <dl className="grid gap-1.5">
      <SummaryRow label="Visits in an average month" value={plain(result.visitsPerMonth)} muted />
      <SummaryRow label="Person-hours a month" value={plain(result.personHoursPerMonth)} muted />
      <SummaryRow label="Ordinary shift on the clock" value={hoursWords(result.regularShiftHours * 60)} muted />
      {result.longestShiftHours - result.regularShiftHours > 0.01 ? <SummaryRow label="Longest shift, if everything falls on one day" value={hoursWords(result.longestShiftHours * 60)} muted /> : null}
      <SummaryRow label={`Labor${result.loadedHourlyCents !== null ? ` at ${money(result.loadedHourlyCents)} an hour` : ""}`} value={cents(result.laborCents)} />
      <SummaryRow label="Direct costs" value={cents(result.directCents)} strong />
      <SummaryRow label="Overhead" value={cents(result.overheadCents)} />
    </dl>
  );
}

/**
 * Prices one site from the work it takes. For Owners and Managers: it shows wages and margins, which never go to the
 * client. The numbers here come from the same calculation the server runs again before anything is saved.
 */
export function BidPanel({ draftId, siteKey, visitsPerWeek, scope, beforeApply }: { draftId: Id<"salesDrafts">; siteKey: string; visitsPerWeek: number | null; scope: ScopeRow[]; beforeApply: () => Promise<number> }) {
  const { companyId } = useCompany();
  const data = useQuery(api.commercialBids.list, { companyId, draftId, siteKey });
  if (data === undefined) return <Skeleton className="h-40 rounded-xl" />;
  if (!data.allowed)
    return (
      <div className="rounded-xl border border-border p-3 text-sm">
        <p className="font-medium text-strong">Price this site from its labor and costs</p>
        <p className="mt-1 text-xs text-muted-foreground">{data.why} Your proposal and its rate stay as they are.</p>
      </div>
    );
  if (visitsPerWeek === null) return <p className="rounded-xl border border-border p-3 text-sm text-muted-foreground">Choose how often the crew comes in Service plan to price this site from its labor and costs.</p>;
  return <Editor key={siteKey} data={data} draftId={draftId} siteKey={siteKey} visitsPerWeek={visitsPerWeek} scope={scope} beforeApply={beforeApply} />;
}

function Editor({ data, draftId, siteKey, visitsPerWeek, scope, beforeApply }: { data: Listed; draftId: Id<"salesDrafts">; siteKey: string; visitsPerWeek: number; scope: ScopeRow[]; beforeApply: () => Promise<number> }) {
  const { companyId } = useCompany();
  const save = useMutation(api.commercialBids.save);
  const apply = useMutation(api.commercialBids.apply);
  const applied = data.bids.find((bid) => bid._id === data.appliedId);
  const [form, setForm] = useState<Form>(() => (applied ?? data.bids[0] ? formOf((applied ?? data.bids[0])!) : EMPTY));
  const [basis, setBasis] = useState<"direct" | "covering_overhead" | "custom">(applied?.decision?.basis ?? "direct");
  const [custom, setCustom] = useState<Num>(applied?.decision?.basis === "custom" ? applied.decision.monthlyCents : null);
  const [reason, setReason] = useState(applied?.decision?.reason ?? "");
  const [against, setAgainst] = useState("");
  /** The receipt line that is open. Null until someone presses one, "" once they have closed it. */
  const [line, setLine] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const set = (patch: Partial<Form>) => {
    setSaid(null);
    setForm((now) => ({ ...now, ...patch }));
  };
  const input = useMemo(() => inputOf(form, visitsPerWeek), [form, visitsPerWeek]);
  const problems = useMemo(() => [...bidProblems(input).filter((words) => form.margin !== null || !/target margin/.test(words)), ...(form.margin === null ? ["Enter the margin you want to keep."] : [])], [input, form.margin]);
  const result = useMemo(() => {
    if (problems.length) return null;
    try {
      return computeBid(input);
    } catch {
      return null;
    }
  }, [input, problems]);
  const other = data.bids.find((bid) => bid._id === against);
  const cost = (key: keyof BidInput["costs"], label: string) => <MoneyInput label={label} unit="a month" cents={form.costs[key]} onCents={(cents) => set({ costs: { ...form.costs, [key]: cents } })} />;
  const suggested = [...fromWalkthrough(data.walkthrough), ...fromScope(scope, visitsPerWeek)].filter((task) => !form.tasks.some((row) => row.label === task.label));

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      setSaid(await work());
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };
  const keep = async () => save({ companyId, draftId, siteKey, name: form.name.trim() || "Bid", input, ...(form.rateSource.trim() ? { rateSource: form.rateSource.trim() } : {}) });
  const missing = result && !result.onDirect ? result.missing.filter((name) => name !== "Overhead") : [];

  // Three costs most sites don't have share a line; each is still its own number.
  const otherCosts: { id: string; label: string; detail: string; keys: { key: keyof BidInput["costs"]; label: string }[] }[] = [
    { id: "supplies", label: "Supplies", detail: "Liners, soap, paper", keys: [{ key: "suppliesCents", label: "Supplies" }] },
    { id: "other", label: "Other costs", detail: "Equipment, travel, subcontractors", keys: [{ key: "equipmentCents", label: "Equipment" }, { key: "travelCents", label: "Travel" }, { key: "subcontractCents", label: "Subcontracted work" }] },
    { id: "overhead", label: "Overhead", detail: "This site’s share", keys: [{ key: "overheadCents", label: "Share of overhead" }] },
  ];
  const laborCents = result?.laborCents ?? null;
  const known = [laborCents, ...Object.values(form.costs)];
  const total = known.some((cents) => cents !== null) ? known.reduce<number>((sum, cents) => sum + (cents ?? 0), 0) : null;
  const laborWords = [form.people ? `${plain(form.people)} ${form.people === 1 ? "person" : "people"}` : null, form.mode === "quick" ? (form.hours ? `${plain(form.hours)} ${form.hours === 1 ? "hour" : "hours"}` : null) : `${form.tasks.length} ${form.tasks.length === 1 ? "task" : "tasks"}`, result ? `${plain(result.visitsPerMonth)} visits` : `${plain(visitsPerWeek)} a week`].filter(Boolean).join(", ");
  // Nothing to price yet: the first line of the receipt opens itself, so there is one obvious place to start.
  const opened = line ?? (form.hourly === null && data.bids.length === 0 ? "labor" : null);
  const toggle = (key: string) => setLine(opened === key ? "" : key);
  const canUse = !busy && Boolean(result?.onDirect) && !(basis === "covering_overhead" && !result?.coveringOverhead) && !(basis === "custom" && (!custom || !reason.trim()));

  return (
    <section aria-label="Bid" className="@container grid min-w-0 gap-5 rounded-[1.75rem] bg-muted/40 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="font-heading text-[1.9rem] leading-none font-semibold tracking-[-0.045em] text-strong">{result?.onDirect ? "Pick your price." : "What does it cost you?"}</h3>
          <p className="mt-1.5 text-sm text-muted-foreground">For your office only. The client sees the price, never these numbers.</p>
        </div>
        {applied?.decision ? <Chip tone="success">{money(applied.decision.monthlyCents)} a month on the proposal</Chip> : null}
      </div>

      <div className="grid items-start gap-5 @xl:grid-cols-2 @3xl:gap-7">
        <div className="min-w-0 drop-shadow-[0_22px_24px_rgb(43_24_102/.14)] dark:drop-shadow-none">
          <div className="rounded-t-[1.5rem] bg-card px-5 pt-5 pb-4 sm:px-6">
            <h4 className="text-lg font-semibold tracking-[-0.025em] text-strong">What it costs you</h4>
            <p className="text-sm text-muted-foreground">A month. Press a line to change it.</p>
            <ReceiptLine label="Labor" detail={laborWords} cents={laborCents} open={opened === "labor"} onToggle={() => toggle("labor")}>
              <SegmentedControl label="How to estimate" hideLabel value={form.mode} onChange={(mode) => set({ mode })} options={[{ id: "quick", label: "Quick" }, { id: "detailed", label: "Task by task" }]} />
              <div className="grid gap-3 @5xl:grid-cols-2">
                <Stepper label="People" value={form.people} min={1} max={60} onChange={(people) => set({ people })} />
                {form.mode === "quick" ? <Stepper label="Hours each visit" value={form.hours} min={0.5} max={24} step={0.5} onChange={(hours) => set({ hours })} /> : null}
              </div>
              {form.mode === "detailed" ? (
                <div className="grid gap-2">
                  {form.tasks.map((task) => (
                    <TaskRow key={task.id} task={task} onChange={(patch) => set({ tasks: form.tasks.map((row) => (row.id === task.id ? { ...row, ...patch } : row)) })} onRemove={() => set({ tasks: form.tasks.filter((row) => row.id !== task.id) })} />
                  ))}
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => set({ tasks: [...form.tasks, { id: newId(), label: "", basis: "area", a: null, b: null, frequency: { per: "visit" } }] })}>
                      <Plus aria-hidden className="size-4" /> Add a task
                    </Button>
                    {suggested.length ? (
                      <Button size="sm" variant="ghost" onClick={() => set({ tasks: [...form.tasks, ...suggested] })}>
                        Add {suggested.length} from the walkthrough and scope
                      </Button>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <NumberField label="Setup each visit" unit="person-min" value={form.setup} onChange={(setup) => set({ setup })} />
                    <NumberField label="Travel each visit" unit="person-min" value={form.travelMinutes} onChange={(travelMinutes) => set({ travelMinutes })} />
                  </div>
                </div>
              ) : null}
              <fieldset className="grid gap-3">
                <legend className="mb-2 text-sm font-medium text-strong">What an hour costs you</legend>
                <SegmentedControl label="Hourly cost" hideLabel value={form.rateKind} onChange={(rateKind) => set({ rateKind })} options={[{ id: "loaded", label: "Total cost" }, { id: "wage", label: "Pay plus payroll" }]} />
                <div className="grid gap-3 @5xl:grid-cols-2">
                  <MoneyInput label={form.rateKind === "loaded" ? "With payroll costs" : "Hourly pay"} unit="an hour" cents={form.hourly} onCents={(hourly) => set({ hourly })} />
                  {form.rateKind === "wage" ? <MoneyInput label="Night or weekend extra" unit="an hour" cents={form.differential} onCents={(differential) => set({ differential })} /> : null}
                  {form.rateKind === "wage" ? <NumberField label="Payroll costs" unit="% of pay" value={form.payroll} onChange={(payroll) => set({ payroll })} /> : null}
                </div>
              </fieldset>
              {result ? <Working result={result} /> : null}
            </ReceiptLine>
            {otherCosts.map(({ id, label, detail, keys }) => (
              <ReceiptLine key={id} label={label} detail={detail} cents={keys.some(({ key }) => form.costs[key] === null) ? null : keys.reduce((sum, { key }) => sum + (form.costs[key] ?? 0), 0)} open={opened === id} onToggle={() => toggle(id)}>
                {keys.map(({ key, label }) => (
                  <div key={key}>{cost(key, label)}</div>
                ))}
                <p className="text-xs text-muted-foreground">Enter 0 if there is none. Blank means not known yet.</p>
              </ReceiptLine>
            ))}
            <div className="flex items-baseline justify-between gap-3 pt-5">
              <span className="text-lg font-semibold text-strong">{missing.length || problems.length ? "So far" : "Total"}</span>
              <span className="font-heading text-[2.6rem] leading-none font-semibold tracking-[-0.055em] text-strong tabular-nums">{total === null ? "—" : money(total)}</span>
            </div>
          </div>
          <svg aria-hidden className="-mt-px block h-3.5 w-full text-card">
            <defs>
              <pattern id={`torn-${siteKey}`} width="22" height="14" patternUnits="userSpaceOnUse">
                <path d="M0 0H22L11 13Z" fill="currentColor" />
              </pattern>
            </defs>
            <rect width="100%" height="14" fill={`url(#torn-${siteKey})`} />
          </svg>
        </div>

        <div className="grid min-w-0 content-start gap-3" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[1.35rem] bg-card px-4 py-3">
            <span className="text-sm font-semibold whitespace-nowrap text-strong">Margin to keep</span>
            <Stepper label="Margin to keep, percent" hideLabel value={form.margin} min={0} max={MAX_MARGIN_PERCENT} unit="%" onChange={(margin) => set({ margin })} />
          </div>
          {problems.length ? (
            <ul className="grid gap-1 rounded-[1.35rem] bg-card px-4 py-3 text-sm text-muted-foreground" aria-label="Still to enter">
              {problems.slice(0, 5).map((words) => (
                <li key={words}>{words}</li>
              ))}
            </ul>
          ) : missing.length ? (
            <p className="rounded-[1.35rem] bg-card px-4 py-3 text-sm text-warning-foreground">No price yet. Still to enter: {missing.join(", ")}.</p>
          ) : null}
          {result?.onDirect ? (
            <div role="radiogroup" aria-label="Price to use" className="grid gap-3">
              <PriceCard name={`price-${siteKey}`} value="direct" checked={basis === "direct"} onChange={() => setBasis("direct")} title={money(result.onDirect.priceCents)} words={`${money(result.onDirect.priceCents)} a month`} detail={`${form.margin}% margin on direct costs`} keep={keepOf(result.onDirect)} />
              {result.coveringOverhead ? <PriceCard name={`price-${siteKey}`} value="covering_overhead" checked={basis === "covering_overhead"} onChange={() => setBasis("covering_overhead")} title={money(result.coveringOverhead.priceCents)} words={`${money(result.coveringOverhead.priceCents)} a month`} detail={`${form.margin}% margin after overhead too`} keep={keepOf(result.coveringOverhead)} /> : <p className="px-1 text-sm text-muted-foreground">Enter this site&apos;s share of overhead to see the price that covers it.</p>}
              <PriceCard name={`price-${siteKey}`} value="custom" checked={basis === "custom"} onChange={() => setBasis("custom")} title={basis === "custom" && custom ? money(custom) : "Your own"} words="Another price" detail={basis === "custom" && custom && total !== null ? "Your own price" : "Type any price"} keep={basis === "custom" && custom && total !== null ? { cents: Math.abs(custom - total), words: custom < total ? "you lose" : form.costs.overheadCents === null ? "before overhead" : "you keep" } : null} />
              {basis === "custom" ? (
                <div className="grid gap-3 rounded-[1.35rem] bg-card p-4">
                  <MoneyInput label="Monthly price" unit="a month" cents={custom} onCents={setCustom} />
                  <label className="grid gap-1.5 text-sm">
                    <span className="font-medium text-strong">Why it&apos;s different</span>
                    <input className={fieldClass()} value={reason} onChange={(e) => setReason(e.target.value)} />
                  </label>
                </div>
              ) : null}
            </div>
          ) : null}
          <FormError message={error} />
          <Button
            variant="primary"
            className="h-13 text-base"
            loading={busy}
            disabled={!canUse}
            onClick={() =>
              void run(async () => {
                const { bidId } = await keep();
                const done = await apply({ companyId, bidId, revision: await beforeApply(), basis, ...(basis === "custom" ? { customCents: custom!, reason: reason.trim() } : {}) });
                return `${money(done.monthlyCents)} a month is on the proposal, ${money(done.perVisitCents)} a visit.`;
              })
            }
          >
            Put it on the proposal
          </Button>
          {said ? <p role="status" className="text-sm text-success-foreground">{said}</p> : null}
          {result?.onDirect ? <p className="px-1 text-sm text-muted-foreground">{leaves(basis === "covering_overhead" && result.coveringOverhead ? result.coveringOverhead : result.onDirect, basis === "custom")}</p> : null}
        </div>
      </div>

      <div className="border-t border-border pt-2">
        <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg text-left text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          <span>
            Save, name and compare
            <span className="font-normal text-muted-foreground">{data.bids.length ? ` · ${data.bids.length} saved` : ""}</span>
          </span>
          <ChevronDown aria-hidden className={`size-4 text-muted-foreground transition-transform motion-reduce:transition-none ${more ? "rotate-180" : ""}`} />
        </button>
        {more ? (
          <div className="grid gap-4 pt-2">
            <div className="grid gap-3 @xl:grid-cols-2">
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-strong">Name this bid</span>
                <input className={fieldClass()} maxLength={80} value={form.name} onChange={(e) => set({ name: e.target.value })} />
              </label>
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-strong">Where the rates come from (optional)</span>
                <input className={fieldClass()} maxLength={300} placeholder="Payroll report, March" value={form.rateSource} onChange={(e) => set({ rateSource: e.target.value })} />
              </label>
              {data.bids.length ? (
                <label className="grid gap-1.5 text-sm">
                  <span className="font-medium text-strong">Saved bids</span>
                  <Select value="" placeholder="Open a saved bid" options={data.bids.map((bid) => ({ value: bid._id, label: `${bid.name}, revision ${bid.revision}${bid.result.onDirect ? `: ${money(bid.decision?.monthlyCents ?? bid.result.onDirect.priceCents)}` : ""}` }))} onValueChange={(next) => { const bid = data.bids.find((row) => row._id === next); if (bid) { setSaid(null); setForm(formOf(bid)); } }} />
                </label>
              ) : null}
              {data.bids.length ? (
                <label className="grid gap-1.5 text-sm">
                  <span className="font-medium text-strong">Compare with</span>
                  <Select aria-label="Compare with" value={against} emptyLabel="Don't compare" placeholder="Compare with" options={data.bids.map((bid) => ({ value: bid._id, label: `${bid.name}, revision ${bid.revision}` }))} onValueChange={(next) => setAgainst(next ?? "")} />
                </label>
              ) : null}
            </div>
            {other && result ? (
              <dl className="grid max-w-xl gap-1.5 rounded-xl bg-card p-4">
                <p className="text-sm font-medium text-strong">Compared with {other.name}, revision {other.revision}</p>
                {compareBids(other.result, result).map((line) => {
                  const show = (value: Num) => (value === null ? "Not known" : line.unit === "cents" ? money(value) : plain(value));
                  return <SummaryRow key={line.key} label={line.label} value={`${show(line.from)} → ${show(line.to)}`} muted />;
                })}
              </dl>
            ) : null}
            <Button size="sm" variant="outline" className="justify-self-start max-sm:h-11" disabled={busy || problems.length > 0} onClick={() => void run(async () => `Saved as revision ${(await keep()).revision}.`)}>
              Save bid
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
