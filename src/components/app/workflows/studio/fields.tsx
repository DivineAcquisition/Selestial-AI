"use client";

/** The fields a step's settings are made of: a wait, a set of conditions, and a time of day. Every choice comes from the catalog. */
import { useId } from "react";

import { Plus, X } from "@/components/icons";
import { Field, TextInput } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { CentsField, StoredNumberField } from "@/components/ui/fields";
import { MultiSelect, SegmentedControl, Select } from "@/components/ui/selection";

import { factOf, RECORD_TYPES, type Fact, type RecordKind } from "../../../../../convex/lib/workflows/custom/catalog";
import { conditionProblem, OPS_FOR, waitProblem } from "../../../../../convex/lib/workflows/custom/check";
import { LIMITS, type Condition, type Group, type Op, type Wait } from "../../../../../convex/lib/workflows/custom/types";

const UNITS: { value: Wait["unit"]; label: string }[] = [
  { value: "minutes", label: "minutes" },
  { value: "hours", label: "hours" },
  { value: "days", label: "days" },
  { value: "business_days", label: "business days" },
];

export function WaitField({ label, hint, wait, onChange, disabled }: { label: string; hint?: string; wait: Wait; onChange: (next: Wait) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <fieldset className="grid gap-1.5" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium text-strong">{label}</legend>
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2">
        <StoredNumberField id={id} aria-label={`${label}: how many`} number={wait.amount} min={1} max={LIMITS.waitDays * 24 * 60} disabled={disabled} onNumber={(amount) => amount !== null && onChange({ ...wait, amount })} />
        <Select aria-label={`${label}: unit`} value={wait.unit} options={UNITS} disabled={disabled} onValueChange={(unit) => unit && onChange({ ...wait, unit })} />
      </div>
      {waitProblem(wait) ? <p className="text-xs text-destructive-foreground">{waitProblem(wait)}</p> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </fieldset>
  );
}

const OP_LABELS: Record<Op, string> = { is: "is", is_not: "is not", more_than: "more than", at_least: "at least", less_than: "less than", at_most: "at most", one_of: "is one of" };

/** What a condition starts as when its fact is picked: the usual comparison, and no made-up value where one has to be chosen. */
function starting(fact: Fact): Condition {
  if (fact.type === "yes_no") return { fact: fact.key, op: "is", value: true };
  if (fact.type === "choice") return { fact: fact.key, op: "is", value: fact.choices?.[0]?.value ?? "" };
  if (fact.type === "text") return { fact: fact.key, op: "is", value: "" };
  return { fact: fact.key, op: fact.type === "money" ? "more_than" : "at_least", value: 0 };
}

function ConditionRow({ condition, record, onChange, onRemove, disabled, place }: { condition: Condition; record: RecordKind; onChange: (next: Condition) => void; onRemove: () => void; disabled?: boolean; place: number }) {
  const fact = factOf(record, condition.fact);
  const facts = RECORD_TYPES[record].facts.map((row) => ({ value: row.key, label: row.label, ...(row.stop === "always" ? { description: "Already ends the workflow by itself" } : {}) }));
  const problem = conditionProblem(condition, record);
  const name = `Condition ${place}`;
  return (
    <li className="grid gap-2 rounded-lg border border-border bg-muted/40 p-2.5">
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1">
          <Select aria-label={`${name}: what to check`} density="compact" searchable="auto" value={condition.fact} options={facts} disabled={disabled} onValueChange={(key) => { const next = key ? factOf(record, key) : undefined; if (next) onChange(starting(next)); }} />
        </div>
        <Button size="icon-sm" variant="ghost" aria-label={`Remove ${name.toLowerCase()}`} disabled={disabled} onClick={onRemove}>
          <X aria-hidden />
        </Button>
      </div>
      {fact?.type === "yes_no" ? (
        <SegmentedControl label={`${name}: yes or no`} hideLabel density="compact" value={condition.value === false ? "no" : "yes"} options={[{ id: "yes", label: "Yes" }, { id: "no", label: "No" }]} disabled={disabled} onChange={(value) => onChange({ ...condition, op: "is", value: value === "yes" })} />
      ) : fact ? (
        <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-2">
          <Select
            aria-label={`${name}: how it is compared`}
            density="compact"
            value={condition.op}
            options={OPS_FOR[fact.type].map((op) => ({ value: op, label: OP_LABELS[op] }))}
            disabled={disabled}
            onValueChange={(op) => op && onChange({ ...condition, op, value: op === "one_of" ? (Array.isArray(condition.value) ? condition.value : [String(condition.value)].filter(Boolean)) : Array.isArray(condition.value) ? (condition.value[0] ?? "") : condition.value })}
          />
          {fact.type === "money" ? (
            <CentsField aria-label={`${name}: amount`} density="compact" cents={typeof condition.value === "number" ? condition.value : null} min={0} disabled={disabled} onCents={(value) => value !== null && onChange({ ...condition, value })} />
          ) : fact.type === "number" ? (
            <StoredNumberField aria-label={`${name}: number`} density="compact" number={typeof condition.value === "number" ? condition.value : null} min={0} disabled={disabled} suffix={fact.unit} onNumber={(value) => value !== null && onChange({ ...condition, value })} />
          ) : fact.type === "choice" && condition.op === "one_of" ? (
            <MultiSelect aria-label={`${name}: choices`} density="compact" value={Array.isArray(condition.value) ? condition.value : []} options={(fact.choices ?? []).map((one) => ({ value: one.value, label: one.label }))} disabled={disabled} onValueChange={(value) => onChange({ ...condition, value: [...value] })} />
          ) : fact.type === "choice" ? (
            <Select aria-label={`${name}: choice`} density="compact" value={String(condition.value)} options={(fact.choices ?? []).map((one) => ({ value: one.value, label: one.label }))} disabled={disabled} onValueChange={(value) => value && onChange({ ...condition, value })} />
          ) : (
            <TextInput aria-label={`${name}: words`} value={String(condition.value)} maxLength={120} disabled={disabled} onChange={(event) => onChange({ ...condition, value: event.target.value })} />
          )}
        </div>
      ) : null}
      {problem ? <p className="text-xs text-destructive-foreground">{problem}</p> : null}
    </li>
  );
}

/** Conditions, joined by all or any. */
export function GroupField({ label, hint, group, record, onChange, disabled, optional }: { label: string; hint?: string; group: Group; record: RecordKind; onChange: (next: Group) => void; disabled?: boolean; /** With no conditions it applies to every record, rather than being unfinished. */ optional?: string }) {
  const first = RECORD_TYPES[record].facts.find((fact) => fact.stop !== "always") ?? RECORD_TYPES[record].facts[0];
  const put = (conditions: Condition[]) => onChange({ ...group, conditions });
  return (
    <fieldset className="grid gap-2" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium text-strong">{label}</legend>
      {hint ? <p className="-mt-1.5 text-xs text-muted-foreground">{hint}</p> : null}
      {group.conditions.length > 1 ? (
        <SegmentedControl label="How the conditions join" hideLabel density="compact" value={group.match} options={[{ id: "all", label: "All are true" }, { id: "any", label: "Any is true" }]} disabled={disabled} onChange={(match) => onChange({ ...group, match })} />
      ) : null}
      {group.conditions.length ? (
        <ul className="grid gap-2">
          {group.conditions.map((condition, index) => (
            <ConditionRow key={index} place={index + 1} condition={condition} record={record} disabled={disabled} onChange={(next) => put(group.conditions.map((one, at) => (at === index ? next : one)))} onRemove={() => put(group.conditions.filter((_, at) => at !== index))} />
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">{optional ?? "Nothing to check yet. Add a condition."}</p>
      )}
      {group.conditions.length < LIMITS.conditions && !disabled ? (
        <div>
          <Button size="xs" variant="outline" onClick={() => put([...group.conditions, starting(first)])}>
            <Plus aria-hidden /> Add a condition
          </Button>
        </div>
      ) : null}
    </fieldset>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
const toClock = (minute: number) => (minute >= 1440 ? "23:59" : `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`);
export function TimeField({ label, minute, onChange, disabled }: { label: string; minute: number; onChange: (minute: number) => void; disabled?: boolean }) {
  return (
    <Field label={label}>
      <TextInput
        type="time"
        value={toClock(minute)}
        disabled={disabled}
        onChange={(event) => {
          const [hours, minutes] = event.target.value.split(":").map(Number);
          if (Number.isInteger(hours) && Number.isInteger(minutes)) onChange(event.target.value === "23:59" ? 1440 : hours * 60 + minutes);
        }}
      />
    </Field>
  );
}
