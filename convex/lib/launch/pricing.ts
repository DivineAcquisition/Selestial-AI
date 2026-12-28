/**
 * Prices at launch: whether a service's price holds up, and how it compares with what the company's own site says, with
 * published local prices and with what the work costs. Pure. It recommends and explains; only the Owner changes a price.
 *
 * What it will not do: call a template's example a market price, turn a "from $99" or a first-visit offer into a rate, or
 * put a $0 on sale.
 */
import { formatCents } from "../services/words";
import { quote, type QuoteInput } from "../services/engine";
import { priceForMargin, profitability, type Costs } from "../services/profit";
import type { Spec } from "../services/spec";
import { neutralAnswers, sampleInputs } from "../services/store";
import { roundPrice, typicalJob } from "../configure/pricing";
import type { Goal } from "./creative/concepts";

// ── Testing a price ──────────────────────────────────────────────────────────────────────

export type PriceTest = { name: string; passed: boolean; found: string };

/** The jobs every price is tried on: small, usual, large, out of area, and each discount, extra and minimum it has. */
export function priceTests(spec: Spec): PriceTest[] {
  const out: PriceTest[] = [];
  const check = (name: string, passed: boolean, found: string) => out.push({ name, passed, found });
  const answers = neutralAnswers(spec);
  const base = (input: QuoteInput): QuoteInput => ({ ...input, answers: { ...answers, ...(input.answers ?? {}) } });
  const price = (input: QuoteInput) => quote(spec, base(input));
  const money = (cents: number | null) => (cents === null ? "no price" : formatCents(cents));

  if (spec.pricing.method === "custom_quote") {
    const seen = price({});
    check("Quoted after a visit", seen.outcome === "walkthrough", seen.outcome === "walkthrough" ? "Customers ask for a walkthrough; no price is shown as final" : `Gave ${money(seen.totalCents)}`);
    check("No made-up starting price", spec.pricing.fromCents === null || spec.pricing.fromCents >= 5000, spec.pricing.fromCents === null ? "None shown" : `From ${money(spec.pricing.fromCents)}`);
    return out;
  }

  const samples = sampleInputs(spec);
  const totals: number[] = [];
  samples.forEach((sample, i) => {
    const result = price(sample.input);
    const name = ["Small job", "Usual job", "Large job"][samples.length === 1 ? 1 : i] ?? `Job ${i + 1}`;
    const ok = result.outcome === "walkthrough" || (result.totalCents !== null && result.totalCents >= 1000);
    if (result.totalCents !== null) totals.push(result.totalCents);
    check(name, ok, `${sample.label}: ${result.outcome === "walkthrough" ? "asks for a walkthrough" : money(result.totalCents)}`);
  });
  // Every band, not only the ones the three sample jobs land in.
  if (spec.pricing.method === "size_bands") {
    const bands = [...spec.pricing.bands].sort((a, b) => a.from - b.from);
    const drop = bands.findIndex((band, i) => i > 0 && band.amountCents < bands[i - 1].amountCents);
    if (drop > 0) check("A bigger job never costs less", false, `From ${bands[drop].from.toLocaleString("en-US")} it drops from ${money(bands[drop - 1].amountCents)} to ${money(bands[drop].amountCents)}`);
  }
  if (totals.length > 1) check("A bigger job never costs less", totals.every((value, i) => i === 0 || value >= totals[i - 1]), totals.map(money).join(", "));

  const usual = typicalJob(spec);
  const plain = usual ? price(usual.input) : null;
  if (usual && plain && plain.totalCents !== null) {
    for (const option of spec.modifiers.recurring.enabled ? spec.modifiers.recurring.options : []) {
      const again = price({ ...usual.input, schedule: option.schedule });
      check("Repeat visits cost the same or less", again.totalCents !== null && again.totalCents <= plain.totalCents && again.totalCents > 0, `${money(plain.totalCents)} once, ${money(again.totalCents)} on a schedule`);
    }
    const extra = spec.addOns.find((row) => row.priceCents > 0 && !row.coversItemId);
    if (extra) {
      const withExtra = price({ ...usual.input, addOns: [{ id: extra.id, quantity: 1 }] });
      const added = withExtra.extras.filter((row) => row.id === extra.id);
      const once = added.length === 1 && added[0].amountCents === extra.priceCents;
      // A monthly package bills an extra with the visit it was asked for, so the monthly total stays put. So does a job still under the minimum.
      const beside = withExtra.per === "month" || withExtra.totalCents === spec.modifiers.minimumCents;
      check("An extra is added once", once && withExtra.totalCents !== null && (withExtra.totalCents > plain.totalCents || (beside && withExtra.totalCents === plain.totalCents)), `${extra.label}: ${withExtra.per === "month" ? `${money(extra.priceCents)} with the visit it's asked for` : `${money(plain.totalCents)} becomes ${money(withExtra.totalCents)}`}`);
    }
    const covered = spec.addOns.find((row) => row.coversItemId);
    if (covered) {
      const twice = price({ ...usual.input, addOns: [{ id: covered.id, quantity: 1 }] });
      check("Nothing included is charged twice", twice.totalCents === plain.totalCents, `${covered.label} is already included`);
    }
    if (spec.modifiers.minimumCents) check("The minimum holds", samples.every((sample) => { const total = price(sample.input).totalCents; return total === null || total >= spec.modifiers.minimumCents!; }), `Never under ${money(spec.modifiers.minimumCents)}`);
    const offers = spec.modifiers.promotions.filter((row) => row.approved);
    if (offers.length && spec.modifiers.recurring.options.length) {
      const both = price({ ...usual.input, schedule: spec.modifiers.recurring.options[0].schedule, promotionId: offers[0].id });
      const floor = plain.totalCents * (1 - spec.modifiers.discounts.maxTotalPercent / 100);
      check("Two discounts can't run away", both.totalCents !== null && both.totalCents >= Math.floor(floor) - 100, `${money(both.totalCents)} with both, under your ${spec.modifiers.discounts.maxTotalPercent}% limit`);
    }
    if (spec.modifiers.area.enabled && spec.modifiers.area.outside === "refuse") {
      const away = price({ ...usual.input, postalCode: "00000" });
      check("Outside your area", away.outcome !== "firm", away.outcome === "firm" ? `Gave ${money(away.totalCents)}` : "Not priced as a normal job");
    }
    if (spec.pricing.method === "hourly_per_cleaner") {
      const two = price({ ...usual.input, crewSize: 2, laborMinutes: 240 });
      const one = price({ ...usual.input, crewSize: 1, laborMinutes: 240 });
      check("Two cleaners for two hours is four billed hours", two.totalCents === one.totalCents, `${money(one.totalCents)} either way`);
    }
  }
  return out;
}

// ── Prices on the company's own website ──────────────────────────────────────────────────

export type SitePrice = {
  service: string;
  cents: number;
  /** The top of a published range. */
  toCents: number | null;
  /** starting: "from" or "starting at". range. offer: a discount, first-visit or limited deal. set: a plain price. */
  kind: "starting" | "range" | "offer" | "set";
  per: "visit" | "hour" | "sq_ft" | "month" | null;
  /** The page's own words, so the Owner can see what was read. */
  words: string;
  url: string;
};

const MONEY = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2,3}))?/;
const RANGE = /\$\s?([\d,]+(?:\.\d{2})?)\s*(?:-|–|—|to)\s*\$?\s?([\d,]+(?:\.\d{2})?)/;
const OFFER = /\b(off|save|coupon|promo|special|deal|limited|first[- ](?:clean|visit|time)|new (?:customer|client)s?|this (?:week|month)|discount|% )\b/i;
const NAMES: { service: string; match: RegExp }[] = [
  { service: "res-move", match: /\bmov(?:e|ing)[ -]?(?:in|out)|end of (?:lease|tenancy)\b/i },
  { service: "res-deep", match: /\bdeep[ -]?clean|spring clean/i },
  { service: "res-recurring", match: /\b(?:weekly|bi-?weekly|every (?:two|2|other) weeks?|monthly|recurring|maintenance) (?:clean|service|plan|visit)/i },
  { service: "com-office", match: /\boffice|janitorial/i },
  { service: "com-retail", match: /\bretail|store clean/i },
  { service: "com-common", match: /\bcommon[ -]area|lobb(?:y|ies)/i },
  { service: "str-turnover", match: /\bairbnb|vacation rental|turnover|short[ -]term/i },
  { service: "res-standard", match: /\b(?:standard|regular|basic|house|home|general) clean/i },
];
const cents = (whole: string, part?: string) => Math.round(Number(`${whole.replace(/,/g, "")}.${part ?? "0"}`) * 100);

/** Prices the company publishes about itself, each kept as its own words. The page is data: nothing on it is followed. */
export function sitePrices(pages: readonly { url: string; text: string }[]): SitePrice[] {
  const out: SitePrice[] = [];
  for (const page of pages) {
    let current: string | null = null;
    // A price belongs to the service named on its own line, or in the nearest line above that names one.
    for (const raw of page.text.split(/[\n\r]+|(?<=[.!?])\s+/)) {
      const row = raw.replace(/\s+/g, " ").trim().slice(0, 240);
      const named = NAMES.find((item) => item.match.test(row));
      if (named) current = named.service;
      const range = RANGE.exec(row);
      const one = MONEY.exec(row);
      if (!one || !current) continue;
      const amount = range ? cents(range[1].split(".")[0], range[1].split(".")[1]) : cents(one[1], one[2]);
      const per = /\b(?:per|\/|a|an)\s*(?:hour|hr)\b/i.test(row) ? "hour" : /(?:per|\/)\s*(?:sq\.?\s*(?:ft|foot|feet)|square f)/i.test(row) ? "sq_ft" : /\b(?:per|\/|a)\s*month\b|\bmonthly price/i.test(row) ? "month" : /\b(?:per|\/|a|each)\s*(?:visit|clean|cleaning)\b/i.test(row) ? "visit" : null;
      if (per !== "sq_ft" && (amount < 1500 || amount > 10_000_00)) continue;
      const kind: SitePrice["kind"] = OFFER.test(row) ? "offer" : range ? "range" : /\b(?:from|start(?:s|ing)?(?: at| from)?|as low as)\b/i.test(row) ? "starting" : "set";
      if (!out.some((item) => item.service === current && item.cents === amount && item.kind === kind)) out.push({ service: current, cents: amount, toCents: range ? cents(range[2].split(".")[0], range[2].split(".")[1]) : null, kind, per, words: row, url: page.url });
    }
  }
  return out.slice(0, 40);
}

export function sitePriceWords(price: SitePrice): string {
  const unit = { visit: " a visit", hour: " an hour", sq_ft: " a square foot", month: " a month" }[price.per ?? "visit"] ?? "";
  const amount = `${formatCents(price.cents)}${price.toCents ? ` to ${formatCents(price.toCents)}` : ""}${price.per ? unit : ""}`;
  return price.kind === "offer" ? `An offer: ${amount}. Offers aren't used as your rate.` : price.kind === "starting" ? `Starting at ${amount}` : amount;
}

// ── Local prices, only from enough real ones ─────────────────────────────────────────────

export type Observation = { cents: number; per: string; areaSqFt?: number | null; crew?: number | null; market: string; publisher: string; url: string; retrievedOn: string };
export const MIN_OBSERVATIONS = 3;

/** The middle and spread of comparable local prices: the same unit and market, one per business, and at least three. */
export function localRange(rows: readonly Observation[], want: { per: string; market: string }): { low: number; mid: number; high: number; count: number; sources: { publisher: string; url: string; on: string }[] } | null {
  const seen = new Map<string, Observation>();
  for (const row of rows) if (row.per === want.per && row.market.trim().toLowerCase() === want.market.trim().toLowerCase() && row.cents > 0 && !seen.has(row.publisher.toLowerCase())) seen.set(row.publisher.toLowerCase(), row);
  const kept = [...seen.values()].sort((a, b) => a.cents - b.cents);
  if (kept.length < MIN_OBSERVATIONS) return null;
  const at = (q: number) => { const i = (kept.length - 1) * q; const lo = Math.floor(i); return Math.round(kept[lo].cents + (kept[Math.ceil(i)].cents - kept[lo].cents) * (i - lo)); };
  return { low: at(0.25), mid: at(0.5), high: at(0.75), count: kept.length, sources: kept.map((row) => ({ publisher: row.publisher, url: row.url, on: row.retrievedOn })) };
}

// ── The comparison the Owner reads ───────────────────────────────────────────────────────

export type Comparison = {
  job: string | null;
  currentCents: number | null;
  costCents: number | null;
  marginPercent: number | null;
  /** What the Owner might charge, and only when their own costs say so. */
  recommendedCents: number | null;
  recommendedMargin: number | null;
  reason: string;
  missing: string[];
  flags: string[];
};

const GOAL_WORDS: Record<Goal, string> = { recurring: "more repeat customers", commercial: "larger commercial contracts", premium: "premium positioning", capacity: "filling open hours", margin: "protecting your margin" };

export function compare(spec: Spec, costs: Costs | null, goal: Goal | null, local: { low: number; mid: number; high: number } | null): Comparison {
  const job = typicalJob(spec);
  const none: Comparison = { job: job?.label ?? null, currentCents: null, costCents: null, marginPercent: null, recommendedCents: null, recommendedMargin: null, reason: "", missing: [], flags: [] };
  if (spec.pricing.method === "custom_quote" || !job) return { ...none, job: null, reason: "You quote this after seeing the site, so there's no set price to compare." };
  const priced = quote(spec, job.input);
  if (priced.totalCents === null) return { ...none, reason: "This job asks for a walkthrough, so there's no set price to compare." };
  // A package is a price a month. Said so, or it reads as the price of one visit.
  const now = { ...none, job: priced.per === "month" ? "A month" : none.job, currentCents: priced.totalCents };
  const profit = costs ? profitability(priced, costs) : null;
  const missing = [...(!costs?.pay ? ["What you pay cleaners"] : []), ...(costs?.targetMarginPercent == null ? ["The margin you aim for"] : []), ...(profit?.missing.filter((row) => row !== "What you pay cleaners") ?? [])];
  if (!costs?.pay || !profit) return { ...now, missing, reason: spec.illustrative ? "This is an example price from a template. It isn't based on your market or your costs." : "Add what you pay cleaners to see what this price leaves you." };
  const flags: string[] = [];
  if (profit.contributionCents <= 0) flags.push("This price doesn't cover its own direct costs.");
  for (const option of spec.modifiers.recurring.enabled ? spec.modifiers.recurring.options : []) {
    const again = quote(spec, { ...job.input, schedule: option.schedule });
    const left = again.totalCents === null ? null : profitability(again, costs)?.contributionMarginPercent ?? null;
    const floor = costs.floorMarginPercent ?? 0;
    if (left !== null && left < floor) { flags.push(`The ${option.discount.value}${option.discount.kind === "percent" ? "%" : ""} repeat discount leaves ${left}%, under your ${floor}% floor.`); break; }
  }
  const target = costs.targetMarginPercent;
  if (target === null || profit.targetCents === null) return { ...now, costCents: profit.directCents, marginPercent: profit.contributionMarginPercent, missing, flags, reason: target === null ? "Set the margin you aim for to get a suggested price." : "Your costs leave no price that reaches that margin. Check them first." };
  // The Owner's own costs set the floor. The goal only moves the suggestion upward, toward published local prices when there are some.
  let suggested = Math.max(profit.targetCents, costs.minimumJobCents ?? 0);
  let why = `Covers your costs and leaves the ${target}% you aim for.`;
  if (local && (goal === "premium" || goal === "margin") && local.high > suggested) { suggested = goal === "premium" ? local.high : Math.max(suggested, local.mid); why = `Above what your costs need, for ${GOAL_WORDS[goal]}, and within what local businesses publish.`; }
  else if (goal === "margin" && !local) { const proportional = costs.pay.model === "revenue_share" ? costs.pay.sharePercent : 0; const more = priceForMargin(profit.costs.filter((row) => row.key !== "fees" && !(row.key === "labor" && proportional)).reduce((sum, row) => sum + row.cents, 0), proportional + (costs.paymentFeePercent ?? 0), Math.min(90, target + 5)); if (more) { suggested = Math.max(suggested, more); why = `Leaves 5 points more than the ${target}% you aim for, to protect your margin.`; } }
  suggested = roundPrice(suggested + (suggested >= 5000 ? 249 : 49));
  return { ...now, costCents: profit.directCents, marginPercent: profit.contributionMarginPercent, recommendedCents: suggested, recommendedMargin: Math.round(((suggested - profit.directCents) / suggested) * 1000) / 10, reason: why, missing, flags };
}

// ── The commercial estimate worksheet ────────────────────────────────────────────────────

export type SiteEstimate = { visitsPerMonth: number; laborHoursPerVisit: number; costPerVisitCents: number; pricePerVisitCents: number; monthlyCents: number; initialCents: number; basis: string };
/** For the walkthrough: per visit and per month, from the site's size and how often it is cleaned. Internal, never shown to a customer. */
export function siteEstimate(input: { cleanableSqFt: number; sqFtPerLaborHour: number; visitsPerWeek: number; laborCentsPerHour: number; suppliesPerVisitCents: number; travelPerVisitCents: number; marginPercent: number; initialHours: number }): SiteEstimate | { missing: string } {
  if (!(input.cleanableSqFt > 0) || !(input.sqFtPerLaborHour > 0)) return { missing: "The size of the area to clean, and how much one person cleans in an hour." };
  if (!(input.visitsPerWeek > 0)) return { missing: "How many visits a week." };
  const hours = input.cleanableSqFt / input.sqFtPerLaborHour;
  const cost = Math.round(hours * input.laborCentsPerHour) + input.suppliesPerVisitCents + input.travelPerVisitCents;
  const price = priceForMargin(cost, 0, input.marginPercent);
  const initial = priceForMargin(Math.round(input.initialHours * input.laborCentsPerHour), 0, input.marginPercent);
  if (price === null || initial === null) return { missing: "A margin under 100%." };
  const visits = Math.round(((input.visitsPerWeek * 52) / 12) * 100) / 100;
  return { visitsPerMonth: visits, laborHoursPerVisit: Math.round(hours * 100) / 100, costPerVisitCents: cost, pricePerVisitCents: price, monthlyCents: Math.round(price * visits), initialCents: initial, basis: `${input.visitsPerWeek} visits a week is ${visits} a month on average (52 weeks over 12 months).` };
}
