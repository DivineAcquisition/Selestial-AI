/**
 * A reproducible monthly workload simulator for the plans (docs/billing/07-plan-simulation.md). Pure: it reads the
 * editable assumptions (lib/billing/simulatorAssumptions.ts), the in-force rate card and the registry's model rates, and
 * calls nothing. Its answers are estimates under stated assumptions.
 *
 * Unknown stays unknown: a task whose provider cost has no rate and no explicit assumption makes the month's cost
 * "incomplete", and the report lists it, instead of counting it as zero.
 */
import { tierModel } from "../ai/routing";
import { estimateMicros } from "../ai/registry";
import { RULES_V1 } from "../partners/rules";
import { APPROVED_INCLUDED_CREDITS, EARLY_OFFER, PLANS } from "./catalog";
import { PROPOSED_PLANS, type ProposedPlanId } from "./proposedPlans";
import { rateCard, TASKS, type RateCard, type Task } from "./rateCards";
import { AGENT_RUNS, DELIVERY, EARLIER_TOTALS, HYPOTHETICAL_RATES, LEVERS, NORMAL_VOLUMES, OVERHEAD, SCENARIOS, SUPPORT_USD, TARGET_MARGIN, TARGET_RANGE, TASK_COSTS, type CallShape, type Scenario, type TaskCostAssumption } from "./simulatorAssumptions";

/** The card the simulation prices with: the newest approved production card (2026-12k plus an agent run at 1 credit). */
export const SIMULATION_CARD = "2026-12r";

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

/** A change to the assumptions, for the levers that could improve a plan's economics. */
export type Adjust = { costs?: Partial<Record<Task, TaskCostAssumption>>; volumes?: (task: Task, units: number) => number; agentRunsFactor?: number };

const callUsd = (shape: CallShape): number => {
  const entry = tierModel(shape.tier);
  const cached = Math.round(shape.inputTokens * (shape.cacheShare ?? 0));
  const micros = estimateMicros(entry, { inputTokens: shape.inputTokens - cached, outputTokens: shape.outputTokens, cacheReadTokens: cached });
  return micros === null ? NaN : micros / 1e6;
};
const sum = (calls: readonly CallShape[]) => calls.reduce((total, call) => total + callUsd(call), 0);

/** One unit's provider cost on a route, split into its parts. Null when a model rate is unknown. */
export function unitCost(task: Task, route: Route, overrides: { costs?: Partial<Record<Task, TaskCostAssumption>>; overhead?: { retryShare: number; failedShare: number } } = {}): { model: number; escalation: number; overhead: number; external: number | null; externalBasis: "verified" | "assumed" | null } | null {
  const assumption = overrides.costs?.[task] ?? TASK_COSTS[task];
  if (!assumption) return null;
  const overhead = overrides.overhead ?? OVERHEAD;
  if (assumption.mix) {
    const model = assumption.mix.reduce((total, row) => total + row.share * sum(row.calls), 0);
    if (!Number.isFinite(model)) return null;
    const firstInput = assumption.mix.reduce((total, row) => total + row.share * (row.calls.length ? callUsd({ ...row.calls[0], outputTokens: 0 }) : 0), 0);
    return { model, escalation: 0, overhead: overhead.retryShare * firstInput + overhead.failedShare * model, external: 0, externalBasis: null };
  }
  const routed = route === "routed" ? assumption.routed : undefined;
  const first = routed ? routed.first : (assumption.legacy ?? []);
  const model = sum(first);
  const escalation = routed?.escalation ? sum(routed.escalation.calls) * routed.escalation.share : 0;
  if (!Number.isFinite(model) || !Number.isFinite(escalation)) return null;
  // A retry costs about the first call's input again; a failed unit costs its first pass and is not charged.
  const firstInput = first.length ? callUsd({ ...first[0], outputTokens: 0 }) : 0;
  const external = assumption.external ? assumption.external.usd : 0;
  return { model, escalation, overhead: overhead.retryShare * firstInput + overhead.failedShare * model, external, externalBasis: assumption.external?.basis ?? null };
}

const scenarioOf = (id: string): Scenario => SCENARIOS.find((row) => row.id === id) ?? { id, label: id, multipliers: {} };

export function volumesFor(plan: ProposedPlanId, scenario: string, adjust: Adjust = {}): Partial<Record<Task, number>> {
  const base = NORMAL_VOLUMES[plan];
  const row = scenarioOf(scenario);
  const out: Partial<Record<Task, number>> = {};
  for (const task of Object.keys(base) as Task[]) out[task] = Math.round((base[task] ?? 0) * (row.multipliers[task] ?? row.multipliers["*"] ?? 1));
  for (const [task, units] of Object.entries(row.extra?.[plan] ?? {}) as [Task, number][]) out[task] = (out[task] ?? 0) + units;
  if (row.agentRuns) out.agent_run = Math.round(AGENT_RUNS[plan] * row.agentRuns * (adjust.agentRunsFactor ?? 1));
  if (adjust.volumes) for (const task of Object.keys(out) as Task[]) out[task] = adjust.volumes(task, out[task] ?? 0);
  return out;
}

export function simulate(plan: ProposedPlanId, scenario: string, route: Route, card: RateCard = rateCard(SIMULATION_CARD)!, adjust: Adjust = {}): PlanMonth {
  const row = scenarioOf(scenario);
  const volumes = volumesFor(plan, scenario, adjust);
  const costs = { ...(row.costs ?? {}), ...(adjust.costs ?? {}) };
  const lines: TaskLine[] = [];
  for (const task of Object.keys(volumes) as Task[]) {
    const units = volumes[task] ?? 0;
    const approved = card.rates[task];
    const hypothetical = HYPOTHETICAL_RATES[task] ?? null;
    const rate = approved ?? hypothetical;
    const cost = unitCost(task, route, { costs, overhead: row.overhead });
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
  /** Payment processing and the platform allocation. */
  deliveryUsd: number;
  supportUsd: number;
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

/** Gross margin on a month at a price, using the stated delivery and support assumptions. */
export function economics(month: PlanMonth, priceUsd: number, target: number = TARGET_MARGIN): Economics {
  const deliveryUsd = priceUsd * DELIVERY.paymentPercent.value + DELIVERY.paymentFixedUsd.value + DELIVERY.platformUsd.value;
  const supportUsd = SUPPORT_USD[month.plan].value;
  const gross = priceUsd - month.cost.providerUsd - deliveryUsd - supportUsd;
  const referralUsd = (priceUsd * RULES_V1.rateBps) / 10_000;
  const fixed = DELIVERY.paymentFixedUsd.value + DELIVERY.platformUsd.value + supportUsd;
  return {
    priceUsd,
    providerUsd: month.cost.providerUsd,
    deliveryUsd,
    supportUsd,
    grossMarginUsd: gross,
    grossMargin: gross / priceUsd,
    referralUsd,
    contributionAfterReferral: (gross - referralUsd) / priceUsd,
    providerUsdForTarget: Math.max(0, priceUsd * (1 - target) - deliveryUsd - supportUsd),
    priceForTarget: (month.cost.providerUsd + fixed) / (1 - target - DELIVERY.paymentPercent.value),
  };
}

/**
 * The most AI work a month can carry at the target margin: the provider budget the target leaves, and the credits that
 * budget buys at this month's provider cost per credit. Above it, every credit used lowers the margin below the target.
 */
export function sustainable(month: PlanMonth, priceUsd: number, target: number = TARGET_MARGIN): { budgetUsd: number; costPerCredit: number; credits: number } {
  const budgetUsd = economics(month, priceUsd, target).providerUsdForTarget;
  const costPerCredit = month.credits.total > 0 ? month.cost.providerUsd / month.credits.total : 0;
  return { budgetUsd, costPerCredit, credits: costPerCredit > 0 ? Math.floor(budgetUsd / costPerCredit) : Infinity };
}

/** Each lever's change to the assumptions (simulatorAssumptions.ts LEVERS). */
export function leverAdjust(id: string): Adjust {
  const chat = TASK_COSTS.chat_response_standard!.legacy![0];
  switch (id) {
    case "caching":
      return { costs: { chat_response_standard: { legacy: [{ ...chat, cacheShare: 0.6 }], note: "Lever: 60% cached." }, chat_response_advanced: { legacy: [{ ...TASK_COSTS.chat_response_advanced!.legacy![0], cacheShare: 0.6 }], note: "Lever: 60% cached." } } };
    case "context":
      return { costs: { chat_response_standard: { legacy: [{ ...chat, inputTokens: Math.round(chat.inputTokens * 0.75) }], note: "Lever: 25% less input." } } };
    case "routing":
      return { costs: { chat_response_standard: { legacy: null, mix: [{ share: 0.35, calls: [{ ...chat, tier: "economical" }] }, { share: 0.65, calls: [chat] }], note: "Lever: 35% of standard answers on the economical model." } } };
    case "deterministic":
      return { volumes: (task, units) => (task === "quality_review" ? Math.round(units * 0.7) : units) };
    case "documents": {
      const docs = TASK_COSTS.applicant_document_reading!;
      return { costs: { applicant_document_reading: { ...docs, routed: { first: [docs.routed!.first[0], { tier: "advanced", inputTokens: Math.round(4_500 * 0.6), outputTokens: Math.round(3_000 * 0.6) }], escalation: docs.routed!.escalation }, note: "Lever: 40% of scans read from local text." } } };
    }
    case "multimodal":
      return {};
    case "scheduling":
      return { agentRunsFactor: 0.8 };
    default:
      return {};
  }
}

/** Every lever together. */
export function allLevers(): Adjust {
  const parts = LEVERS.map((lever) => leverAdjust(lever.id));
  const costs = Object.assign({}, ...parts.map((part) => part.costs ?? {}));
  // Caching and context both shape standard chat: combine them on the routed mix.
  const chat = TASK_COSTS.chat_response_standard!.legacy![0];
  const lean = { ...chat, inputTokens: Math.round(chat.inputTokens * 0.75), cacheShare: 0.6 };
  costs.chat_response_standard = { legacy: null, mix: [{ share: 0.35, calls: [{ ...lean, tier: "economical" }] }, { share: 0.65, calls: [lean] }], note: "Levers combined." };
  return { costs, volumes: (task, units) => parts.reduce((value, part) => (part.volumes ? part.volumes(task, value) : value), units), agentRunsFactor: 0.8 };
}

const usd = (value: number) => `$${value.toFixed(2)}`;
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const n = (value: number) => value.toLocaleString("en-US");
const mark = (margin: number) => (margin >= TARGET_RANGE.high ? "above target" : margin >= TARGET_RANGE.low ? "in target" : "below target");

/** The whole report as Markdown. Deterministic: the same assumptions always give the same text. */
export function renderReport(): string {
  const card = rateCard(SIMULATION_CARD)!;
  const out: string[] = [];
  const priced = [...PROPOSED_PLANS.map((plan) => ({ plan, price: plan.monthlyCents / 100, label: plan.name })), { plan: PROPOSED_PLANS.find((row) => row.id === "operate")!, price: EARLY_OFFER.monthlyCents / 100, label: `Operate (early-user $${EARLY_OFFER.monthlyCents / 100})` }];
  out.push("# Plan workload simulation", "");
  out.push("Generated by `convex/lib/billing/simulator.ts` from `convex/lib/billing/simulatorAssumptions.ts`. Do not edit by hand: change an assumption and run", "", "```bash", "WRITE_SIMULATION=1 npx vitest run convex/lib/billing/simulator.test.ts", "```", "");
  out.push(`Every volume, token count, share and non-model price below is a **planning assumption**, not a production measurement. Model token prices come from the registry (\`RATES_VERSION\` in \`convex/lib/ai/registry.ts\`). Credits are priced on rate card **${card.version}**; tasks that card does not price use the **hypothetical** rates listed below, which are not on any rate card and cannot be charged.`, "");
  out.push(`The Owner's desired gross margin is **${pct(TARGET_RANGE.low)}–${pct(TARGET_RANGE.high)}**. Gross margin here is price less AI provider cost, payment processing, the platform allocation and the support allocation; referral commission is shown apart.`, "");

  out.push("## Findings to present before release", "");
  const opNormal = economics(simulate("operate", "normal", "routed"), PLANS.operate.monthlyCents / 100);
  const exNormal = economics(simulate("expand", "normal", "routed"), PLANS.expand.monthlyCents / 100);
  const esNormal = economics(simulate("essentials", "normal", "routed"), PLANS.essentials.monthlyCents / 100);
  const triage = simulate("essentials", "normal", "routed").lines.find((line) => line.task === "care_message_reading")!;
  const exAll = economics(simulate("expand", "normal", "routed", card, allLevers()), PLANS.expand.monthlyCents / 100);
  const exRunsOut = SCENARIOS.filter((scenario) => !simulate("expand", scenario.id, "legacy").credits.fits).length;
  out.push(`1. **Operate** at $${PLANS.operate.monthlyCents / 100} in a normal month: ${pct(opNormal.grossMargin)} routed (${mark(opNormal.grossMargin)}). At the early-user $${EARLY_OFFER.monthlyCents / 100}: ${pct(economics(simulate("operate", "normal", "routed"), EARLY_OFFER.monthlyCents / 100).grossMargin)}.`);
  out.push(`2. **Expand** at $${PLANS.expand.monthlyCents / 100} with its provisional ${n(APPROVED_INCLUDED_CREDITS.expand)} credits: ${pct(exNormal.grossMargin)} routed in a normal month (${mark(exNormal.grossMargin)}), and its credits run out in ${exRunsOut} of ${SCENARIOS.length} scenarios. With every lever below together: ${pct(exAll.grossMargin)}. Price and allowance unchanged.`);
  out.push(`3. **Client inbox triage on Launch** reads ${n(triage.units)} client messages a month for about ${usd(triage.providerUsd ?? 0)} of provider cost (${n(triage.credits)} credits at the hypothetical 1 credit per message): it answers from records and templates, so reading is its only AI cost. Essentials stays at ${pct(esNormal.grossMargin)} (${mark(esNormal.grossMargin)}).`);
  out.push(`4. **Agent runtime runs** are the largest unmeasured cost: at the assumed level mix one run costs about ${usd(unitCost("agent_run", "routed")!.model)} against 1 credit. With normal agent use, Operate falls to ${pct(economics(simulate("operate", "agents_normal", "routed"), PLANS.operate.monthlyCents / 100).grossMargin)} and Expand to ${pct(economics(simulate("expand", "agents_normal", "routed"), PLANS.expand.monthlyCents / 100).grossMargin)}. Measure real runs before any release.`);
  out.push("5. The team-limit exemption for companies on Operate or Expand before Launch (Essentials) launches lasts while they stay on Operate or higher (confirmed December 13, 2026).", "");

  out.push("## Hypothetical rates (not approved)", "", "| Task | Hypothetical credits per unit |", "|---|---:|");
  for (const [task, rate] of Object.entries(HYPOTHETICAL_RATES)) out.push(`| ${TASKS[task as Task].label} | ${rate} |`);
  out.push("");

  out.push("## Reconstructed normal month", "", "| Plan | Credits (approved rates) | Credits (hypothetical rates) | Total | Earlier illustrative total | With 25% more activity | Allowance |", "|---|---:|---:|---:|---:|---:|---:|");
  for (const plan of PROPOSED_PLANS) {
    const normal = simulate(plan.id, "normal", "legacy");
    const headroom = simulate(plan.id, "headroom", "legacy");
    out.push(`| ${plan.name} | ${n(normal.credits.approved)} | ${n(normal.credits.hypothetical)} | ${n(normal.credits.total)} | ${n(EARLIER_TOTALS[plan.id])} | ${n(headroom.credits.total)} | ${n(plan.monthlyCredits)} (${plan.creditsStatus}) |`);
  }
  out.push("");

  out.push("## Credits by scenario (credit exhaustion risk)", "", "Credits used / left after each scenario; a negative number means the allowance runs out.", "");
  out.push(`| Scenario | ${PROPOSED_PLANS.map((plan) => `${plan.name} used / left`).join(" | ")} |`, `|---|${PROPOSED_PLANS.map(() => "---:").join("|")}|`);
  for (const scenario of SCENARIOS) out.push(`| ${scenario.label} | ${PROPOSED_PLANS.map((plan) => { const month = simulate(plan.id, scenario.id, "legacy"); return `${n(month.credits.total)} / ${n(month.credits.remaining)}`; }).join(" | ")} |`);
  out.push("");

  out.push("## Provider cost and margin", "", "Today's routing (legacy) against the proposed routing with its flags on (routed). Messaging is separately funded and excluded.", "");
  out.push("| Plan | Scenario | Price | Provider cost, legacy | Provider cost, routed | Gross margin, legacy | Gross margin, routed | Against 75–80% | Contribution after referral (routed) |", "|---|---|---:|---:|---:|---:|---:|---|---:|");
  for (const { plan, price, label } of priced) {
    for (const scenario of SCENARIOS) {
      const a = economics(simulate(plan.id, scenario.id, "legacy"), price);
      const b = economics(simulate(plan.id, scenario.id, "routed"), price);
      out.push(`| ${label} | ${scenario.label} | ${usd(price)} | ${usd(a.providerUsd)} | ${usd(b.providerUsd)} | ${pct(a.grossMargin)} | ${pct(b.grossMargin)} | ${mark(b.grossMargin)} | ${pct(b.contributionAfterReferral)} |`);
    }
  }
  out.push("", `Referral commission is ${RULES_V1.rateBps / 100}% of the price for the first ${RULES_V1.paidInvoices} paid invoices (draft partner rules v${RULES_V1.version}); the contribution column applies it to the month shown, so it is the worst case for a referred company's first months.`, "");

  out.push("## Delivery and support allocation", "", "| Plan | Payment processing at list price | Platform | Support and implementation |", "|---|---:|---:|---:|");
  for (const plan of PROPOSED_PLANS) {
    const price = plan.monthlyCents / 100;
    out.push(`| ${plan.name} | ${usd(price * DELIVERY.paymentPercent.value + DELIVERY.paymentFixedUsd.value)} | ${usd(DELIVERY.platformUsd.value)} | ${usd(SUPPORT_USD[plan.id].value)} (${SUPPORT_USD[plan.id].source}) |`);
  }
  out.push("");

  out.push("## Estimated maximum sustainable consumption", "", "The provider budget the 75% target leaves at each price, and the credits it buys at the normal month's provider cost per credit (routed). A month above it is below target.", "");
  out.push("| Plan | Price | Provider budget at 75% | Provider cost per credit | Credits the budget covers | Allowance |", "|---|---:|---:|---:|---:|---:|");
  for (const { plan, price, label } of priced) {
    const s = sustainable(simulate(plan.id, "normal", "routed"), price);
    out.push(`| ${label} | ${usd(price)} | ${usd(s.budgetUsd)} | ${usd(s.costPerCredit)} | ${Number.isFinite(s.credits) ? n(s.credits) : "—"} | ${n(plan.monthlyCredits)} |`);
  }
  out.push("");

  out.push("## Expand: improving its economics without changing the price or the allowance", "", "Each lever on its own, then together, on Expand's normal month and its agent-runtime month (routed). Assumed effects; none is switched on.", "");
  out.push("| Lever | What changes | Normal month margin | With normal agent use |", "|---|---|---:|---:|");
  out.push(`| None (today) | — | ${pct(economics(simulate("expand", "normal", "routed"), PLANS.expand.monthlyCents / 100).grossMargin)} | ${pct(economics(simulate("expand", "agents_normal", "routed"), PLANS.expand.monthlyCents / 100).grossMargin)} |`);
  for (const lever of LEVERS) {
    const adjust = lever.id === "multimodal" ? {} : leverAdjust(lever.id);
    const normal = lever.id === "multimodal" ? simulate("expand", "quality_photos", "routed", card, { costs: { quality_review: { ...TASK_COSTS.quality_review!, note: "Photos with a third of cases." } } }) : simulate("expand", "normal", "routed", card, adjust);
    out.push(`| ${lever.label} | ${lever.how} | ${pct(economics(normal, PLANS.expand.monthlyCents / 100).grossMargin)} | ${pct(economics(simulate("expand", "agents_normal", "routed", card, adjust), PLANS.expand.monthlyCents / 100).grossMargin)} |`);
  }
  out.push(`| All together | — | ${pct(economics(simulate("expand", "normal", "routed", card, allLevers()), PLANS.expand.monthlyCents / 100).grossMargin)} | ${pct(economics(simulate("expand", "agents_normal", "routed", card, allLevers()), PLANS.expand.monthlyCents / 100).grossMargin)} |`, "");
  out.push("Usage charging is the other lever: pricing Quality readings, Care readings and retention assessments on a rate card (their rates are hypothetical today) moves heavy users onto credit packs instead of the allowance. It changes what customers pay, so it is the Owner's decision.", "");

  out.push("## Normal month, cost by task (routed)", "");
  for (const plan of PROPOSED_PLANS) {
    const month = simulate(plan.id, "normal", "routed");
    out.push(`### ${plan.name}`, "", "| Task | Units | Credits | Rate basis | Provider cost | of which escalation | of which retries and failures | of which paid tools/media |", "|---|---:|---:|---|---:|---:|---:|---:|");
    for (const line of [...month.lines].sort((x, y) => (y.providerUsd ?? 0) - (x.providerUsd ?? 0))) {
      out.push(`| ${TASKS[line.task].label} | ${n(line.units)} | ${n(line.credits)} | ${line.rateBasis} | ${line.providerUsd === null ? "unknown" : usd(line.providerUsd)} | ${usd(line.escalationUsd)} | ${usd(line.retryAndFailureUsd)} | ${line.externalUsd === null ? "unknown" : `${usd(line.externalUsd)}${line.externalBasis === "assumed" ? " (assumed)" : ""}`} |`);
    }
    out.push("", `Total ${usd(month.cost.providerUsd)}${month.cost.complete ? "" : ` (incomplete: ${month.cost.unknownTasks.join(", ")} unknown)`}; ${usd(month.cost.assumedExternalUsd)} of it rests on assumed media or search prices.`, "");
  }

  out.push("## What the 75% target needs", "", "The price the lower end of the target needs at each month's routed provider cost. A target, not a result.", "");
  out.push("| Plan | Scenario | Gross margin (routed) | Provider budget for 75% | Price 75% needs |", "|---|---|---:|---:|---:|");
  for (const { plan, price, label } of priced) {
    for (const scenario of ["normal", "headroom", "heavy_chat", "agents_normal"]) {
      const e = economics(simulate(plan.id, scenario, "routed"), price);
      out.push(`| ${label} | ${scenarioOf(scenario).label} | ${pct(e.grossMargin)} | ${usd(e.providerUsdForTarget)} | ${usd(e.priceForTarget)} |`);
    }
  }
  out.push("");
  return out.join("\n");
}
