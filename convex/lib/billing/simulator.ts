/**
 * A reproducible monthly workload simulator for the proposed plans (docs/billing/07-plan-simulation.md).
 * Pure: it reads the editable assumptions (lib/billing/simulatorAssumptions.ts), the in-force rate card and
 * the registry's model rates, and calls nothing. Its answers are estimates under stated assumptions.
 *
 * Unknown stays unknown: a task whose provider cost has no rate and no explicit assumption makes the month's
 * cost "incomplete", and the report lists it, instead of counting it as zero.
 */
import { tierModel } from "../ai/routing";
import { estimateMicros } from "../ai/registry";
import { RULES_V1 } from "../partners/rules";
import { PROPOSED_PLANS, type ProposedPlanId } from "./proposedPlans";
import { rateCard, TASKS, type RateCard, type Task } from "./rateCards";
import { DELIVERY, EARLIER_TOTALS, HYPOTHETICAL_RATES, NORMAL_VOLUMES, OVERHEAD, SCENARIOS, TARGET_MARGIN, TASK_COSTS, type CallShape } from "./simulatorAssumptions";

/** The card the simulation prices with: the newest approved production card. */
export const SIMULATION_CARD = "2026-12k";

export type Route = "legacy" | "routed";

export type TaskLine = {
  task: Task;
  units: number;
  rate: number | null;
  rateBasis: "approved" | "hypothetical" | "none";
  credits: number;
  /** Provider cost in dollars for all units: model calls, escalations, retries, failed attempts and paid tools. Null when unknown. */
  providerUsd: number | null;
  escalationUsd: number;
  retryAndFailureUsd: number;
  externalUsd: number | null;
  externalBasis: "verified" | "assumed" | null;
};

export type PlanMonth = {
  plan: ProposedPlanId;
  scenario: string;
  route: Route;
  lines: TaskLine[];
  credits: { total: number; approved: number; hypothetical: number; allowance: number; remaining: number; fits: boolean };
  cost: { providerUsd: number; complete: boolean; unknownTasks: Task[]; escalationUsd: number; retryAndFailureUsd: number; externalUsd: number; assumedExternalUsd: number };
};

const callUsd = (shape: CallShape): number => {
  const entry = tierModel(shape.tier);
  const cached = Math.round(shape.inputTokens * (shape.cacheShare ?? 0));
  const micros = estimateMicros(entry, { inputTokens: shape.inputTokens - cached, outputTokens: shape.outputTokens, cacheReadTokens: cached });
  return micros === null ? NaN : micros / 1e6;
};
const sum = (calls: readonly CallShape[]) => calls.reduce((total, call) => total + callUsd(call), 0);

/** One unit's provider cost on a route, split into its parts. Null when a model rate is unknown. */
export function unitCost(task: Task, route: Route): { model: number; escalation: number; overhead: number; external: number | null; externalBasis: "verified" | "assumed" | null } | null {
  const assumption = TASK_COSTS[task];
  if (!assumption) return null;
  const routed = route === "routed" ? assumption.routed : undefined;
  const first = routed ? routed.first : (assumption.legacy ?? []);
  const model = sum(first);
  const escalation = routed?.escalation ? sum(routed.escalation.calls) * routed.escalation.share : 0;
  if (!Number.isFinite(model) || !Number.isFinite(escalation)) return null;
  // A retry costs about the first call's input again; a failed unit costs its first pass and is not charged.
  const firstInput = first.length ? callUsd({ ...first[0], outputTokens: 0 }) : 0;
  const overhead = OVERHEAD.retryShare * firstInput + OVERHEAD.failedShare * model;
  const external = assumption.external ? assumption.external.usd : 0;
  return { model, escalation, overhead, external, externalBasis: assumption.external?.basis ?? null };
}

export function volumesFor(plan: ProposedPlanId, scenario: string): Partial<Record<Task, number>> {
  const base = NORMAL_VOLUMES[plan];
  const multipliers = SCENARIOS.find((row) => row.id === scenario)?.multipliers ?? {};
  const out: Partial<Record<Task, number>> = {};
  for (const task of Object.keys(base) as Task[]) out[task] = Math.round((base[task] ?? 0) * (multipliers[task] ?? multipliers["*"] ?? 1));
  return out;
}

export function simulate(plan: ProposedPlanId, scenario: string, route: Route, card: RateCard = rateCard(SIMULATION_CARD)!): PlanMonth {
  const volumes = volumesFor(plan, scenario);
  const lines: TaskLine[] = [];
  for (const task of Object.keys(volumes) as Task[]) {
    const units = volumes[task] ?? 0;
    const approved = card.rates[task];
    const hypothetical = HYPOTHETICAL_RATES[task] ?? null;
    const rate = approved ?? hypothetical;
    const cost = unitCost(task, route);
    lines.push({
      task,
      units,
      rate,
      rateBasis: approved !== null ? "approved" : hypothetical !== null ? "hypothetical" : "none",
      credits: (rate ?? 0) * units,
      providerUsd: cost && cost.external !== null ? units * (cost.model + cost.escalation + cost.overhead + cost.external) : null,
      escalationUsd: cost ? units * cost.escalation : 0,
      retryAndFailureUsd: cost ? units * cost.overhead : 0,
      externalUsd: cost?.external === null ? null : cost ? units * cost.external : 0,
      externalBasis: cost?.externalBasis ?? null,
    });
  }
  const allowance = PROPOSED_PLANS.find((row) => row.id === plan)!.monthlyCredits;
  const total = lines.reduce((acc, line) => acc + line.credits, 0);
  const approvedCredits = lines.filter((line) => line.rateBasis === "approved").reduce((acc, line) => acc + line.credits, 0);
  const unknownTasks = lines.filter((line) => line.providerUsd === null).map((line) => line.task);
  return {
    plan,
    scenario,
    route,
    lines,
    credits: { total, approved: approvedCredits, hypothetical: total - approvedCredits, allowance, remaining: allowance - total, fits: total <= allowance },
    cost: {
      providerUsd: lines.reduce((acc, line) => acc + (line.providerUsd ?? 0), 0),
      complete: unknownTasks.length === 0,
      unknownTasks,
      escalationUsd: lines.reduce((acc, line) => acc + line.escalationUsd, 0),
      retryAndFailureUsd: lines.reduce((acc, line) => acc + line.retryAndFailureUsd, 0),
      externalUsd: lines.reduce((acc, line) => acc + (line.externalUsd ?? 0), 0),
      assumedExternalUsd: lines.filter((line) => line.externalBasis === "assumed").reduce((acc, line) => acc + (line.externalUsd ?? 0), 0),
    },
  };
}

export type Economics = {
  priceUsd: number;
  providerUsd: number;
  deliveryUsd: number;
  grossMarginUsd: number;
  grossMargin: number;
  /** During the months a referral earns commission; shown separately from gross margin. */
  referralUsd: number;
  contributionAfterReferral: number;
  /** What the provider bill would have to fall to for the target margin at this price. */
  providerUsdForTarget: number;
  /** The price the target margin needs at this provider bill. */
  priceForTarget: number;
};

/** Gross margin on a month at a price, using the stated delivery assumptions. */
export function economics(month: PlanMonth, priceUsd: number): Economics {
  const deliveryUsd = priceUsd * DELIVERY.paymentPercent.value + DELIVERY.paymentFixedUsd.value + DELIVERY.platformUsd.value;
  const gross = priceUsd - month.cost.providerUsd - deliveryUsd;
  const referralUsd = (priceUsd * RULES_V1.rateBps) / 10_000;
  const fixedDelivery = DELIVERY.paymentFixedUsd.value + DELIVERY.platformUsd.value;
  return {
    priceUsd,
    providerUsd: month.cost.providerUsd,
    deliveryUsd,
    grossMarginUsd: gross,
    grossMargin: gross / priceUsd,
    referralUsd,
    contributionAfterReferral: (gross - referralUsd) / priceUsd,
    providerUsdForTarget: Math.max(0, priceUsd * (1 - TARGET_MARGIN) - deliveryUsd),
    priceForTarget: (month.cost.providerUsd + fixedDelivery) / (1 - TARGET_MARGIN - DELIVERY.paymentPercent.value),
  };
}

const usd = (value: number) => `$${value.toFixed(2)}`;
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const n = (value: number) => value.toLocaleString("en-US");

/** The whole report as Markdown. Deterministic: the same assumptions always give the same text. */
export function renderReport(): string {
  const card = rateCard(SIMULATION_CARD)!;
  const out: string[] = [];
  out.push("# Plan workload simulation", "");
  out.push("Generated by `convex/lib/billing/simulator.ts` from `convex/lib/billing/simulatorAssumptions.ts`. Do not edit by hand: change an assumption and run", "", "```bash", "WRITE_SIMULATION=1 npx vitest run convex/lib/billing/simulator.test.ts", "```", "");
  out.push(`Every volume, token count, share and non-model price below is a **planning assumption**, not a production measurement. Model token prices come from the registry (\`RATES_VERSION\` in \`convex/lib/ai/registry.ts\`). Credits are priced on rate card **${card.version}**; tasks that card does not price use the **hypothetical** rates listed below, which are not on any rate card and cannot be charged.`, "");
  out.push("## Hypothetical rates (not approved)", "", "| Task | Hypothetical credits per unit |", "|---|---:|");
  for (const [task, rate] of Object.entries(HYPOTHETICAL_RATES)) out.push(`| ${TASKS[task as Task].label} | ${rate} |`);
  out.push("");

  out.push("## Reconstructed normal month", "", "| Plan | Credits (approved rates) | Credits (hypothetical rates) | Total | Earlier illustrative total | With 25% more activity | Proposed allowance |", "|---|---:|---:|---:|---:|---:|---:|");
  for (const plan of PROPOSED_PLANS) {
    const normal = simulate(plan.id, "normal", "legacy");
    const headroom = simulate(plan.id, "headroom", "legacy");
    out.push(`| ${plan.name} | ${n(normal.credits.approved)} | ${n(normal.credits.hypothetical)} | ${n(normal.credits.total)} | ${n(EARLIER_TOTALS[plan.id])} | ${n(headroom.credits.total)} | ${n(plan.monthlyCredits)} (${plan.creditsStatus}) |`);
  }
  out.push("");

  out.push("## Credits by scenario", "", "Remaining credits after each scenario; a negative number means the allowance runs out.", "");
  out.push(`| Scenario | ${PROPOSED_PLANS.map((plan) => `${plan.name} used / left`).join(" | ")} |`, `|---|${PROPOSED_PLANS.map(() => "---:").join("|")}|`);
  for (const scenario of SCENARIOS) out.push(`| ${scenario.label} | ${PROPOSED_PLANS.map((plan) => { const month = simulate(plan.id, scenario.id, "legacy"); return `${n(month.credits.total)} / ${n(month.credits.remaining)}`; }).join(" | ")} |`);
  out.push("");

  out.push("## Provider cost and margin", "", "Today's routing (legacy) against the proposed routing with its flags on (routed). Delivery costs other than AI are assumed (see the assumptions file); messaging is separately funded and excluded.", "");
  out.push("| Plan | Scenario | Price | Provider cost, legacy | Provider cost, routed | Gross margin, legacy | Gross margin, routed | Contribution after referral (routed) |", "|---|---|---:|---:|---:|---:|---:|---:|");
  const priced = [...PROPOSED_PLANS.map((plan) => ({ plan, price: plan.monthlyCents / 100, label: plan.name })), { plan: PROPOSED_PLANS.find((row) => row.id === "operate")!, price: 199, label: "Operate (early-user $199)" }];
  for (const { plan, price, label } of priced) {
    for (const scenario of SCENARIOS) {
      const legacy = simulate(plan.id, scenario.id, "legacy");
      const routed = simulate(plan.id, scenario.id, "routed");
      const a = economics(legacy, price);
      const b = economics(routed, price);
      out.push(`| ${label} | ${scenario.label} | ${usd(price)} | ${usd(a.providerUsd)} | ${usd(b.providerUsd)} | ${pct(a.grossMargin)} | ${pct(b.grossMargin)} | ${pct(b.contributionAfterReferral)} |`);
    }
  }
  out.push("", `Referral commission is ${RULES_V1.rateBps / 100}% of the price for the first ${RULES_V1.paidInvoices} paid invoices (draft partner rules v${RULES_V1.version}); the contribution column applies it to the month shown, so it is the worst case for a referred company's first months.`, "");

  out.push("## Normal month, cost by task (routed)", "");
  for (const plan of PROPOSED_PLANS) {
    const month = simulate(plan.id, "normal", "routed");
    out.push(`### ${plan.name}`, "", "| Task | Units | Credits | Rate basis | Provider cost | of which escalation | of which retries and failures | of which paid tools/media |", "|---|---:|---:|---|---:|---:|---:|---:|");
    for (const line of [...month.lines].sort((x, y) => (y.providerUsd ?? 0) - (x.providerUsd ?? 0))) {
      out.push(`| ${TASKS[line.task].label} | ${n(line.units)} | ${n(line.credits)} | ${line.rateBasis} | ${line.providerUsd === null ? "unknown" : usd(line.providerUsd)} | ${usd(line.escalationUsd)} | ${usd(line.retryAndFailureUsd)} | ${line.externalUsd === null ? "unknown" : `${usd(line.externalUsd)}${line.externalBasis === "assumed" ? " (assumed)" : ""}`} |`);
    }
    out.push("", `Total ${usd(month.cost.providerUsd)}${month.cost.complete ? "" : ` (incomplete: ${month.cost.unknownTasks.join(", ")} unknown)`}; ${usd(month.cost.assumedExternalUsd)} of it rests on assumed media or search prices.`, "");
  }

  out.push("## What the 70% target needs", "", `The target is ${pct(TARGET_MARGIN)} gross margin. It is a target, not a result.`, "");
  out.push("| Plan | Scenario | Gross margin (routed) | Provider budget for target | Price the target needs |", "|---|---|---:|---:|---:|");
  for (const { plan, price, label } of priced) {
    for (const scenario of ["normal", "headroom", "heavy_chat", "creative_heavy"]) {
      const e = economics(simulate(plan.id, scenario, "routed"), price);
      out.push(`| ${label} | ${SCENARIOS.find((row) => row.id === scenario)!.label} | ${pct(e.grossMargin)} | ${usd(e.providerUsdForTarget)} | ${usd(e.priceForTarget)} |`);
    }
  }
  out.push("");
  return out.join("\n");
}
