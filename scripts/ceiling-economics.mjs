#!/usr/bin/env node
/**
 * Writes the cost, margin, price, pack and lifetime tables into docs/economics/12-delivery-margin.md and
 * 13-proposed-offers.md, between their "generated" marks. It calls nothing: every figure comes from the simulator and the
 * assumptions in convex/lib/economics. All of them are PROJECTED.
 *
 *   node scripts/ceiling-economics.mjs           prints the tables
 *   node scripts/ceiling-economics.mjs --write   writes them into the two documents
 */
import { readFileSync, writeFileSync } from "node:fs";

import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const d = await jiti.import("../convex/lib/economics/delivery.ts");
const f = await jiti.import("../convex/lib/economics/forecast.ts");
const p = await jiti.import("../convex/lib/economics/proposals.ts");
const { month } = await jiti.import("../convex/lib/economics/platformSimulator.ts");
const { RATE_CARDS } = await jiti.import("../convex/lib/billing/rateCards.ts");
const { BASELINE_CARD } = await jiti.import("../convex/lib/billing/creditEconomics.ts");
const { leverAdjust, allLevers } = await jiti.import("../convex/lib/billing/simulator.ts");
const { PLATFORM_LEVERS, combine } = await jiti.import("../convex/lib/economics/levers.ts");

const usd = (value) => (value === null ? "none" : `${value < 0 ? "−" : ""}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const pct = (value) => (value === null ? "no revenue" : `${(value * 100).toFixed(1)}%`);
const table = (head, rows) => [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((row) => `| ${row.join(" | ")} |`)].join("\n");
const COUNTS = [5, 10, 25];
const SCALE = [...COUNTS, 50, 100];
const PRICES = [["recruiter", "Recruiter", [49, 59, 69]], ["launch", "Launch", [149, 179, 199]], ["operate", "Operate", [199, 249, 299, 349, 399, 449]], ["expand", "Expand", [699]]];

function margins() {
  const out = [];
  out.push("### The four fixtures", "25 identical Operate companies, $85.55 of shared bills, $12 support, $0.05 usage, one payment at 3.6% + $0.30.", table(["Price", "AI each", "Revenue", "Cost", "Delivery margin"], [[199, 42.5], [199, 50], [349, 42.5], [349, 50]].map(([priceUsd, aiUsd]) => { const row = d.cohort([{ offerId: "operate", count: 25, priceUsd, aiUsd }], { sharedUsd: 85.55 }); return [usd(priceUsd), usd(aiUsd), usd(row.revenue), usd(row.cost), pct(row.margin)]; })));
  const rows = [];
  for (const [offerId, name, prices] of PRICES) for (const priceUsd of prices) for (const companies of SCALE) {
    const row = d.offerAt({ offerId, companies, priceUsd });
    rows.push([name, usd(priceUsd), companies, usd(row.ai), pct(row.margin), ...row.rooms.map((room) => usd(room.room)), ...row.prices.map((price) => usd(price.price))]);
  }
  out.push("### Every offer, price and number of companies", "AI is an ordinary month with every efficiency lever on, held to $45. A negative room means the offer can't make that margin with no AI at all.", table(["Offer", "Price", "Companies", "AI each", "Margin", "Most AI at 65%", "at 75%", "at 80%", "Lowest price at 65%", "at 75%", "at 80%"], rows));
  const stress = [];
  for (const [offerId, name, prices] of PRICES.slice(2, 3)) for (const priceUsd of prices) stress.push([name, usd(priceUsd), ...[35, 42.5, 45, 50].map((aiUsd) => pct(d.cohort([{ offerId, count: 25, priceUsd, aiUsd }]).margin))]);
  out.push("### Operate at fixed AI costs, 25 companies", table(["Offer", "Price", "AI $35", "AI $42.50", "AI $45", "AI $50"], stress));
  const worse = [["As planned", {}], ["Fees at 4.6% + $0.30", { fees: { percent: 0.046, fixed: 0.3 } }], ["5% of revenue refunded", { refundShare: 0.05 }], ["Twice the support", { supportTimes: 2 }], ["All three", { fees: { percent: 0.046, fixed: 0.3 }, refundShare: 0.05, supportTimes: 2 }]];
  const cases = [["Recruiter $49", { offerId: "recruiter", priceUsd: 49 }], ["Recruiter $69", { offerId: "recruiter", priceUsd: 69 }], ["Launch $149", { offerId: "launch", priceUsd: 149 }], ["Operate $199", { offerId: "operate", priceUsd: 199 }], ["Operate $349", { offerId: "operate", priceUsd: 349 }]];
  out.push("### When costs go wrong, 25 companies", table(["What changes", ...cases.map(([name]) => name)], worse.map(([name, options]) => [name, ...cases.map(([, line]) => pct(d.cohort([{ ...line, count: 25 }], options).margin))])));
  const mixes = [[5, [3, 1, 1, 0]], [10, [4, 2, 3, 1]], [25, [10, 5, 7, 3]], [50, [20, 10, 17, 3]], [100, [40, 20, 37, 3]]];
  out.push("### Mixed companies, weighted by what they pay", table(["Companies", "Recruiter $69", "Launch $149", "Operate $349", "Operate $199", "Revenue", "AI", "Everything else", "Margin", "Contribution before shared bills"], mixes.map(([count, [r, l, o, e]]) => { const row = d.cohort([{ offerId: "recruiter", count: r }, { offerId: "launch", count: l }, { offerId: "operate", count: o }, { offerId: "operate_early_199", count: e }]); return [count, r, l, o, e, usd(row.revenue), usd(row.ai), usd(row.nonAi), pct(row.margin), usd(row.contribution)]; })));
  const demand = [];
  for (const basis of ["today", "optimized"]) for (const [offerId, name] of PRICES) for (const load of d.LOADS) { const row = d.underLimit(d.demandOf(offerId, load.id, d.basisOf(basis)), d.OPERATING_USD); demand.push([basis === "today" ? "Today" : "Levers on", name, load.label, usd(row.demandUsd), usd(row.blockedUsd), usd(row.spentUsd), usd(row.deferredUsd), pct(row.completedShare), pct(row.firstCompletedShare)]); }
  out.push("### What companies want, and what $45 delivers", "“Refused” is work whose highest price couldn't be proven : none since December 31, 2026. It isn't a saving. “Waited for by someone” is chat, replies and incoming messages.", table(["Routing", "Offer", "Month", "Wanted", "Refused", "Spent", "Put off", "Work done", "Of what someone waits for"], demand));
  // One lever at a time, then together: they overlap, so they don't add up.
  const base = month({ offerId: "operate", basis: d.basisOf("today") }).aiCents / 100;
  const { route, card } = d.basisOf("optimized");
  const single = (adjust, how = "legacy") => month({ offerId: "operate", basis: { id: "x", label: "x", route: how, card, adjust } }).aiCents / 100;
  const levers = [["Cheaper first model for routine work (routing flags)", single({}, "routed")], ...PLATFORM_LEVERS.map((lever) => [lever.label, single(lever.adjust())])];
  if (typeof allLevers === "function") levers.push(["The billing simulator's levers (caching, shorter context, chat first tier)", single(allLevers())]);
  levers.push(["All together", month({ offerId: "operate", basis: d.basisOf("optimized") }).aiCents / 100]);
  out.push("### Each efficiency change on its own, an ordinary Operate month", "The same work is done in every row, except that agent runs fall from 700 to 532 where the check before a daily look finds nothing to do.", table(["Change", "AI cost", "Saved"], [["Today", usd(base), ""], ...levers.map(([name, value]) => [name, usd(value), usd(base - value)])]));
  void route; void combine; void leverAdjust;
  return out.join("\n\n");
}

function offers() {
  const out = [];
  const judged = p.PROPOSED_OFFERS.map((row) => p.judge(row));
  const role = { keep: "Keep", recommended: "Recommended", alternative: "Alternative", price_test: "Price test" };
  out.push("### Each offer", `Judged at ${p.JUDGED_AT} companies with every lever on.`, table(["Offer", "Price", "Role", "AI limit", "Ordinary AI", "Margin", "After the starting price", "At its limit", "Ordinary month done", "Heavy month done", "All credits done", "Verdict"], judged.map((row) => [row.name, usd(row.path.startUsd), role[row.role], usd(row.limitUsd), usd(row.ordinaryAiUsd), pct(row.margin), row.laterMargin === null ? "same" : pct(row.laterMargin), pct(row.marginAtLimit), pct(row.ordinaryDone), pct(row.heavyDone), pct(row.fullCreditsDone), `**${row.verdict}**`])));
  const operate = p.PROPOSED_OFFERS.filter((row) => ["help", "199x3", "operate_early_kept", "operate_early_199_kept"].includes(row.id));
  const life = [];
  for (const row of operate) for (const churn of f.CHURNS) {
    const calm = f.forecast({ path: row.path, aiUsd: 39, offerId: "operate", churn });
    const step = f.forecast({ path: row.path, aiUsd: 39, offerId: "operate", churn, stepUpLoss: f.STEP_UP_LOSS });
    const cac = f.mostCacUsd(step);
    life.push([row.name, `${churn * 100}%`, usd(calm.revenueUsd), usd(calm.contributionUsd), usd(step.revenueUsd), usd(step.contributionUsd), usd(step.months[2].totalUsd), usd(cac.usd)]);
  }
  out.push("### Operate over 36 months, per new customer", "Contribution is after AI, support, usage and fees, before shared bills. The step-up loss is 15% of customers leaving in the month the price rises.", table(["Offer", "Leaves each month", "Revenue", "Contribution", "Revenue with step-up loss", "Contribution with it", "Contribution by month 3", "Most to spend winning one"], life));
  const survive = operate.map((row) => f.forecast({ path: row.path, aiUsd: 39, offerId: "operate", churn: 0.05, stepUpLoss: f.STEP_UP_LOSS }));
  out.push("### Month by month at 5% leaving, with the step-up loss", "Of 100 customers: how many are left, and total contribution so far.", table(["Month", ...operate.map((row) => row.name)], Array.from({ length: 36 }, (_, i) => [i + 1, ...survive.map((row) => `${(row.months[i].surviving * 100).toFixed(1)} left, ${usd(row.months[i].totalUsd * 100)}`)])));
  const today = RATE_CARDS.find((card) => card.version === BASELINE_CARD);
  const packs = (name, card, basis) => p.packChecks(card, d.basisOf(basis)).map((row) => [name, usd(row.priceUsd), row.credits, pct(row.mixMargin), `${pct(row.worst.margin)} (${row.worst.task.replaceAll("_", " ")})`, row.losing.map((task) => task.replaceAll("_", " ")).join(", ") || "none", usd(row.mixAiUsd), row.fitsBesideOrdinaryOperate ? "yes" : "no"]);
  out.push("### Credit packs", table(["Rates and routing", "Pack", "Credits", "Ordinary mix", "All on the dearest work", "Work that loses money", "AI if all used", "Fits this month beside ordinary Operate use"], [...packs("Today's rates, today's routing", today, "today"), ...packs("Today's rates, levers on", today, "optimized"), ...packs("Proposed rates, levers on", p.PROPOSED_CARD, "optimized")]));
  const rates = p.creditCosts(p.PROPOSED_CARD).map((row) => [row.task.replaceAll("_", " "), today.rates[row.task] ?? "not priced", row.credits, `$${row.costUsd.toFixed(4)}`, `$${(row.costUsd / Math.max(1, today.rates[row.task] ?? 1)).toFixed(4)}`, `$${row.perCreditUsd.toFixed(4)}`]);
  out.push("### Credit rates", table(["Work", "Credits now", "Credits proposed", "Costs Selestial", "Per credit now", "Per credit proposed"], rates));
  out.push("### Months that bring in nothing", table(["Offer", "Ordinary AI", "Proposed limit", "Most it can cost", ...[10, 20, 30, 50].map((share) => `Per customer won at ${share}%`)], p.SUBSIDY_LIMITS.map((row) => { const wanted = d.demandOf(row.id).filter((task) => !d.BLOCKED_TASKS.has(task.task)).reduce((sum, task) => sum + task.usd, 0); const at = (conversion) => d.trialSubsidy({ aiUsd: Math.min(wanted, row.limitUsd), supportUsd: row.supportUsd, conversion }); return [row.name, usd(wanted), usd(row.limitUsd), usd(d.trialSubsidy({ aiUsd: row.limitUsd, supportUsd: row.supportUsd, conversion: 1 }).perTrial), ...[0.1, 0.2, 0.3, 0.5].map((share) => usd(at(share).perCustomer))]; })));
  return out.join("\n\n");
}

const START = "<!-- generated by scripts/ceiling-economics.mjs -->";
const END = "<!-- end of generated part -->";
for (const [file, text] of [["docs/economics/12-delivery-margin.md", margins()], ["docs/economics/13-proposed-offers.md", offers()]]) {
  if (!process.argv.includes("--write")) {
    console.log(`\n# ${file}\n\n${text}`);
    continue;
  }
  const now = readFileSync(file, "utf8");
  const [from, to] = [now.indexOf(START), now.indexOf(END)];
  if (from < 0 || to < from) throw new Error(`${file} has no generated part.`);
  writeFileSync(file, `${now.slice(0, from + START.length)}\n\n${text}\n\n${now.slice(to)}`);
}
