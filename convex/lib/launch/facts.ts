/**
 * Everything a launch reads about a company, from the records that own it: its plan, what it confirmed in setup, its
 * catalog, costs, terms, people and pages. Nothing is asked again that is already here, and nothing here is a guess: a
 * thing nobody said is null.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { inputsOf, type Inputs } from "../../configure";
import { DOC_TYPE_BY_KEY } from "../agreements/catalog";
import { render, type Kit } from "../agreements/compose";
import { VARIABLE_BY_KEY, type Terms, type VarDef } from "../agreements/variables";
import { agentVerdict, featureVerdict } from "../billing/access";
import { sampleFacts, bookingTerms } from "../booking/agreement";
import { bookingSettingsOf, normalizeHandle, slugify, type BookingSettings } from "../booking/settings";
import { readProfile } from "../compliance/profile";
import { AGREEMENT_FOR, choiceFor, PAGE_FOR } from "../configure/catalog";
import { dispatchPolicy } from "../dispatch/policy";
import { dispatchSettings } from "../dispatch/settings";
import { engagementFromFacts } from "../recruiter/roleDefinition";
import type { Costs } from "../services/profit";
import { templateById } from "../services/templates";
import { purposesOf } from "../inbox/mailboxes";
import { factsOf } from "../setup/facts";
import type { Agent } from "../statuses";
import { stateCode, stateName } from "../usStates";
import type { Goal, Line } from "./creative/concepts";
import { AUTHORIZE, type Authorize, type Decisions } from "./schema";

type Ctx = QueryCtx | MutationCtx;

/** The core of each line's catalog: what a launch offers when the Owner hasn't picked services themselves. */
export const LAUNCH_CORE: Record<Line, readonly string[]> = {
  residential: ["res-standard", "res-deep", "res-move", "res-recurring"],
  commercial: ["com-office", "com-retail", "com-common", "com-recurring", "com-periodic"],
};
export const lineOf = (templateId: string): Line => {
  const category = choiceFor(templateId)?.category;
  return category && PAGE_FOR[category] === "commercial" ? "commercial" : "residential";
};

export type LaunchFacts = {
  ownerName: string | null;
  /** The company\'s own connected inboxes, and whether Care may already use each. */
  inboxes: { id: Id<"mailboxConnections">; address: string; care: boolean }[];
  company: Doc<"companies">;
  inputs: Inputs;
  costs: Costs | null;
  booking: BookingSettings;
  location: string | null;
  /** "Baltimore", for a market name on an ad. */
  city: string | null;
  states: string[];
  workforce: string[];
  phone: string | null;
  email: string | null;
  website: string | null;
  postalAddress: string | null;
  scale: string | null;
  /** The setup answer about what matters most, read as a goal. */
  goal: Goal | null;
  included: Record<Agent, boolean>;
  creativeStudio: boolean;
  customWorkflows: boolean;
};

const AGENTS_USED: Agent[] = ["sales", "recruiter", "dispatch", "retention", "marketing", "prospector", "customer-care", "quality"];

export async function gather(ctx: Ctx, company: Doc<"companies">): Promise<LaunchFacts> {
  const [facts, inputs, booking, profile] = await Promise.all([factsOf(ctx, company._id), inputsOf(ctx, company), bookingSettingsOf(ctx, company), readProfile(ctx, company._id)]);
  const setup = await ctx.db
    .query("companySetups")
    .withIndex("by_company", (q) => q.eq("companyId", company._id))
    .first();
  const said = (key: string) => {
    const row = facts.find((fact) => fact.key === key && fact.state === "confirmed");
    return row ? (Array.isArray(row.value) ? row.value : [row.value]).map((value) => value.trim()).filter(Boolean) : [];
  };
  const one = (key: string) => said(key)[0] ?? null;
  const location = one("company.location");
  const [city, region] = (location ?? "").split(",").map((part) => part.trim());
  const address = profile.identity.address;
  const states = [region, address?.region].map((value) => (value ? stateCode(value) : "")).filter((code) => stateName(code) !== null);
  // Clients' own places say where work really happens, once there are some.
  for (const property of await ctx.db
    .query("properties")
    .withIndex("by_company_customer", (q) => q.eq("companyId", company._id))
    .take(300)) {
    const code = stateCode(property.address.region);
    if (stateName(code)) states.push(code);
  }
  const owner = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", company._id)).take(100)).find((row) => row.role === "owner" && row.status === "active");
  const inboxes = (await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", company._id)).take(20)).filter((row) => row.status === "connected");
  const chosen = [setup?.priority, ...(setup?.secondary ?? [])];
  const verdict = (agent: Agent) => agentVerdict(company, agent as never).ok;
  return {
    company, inputs, costs: inputs.costs, booking, location,
    ownerName: owner?.name.trim() || null,
    inboxes: inboxes.map((row) => ({ id: row._id, address: row.address, care: purposesOf(row).includes("care") })),
    city: city || address?.city?.trim() || null,
    states: [...new Set(states)],
    workforce: said("workforce.arrangement"),
    phone: one("contact.phone"), email: one("contact.email"), website: one("company.website"),
    postalAddress: address ? [address.line1, address.city, address.region, address.postalCode].filter(Boolean).join(", ") || null : null,
    scale: one("scale.cleaners"),
    goal: chosen.includes("prospector") && !inputs.categories.includes("residential") ? "commercial" : chosen[0] === "retention" ? "recurring" : chosen[0] === "sales" && inputs.cadence ? "recurring" : null,
    included: Object.fromEntries(AGENTS_USED.map((agent) => [agent, verdict(agent)])) as Record<Agent, boolean>,
    creativeStudio: featureVerdict(company, "creative_studio").ok,
    customWorkflows: featureVerdict(company, "advanced_workflows").ok,
  };
}

// ── The decisions a launch starts from ───────────────────────────────────────────────────

/**
 * Common starting answers for the terms, so nothing is held up over a blank. They are on the Owner's screen to change, and
 * become theirs only when they approve. None of them charges a fee, and none promises a refund or a free visit.
 */
export function suggestedTerms(owner: string | null): Decisions["policies"] {
  return {
    ...(owner ? { companySigner: `${owner}, Owner` } : {}),
    serviceStandard: "The written checklist for the service, checked before the crew leaves.", paymentMethod: "invoice", paymentDueDays: 7, suppliesBy: "company",
    alarmPets: "The customer tells us about alarms, pets and any areas to leave alone before the visit.", specialProducts: "None, unless the customer tells us before the visit.",
    rescheduleNoticeHours: 24, lateCancelFeeCents: 0, lockoutFeeCents: 0, concernWindowHours: 48, damageReportHours: 48,
    correctiveRemedy: "The customer tells us what was wrong, and we agree with them how to put it right.", additionalWorkApproval: "text or email approval before extra work",
    termMonths: 12, terminationNoticeDays: 30, consumablesBy: "customer", inspectionCadence: "When the customer asks for one",
  };
}

/** Prefilled from what the Owner already said, and the suggested terms. Nothing is authorized. */
export function startingDecisions(f: LaunchFacts): Decisions {
  const lines: Line[] = [];
  if (f.inputs.categories.some((c) => PAGE_FOR[c] === "residential" || PAGE_FOR[c] === "short_term_rental")) lines.push("residential");
  if (f.inputs.categories.some((c) => PAGE_FOR[c] === "commercial")) lines.push("commercial");
  const said = engagementFromFacts(f.workforce);
  const engagement = "engagement" in said && said.confirmed ? said.engagement : undefined;
  const hiring = () => ({ mode: "private" as const, ...(engagement ? { engagement } : {}), ...(f.location ? { location: f.location } : {}) });
  const current = dispatchSettings(f.company);
  const policy = dispatchPolicy(f.company);
  return {
    lines,
    offered: f.inputs.offered.length ? f.inputs.templates : lines.flatMap((line) => LAUNCH_CORE[line]),
    ...(f.goal ? { goal: f.goal } : {}),
    prices: {},
    states: f.states,
    policies: { ...suggestedTerms(f.ownerName), companyName: f.booking.profile.displayName || f.company.name },
    support: f.inboxes.some((row) => row.care) ? "own_inbox" : "selestial",
    ...(f.booking.handle ? { handle: f.booking.handle } : {}),
    hiring: { residential: hiring(), commercial: hiring() },
    workload: {},
    dispatch: { offerWindowMinutes: current.offerWindowMinutes, travelBufferMinutes: current.travelBufferMinutes, reminderLeadMinutes: policy.reminderLeadMinutes, backupOfferWindowMinutes: policy.backupOfferWindowMinutes },
    authorize: Object.fromEntries(AUTHORIZE.map((key) => [key, false])) as Record<Authorize, boolean>,
    restore: [],
  };
}

/** A public address nobody else has, from the company's name. */
export async function freeHandle(ctx: Ctx, company: Doc<"companies">, wanted?: string): Promise<string> {
  const base = slugify(wanted || company.name).slice(0, 34).replace(/-+$/, "");
  for (let i = 1; i < 60; i += 1) {
    let handle: string;
    try {
      handle = normalizeHandle(i === 1 ? base : `${base}-${i}`);
    } catch {
      handle = `${base}-cleaning${i > 1 ? `-${i}` : ""}`.slice(0, 40);
    }
    const taken = await ctx.db
      .query("bookingSettings")
      .withIndex("by_handle", (q) => q.eq("handle", handle))
      .first();
    if (!taken || taken.companyId === company._id) return handle;
  }
  return `${base}-${company._id.slice(-5)}`.toLowerCase();
}

// ── The company's own terms ──────────────────────────────────────────────────────────────

/** What a job itself fills in when its agreement is made (a proposal, a booking). Asked of nobody at launch. */
const PER_JOB: Terms = {
  siteList: ["Sample site, 1 Sample St"], taskFrequency: "As listed in the accepted proposal", afterHoursAccess: "As agreed for the site", authorizedContacts: ["Sample contact"], serviceWindow: "As agreed for the site", frequency: "weekly", visitDurationHours: 2, startDate: "2030-01-15",
  counterpartyName: "Sample Customer", counterpartySigner: "Sample Customer", serviceAddress: "1 Sample St, Sample City", pricePerVisitCents: 10_000, propertyList: ["Sample property"], accessMethod: "As given by the customer.", scopeSummary: "As listed in the accepted proposal", serviceName: "Cleaning", exclusions: "As listed in the accepted proposal",
};
export const isPerJob = (key: string) => key in PER_JOB;

export const agreementKey = (docType: string, state: string) => `${docType}:${state}`;

/** The agreement type each chosen service uses, with the services on it. */
export function agreementTypes(offered: readonly string[]): { docType: string; label: string; templates: string[] }[] {
  const out = new Map<string, string[]>();
  for (const id of offered) {
    const type = AGREEMENT_FOR[id];
    if (type) out.set(type, [...(out.get(type) ?? []), id]);
  }
  return [...out].map(([docType, templates]) => ({ docType, label: DOC_TYPE_BY_KEY.get(docType)?.label ?? docType, templates }));
}

/** The sample customer agreement for one service in one state, with the company's own terms filled in. */
export function sampleAgreement(input: { docType: string; templateId: string; state: string; companyName: string; timezone: string; standing: Terms; kit?: Kit }) {
  const type = DOC_TYPE_BY_KEY.get(input.docType)!;
  const spec = templateById(input.templateId)?.spec;
  const sample = bookingTerms(sampleFacts(input.companyName, spec, input.timezone));
  return render(type, { ...PER_JOB, ...input.standing, ...sample, governingState: input.state }, input.kit ? { kit: input.kit } : {});
}

/** The questions the chosen agreements leave open: only the company's own terms, each asked once, in the agreement's order. */
export function policyQuestions(offered: readonly string[], policies: Decisions["policies"], companyName: string): VarDef[] {
  const out = new Map<string, VarDef>();
  for (const { docType, templates } of agreementTypes(offered)) {
    const type = DOC_TYPE_BY_KEY.get(docType);
    if (!type) continue;
    const spec = templateById(templates[0])?.spec;
    const known: Terms = { ...PER_JOB, ...bookingTerms(sampleFacts(companyName, spec, "America/New_York")), governingState: "MD" };
    for (const key of askedBy(docType, { ...known, ...policies })) if (!(key in known)) out.set(key, VARIABLE_BY_KEY.get(key)!);
  }
  return [...out.values()];
}
function askedBy(docType: string, terms: Terms): string[] {
  const type = DOC_TYPE_BY_KEY.get(docType)!;
  // Every answer the text needs with these terms, answered or not, so an answered one stays on the screen to change.
  const open = render(type, Object.fromEntries(Object.entries(terms).filter(([key]) => isPerJob(key) || key === "companyName" || key === "governingState" || key === "autoRenew"))).unresolved;
  return [...VARIABLE_BY_KEY.values()].filter((def) => open.includes(def.label)).map((def) => def.key);
}
