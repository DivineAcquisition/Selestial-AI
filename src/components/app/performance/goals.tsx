"use client";

/**
 * The owner's goals. There is no default and no industry benchmark: a goal exists only when the owner sets one.
 * Changing a goal starts a new version from the day chosen, so an earlier period is still judged against the goal
 * that applied to it. A tile states a goal only where it can be compared fairly: a money goal against a period of
 * the same length, a share against any period.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/selection";

import { api } from "../../../../convex/_generated/api";
import { DEFINITION_BY_ID } from "../../../../convex/lib/metrics/contract";
import type { Preset } from "../../../../convex/lib/metrics/periods";
import type { MetricResult } from "../../../../convex/lib/metrics/result";
import { GOAL_PERIODS } from "../../../../convex/lib/metrics/schema";
import type { TileGoal } from "./tiles";
import { usd } from "./format";
import type { GoalsData } from "./types";

type Goal = NonNullable<GoalsData["goals"][number]["current"]>;
type GoalPeriod = (typeof GOAL_PERIODS)[number];
const PERIOD_WORDS: Record<GoalPeriod, string> = { week: "a week", month: "a month", quarter: "a quarter" };
const PRESET_PERIOD: Partial<Record<Preset, GoalPeriod>> = { wtd: "week", last_7: "week", mtd: "month", previous_month: "month", last_30: "month", qtd: "quarter", last_90: "quarter" };
const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 1)}%`;

export function goalWords(metric: string, goal: Goal): string {
  const money = metric === "completed_revenue";
  const f = (n: number) => (money ? usd(n) : pct(n));
  if (goal.direction === "band") return `${f(goal.target)} to ${f(goal.targetHigh ?? goal.target)}`;
  return `${goal.direction === "at_least" ? "At least" : "At most"} ${f(goal.target)}${money ? ` ${PERIOD_WORDS[goal.period]}` : ""}`;
}

/** The line a tile shows for its goal, and whether the figure meets it. Neutral when it can't be compared fairly. */
export function tileGoal(metricId: string, goal: Goal | null | undefined, metric: MetricResult | undefined, preset: Preset): TileGoal {
  if (!goal || !metric || metric.state !== "measured") return null;
  const words = goalWords(metricId, goal);
  let value: number | null = null;
  if (metric.unit === "rate") value = metric.denominator ? Math.round((metric.numerator! / metric.denominator) * 10_000) : null;
  else value = metric.value;
  if (value === null) return { words: `Goal: ${words}`, status: "neutral" };
  if (metricId === "completed_revenue" && PRESET_PERIOD[preset] !== goal.period) return { words: `Goal: ${words} · not compared with this period's length`, status: "neutral" };
  if (metric.soFar || preset === "mtd" || preset === "wtd" || preset === "qtd") {
    if (metricId === "completed_revenue") return { words: `Goal: ${words} · ${usd(value)} so far`, status: "neutral" };
  }
  const on = goal.direction === "at_least" ? value >= goal.target : goal.direction === "at_most" ? value <= goal.target : value >= goal.target && value <= (goal.targetHigh ?? goal.target);
  return { words: `Goal: ${words} · ${on ? "met" : "not met"}`, status: on ? "on" : "off" };
}

export function GoalsDialog({ open, onClose, goals, today }: { open: boolean; onClose: () => void; goals: GoalsData | undefined; today: string }) {
  return (
    <Modal open={open} onClose={onClose} title="Goals" description="Set only the goals you want. Nothing is filled in for you, and a change applies from the day you choose.">
      {goals ? (
        <div className="grid gap-4">
          {goals.goals.map((row) => (
            <GoalRow key={row.metric} metric={row.metric} current={row.current} versions={row.versions} today={today} canEdit={goals.canEdit} />
          ))}
          <div className="flex justify-end">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <p data-loading className="type-support text-muted-foreground">Loading goals…</p>
      )}
    </Modal>
  );
}

function GoalRow({ metric, current, versions, today, canEdit }: { metric: GoalsData["goals"][number]["metric"]; current: Goal | null; versions: number; today: string; canEdit: boolean }) {
  const { companyId } = useCompany();
  const set = useMutation(api.performance.setGoal);
  const remove = useMutation(api.performance.removeGoal);
  const { busy, error, run } = useRun();
  const money = metric === "completed_revenue";
  const capacity = metric === "capacity_committed";
  const [editing, setEditing] = useState(false);
  const [period, setPeriod] = useState<GoalPeriod>(current?.period ?? "month");
  const [direction, setDirection] = useState<"at_least" | "at_most" | "band">(current?.direction ?? (capacity ? "band" : "at_least"));
  // Cents and basis points are both hundredths: $1,234.50 is 123450, 35.5% is 3550.
  const toInput = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n / 100));
  const [target, setTarget] = useState(toInput(current?.target));
  const [high, setHigh] = useState(toInput(current?.targetHigh));
  const [from, setFrom] = useState(today);
  const parse = (text: string) => {
    const n = Number(text.replace(/[$,%\s]/g, ""));
    return Number.isFinite(n) && text.trim() !== "" ? Math.round(n * 100) : null;
  };
  const label = DEFINITION_BY_ID[metric]?.label ?? metric;
  return (
    <section className="rounded-xl border border-line p-3" aria-label={label}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="type-ui font-semibold text-strong">{label}</h3>
          <p className="type-meta text-muted-foreground">
            {current ? `${goalWords(metric, current)} · from ${current.effectiveFrom} · version ${current.version}` : versions ? "No goal in force. Earlier versions are kept." : "No goal set."}
          </p>
        </div>
        {canEdit && !editing ? (
          <div className="flex gap-1">
            {current ? (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(() => remove({ companyId, metric }))}>
                Remove
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              {current ? "Change" : "Set goal"}
            </Button>
          </div>
        ) : null}
      </div>
      {editing ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {money ? (
            <Field label="Period">
              <Select<GoalPeriod> value={period} onValueChange={(v) => v && setPeriod(v)} options={GOAL_PERIODS.map((p) => ({ value: p, label: p[0]!.toUpperCase() + p.slice(1) }))} />
            </Field>
          ) : null}
          <Field label="Kind">
            <Select<"at_least" | "at_most" | "band">
              value={direction}
              onValueChange={(v) => v && setDirection(v)}
              options={[
                { value: "at_least", label: "At least" },
                { value: "at_most", label: "At most" },
                ...(capacity ? [{ value: "band" as const, label: "Between" }] : []),
              ]}
            />
          </Field>
          <Field label={money ? "Amount (USD)" : direction === "band" ? "Lowest share (%)" : "Share (%)"}>
            <Input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
          </Field>
          {direction === "band" ? (
            <Field label="Highest share (%)">
              <Input inputMode="decimal" value={high} onChange={(e) => setHigh(e.target.value)} />
            </Field>
          ) : null}
          <Field label="Applies from">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <div className="sm:col-span-2">
            <FormError message={error} />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={busy || parse(target) === null}
              onClick={() =>
                void run(async () => {
                  const t = parse(target)!;
                  const h = direction === "band" ? parse(high) : null;
                  await set({ companyId, metric, period: money ? period : "month", direction, target: t, ...(h !== null ? { targetHigh: h } : {}), effectiveFrom: from });
                  setEditing(false);
                })
              }
            >
              Save goal
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
