/**
 * Who gets an edition, and which of its notes: read now, from the records, each time it is asked. Only active members of
 * companies using Selestial are ever looked at. A company's own clients, applicants and cleaners have no row here, whatever
 * else is known about them. Someone who never chose product news gets none. A service notice instead goes to the people
 * whose account changed, and to nobody else.
 *
 * A person is one address. Their companies are put together, so one email covers them all, and it names none of them.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { planEnded, planRequired, verifiedPlan } from "../billing/access";
import { AGENT_IDS, isFullPlan, type AgentId, type PlanFeature } from "../billing/catalog";
import { agentAccessFor, type AccessContext } from "../billing/entitlements";
import { developerAccessOf } from "../developer/access";
import { isSuppressed } from "../growth/records";
import { noticeSuppression, preferencesOf } from "../notify/preferences";
import { roleOf } from "../roles";
import type { Item, Words } from "./content";
import { featuresOf } from "./readers";
import { conditionsOf } from "./affected";
import { fits, wants } from "./rules";
import { CONDITIONS, HAD_STATES, type Condition } from "./schema";

type Ctx = QueryCtx | MutationCtx;

/** Why an address gets nothing, from the least to the most nearly included. In HQ these are counts, never names. */
export const EXCLUDED = {
  no_choice: "Never turned on Product news",
  opted_out: "Turned Product news off",
  developers_off: "Didn’t ask for developer changes",
  frequency: "Chose to hear less often than this",
  company: "Their company is closed, suspended, locked, unpaid or a test company",
  not_for_them: "No note in it is for their role or plan",
  not_affected: "What changed doesn’t touch their company",
  already_had: "Already had every note in it",
  blocked: "Their address bounced, was reported, or is on a do-not-email list",
} as const;
export type Excluded = keyof typeof EXCLUDED;
const ORDER = Object.keys(EXCLUDED) as Excluded[];

type Company = { open: boolean; agents: Set<AgentId>; features: Set<PlanFeature>; fullPlan: boolean; conditions: Set<Condition> };
/** Companies already looked up in this one read. `spent` counts lookups, to keep an estimate inside what one query may read. */
export type Cache = { companies: Map<Id<"companies">, Promise<Company>>; spent: number };
export const newCache = (): Cache => ({ companies: new Map(), spent: 0 });

const CLOSED: Company = { open: false, agents: new Set(), features: new Set(), fullPlan: false, conditions: new Set() };

async function companyFacts(ctx: Ctx, companyId: Id<"companies">, asked: readonly Condition[]): Promise<Company> {
  const company = await ctx.db.get(companyId);
  if (!company || company.suspendedAt !== undefined || company.closingAt !== undefined || company.deletedAt !== undefined || company.billingLockedAt !== undefined || company.excludeFromCounts) return CLOSED;
  const plan = verifiedPlan(company);
  // Only whether an agent may work is asked here, never what an upgrade would cost, so the live release states aren't read.
  const access: AccessContext = plan ? {} : { noPlan: planRequired() || (await planEnded(ctx, company)) ? "needs_plan" : "open" };
  const agents = new Set(AGENT_IDS.filter((agent) => agentAccessFor(company, agent, true, access).executable));
  // A company with no plan where one is needed has no agents to hear about.
  return { open: agents.size > 0, agents, features: featuresOf(plan), fullPlan: plan === null ? agents.size > 0 : isFullPlan(plan), conditions: await conditionsOf(ctx, companyId, asked) };
}

export type Reader = { ok: true; items: Item[] } | { ok: false; why: Excluded };

/** What this address gets of the edition now. `editionId` leaves its own row out of "already had". */
export async function readerFor(ctx: Ctx, words: Words, address: string, cache: Cache, editionId?: Id<"releaseEditions">, known?: Doc<"members">[]): Promise<Reader> {
  if (!known) cache.spent += 1;
  const members =
    known ??
    (await ctx.db
      .query("members")
      .withIndex("by_email_status", (q) => q.eq("email", address).eq("status", "active"))
      .take(50));
  let nearest: Excluded = "no_choice";
  const near = (why: Excluded) => {
    if (ORDER.indexOf(why) > ORDER.indexOf(nearest)) nearest = why;
  };
  const wanted = new Set<string>();
  // A service notice is about their account, not news: whether they want news isn't asked. Everything else below still is.
  const service = words.reach === "affected";
  const asked = CONDITIONS.filter((id) => words.items.some((item) => item.rule?.condition === id));
  for (const member of members) {
    if (service) {
      if (!words.items.some((item) => item.rule?.roles.includes(roleOf(member.role)))) {
        near("not_for_them");
        continue;
      }
    } else {
      cache.spent += 1;
      const prefs = await preferencesOf(ctx, member.companyId, member._id);
      const chosen = prefs?.email.find((entry) => entry.category === "product");
      // No answer is not a yes. Most people stop here, so it is asked first.
      if (!chosen?.on) {
        near(chosen ? "opted_out" : "no_choice");
        continue;
      }
      if (words.audience === "developers" && !prefs?.productNews?.developers) {
        near("developers_off");
        continue;
      }
      // Before there was a choice, the setting promised a few emails a year. That is still what it means until they say more.
      if (!wants(prefs?.productNews?.frequency ?? "major", words.kind)) {
        near("frequency");
        continue;
      }
    }
    if (!cache.companies.has(member.companyId)) {
      // A form's whole definition is read to see how it is paid, so a condition costs more than a plan does.
      cache.spent += 2 + asked.length * 12;
      cache.companies.set(member.companyId, companyFacts(ctx, member.companyId, asked));
    }
    const company = await cache.companies.get(member.companyId)!;
    if (!company.open) {
      near("company");
      continue;
    }
    near("not_for_them");
    let developer = false;
    if (words.audience === "developers") {
      cache.spent += 1;
      developer = (await developerAccessOf(ctx as QueryCtx, member.companyId))?.status === "granted";
    }
    const facts = { agents: company.agents, features: company.features, fullPlan: company.fullPlan, role: roleOf(member.role), developer, conditions: company.conditions };
    for (const item of words.items) {
      if (fits(item.rule, words.audience, facts)) wanted.add(item.entry.id);
      else if (item.rule?.condition && fits({ ...item.rule, condition: undefined }, words.audience, facts)) near("not_affected");
    }
  }
  if (!wanted.size) return { ok: false, why: nearest };
  cache.spent += 3;
  // The do-not-email list is for marketing. An address that bounced, or reported a notice, gets nothing of either kind.
  if ((await noticeSuppression(ctx, address)) || (!service && (await isSuppressed(ctx, address, "email")))) return { ok: false, why: "blocked" };
  const had = await alreadyHad(ctx, address, editionId);
  const items = words.items.filter((item) => wanted.has(item.entry.id) && !had.has(item.entry.id));
  return items.length ? { ok: true, items } : { ok: false, why: "already_had" };
}

/** The notes this address was sent, in any edition but this one. A corrected note keeps its id, so it isn't sent again. */
async function alreadyHad(ctx: Ctx, address: string, except?: Id<"releaseEditions">): Promise<Set<string>> {
  const rows = await ctx.db
    .query("releaseDeliveries")
    .withIndex("by_address", (q) => q.eq("address", address))
    .order("desc")
    .take(300);
  return new Set(rows.filter((row) => row.editionId !== except && HAD_STATES.includes(row.state)).flatMap((row) => row.entryIds));
}

/** What one estimate may read, in members and in lookups: inside the limits of a single query. Past either, HQ says the count is partial. */
const READ = 2500;
const LOOKUPS = 3400;

export type Estimate = {
  eligible: number;
  excluded: number;
  why: { reason: Excluded; words: string; count: number }[];
  /** Each different email that would go, by the notes in it, most common first. */
  versions: { entryIds: string[]; count: number }[];
  partial: boolean;
};

export async function estimateFor(ctx: Ctx, words: Words, editionId?: Id<"releaseEditions">): Promise<Estimate> {
  // In address order, so a person's memberships sit together, are read once and counted once.
  const members = await ctx.db.query("members").withIndex("by_email_status").take(READ + 1);
  const people = new Map<string, Doc<"members">[]>();
  for (const member of members.slice(0, READ)) if (member.status === "active" && member.email.includes("@")) people.set(member.email, [...(people.get(member.email) ?? []), member]);
  const cache = newCache();
  const why = new Map<Excluded, number>();
  const versions = new Map<string, number>();
  let eligible = 0;
  let read = 0;
  for (const [address, known] of people) {
    if (cache.spent > LOOKUPS) break;
    read += 1;
    const reader = await readerFor(ctx, words, address, cache, editionId, known);
    if (!reader.ok) {
      why.set(reader.why, (why.get(reader.why) ?? 0) + 1);
      continue;
    }
    eligible += 1;
    const key = JSON.stringify(reader.items.map((item) => item.entry.id));
    versions.set(key, (versions.get(key) ?? 0) + 1);
  }
  return {
    eligible,
    excluded: read - eligible,
    why: ORDER.filter((reason) => why.has(reason)).map((reason) => ({ reason, words: EXCLUDED[reason], count: why.get(reason)! })),
    versions: [...versions].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ entryIds: JSON.parse(key) as string[], count })),
    partial: members.length > READ || read < people.size,
  };
}

export const wordsOf = (edition: Pick<Doc<"releaseEditions">, "kind" | "audience" | "reach" | "subject" | "preheader" | "intro" | "cta" | "items">): Words => ({ kind: edition.kind, audience: edition.audience, reach: edition.reach, subject: edition.subject, preheader: edition.preheader, intro: edition.intro, cta: edition.cta, items: edition.items });
