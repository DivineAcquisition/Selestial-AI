/**
 * The commercial service Prospector offers, set up in a conversation (docs/prospector/01-decisions.md, decision 20).
 *
 * A company that cleans homes and wants offices has nothing Prospector may offer until a commercial service is
 * published. This drafts one from what the company already said (its campaign's targets, the buildings and hours the
 * Owner confirmed in setup) and from Selestial's templates' scopes, and says what is still the person's to decide.
 *
 * No amount is ever suggested: a template's example prices are left out, the price is quoted after a walkthrough unless
 * the person names one, and nothing is live until the Owner publishes the draft (lib/actions/services.ts).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { factsOf } from "../setup/facts";
import { blankSpec, defaultPricing, type Pricing, type ScopeItem, type Spec } from "../services/spec";
import { draftOf } from "../services/store";
import { templateById, type Template } from "../services/templates";
import type { Segment } from "./spec";

type Ctx = QueryCtx | MutationCtx;

export const BUILDINGS = ["offices", "retail", "shared_areas", "community_areas", "vacant_units", "warehouses", "other"] as const;
export type Building = (typeof BUILDINGS)[number];
const BUILDING: Record<Building, { template: string; words: string }> = {
  offices: { template: "com-office", words: "offices" },
  retail: { template: "com-retail", words: "stores and customer areas" },
  shared_areas: { template: "com-common", words: "lobbies, hallways and shared areas" },
  community_areas: { template: "pm-common", words: "apartment clubhouses, gyms and mail rooms" },
  vacant_units: { template: "pm-vacant", words: "vacant units between tenants" },
  warehouses: { template: "com-warehouse", words: "warehouses" },
  other: { template: "com-recurring", words: "commercial sites" },
};

export const HOURS = ["business_hours", "evenings", "overnight", "weekends"] as const;
export type Hours = (typeof HOURS)[number];
const HOURS_WORDS: Record<Hours, string> = { business_hours: "during business hours", evenings: "in the evening", overnight: "overnight", weekends: "on weekends" };

export const PRICES = ["walkthrough", "starting_price", "hourly_per_cleaner", "per_sq_ft"] as const;
export type Price = (typeof PRICES)[number];

export const ANSWERS = ["buildings", "price", "tasks", "hours"] as const;
export type Answer = (typeof ANSWERS)[number];

/** What a campaign's kinds of business have cleaned. A vacation rental is a turnover between guests, a service of its own. */
const FROM_TARGET: Partial<Record<Segment, Building[]>> = {
  office: ["offices"],
  medical: ["offices"],
  retail: ["retail"],
  restaurant: ["retail"],
  fitness: ["retail"],
  hospitality: ["shared_areas"],
  property_management: ["shared_areas", "vacant_units"],
  multifamily: ["community_areas", "vacant_units"],
  warehouse: ["warehouses"],
  industrial: ["warehouses"],
};
const FROM_FACILITY: Record<string, Building> = { office: "offices", retail: "retail", medical: "offices", school: "other", industrial: "warehouses", other: "other" };
const FROM_SHIFT: Record<string, Hours> = { day: "business_hours", evening: "evenings", overnight: "overnight" };

export type Known = { buildings: { value: Building[]; from: string } | null; hours: { value: Hours[]; from: string } | null };

/** What the records already say. A fact found on a page but not confirmed is left out: it is asked. */
export async function knownFor(ctx: Ctx, companyId: Id<"companies">, targets: readonly string[]): Promise<Known> {
  const facts = new Map((await factsOf(ctx, companyId)).filter((row) => row.state === "confirmed").map((row) => [row.key as string, row.value]));
  const many = (key: string) => (Array.isArray(facts.get(key)) ? (facts.get(key) as string[]) : []);
  const pick = <T extends string>(order: readonly T[], found: (T | undefined)[]) => order.filter((value) => found.includes(value));
  const aimed = pick(BUILDINGS, targets.flatMap((target) => FROM_TARGET[target as Segment] ?? []));
  const cleaned = pick(BUILDINGS, many("commercial.facilities").map((value) => FROM_FACILITY[value]));
  const hours = pick(HOURS, many("commercial.shifts").map((value) => FROM_SHIFT[value]));
  return {
    buildings: aimed.length ? { value: aimed, from: "the kinds of business your campaign approaches" } : cleaned.length ? { value: cleaned, from: "what you said you clean, in setup" } : null,
    hours: hours.length ? { value: hours, from: "when you said your crews work, in setup" } : null,
  };
}

export type Choices = {
  name?: string;
  buildings?: Building[];
  hours?: Hours[];
  price?: Price;
  /** Dollars, as the person said it. */
  amount?: number;
  minimumHours?: number;
  addTasks?: string[];
  removeTasks?: string[];
  crewSize?: number;
  /** The person said the company has what this work needs (equipment, insurance). */
  requirementsConfirmed?: boolean;
};

/** The price the person chose, or why it can't be set yet. Never a number they didn't give. */
export function pricingFor(choices: Choices): { pricing: Pricing } | { needs: string } {
  const amount = choices.amount;
  const given = amount !== undefined && Number.isFinite(amount) && amount > 0;
  switch (choices.price) {
    case undefined:
    case "walkthrough":
      return { pricing: { method: "custom_quote", fromCents: null, laborMinutes: null } };
    case "starting_price":
      return given ? { pricing: { method: "custom_quote", fromCents: Math.round(amount * 100), laborMinutes: null } } : { needs: "What starting price should people see, in dollars a visit?" };
    case "hourly_per_cleaner": {
      if (!given) return { needs: "What do you charge per cleaner, per hour?" };
      if (choices.minimumHours === undefined || !(choices.minimumHours > 0)) return { needs: "What is the least number of cleaner-hours you bill for one visit?" };
      return { pricing: { ...(defaultPricing("hourly_per_cleaner") as Extract<Pricing, { method: "hourly_per_cleaner" }>), rateCents: Math.round(amount * 100), minimumHours: choices.minimumHours } };
    }
    case "per_sq_ft":
      if (!given) return { needs: "What do you charge per square foot, for one visit?" };
      if (amount > 10) return { needs: `Is $${amount} really the price for each square foot, for one visit?` };
      return { pricing: { ...(defaultPricing("per_area") as Extract<Pricing, { method: "per_area" }>), rateMillicents: Math.round(amount * 100_000) } };
  }
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "task";
const list = (items: readonly string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const templatesOf = (buildings: readonly Building[]): Template[] => buildings.map((building) => templateById(BUILDING[building].template)!);

/** One scope for every kind of building chosen: each template's tasks, once. */
function scopeOf(buildings: readonly Building[]): Pick<Spec, "included" | "excluded" | "questions" | "walkthroughNotes" | "requirements" | "team"> {
  const templates = templatesOf(buildings);
  const included: ScopeItem[] = [];
  for (const item of templates.flatMap((template) => template.spec.included)) if (!included.some((row) => row.id === item.id || (same(row.label, item.label) && same(row.section ?? "", item.section ?? "")))) included.push(item);
  // For one kind of building, its own exclusions, questions and crew. For several, those of a contract across sites:
  // what one kind leaves out ("tenant spaces") can be another's whole job.
  const rest = templates.length === 1 ? templates[0]!.spec : templateById(BUILDING.other.template)!.spec;
  const requirements = templates.flatMap((template) => template.spec.requirements).filter((row, i, all) => all.findIndex((other) => other.id === row.id) === i);
  return { included, excluded: [...rest.excluded], questions: rest.questions, walkthroughNotes: [...rest.walkthroughNotes], requirements, team: { ...rest.team, skills: [] } };
}

const HOURS_LINE = / ?Visits are [^.]*\./;
const DEFAULT_NAME = "Commercial cleaning";

/** The draft with these choices applied. `from` is the draft as it stands; without one, a new draft. */
export function specFor(from: Spec | null, choices: Choices, buildings: readonly Building[] | null, pricing: Pricing | null): { spec: Spec; notFound: string[] } {
  const notFound: string[] = [];
  let spec: Spec = structuredClone(from ?? { ...blankSpec("commercial"), name: DEFAULT_NAME });
  if (buildings?.length) {
    const next = scopeOf(buildings);
    // A task the person added themselves stays; the last buildings' own tasks go with them.
    const standard = new Set(templatesOf(BUILDINGS).flatMap((template) => template.spec.included.map((item) => item.id)));
    const added = spec.included.filter((item) => !standard.has(item.id));
    const onlyUnits = buildings.every((building) => building === "vacant_units" || building === "community_areas");
    spec = {
      ...spec,
      ...next,
      included: [...next.included, ...added],
      category: onlyUnits ? "property_management" : "commercial",
      summary: `Cleaning for ${list(buildings.map((building) => BUILDING[building].words))}, with the task list agreed for your site.${HOURS_LINE.exec(spec.summary)?.[0] ?? ""}`,
    };
  }
  if (choices.name?.trim()) spec.name = choices.name.trim();
  if (choices.hours?.length) spec.summary = `${spec.summary.replace(HOURS_LINE, "")} Visits are ${list(choices.hours.map((hour) => HOURS_WORDS[hour]))}.`.trim();
  if (pricing) spec.pricing = pricing;
  if (choices.crewSize !== undefined) spec.team = { ...spec.team, crewSize: choices.crewSize, maxCrew: Math.max(spec.team.maxCrew, choices.crewSize) };
  for (const label of choices.removeTasks ?? []) {
    const left = spec.included.filter((item) => !same(item.label, label));
    if (left.length === spec.included.length) notFound.push(label);
    spec.included = left;
  }
  for (const label of choices.addTasks ?? []) {
    if (!label.trim() || spec.included.some((item) => same(item.label, label))) continue;
    let id = `added-${slug(label)}`;
    for (let i = 2; spec.included.some((item) => item.id === id); i += 1) id = `added-${slug(label).slice(0, 36)}-${i}`;
    spec.included.push({ id, label: label.trim(), section: "Also", requiresPhoto: false });
  }
  if (choices.requirementsConfirmed === true) spec.requirements = spec.requirements.map((row) => ({ ...row, confirmed: true }));
  return { spec, notFound };
}

export type Question = { key: Answer | "amount" | "requirements"; question: string; options: string[] };

/** What is still the person's to decide, in the order to ask it. Each has short answers to choose from where there are any. */
export function questionsFor(spec: Spec, settled: ReadonlySet<Answer>, needsAmount: string | null): Question[] {
  const out: Question[] = [];
  if (!settled.has("buildings")) out.push({ key: "buildings", question: "What kinds of building do you want to clean?", options: ["Offices", "Stores", "Lobbies and shared areas", "Apartment communities", "A mix of these"] });
  if (needsAmount) out.push({ key: "amount", question: needsAmount, options: [] });
  else if (!settled.has("price")) out.push({ key: "price", question: "How do you want to price it?", options: ["Quote after a walkthrough", "Show a starting price", "By the hour, per cleaner", "By the square foot"] });
  if (!settled.has("tasks")) out.push({ key: "tasks", question: "Does the task list look right, or should anything be added or taken off?", options: ["Looks right", "Add something", "Take something off"] });
  if (!settled.has("hours")) out.push({ key: "hours", question: "When can your crews do this work?", options: ["Business hours", "Evenings", "Overnight", "Weekends", "Any of these"] });
  const unconfirmed = spec.requirements.filter((row) => !row.confirmed);
  if (unconfirmed.length) out.push({ key: "requirements", question: `This work needs: ${unconfirmed.map((row) => row.label.charAt(0).toLowerCase() + row.label.slice(1)).join("; ")}. Does your company have that?`, options: ["Yes, we have it", "No, leave that work out"] });
  return out;
}

/** The draft this conversation is building: a commercial service never published, without a template's example prices. */
export async function openDraft(ctx: Ctx, companyId: Id<"companies">): Promise<{ service: Doc<"services">; draft: Doc<"serviceDrafts"> } | null> {
  const rows = await ctx.db
    .query("services")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "draft"))
    .order("desc")
    .take(200);
  for (const service of rows) {
    if (service.category !== "commercial" && service.category !== "property_management") continue;
    const draft = await draftOf(ctx, companyId, service._id);
    if (draft && !draft.spec.illustrative) return { service, draft };
  }
  return null;
}
