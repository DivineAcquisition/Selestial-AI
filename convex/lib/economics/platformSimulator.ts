/**
 * The platform economics simulator (docs/economics/06-plan-margin-simulation.md). It reuses the billing simulator's cost
 * model (lib/billing/simulator.ts unitCost) and adds what the owner's margin question needs: every offer evaluated on its
 * own, integer money, gross margin without support (support shown apart), company percentiles, utilization, credit
 * enforcement, infrastructure at scale, pricing scenarios A–E and free-trial cost. Pure and deterministic.
 *
 * Every number it prints is SIMULATED under ASSUMED shapes and volumes, never a result. Real margins come from Staff ›
 * Platform Economics once aiUsage holds real months.
 */
import { CREDIT_PACKS, type PlanId } from "../billing/catalog";
import { PROPOSED_RATE_CARDS, BASELINE_CARD, CREDIT_SOURCES, allowableCostPerCreditCentiCents, netPerCreditCentiCents, PRICED_TASKS, rateAdvice, taskCost, worstTaskMarginBps } from "../billing/creditEconomics";
import { rateCard, TASKS, type RateCard, type Task } from "../billing/rateCards";
import { unitCost, type Adjust, type Route } from "../billing/simulator";
import { AGENT_RUNS, NORMAL_VOLUMES, SCENARIOS, SUPPORT_USD, type Scenario } from "../billing/simulatorAssumptions";
import { infrastructureMonth, SCALE_POINTS } from "./infrastructure";
import { optimizedAdjust, PLATFORM_LEVERS } from "./levers";
import { bpsText, centsText, contributionAfterReferralCents, feeCents, marginBps, marginStatus, minimumPriceCents, TARGETS, usdToCents } from "./margin";
import { ANNUAL_DISCOUNTS_BPS, OFFERS, REFERRAL, offer, type Offer } from "./offers";
import { BILLING_PLATFORM_FEE, INFRA_PRICES, PAYMENT_FEES, PRICES_VERSION, TOOL_PRICES, modelPriceRows } from "./providerPrices";

export const PLATFORM_SIM_VERSION = "platform-sim-2026-12-16";

/** The month every headline uses: the normal month with agent runtime runs, which every company now has (daily sweeps and events). */
export const BASELINE_SCENARIO = "agents_normal";
/** The scale shared infrastructure is spread over in the fully allocated view. ASSUMED. */
export const ALLOCATION_COMPANIES = 100;

/** Recruiter-only work in a normal month. ASSUMED: about 550 credits of work (Recruiter includes 500 since December 18, 2026; 650 before). */
export const RECRUITER_VOLUMES: Partial<Record<Task, number>> = { hiring_message_reading: 300, applicant_document_reading: 100, hiring_reply_draft: 100, chat_response_standard: 50 };
export const RECRUITER_AGENT_RUNS = 60;
/** Support for a Recruiter company, ASSUMED: about 5 minutes a month. */
export const RECRUITER_SUPPORT_CENTS = 200;

/** Spread of monthly usage across companies on one plan: lognormal, the normal month at the median. ASSUMED. */
export const COMPANY_SIGMA = 0.6;
export const PERCENTILES = { P10: -1.2816, P25: -0.6745, P50: 0, P75: 0.6745, P90: 1.2816, P95: 1.6449, P99: 2.3263 } as const;
export type CompanyPercentile = keyof typeof PERCENTILES;

/** What happens when a company's work needs more credits than its month includes. */
export type Enforcement = "absorbed" | "packs" | "blocked";

export type Basis = { id: string; label: string; route: Route; card: RateCard; adjust: Adjust };

export function bases(): Basis[] {
  const card = rateCard(BASELINE_CARD)!;
  return [
    { id: "today", label: "Today (legacy routing)", route: "legacy", card, adjust: {} },
    { id: "routed", label: "Routing flags on", route: "routed", card, adjust: {} },
    { id: "optimized", label: "Every lever on", route: "routed", card, adjust: optimizedAdjust() },
    { id: "optimized_proposed", label: "Every lever on + proposed card", route: "routed", card: PROPOSED_RATE_CARDS[0], adjust: optimizedAdjust() },
  ];
}
const basis = (id: string) => bases().find((row) => row.id === id)!;

const scenarioOf = (id: string): Scenario => SCENARIOS.find((row) => row.id === id) ?? { id, label: id, multipliers: {} };
const planKey = (plan: PlanId): "essentials" | "operate" | "expand" | "recruiter" => plan;

/** A plan's demand in a scenario, before any percentile or utilization scaling. */
export function demand(plan: PlanId, scenarioId: string, adjust: Adjust = {}): Partial<Record<Task, number>> {
  const scenario = scenarioOf(scenarioId);
  const key = planKey(plan);
  const base = key === "recruiter" ? RECRUITER_VOLUMES : NORMAL_VOLUMES[key];
  const out: Partial<Record<Task, number>> = {};
  for (const task of Object.keys(base) as Task[]) out[task] = (base[task] ?? 0) * (scenario.multipliers[task] ?? scenario.multipliers["*"] ?? 1);
  if (key !== "recruiter") for (const [task, units] of Object.entries(scenario.extra?.[key] ?? {}) as [Task, number][]) out[task] = (out[task] ?? 0) + units;
  const runs = key === "recruiter" ? RECRUITER_AGENT_RUNS : AGENT_RUNS[key];
  if (scenario.agentRuns) out.agent_run = runs * scenario.agentRuns * (adjust.agentRunsFactor ?? 1);
  if (adjust.volumes) for (const task of Object.keys(out) as Task[]) out[task] = adjust.volumes(task, out[task] ?? 0);
  return out;
}

export type Month = {
  offerId: string;
  revenueCents: number;
  packCount: number;
  aiCents: number;
  /** AI cost of work no rate card prices: it runs and costs, and the customer is charged nothing for it. */
  unchargedAiCents: number;
  aiComplete: boolean;
  unknownTasks: Task[];
  /** What each kind of work did and cost, in dollars at full precision. */
  tasks: { task: Task; units: number; usd: number; credits: number }[];
  creditsNeeded: number;
  creditsUsed: number;
  allowance: number;
  feesCents: number;
  infraCents: number;
  fixedShareCents: number;
  supportCents: number;
  grossProfitCents: number;
  grossMarginBps: number | null;
  fullyAllocatedBps: number | null;
  inclSupportBps: number | null;
  afterReferralBps: number | null;
  status: string;
};

export type MonthInput = { offerId: string; scenario?: string; basis?: Basis; percentile?: CompanyPercentile; utilization?: number; enforcement?: Enforcement; companies?: number; priceCents?: number; allowance?: number; days?: number };

/** One company's month on one offer. */
export function month(input: MonthInput): Month {
  const row = offer(input.offerId);
  const plan = row.plan ?? "operate";
  const b = input.basis ?? basis("today");
  const scenario = scenarioOf(input.scenario ?? BASELINE_SCENARIO);
  const volumes = demand(plan, scenario.id, b.adjust);
  const card = b.card;
  const costs = { ...(scenario.costs ?? {}), ...(b.adjust.costs ?? {}) };
  const allowance = input.allowance ?? row.credits ?? 0;
  const creditsOf = (vols: Partial<Record<Task, number>>) => (Object.keys(vols) as Task[]).reduce((sum, task) => sum + (card.rates[task] ?? 0) * (vols[task] ?? 0), 0);

  // Company percentile, then utilization (a share of the included credits, the work mix kept).
  let scale = Math.exp(COMPANY_SIGMA * PERCENTILES[input.percentile ?? "P50"]);
  if (input.utilization !== undefined && allowance > 0) scale = (input.utilization * allowance) / Math.max(1e-9, creditsOf(volumes));
  if (input.days !== undefined) scale *= input.days / 30;
  const scaled = Object.fromEntries(Object.entries(volumes).map(([task, units]) => [task, (units ?? 0) * scale])) as Partial<Record<Task, number>>;

  const enforcement = input.enforcement ?? "absorbed";
  const needed = creditsOf(scaled);
  let packCount = 0;
  let done = scaled;
  if (needed > allowance && allowance >= 0 && row.revenueCents !== 0) {
    if (enforcement === "packs") packCount = Math.ceil((needed - allowance) / CREDIT_PACKS[2].credits);
    if (enforcement === "blocked") {
      // Charged work stops at the allowance; work no card prices is not stopped by credits.
      const keep = allowance / needed;
      done = Object.fromEntries(Object.entries(scaled).map(([task, units]) => [task, card.rates[task as Task] ? (units ?? 0) * keep : units])) as Partial<Record<Task, number>>;
    }
  }
  if (row.revenueCents === 0 && needed > allowance) {
    // Free use stops at its credits.
    const keep = allowance / needed;
    done = Object.fromEntries(Object.entries(scaled).map(([task, units]) => [task, card.rates[task as Task] ? (units ?? 0) * keep : units])) as Partial<Record<Task, number>>;
  }

  let aiUsd = 0;
  let unchargedUsd = 0;
  const unknownTasks: Task[] = [];
  const tasks: Month["tasks"] = [];
  for (const task of Object.keys(done) as Task[]) {
    const units = done[task] ?? 0;
    if (!units) continue;
    const cost = unitCost(task, b.route, { costs, overhead: scenario.overhead });
    if (!cost || cost.external === null) {
      unknownTasks.push(task);
      continue;
    }
    const usd = units * (cost.model + cost.escalation + cost.overhead + cost.external);
    aiUsd += usd;
    tasks.push({ task, units, usd, credits: (card.rates[task] ?? 0) * units });
    if (!card.rates[task]) unchargedUsd += usd;
  }

  const planRevenue = input.priceCents ?? row.revenueCents ?? 0;
  const packRevenue = packCount * CREDIT_PACKS[2].priceCents;
  const revenueCents = planRevenue + packRevenue;
  const feesCents = feeCents(planRevenue, PAYMENT_FEES) + packCount * feeCents(CREDIT_PACKS[2].priceCents, PAYMENT_FEES);
  const companies = input.companies ?? ALLOCATION_COMPANIES;
  const infra = infrastructureMonth(companies);
  const dayShare = (input.days ?? 30) / 30;
  const infraCents = Math.round(((infra.totalCents - infra.fixedCents) / Math.max(1, companies)) * dayShare);
  const fixedShareCents = Math.round((infra.fixedCents / Math.max(1, companies)) * dayShare);
  const supportCents = Math.round((plan === "recruiter" ? RECRUITER_SUPPORT_CENTS : usdToCents(SUPPORT_USD[plan as "essentials" | "operate" | "expand"].value)) * dayShare);
  const aiCents = usdToCents(aiUsd);
  const delivery = aiCents + feesCents + infraCents;
  const gross = revenueCents - delivery;
  const grossMarginBps = marginBps(revenueCents, delivery);
  const complete = unknownTasks.length === 0;
  return {
    offerId: row.id,
    revenueCents,
    packCount,
    aiCents,
    unchargedAiCents: usdToCents(unchargedUsd),
    aiComplete: complete,
    unknownTasks,
    tasks,
    creditsNeeded: Math.round(needed),
    creditsUsed: Math.round(creditsOf(done)),
    allowance,
    feesCents,
    infraCents,
    fixedShareCents,
    supportCents,
    grossProfitCents: gross,
    grossMarginBps,
    fullyAllocatedBps: marginBps(revenueCents, delivery + fixedShareCents),
    inclSupportBps: marginBps(revenueCents, delivery + supportCents),
    afterReferralBps: revenueCents > 0 && row.referralEligible ? marginBps(revenueCents, revenueCents - contributionAfterReferralCents(revenueCents, delivery, REFERRAL.rateBps)) : grossMarginBps,
    status: marginStatus(grossMarginBps, { costKnown: complete }).label,
  };
}

/**
 * A credit pack's margin when its credits are spent on a plan's own work mix: the pack's price against card fees and the
 * provider cost of that many credits of the mix (all included credits used, so the mix is the plan's at full use).
 */
export function packMarginBps(packPlanId: string, b: Basis, mixOfferId = "operate"): number | null {
  const pack = CREDIT_PACKS.find((row) => row.planId === packPlanId)!;
  const full = month({ offerId: mixOfferId, basis: b, utilization: 1 });
  const costPerCredit = full.creditsUsed > 0 ? full.aiCents / full.creditsUsed : 0;
  return marginBps(pack.priceCents, feeCents(pack.priceCents, PAYMENT_FEES) + Math.round(pack.credits * costPerCredit));
}

/** The lowest price meeting a target with a month's costs (all included credits used, delivery without support). */
export function priceForTarget(offerId: string, targetBps: number, b: Basis): number | null {
  const m = month({ offerId, basis: b, utilization: 1 });
  return minimumPriceCents({ fixedCents: m.infraCents, variableCents: m.aiCents, targetBps, fees: PAYMENT_FEES });
}

/** The most included credits a price can carry at a target, with the offer's work mix and costs. */
export function creditsForTarget(offerId: string, targetBps: number, b: Basis): number {
  const row = offer(offerId);
  const full = month({ offerId, basis: b, utilization: 1 });
  const price = row.revenueCents ?? 0;
  const budget = Math.floor((price * (10_000 - targetBps)) / 10_000) - feeCents(price, PAYMENT_FEES) - full.infraCents;
  if (budget <= 0 || full.aiCents <= 0) return 0;
  return Math.floor(((row.credits ?? 0) * budget) / full.aiCents);
}

// ---------------------------------------------------------------- report

const PAID = ["recruiter", "recruiter_intro", "launch", "operate", "operate_early", "operate_early_199", "expand"] as const;
const n = (value: number) => Math.round(value).toLocaleString("en-US");
const table = (head: string[], rows: (string | number)[][]) => [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((row) => `| ${row.join(" | ")} |`)].join("\n");
const TARGET_LIST = [7_000, 7_500, 8_000, 8_500] as const;

export function renderPlatformReport(): string {
  const B = bases();
  const today = B[0];
  const optimized = B[2];
  const proposed = B[3];
  const out: string[] = [];
  out.push(`# Plan margin simulation`);
  out.push("");
  out.push(`Generated by \`convex/lib/economics/platformSimulator.ts\` (${PLATFORM_SIM_VERSION}, prices ${PRICES_VERSION}). Regenerate with \`WRITE_ECONOMICS=1 npx vitest run convex/lib/economics/platformSimulator.test.ts\`; a test fails when this file and the simulator disagree.`);
  out.push("");
  out.push("**Every margin below is SIMULATED** from ASSUMED task shapes and volumes priced at verified model rates. None is a measured result, and none shows that a margin has been reached. Real margins come from Staff › Platform Economics once the cost record holds real months.");
  out.push("");
  out.push("Definitions (docs/economics/05-credit-economics.md):");
  out.push("");
  out.push("- **Gross margin** = (revenue − AI provider cost − payment fees − variable infrastructure) ÷ revenue. Support is excluded, as the owner decided.");
  out.push("- **Incl. support** adds the support allocation. **Fully allocated** adds a share of fixed infrastructure at " + ALLOCATION_COMPANIES + " companies. **After referral** takes the partner commission (" + bpsText(REFERRAL.rateBps) + " of the first " + REFERRAL.paidInvoices + " paid invoices) from gross profit.");
  out.push(`- The baseline month is "${scenarioOf(BASELINE_SCENARIO).label}": the normal month plus agent runtime runs, which every company now has.`);
  out.push("- An offer with no revenue has no margin: it is an acquisition subsidy, shown as a cost.");
  out.push("");

  out.push("## 1. Every offer in a baseline month");
  out.push("");
  out.push(table(["Offer", "Basis", "Revenue", "AI cost", "Uncharged AI", "Fees", "Infra", "Gross margin", "Status", "Incl. support", "Fully allocated", "After referral"], PAID.flatMap((id) => [today, optimized].map((b) => {
    const m = month({ offerId: id, basis: b });
    return [offer(id).name, b.label, centsText(m.revenueCents), centsText(m.aiCents), centsText(m.unchargedAiCents), centsText(m.feesCents), centsText(m.infraCents), bpsText(m.grossMarginBps), m.status, bpsText(m.inclSupportBps), bpsText(m.fullyAllocatedBps), bpsText(m.afterReferralBps)];
  }))));
  out.push("");
  out.push("Uncharged AI is work that runs and costs money but has no rate on the in-force card (Quality readings, Care reading, retention assessments), so no credits are charged for it.");
  out.push("");

  out.push("## 2. Acquisition offers (no revenue: cost only)");
  out.push("");
  const acquisition: [string, MonthInput][] = [
    ["recruiter_free", { offerId: "recruiter_free", scenario: "normal", utilization: 1 }],
    ["operate_trial", { offerId: "operate_trial", scenario: "first_month", days: offer("operate_trial").trialDays }],
    ["launch_trial", { offerId: "launch_trial", scenario: "first_month", days: offer("launch_trial").trialDays }],
    ["holiday_trial", { offerId: "holiday_trial", scenario: "first_month", days: 7 }],
    ["founding_partner", { offerId: "founding_partner" }],
  ];
  out.push(table(["Offer", "Period", "AI cost (today)", "AI cost (every lever)", "Infra", "Total subsidy (today)"], acquisition.map(([id, input]) => {
    const a = month({ ...input, basis: today });
    const c = month({ ...input, basis: optimized });
    const row = offer(id);
    const months = row.months ?? 1;
    const period = row.trialDays ? `${row.trialDays} days` : row.months ? `${row.months} months` : "1 month";
    return [row.name, period, centsText(a.aiCents * (row.trialDays ? 1 : months)), centsText(c.aiCents * (row.trialDays ? 1 : months)), centsText(a.infraCents * (row.trialDays ? 1 : months)), centsText((a.aiCents + a.infraCents) * (row.trialDays ? 1 : months))];
  })));
  out.push("");
  out.push("Trials use the first-month-with-imports scenario for the trial's days. A free Recruiter company is assumed to use all 150 of its credits; its free use stops there. Founding Partner is the Operate baseline month at no charge, for the default " + offer("founding_partner").months + " months.");
  out.push("");

  out.push("## 3. Every scenario, by plan (gross margin)");
  out.push("");
  out.push(table(["Scenario", ...PAID.flatMap((id) => [`${offer(id).name} today`, `${offer(id).name} every lever`])], SCENARIOS.map((scenario) => [scenario.label, ...PAID.flatMap((id) => [today, optimized].map((b) => bpsText(month({ offerId: id, scenario: scenario.id, basis: b }).grossMarginBps)))])));
  out.push("");

  out.push("## 4. Company percentiles (baseline month, gross margin)");
  out.push("");
  out.push(`Usage across companies on one plan is ASSUMED lognormal (σ = ${COMPANY_SIGMA}) around the baseline month. "Absorbed": Selestial pays for work above the allowance. "Packs": the company buys $50 packs for it. "Blocked": charged work stops at the allowance.`);
  out.push("");
  for (const id of PAID) {
    out.push(`**${offer(id).name}** (${n(offer(id).credits ?? 0)} credits)`);
    out.push("");
    out.push(table(["Percentile", "Credits needed", "Absorbed today", "Packs today", "Blocked today", "Blocked, every lever", "Packs, every lever + proposed card"], (Object.keys(PERCENTILES) as CompanyPercentile[]).map((p) => {
      const needed = month({ offerId: id, basis: today, percentile: p });
      return [p, n(needed.creditsNeeded), bpsText(needed.grossMarginBps), bpsText(month({ offerId: id, basis: today, percentile: p, enforcement: "packs" }).grossMarginBps), bpsText(month({ offerId: id, basis: today, percentile: p, enforcement: "blocked" }).grossMarginBps), bpsText(month({ offerId: id, basis: optimized, percentile: p, enforcement: "blocked" }).grossMarginBps), bpsText(month({ offerId: id, basis: proposed, percentile: p, enforcement: "packs" }).grossMarginBps)];
    })));
    out.push("");
  }

  out.push("## 5. Utilization of included credits (gross margin)");
  out.push("");
  const utilizations = [0.1, 0.25, 0.5, 0.75, 1];
  out.push(table(["Offer", "Basis", ...utilizations.map((u) => `${u * 100}%`)], PAID.flatMap((id) => [today, optimized, proposed].map((b) => [offer(id).name, b.label, ...utilizations.map((u) => bpsText(month({ offerId: id, basis: b, utilization: u }).grossMarginBps))]))));
  out.push("");
  out.push("At 100% every included credit is used on the plan's own work mix. Under the proposed card the same credits buy less work, so the 100% column costs less.");
  out.push("");

  out.push("## 6. Pricing scenarios A–E");
  out.push("");
  out.push("- **A**: today's prices, allowances, card and routing.");
  out.push("- **B**: today's prices and card, every optimization lever on (cost only; nothing a customer sees changes).");
  out.push("- **C**: B plus the proposed cost-weighted card (lib/billing/creditEconomics.ts), the company buying packs for work beyond its allowance.");
  out.push("- **D**: the price each target needs at today's allowance with every credit used (every lever on).");
  out.push("- **E**: the included credits each target allows at today's price with every credit used (every lever on).");
  out.push("");
  out.push(table(["Offer", "A", "B", "C (P90 company)", ...TARGET_LIST.map((t) => `D @ ${t / 100}%`), ...TARGET_LIST.map((t) => `E @ ${t / 100}%`)], PAID.map((id) => [
    offer(id).name,
    bpsText(month({ offerId: id, basis: today }).grossMarginBps),
    bpsText(month({ offerId: id, basis: optimized }).grossMarginBps),
    bpsText(month({ offerId: id, basis: proposed, percentile: "P90", enforcement: "packs" }).grossMarginBps),
    ...TARGET_LIST.map((t) => centsText(priceForTarget(id, t, optimized))),
    ...TARGET_LIST.map((t) => n(creditsForTarget(id, t, optimized))),
  ])));
  out.push("");

  out.push("## 7. Annual prepayment sensitivity (not sold today)");
  out.push("");
  out.push(table(["Offer", ...ANNUAL_DISCOUNTS_BPS.map((d) => `${d / 100}% off, today`), ...ANNUAL_DISCOUNTS_BPS.map((d) => `${d / 100}% off, every lever`)], (["launch", "operate", "expand"] as const).map((id) => {
    const price = offer(id).revenueCents!;
    return [offer(id).name, ...[today, optimized].flatMap((b) => ANNUAL_DISCOUNTS_BPS.map((d) => bpsText(month({ offerId: id, basis: b, priceCents: Math.round((price * (10_000 - d)) / 10_000) }).grossMarginBps)))];
  })));
  out.push("");

  out.push("## 8. Credit economics");
  out.push("");
  out.push("Net revenue per credit after card fees, and the most one credit's provider cost can be at each target when every credit is used:");
  out.push("");
  out.push(table(["Source", "Price", "Credits", "Net per credit", ...TARGET_LIST.map((t) => `Allowable @ ${t / 100}%`)], CREDIT_SOURCES.map((source) => [source.name, centsText(source.revenueCents), n(source.credits), `${(netPerCreditCentiCents(source) / 100).toFixed(2)}¢`, ...TARGET_LIST.map((t) => `${(allowableCostPerCreditCentiCents(source, t) / 100).toFixed(2)}¢`)])));
  out.push("");
  out.push("Cost of one unit (dollars; retries, failures, escalations and paid tools included), today and with every lever, and the whole-credit rate each needs on the $100 pack at 75%:");
  out.push("");
  const levers = optimizedAdjust();
  out.push(table(["Task", "P50 today", "P90 today", "Expected, every lever", "P90, every lever", "Rate now", "Needs today", "Needs, every lever", "Could group", "Label"], PRICED_TASKS.map((task) => {
    const a = taskCost(task, "legacy");
    const c = taskCost(task, "routed", levers.costs);
    const advA = rateAdvice(task, "legacy");
    const advC = rateAdvice(task, "routed", { costs: levers.costs });
    const usd = (value: number | null | undefined) => (value === null || value === undefined ? "unknown" : `$${value.toFixed(4)}`);
    return [TASKS[task].label, usd(a.usd?.p50), usd(a.usd?.p90), usd(c.meanUsd), usd(c.usd?.p90), advA.current ?? "unpriced", advA.floor ?? "unknown", advC.floor ?? "unknown", advC.groupOf && advC.groupOf > 1 ? `1 per ${advC.groupOf}` : "", c.label];
  })));
  out.push("");
  out.push("Credit packs: gross margin when the credits are spent on Operate's work mix, and on Expand's:");
  out.push("");
  out.push(table(["Pack", "Operate mix today", "Operate mix, every lever", "Operate mix, every lever + proposed card", "Expand mix today", "Expand mix, every lever + proposed card"], CREDIT_PACKS.map((pack) => [`$${pack.priceCents / 100} (${n(pack.credits)})`, bpsText(packMarginBps(pack.planId, today)), bpsText(packMarginBps(pack.planId, optimized)), bpsText(packMarginBps(pack.planId, proposed)), bpsText(packMarginBps(pack.planId, today, "expand")), bpsText(packMarginBps(pack.planId, proposed, "expand"))])));
  out.push("");
  const worstToday = worstTaskMarginBps(rateCard(BASELINE_CARD)!, "legacy");
  const worstProposed = worstTaskMarginBps(PROPOSED_RATE_CARDS[0], "routed", levers.costs);
  out.push(`Adverse selection (a company spending the cheapest credits only on its most expensive task, at P90 cost): today the worst is ${worstToday ? `${TASKS[worstToday.task].label} at ${bpsText(worstToday.marginBps)}` : "n/a"}; under the proposed card with every lever on, ${worstProposed ? `${TASKS[worstProposed.task].label} at ${bpsText(worstProposed.marginBps)}` : "n/a"}.`);
  out.push("");

  out.push("## 9. Infrastructure at scale");
  out.push("");
  out.push(table(["Companies", "Monthly total", "Per company", "Fixed part", "Label"], SCALE_POINTS.map((count) => {
    const infra = infrastructureMonth(count);
    return [n(count), centsText(infra.totalCents), centsText(infra.perCompanyCents), centsText(infra.fixedCents), "MEASURED + ESTIMATED + ASSUMED; Clerk and Autumn UNKNOWN"];
  })));
  out.push("");
  out.push("Every total here is incomplete: Clerk and Autumn could not be read and are not counted as zero, only left out and named.");
  out.push("");

  out.push("## 10. Free trials at volume");
  out.push("");
  const trial = month({ offerId: "operate_trial", scenario: "first_month", days: offer("operate_trial").trialDays, basis: today });
  const trialCost = trial.aiCents + trial.infraCents;
  const operateProfit = month({ offerId: "operate", basis: today }).grossProfitCents;
  out.push(table(["Trial starts a month", "Monthly subsidy (today)", "Paid conversions to recover it in one month"], [10, 50, 100, 500, 1_000, 5_000].map((count) => [n(count), centsText(trialCost * count), operateProfit > 0 ? n(Math.ceil((trialCost * count) / operateProfit)) : "never"])));
  out.push("");
  out.push(`One ${offer("operate_trial").trialDays}-day Operate trial costs about ${centsText(trialCost)} (SIMULATED). One paying Operate company's baseline month leaves ${centsText(operateProfit)} gross profit today.`);
  out.push("");

  out.push("## 11. Levers modeled");
  out.push("");
  out.push(table(["Lever", "Flag", "How"], PLATFORM_LEVERS.map((lever) => [lever.label, lever.flag, lever.how])));
  out.push("");
  out.push("Together with the billing simulator's own levers (docs/billing/07-plan-simulation.md): prompt caching at 60%, 25% shorter chat context, 35% of chat on the economical model, Quality readings decided by rules first, scans read from local text, and 20% fewer agent runs from scheduling.");
  out.push("");

  out.push("## 12. Prices used");
  out.push("");
  out.push(table(["Model tier", "Model", "Input", "Output", "Cache read", "Cache write", "Label"], modelPriceRows().map((row) => [row.tier, row.model, `$${row.input}`, `$${row.output}`, `$${row.cacheRead}`, `$${row.cacheWrite}`, row.label])));
  out.push("");
  out.push(table(["Vendor", "Item", "Price", "Unit", "Label", "Source"], [...INFRA_PRICES, ...TOOL_PRICES].map((row) => [row.vendor, row.item, centsText(row.cents), row.unit, row.label, row.source])));
  out.push("");
  out.push(`Card processing: ${bpsText(PAYMENT_FEES.percentBps)} + ${centsText(PAYMENT_FEES.fixedCents)} (${PAYMENT_FEES.label}). A billing-platform fee of ${bpsText(BILLING_PLATFORM_FEE.percentBps)} (${BILLING_PLATFORM_FEE.label}) would lower every margin above by about that much; it is not included.`);
  out.push("");
  return out.join("\n");
}

export { OFFERS, TARGETS };
export type { Offer };
