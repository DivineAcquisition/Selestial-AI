/**
 * The booking flow's rules, as pure functions shared by the server, the public page and the builder's
 * preview. No clock, no database, no randomness: the same facts give the same answer everywhere.
 *
 *  - Size cards are derived from the offered services' published pricing, so a card always means a
 *    price the engine can give. A label is the owner's; the numbers behind it are never.
 *  - A quote input is built from the session's facts. The price itself always comes from the one
 *    pricing engine (convex/lib/services/engine.ts).
 *  - The steps a session has are worked out from the mode, the services and the facts, so progress
 *    ("02/05") always counts the steps this customer will actually see.
 *  - Confirmation checks every requirement separately and says what is missing.
 */
import { quote as runQuote, type Quote, type QuoteInput } from "../services/engine";
import { chosenSpaces } from "../services/spaces";
import type { Schedule, Spec } from "../services/spec";
import { conditionHolds, STEP_LABELS, type BookingMode, type CustomQuestion, type Definition, type StepId } from "./definition";
import { dueNow, paymentFor } from "./settings";
import type { PairOffer } from "./pairs";
import type { PaymentPolicy } from "./schema";

// ── Sizes ───────────────────────────────────────────────────────────────────────────────────────────

export type HomeFacts = { sizeKey?: string; area?: number; /** The top of the chosen range, when it has one. */ areaTo?: number; /** `area` is the size they typed, not where their range starts. */ exact?: boolean; bedrooms?: number; bathrooms?: number; halfBaths?: number; units?: number; beds?: number };

export type SizeCard = { key: string; label: string; sublabel: string; facts: HomeFacts; customQuote: boolean };

export type SizePlan = {
  /** "cards": illustrated cards. "area": an exact size is asked. "rooms": bedrooms and bathrooms. "none": no size is needed. */
  area:
    | {
        kind: "cards";
        unit: "sq_ft" | "sq_m";
        cards: SizeCard[];
        customQuoteFrom: number | null;
        /** No service here has its own sizes, so these are the usual ones (DEFAULT_SIZES). They change no price. */
        usual: boolean;
        /** Services priced by the square foot: the exact size can be typed under the ranges, and prices them exactly. */
        exactFor: string[];
      }
    | { kind: "input"; unit: "sq_ft" | "sq_m" }
    | null;
  rooms: boolean;
  beds: boolean;
  /** What services priced by the unit count ("room"), and which they are. Required only when every service is one of them. */
  units: { word: string; required: boolean; services: string[] } | null;
  /** Something must be asked on the size step. */
  needed: boolean;
};

const fmt = (n: number) => n.toLocaleString("en-US");
const unitWord = (unit: "sq_ft" | "sq_m") => (unit === "sq_ft" ? "sq ft" : "m²");

/**
 * The square-foot ranges a form asks with when none of its services has its own: 0–999, 1,000–1,500, then every 500 up to
 * 5,000, and larger. They are the ones Novara Cleaning's own site uses (its src/lib/pricing.ts). Each number starts a range.
 */
const DEFAULT_SIZES = [0, 1000, 1501, 2001, 2501, 3001, 3501, 4001, 4501, 5001] as const;

/** Cleaning somewhere people live, whose size the crew plans by. A clean sold by the item, the room or the square foot isn't one. */
const asksSize = (s: Spec) => (s.category === "residential" || s.category === "short_term_rental") && !["per_unit", "spaces", "per_area"].includes(s.pricing.method);

/**
 * The size step for a set of published services. Every home is asked its square feet, as a range. The ranges are the
 * union of the services' own size bands, so a card falls inside exactly one band of each and prices exactly; a form
 * without any uses the usual ones, which change no price. A service priced per square foot reads the number typed under the
 * ranges, or the top of the range. A form with nothing else has the number typed instead.
 */
export function sizePlan(specs: Spec[], labels: Definition["sizes"]["labels"], customQuoteAboveArea: number | null): SizePlan {
  const banded = specs.filter((s) => s.pricing.method === "size_bands") as (Spec & { pricing: Extract<Spec["pricing"], { method: "size_bands" } > })[];
  const byArea = specs.filter((s) => s.pricing.method === "per_area");
  const rooms = specs.some((s) => s.pricing.method === "bed_bath");
  const beds = specs.some((s) => s.str?.enabled === true);
  const counted = specs.filter((s) => s.pricing.method === "per_unit");
  const words = [...new Set(counted.map((s) => (s.pricing.method === "per_unit" ? s.pricing.unitWord : "")))];
  const units = counted.length ? { word: words.length === 1 ? words[0]! : "unit", required: counted.length === specs.length, services: counted.map((s) => s.name) } : null;
  let area: SizePlan["area"] = null;
  const unit = (banded[0]?.pricing.unit ?? (specs.find((s) => s.pricing.method === "per_area")?.pricing as { unit?: "sq_ft" | "sq_m" } | undefined)?.unit) ?? "sq_ft";
  const mixed = [...banded, ...byArea].some((s) => (s.pricing as { unit: string }).unit !== unit);
  const usual = !banded.length && unit === "sq_ft" && specs.some(asksSize);
  if (mixed || (byArea.length && !banded.length && !usual)) {
    area = { kind: "input", unit };
  } else if (banded.length || usual) {
    const points = new Set<number>(usual ? DEFAULT_SIZES : []);
    let top: number | null = null;
    for (const s of banded) {
      let serviceTop = 0;
      for (const band of s.pricing.bands) {
        points.add(band.from);
        if (band.to !== null) points.add(band.to);
        serviceTop = band.to === null ? Infinity : Math.max(serviceTop, band.to);
      }
      if (serviceTop !== Infinity) top = top === null ? serviceTop : Math.min(top, serviceTop);
    }
    const limit = customQuoteAboveArea !== null ? (top === null ? customQuoteAboveArea : Math.min(top, customQuoteAboveArea)) : top;
    const sorted = [...points].filter((p) => limit === null || p < limit).sort((a, b) => a - b);
    const cards: SizeCard[] = [];
    for (let i = 0; i < sorted.length; i += 1) {
      const from = sorted[i];
      const to = i + 1 < sorted.length ? sorted[i + 1] : limit;
      const key = `area-${from}-${to ?? "up"}`;
      const own = labels.find((l) => l.key === key);
      const label = from === 0 && to !== null ? `Under ${fmt(to)} ${unitWord(unit)}` : to === null ? `${fmt(from)}+ ${unitWord(unit)}` : `${fmt(from)}–${fmt(to - 1)} ${unitWord(unit)}`;
      cards.push({ key, label: own?.label || label, sublabel: own?.sublabel ?? "", facts: { sizeKey: key, area: Math.max(from, 1), ...(to !== null ? { areaTo: to - 1 } : {}) }, customQuote: false });
    }
    if (limit !== null) {
      const key = `area-${limit}-custom`;
      const own = labels.find((l) => l.key === key);
      cards.push({ key, label: own?.label || `${fmt(limit)}+ ${unitWord(unit)}`, sublabel: own?.sublabel ?? "", facts: { sizeKey: key, area: limit }, customQuote: true });
    }
    area = { kind: "cards", unit, cards: cards.filter((c) => !c.customQuote), customQuoteFrom: limit, usual, exactFor: byArea.map((s) => s.name) };
  }
  return { area, rooms, beds, units, needed: Boolean(area) || rooms || beds || units !== null };
}

/** The room counts shown as buttons. 0 is a studio. A larger home types its own number, so nobody is priced as "6+". */
export const BEDROOM_CHOICES = [0, 1, 2, 3, 4, 5] as const;
export const BATHROOM_CHOICES = [1, 1.5, 2, 2.5, 3, 3.5, 4] as const;
export const ROOM_LIMITS = { bedrooms: 20, bathrooms: 20 } as const;

/** Whole and half bathrooms: 0 to 20, by halves. */
export const bathroomsOk = (total: number) => Number.isFinite(total) && total >= 0 && total <= ROOM_LIMITS.bathrooms && Number.isInteger(total * 2);

/** The number a customer chose, from what is kept of it: two and one half bath is 2.5, and none is none. */
export const bathroomsOf = (home: Pick<HomeFacts, "bathrooms" | "halfBaths">): number | undefined => (home.bathrooms === undefined ? undefined : home.bathrooms + (home.halfBaths ?? 0) * 0.5);

export function bathroomFacts(value: number): Pick<HomeFacts, "bathrooms" | "halfBaths"> {
  const full = Math.floor(value);
  return { bathrooms: full, halfBaths: value - full >= 0.5 ? 1 : 0 };
}

/** The card a typed size belongs to: the last one that starts at or below it. */
export function cardFor(cards: SizeCard[], area: number): SizeCard | undefined {
  return cards.findLast((card) => card.facts.area! <= area);
}

/** The square feet a price per square foot counts: the number typed, or the top of the range chosen. None for an open-ended range. */
const pricedArea = (home: HomeFacts) => (home.exact || home.sizeKey === undefined ? home.area : home.areaTo);

/**
 * Whether the size facts answer everything the plan asks. `forPrice`: only what a price needs, so a booking started before
 * its form asked for square feet can still be finished.
 */
export function sizeComplete(plan: SizePlan, home: HomeFacts, forPrice = false): boolean {
  const usual = plan.area?.kind === "cards" && plan.area.usual && !plan.area.exactFor.length;
  if (plan.area && home.area === undefined && !(forPrice && usual)) return false;
  // "5,001+" has no top to price a square foot from.
  if (plan.area?.kind === "cards" && plan.area.exactFor.length && home.sizeKey?.endsWith("-up") && pricedArea(home) === undefined) return false;
  if (plan.rooms && (home.bedrooms === undefined || home.bathrooms === undefined)) return false;
  if (plan.beds && home.beds === undefined) return false;
  if (plan.units?.required && home.units === undefined) return false;
  return true;
}

/**
 * True when the chosen size is past what can be priced online: the request flow takes over. A focused clean doesn't
 * depend on the size of the home, only on the spaces chosen, so a large home can still book one.
 */
export function sizeNeedsRequest(plan: SizePlan, home: HomeFacts, customQuoteAboveArea: number | null, spec?: Pick<Spec, "pricing">): boolean {
  if (home.area === undefined || spec?.pricing.method === "spaces") return false;
  if (customQuoteAboveArea !== null && home.area >= customQuoteAboveArea) return true;
  // The other services' largest size. One priced by the square foot has its own limit.
  if (spec?.pricing.method !== "per_area" && plan.area?.kind === "cards" && plan.area.customQuoteFrom !== null && home.area >= plan.area.customQuoteFrom) return true;
  return false;
}

// ── What a service asks ──────────────────────────────────────────────────────────────────────────────

type Asked = Spec["questions"][number];

/** A service's question the size step already answered ("Home size (sq ft)"), so nobody is asked twice. */
export function sizeAnswer(spec: Spec, q: Pick<Asked, "kind" | "label">, home: HomeFacts): number | undefined {
  if (q.kind !== "number") return undefined;
  const label = q.label.trim().toLowerCase();
  if (/\bsq\.? ?(ft|feet|foot|m)\b|square (f(ee|oo)t|met(er|re)s?)|m²/.test(label)) return home.area;
  if (/^(number of |how many )?bed ?rooms?\b/.test(label)) return home.bedrooms;
  if (/^(number of |how many )?bath ?rooms?\b/.test(label)) return home.bathrooms === undefined ? undefined : home.bathrooms + (home.halfBaths ?? 0) * 0.5;
  if (/^(number of |how many )?beds\b/.test(label)) return home.beds;
  if (spec.pricing.method === "per_unit" && (/\b(units?|loads?)\b/.test(label) || label.includes(spec.pricing.unitWord.toLowerCase()))) return home.units;
  return undefined;
}

const DETAIL_TYPE = { number: "number", choice: "choice", yes_no: "yes_no", text: "short_text" } as const;
const detailId = (id: string) => `service:${id}`;

/**
 * Choosing a service is followed by a date and a time, and by nothing else. What the service still must know is asked with
 * the address: its required questions the size step didn't answer. How the crew gets in stays private, and is left to
 * the form's own access question when it has one.
 */
export function detailQuestions(def: Pick<Definition, "behavior">, spec: Spec, facts: { home: HomeFacts; answers: Selection["answers"] }): CustomQuestion[] {
  const out: CustomQuestion[] = [];
  for (const q of spec.questions) {
    if (!q.required || facts.answers[q.id] !== undefined || sizeAnswer(spec, q, facts.home) !== undefined) continue;
    const access = q.kind === "text" && /\bget in\b|\baccess\b|\balarm\b|\bentry\b|lock ?box|\b(gate|door) code\b|\bkeys?\b/i.test(q.label);
    if (access && def.behavior.questions.some((own) => own.purpose === "access")) continue;
    out.push({ id: detailId(q.id), label: q.label, help: access ? "Only the assigned crew sees this." : "", type: DETAIL_TYPE[q.kind], purpose: access ? "access" : "property", required: def.behavior.mode === "instant", options: q.options, max: q.kind === "number" ? 100_000 : 500 });
  }
  return out;
}

/** An answer given with the address that means a person must see the property first. */
export function detailNeedsPerson(spec: Spec, answers: Record<string, unknown>): boolean {
  return spec.questions.some((q) => {
    const answer = answers[detailId(q.id)];
    const rule = q.walkthroughIf;
    if (answer === undefined || !rule) return false;
    const said = typeof answer === "boolean" ? (answer ? "yes" : "no") : String(answer).toLowerCase();
    return (rule.equals !== undefined && said === rule.equals.toLowerCase()) || (rule.atLeast !== undefined && Number(answer) >= rule.atLeast);
  });
}

// ── Quotes ──────────────────────────────────────────────────────────────────────────────────────────

export type Selection = { serviceKey: string; pairId?: string; firstKey?: string; condition?: string; schedule?: string; units?: number; spaces?: { id: string; quantity: number }[]; addOns: { id: string; quantity: number }[]; answers: Record<string, string | number | boolean> };

/** The engine's input for one service, from what the session knows. Only facts the customer gave, and the date once chosen. */
export function quoteInputFor(spec: Spec, facts: { home: HomeFacts; selection: Selection | null; postalCode?: string; date?: string; sameDay?: boolean; promotionId?: string | null; /** What a published two-visit offer takes off this visit. */ offer?: QuoteInput["offer"]; /** The second of two visits: not a first clean. */ again?: boolean }): QuoteInput {
  const input: QuoteInput = {};
  const home = facts.home;
  if (home.area !== undefined && spec.pricing.method === "size_bands") input.area = home.area;
  if (spec.pricing.method === "per_area" && pricedArea(home) !== undefined) input.area = pricedArea(home);
  if (spec.pricing.method === "bed_bath") {
    if (home.bedrooms !== undefined) input.bedrooms = home.bedrooms;
    if (home.bathrooms !== undefined) input.bathrooms = home.bathrooms;
    if (home.halfBaths !== undefined) input.halfBaths = home.halfBaths;
  }
  if (spec.str?.enabled && home.beds !== undefined) input.beds = home.beds;
  const sel = facts.selection && facts.selection.serviceKey ? facts.selection : null;
  const units = sel?.units ?? home.units;
  if (spec.pricing.method === "per_unit" && units !== undefined) input.units = units;
  // Kept only for a service sold by the space, and only spaces it sells: another service's never reach its price.
  const spaces = chosenSpaces(spec, sel?.spaces).map(({ space, quantity }) => ({ id: space.id, quantity }));
  if (spaces.length) input.spaces = spaces;
  if (sel) {
    // An unstated condition would make the engine call the price an estimate. The first level is shown as
    // chosen on the card, and the customer can change it, so it is a stated answer rather than an assumption.
    if (spec.modifiers.condition.enabled && spec.modifiers.condition.levels.length) input.condition = sel.condition ?? spec.modifiers.condition.levels[0].id;
    // A monthly plan has its own calendar; a frequency left from another service is not part of it.
    if (sel.schedule && spec.pricing.method !== "recurring_package" && spec.modifiers.recurring.enabled && spec.modifiers.recurring.options.some((o) => o.schedule === sel.schedule)) input.schedule = sel.schedule as Schedule;
    const addOns = sel.addOns.filter((a) => a.quantity > 0 && spec.addOns.some((x) => x.id === a.id));
    if (addOns.length) input.addOns = addOns.map((a) => ({ id: a.id, quantity: Math.min(a.quantity, spec.addOns.find((x) => x.id === a.id)!.maxQuantity) }));
    const answers: Record<string, string | number | boolean> = {};
    for (const q of spec.questions) {
      const known = sel.answers[q.id] ?? sizeAnswer(spec, q, home);
      if (known !== undefined) answers[q.id] = known;
    }
    if (Object.keys(answers).length) input.answers = answers;
  }
  if (spec.modifiers.firstClean.enabled) input.firstVisit = !facts.again;
  if (facts.offer) input.offer = facts.offer;
  if (facts.postalCode) input.postalCode = facts.postalCode;
  if (facts.date) input.date = facts.date;
  // The service's own rush charge, once, for a visit booked on the day itself.
  if (facts.sameDay && spec.modifiers.rush.enabled) input.rush = true;
  if (facts.promotionId && spec.modifiers.promotions.some((p) => p.id === facts.promotionId)) input.promotionId = facts.promotionId;
  return input;
}

/** Whether a promotion is one the engine will apply on that date: approved and inside its dates. */
export function promotionUsable(spec: Spec, promotionId: string | null, date: string | undefined): { ok: boolean; why: string | null } {
  if (!promotionId) return { ok: true, why: null };
  const promo = spec.modifiers.promotions.find((p) => p.id === promotionId);
  if (!promo) return { ok: false, why: "That offer isn't available for this service." };
  if (!promo.approved) return { ok: false, why: "That offer hasn't been approved yet." };
  if (date && ((promo.startsOn && date < promo.startsOn) || (promo.endsOn && date > promo.endsOn))) return { ok: false, why: "That offer isn't valid on the chosen date." };
  return { ok: true, why: null };
}

export type Priced = {
  quote: Quote;
  taxCents: number;
  grandTotalCents: number | null;
  dueNowCents: number;
  balanceCents: number;
};

/** The engine's quote, plus tax and the payment split. The total is the sum of the lines, then tax. */
export function price(spec: Spec, input: QuoteInput, money: { taxRateBps: number; taxable: boolean; policy: Pick<PaymentPolicy, "kind" | "percent" | "cents"> | null }): Priced {
  // No question changes a price, so none holds it back: the required ones are asked with the address (detailQuestions).
  const quote = runQuote({ ...spec, questions: spec.questions.map((q) => ({ ...q, required: false })) }, input);
  if (quote.totalCents === null) return { quote, taxCents: 0, grandTotalCents: null, dueNowCents: 0, balanceCents: 0 };
  const taxCents = money.taxable && money.taxRateBps > 0 ? Math.round((quote.totalCents * money.taxRateBps) / 10_000) : 0;
  const grand = quote.totalCents + taxCents;
  const now = quote.outcome === "firm" ? dueNow(money.policy, grand) : 0;
  return { quote, taxCents, grandTotalCents: grand, dueNowCents: now, balanceCents: grand - now };
}

/** The payment policy a service uses on this form, by id: its own choice, or the form's. Null: nothing is paid online. */
export function policyIdFor(def: Pick<Definition, "services" | "behavior">, serviceKey: string): string | null {
  const own = def.services.offered.find((s) => s.serviceKey === serviceKey)?.paymentPolicyId;
  return own === undefined ? def.behavior.paymentPolicyId : own;
}

/** The payment policy a two-visit offer uses: its own choice, or its first service's. */
export function pairPolicyId(def: Pick<Definition, "services" | "behavior">, pair: PairOffer): string | null {
  return pair.paymentPolicyId === undefined ? policyIdFor(def, pair.first.serviceKey) : pair.paymentPolicyId;
}

/** How one choice on a form is paid: its own policy, or the form's, or the company's default (settings.ts paymentFor). Null: it names one since removed. */
export function paymentOf(def: Pick<Definition, "services" | "behavior">, settings: { paymentPolicies: readonly PaymentPolicy[] }, choice: { serviceKey: string } | { pair: PairOffer }): PaymentPolicy | null {
  return paymentFor({ mode: def.behavior.mode, paymentPolicyId: "pair" in choice ? pairPolicyId(def, choice.pair) : policyIdFor(def, choice.serviceKey) }, settings);
}

/**
 * Every policy a form's visible services name, each once. A form that sends requests uses none. With the company's
 * settings, a choice that names none counts as the policy it falls back to.
 */
export function policiesUsed(def: Pick<Definition, "services" | "behavior">, settings?: { paymentPolicies: readonly PaymentPolicy[] }): string[] {
  if (def.behavior.mode !== "instant") return [];
  const used = def.services.offered.filter((s) => !s.hidden).map((s) => policyIdFor(def, s.serviceKey));
  const pairs = (def.services.pairs ?? []).filter((pair) => !pair.hidden).map((pair) => pairPolicyId(def, pair));
  const named = [...(used.length ? used : [def.behavior.paymentPolicyId]), ...pairs].map((id) => id ?? (settings ? (paymentFor({ mode: "instant", paymentPolicyId: null }, settings)?.id ?? null) : null));
  return [...new Set(named)].filter((id): id is string => id !== null);
}

/**
 * What a customer still has to choose on a card before it has a price. Choosing a service is followed by a date and a time;
 * only a clean sold by the room has something to pick first. Everything else is asked with the size or with the address
 * (detailQuestions). Each is the id of that choice on the page, so it can be brought into view.
 */
export function choicesNeeded(spec: Spec, selection: Selection | null): string[] {
  return spec.pricing.method === "spaces" && !chosenSpaces(spec, selection?.spaces).length ? ["spaces"] : [];
}

/** Whether a promotion's dates or a demand rule could still move this price once the visit has a date. */
export function priceNeedsDate(spec: Spec, promotionId: string | null): boolean {
  if (spec.modifiers.demand.enabled && spec.pricing.method !== "recurring_package") return true;
  const promo = promotionId ? spec.modifiers.promotions.find((p) => p.id === promotionId && p.approved) : undefined;
  return Boolean(promo && (promo.startsOn || promo.endsOn));
}

/** Whether the service can be booked instantly at all. Recurring packages and visit plans need billing that doesn't exist yet. */
export function instantBlocker(spec: Spec, selection: Selection | null): string | null {
  if (spec.pricing.method === "recurring_package") return "Monthly plans are requested online and set up by the team, because recurring billing isn't connected yet.";
  if (selection?.schedule) return "A recurring schedule is requested online and set up by the team, because recurring visits and billing aren't connected yet.";
  if (spec.pricing.method === "custom_quote") return "This service is priced after a walkthrough.";
  return null;
}

// ── The flow ────────────────────────────────────────────────────────────────────────────────────────

export type FlowFacts = {
  mode: BookingMode;
  /** The size step has something to ask. */
  sizeNeeded: boolean;
  /** The visitor is outside the company's areas. */
  outOfArea: boolean;
  /** The session became a request (size too large, walkthrough, recurring): no payment, no reserved time. */
  request: boolean;
  /** Payment is required for this booking. */
  pays: boolean;
  detailsFirst?: boolean;
};

/**
 * The steps this session will actually show, in the experience's order. Fixes the reference's
 * inconsistent counts: progress is always this list's position and length.
 */
export function stepsFor(def: Definition, facts: FlowFacts): StepId[] {
  const out: StepId[] = [];
  for (const step of def.steps) {
    if (step.id === "size" && !facts.sizeNeeded) continue;
    if (facts.outOfArea && step.id !== "location") continue;
    if (step.id !== "details" && step.id !== "checkout") out.push(step.id);
    if (step.id === "checkout") {
      const later = facts.pays && !facts.request && !facts.detailsFirst && def.behavior.detailsTiming === "after_payment";
      if (later) out.push("checkout", "details");
      else out.push("details", "checkout");
    }
  }
  return out;
}

export function progress(steps: StepId[], current: StepId): { index: number; total: number; label: string; percent: number } {
  const index = Math.max(0, steps.indexOf(current)) + 1;
  return { index, total: steps.length, label: STEP_LABELS[current], percent: Math.round((index / steps.length) * 100) };
}

/** The experience's own questions that apply now, given earlier answers and the chosen service. */
export function visibleQuestions(questions: CustomQuestion[], facts: { answers: Record<string, unknown>; serviceKey: string | null; mode: BookingMode }): CustomQuestion[] {
  return questions.filter((q) => conditionHolds(q.showIf, facts));
}

// ── Confirmation ────────────────────────────────────────────────────────────────────────────────────

export type ConfirmationFacts = {
  request: boolean;
  answersComplete: boolean;
  quote: { outcome: string; grandTotalCents: number | null; inputHash: string; dueNowCents?: number; termsHash?: string } | null;
  accepted: { inputHash: string; grandTotalCents: number; dueNowCents?: number; termsHash?: string; startsAt?: number; followUpStartsAt?: number } | null;
  /** The arrival time as it stands. */
  startsAt?: number;
  /** Two visits sold together: the second one's time, or null while it isn't chosen. Absent for one visit. */
  followUpStartsAt?: number | null;
  /** A policy the page asks to be acknowledged hasn't been. */
  policiesPending?: boolean;
  /** A plan's own terms haven't been agreed to as they read now. */
  planPending?: boolean;
  /** What a hold on the card still needs before this can be confirmed, in words. Null when nothing. */
  holdPending?: string | null;
  /** The visit is for today and its same-day terms haven't been accepted as they read now. */
  sameDayPending?: boolean;
  agreementRequired: boolean;
  agreementAccepted: boolean;
  paymentRequired: boolean;
  /** Verified by the payment provider, never by a page. */
  paymentSucceeded: boolean;
  /** Money was received, but not for this booking as it now stands (a different price, or it became a request). */
  paymentMismatch?: boolean;
  capacity: "none" | "held" | "expired" | "committed" | "requested" | "unavailable";
  /** Money arrived for a preferred time: it is taken, or settled by a person, as the booking is made. */
  timeLater?: boolean;
  /** The company can take this booking: still publishing, still serving the area, not suspended. */
  eligible: boolean;
  eligibilityWhy?: string;
};

/**
 * A different deposit requires fresh acceptance even if the total is unchanged. So does a different scope, service,
 * cadence or balance terms at the very same price (`termsHash`); a day that only got a little busier does not. An
 * acceptance from before terms were hashed is matched by its inputs, as it was then.
 */
export function matchesAcceptedPrice(quote: NonNullable<ConfirmationFacts["quote"]>, accepted: ConfirmationFacts["accepted"]): boolean {
  if (!accepted || accepted.grandTotalCents !== quote.grandTotalCents || accepted.dueNowCents !== quote.dueNowCents) return false;
  if (accepted.termsHash !== undefined && quote.termsHash !== undefined) return accepted.termsHash === quote.termsHash;
  return accepted.inputHash === quote.inputHash;
}

/** The same, and the arrival times are the ones that were on screen when it was accepted. */
export function matchesAccepted(quote: NonNullable<ConfirmationFacts["quote"]>, accepted: ConfirmationFacts["accepted"], startsAt: number | undefined, followUpStartsAt?: number | null): boolean {
  return matchesAcceptedPrice(quote, accepted) && (accepted!.startsAt === undefined || accepted!.startsAt === startsAt) && (accepted!.followUpStartsAt === undefined || accepted!.followUpStartsAt === (followUpStartsAt ?? undefined));
}

export type Gate = { ready: boolean; blockers: string[] };

/**
 * Every requirement, checked on its own. Each failure says what is missing in words a customer or the
 * office can act on. Paid does not mean confirmed; held does not mean committed.
 */
export function confirmationGate(f: ConfirmationFacts): Gate {
  const blockers: string[] = [];
  if (!f.eligible) blockers.push(f.eligibilityWhy ?? "The company isn't taking online bookings right now.");
  if (!f.answersComplete) blockers.push("Some required details are missing.");
  if (!f.request) {
    if (!f.quote || f.quote.outcome !== "firm" || f.quote.grandTotalCents === null) blockers.push("There is no firm price for this booking.");
    else if (!matchesAcceptedPrice(f.quote, f.accepted)) blockers.push("The price changed and needs to be accepted again.");
    else if (!matchesAccepted(f.quote, f.accepted, f.startsAt, f.followUpStartsAt)) blockers.push("The time changed and needs to be accepted again.");
    if (f.followUpStartsAt === null && f.startsAt !== undefined) blockers.push("The second visit has no time yet.");
    else if (f.capacity !== "held" && f.capacity !== "committed" && !(f.timeLater && f.capacity === "requested")) blockers.push(f.capacity === "expired" ? "The reserved time expired." : f.capacity === "unavailable" ? "The chosen time is no longer available." : "No time is reserved.");
  }
  if (!f.request && f.sameDayPending) blockers.push("The same-day terms haven't been accepted.");
  if (!f.request && f.planPending) blockers.push("The plan's terms haven't been agreed to.");
  if (!f.request && f.holdPending) blockers.push(f.holdPending);
  if (!f.request && f.policiesPending) blockers.push("The company's policies haven't been acknowledged.");
  if (f.agreementRequired && !f.agreementAccepted) blockers.push("The service agreement hasn't been signed.");
  if (f.paymentMismatch) blockers.push("The payment received doesn't match this booking as it now stands.");
  else if (!f.request && f.paymentRequired && !f.paymentSucceeded) blockers.push("The payment hasn't been received.");
  return { ready: blockers.length === 0, blockers };
}

/**
 * What the booking page says under the email field. When a booking creates a customer, these exact
 * words are recorded as the customer's permission for email about their booking (never marketing).
 */
export function bookingEmailDisclosure(company: string): string {
  return `${company} will email your booking details, confirmation and updates to this address.`;
}

/** What someone outside the area agrees to by leaving an email. Kept word for word with it; it is not marketing permission. */
export const waitlistWords = (company: string, postalCode: string) => `${company} will email this address if it starts serving ${postalCode}, and for nothing else.`;
