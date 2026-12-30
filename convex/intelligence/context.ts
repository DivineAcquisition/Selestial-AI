/**
 * The Business Context Engine (docs/intelligence/00-architecture.md, "Context"). It decides what an agent should
 * know about the company before it acts, and returns it as typed items rather than a dump of the database:
 *
 *  - Only the sections an agent's lane needs (SECTION_ACCESS). Pay, costs and margins are in no section: they are
 *    the Owner's, and only the pricing tools give them to the Owner.
 *  - Every item names its source record, the kind of fact it is, and when it was true. Kinds:
 *      verified          the company's own records (services, cleaners, settings)
 *      owner_preference  what the Owner confirmed or set
 *      observation       what Selestial found (a situation, a past decision); it can go stale
 *      assumption        never produced here: an AI-generated statement is never passed on as context
 *  - What is missing is said, so an agent asks rather than guesses.
 *  - A budget keeps it small. Items are ordered by priority; anything cut is counted, never silently dropped.
 *
 * Text people typed is clipped to one line with angle brackets removed, so a record can't pose as an instruction.
 * Nothing a customer, applicant or cleaner wrote is included. Every read goes through an index on companyId.
 *
 * Company Chat keeps its own role-aware summary (lib/chat/business.ts); this engine adds what is happening across
 * the business (`situationLines`) to it, and gives the agent runtime the same facts per agent (`agentContext`).
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { inboxesOf, inboxWords } from "../lib/inbox/mailboxes";
import { businessSettingsOf } from "../lib/settings/business";
import { factLines, factsOf } from "../lib/setup/facts";
import { priceSummary, usualLaborMinutes } from "../lib/services/engine";
import { publishedCatalog } from "../lib/services/store";
import { minutesWords } from "../lib/services/words";
import type { Agent } from "../lib/statuses";

export const CONTEXT_VERSION = "context-2026-12-09";
const HOUR = 3_600_000;

export const SECTIONS = ["company", "owner_confirmed", "situations", "services", "team", "hiring", "decisions"] as const;
export type Section = (typeof SECTIONS)[number];

/** Which sections each agent's lane reads. Anything not listed is withheld from that agent. */
export const SECTION_ACCESS: Record<Agent, readonly Section[]> = {
  sales: ["company", "owner_confirmed", "situations", "services", "team", "decisions"],
  "customer-care": ["company", "owner_confirmed", "situations", "services", "decisions"],
  retention: ["company", "owner_confirmed", "situations", "services", "decisions"],
  dispatch: ["company", "owner_confirmed", "situations", "services", "team", "hiring", "decisions"],
  recruiter: ["company", "owner_confirmed", "situations", "team", "hiring", "decisions"],
  quality: ["company", "owner_confirmed", "situations", "services", "decisions"],
  marketing: ["company", "owner_confirmed", "services"],
  prospector: ["company", "owner_confirmed", "services"],
};

/** Lower comes first when the budget runs short. */
const PRIORITY: Record<Section, number> = { company: 0, situations: 1, owner_confirmed: 2, services: 3, team: 4, hiring: 5, decisions: 6 };
/** An observation older than this is shown as possibly out of date. */
const STALE_AFTER: Partial<Record<Section, number>> = { situations: 6 * HOUR, decisions: 7 * 24 * HOUR };

export type ContextKind = "verified" | "owner_preference" | "observation";
export type ContextItem = { section: Section; text: string; kind: ContextKind; source: { table: string; id?: string }; asOf: number; stale: boolean };
export type ResolvedContext = { agent: Agent; items: ContextItem[]; missing: string[]; withheld: Section[]; cut: number; version: string };

/** Company data is typed by people: one line, no angle brackets, shortened. */
export const clip = (text: string, max: number) => text.replace(/\s+/g, " ").replace(/[<>]/g, "").trim().slice(0, max);

type Read = { items: Omit<ContextItem, "section" | "stale">[]; missing?: string[] };

async function companySection(ctx: QueryCtx, company: Doc<"companies">): Promise<Read> {
  const settings = businessSettingsOf(company);
  const items: Read["items"] = [{ text: `${clip(company.name, 80)}, on ${company.timezone} time.`, kind: "verified", source: { table: "companies", id: company._id }, asOf: company._creationTime }];
  const missing: string[] = [];
  if (settings.serviceAreas.length) {
    const list = settings.serviceAreas.length <= 15 ? ` (${settings.serviceAreas.join(", ")})` : "";
    items.push({ text: `Books work in ${settings.serviceAreas.length} postal ${settings.serviceAreas.length === 1 ? "code" : "codes"}${list}.`, kind: "owner_preference", source: { table: "companies", id: company._id }, asOf: company._creationTime });
  } else missing.push("The company has not set the postal codes it serves.");
  for (const row of await inboxesOf(ctx, company._id)) items.push({ text: inboxWords(row), kind: "verified", source: { table: "mailboxConnections", id: row._id }, asOf: row.createdAt });
  return { items, missing };
}

async function ownerConfirmedSection(ctx: QueryCtx, company: Doc<"companies">): Promise<Read> {
  const rows = await factsOf(ctx, company._id);
  const asOf = Math.max(0, ...rows.map((row) => row._creationTime));
  return { items: factLines(rows).map((line) => ({ text: clip(line.replace(/^- /, ""), 300), kind: "owner_preference" as const, source: { table: "companyFacts" }, asOf })) };
}

async function situationsSection(ctx: QueryCtx, company: Doc<"companies">, agent: Agent): Promise<Read> {
  const rows = await ctx.db
    .query("situations")
    .withIndex("by_company_status_seen", (q) => q.eq("companyId", company._id).eq("status", "open"))
    .order("desc")
    .take(10);
  return {
    items: rows
      .filter((row) => row.concerns.includes(agent) || row.observedBy === agent)
      .map((row) => ({ text: clip(`${row.title}. ${row.summary} ${row.response}`, 600), kind: "observation" as const, source: { table: "situations", id: row._id }, asOf: row.lastSeenAt })),
  };
}

async function servicesSection(ctx: QueryCtx, company: Doc<"companies">): Promise<Read> {
  const live = await publishedCatalog(ctx, company._id);
  if (!live.length) return { items: [], missing: ["No service is published yet, so there are no prices to quote from."] };
  return {
    items: live.slice(0, 15).map(({ service, version }) => ({
      text: `${clip(service.name, 80)}: ${priceSummary(version.spec)}; usual crew of ${version.spec.team.crewSize}, about ${minutesWords(usualLaborMinutes(version.spec))} of labor.`,
      kind: "verified" as const,
      source: { table: "serviceVersions", id: version._id },
      asOf: version._creationTime,
    })),
  };
}

async function teamSection(ctx: QueryCtx, company: Doc<"companies">): Promise<Read> {
  const counts: Record<string, number> = {};
  for (const status of ["ready", "onboarding"] as const) {
    counts[status] = (
      await ctx.db
        .query("cleaners")
        .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", status))
        .take(500)
    ).length;
  }
  const missing = counts.ready ? [] : ["No cleaner is marked ready for work."];
  return { items: [{ text: `${counts.ready} ${counts.ready === 1 ? "cleaner is" : "cleaners are"} ready for work; ${counts.onboarding} onboarding.`, kind: "verified", source: { table: "cleaners" }, asOf: Date.now() }], missing };
}

async function hiringSection(ctx: QueryCtx, company: Doc<"companies">): Promise<Read> {
  const rows = await ctx.db
    .query("hiringNeeds")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "open"))
    .take(10);
  if (!rows.length) return { items: [{ text: "No hiring role is open.", kind: "verified", source: { table: "hiringNeeds" }, asOf: Date.now() }] };
  return { items: rows.map((row) => ({ text: `Open role: ${clip(row.title, 80)}, ${row.openings} ${row.openings === 1 ? "opening" : "openings"} in ${clip(row.location, 80)}.`, kind: "owner_preference" as const, source: { table: "hiringNeeds", id: row._id }, asOf: row.createdAt })) };
}

async function decisionsSection(ctx: QueryCtx, company: Doc<"companies">, agent: Agent): Promise<Read> {
  const rows = await ctx.db
    .query("decisionRecords")
    .withIndex("by_company_agent_created", (q) => q.eq("companyId", company._id).eq("agent", agent))
    .order("desc")
    .take(3);
  return { items: rows.map((row) => ({ text: clip(`Earlier decision: ${row.selected}`, 300), kind: "observation" as const, source: { table: "decisionRecords", id: row._id }, asOf: row.createdAt })) };
}

const READERS: Record<Section, (ctx: QueryCtx, company: Doc<"companies">, agent: Agent) => Promise<Read>> = {
  company: companySection,
  owner_confirmed: ownerConfirmedSection,
  situations: situationsSection,
  services: servicesSection,
  team: teamSection,
  hiring: hiringSection,
  decisions: decisionsSection,
};

/** What `agent` should know about the company now, within `budgetChars`. Reads only; changes nothing. */
export async function resolveAgentContext(ctx: QueryCtx, companyId: Id<"companies">, agent: Agent, options: { now?: number; budgetChars?: number } = {}): Promise<ResolvedContext> {
  const now = options.now ?? Date.now();
  const budget = options.budgetChars ?? 6000;
  const company = await ctx.db.get(companyId);
  if (!company) return { agent, items: [], missing: ["The company was not found."], withheld: [...SECTIONS], cut: 0, version: CONTEXT_VERSION };
  const allowed = SECTION_ACCESS[agent];
  const withheld = SECTIONS.filter((section) => !allowed.includes(section));
  const all: ContextItem[] = [];
  const missing: string[] = [];
  for (const section of [...allowed].sort((a, b) => PRIORITY[a] - PRIORITY[b])) {
    const read = await READERS[section](ctx, company, agent);
    for (const item of read.items) all.push({ ...item, section, stale: STALE_AFTER[section] !== undefined && now - item.asOf > STALE_AFTER[section]! });
    missing.push(...(read.missing ?? []));
  }
  const items: ContextItem[] = [];
  let used = 0;
  for (const item of all) {
    if (used + item.text.length > budget) break;
    items.push(item);
    used += item.text.length;
  }
  return { agent, items, missing, withheld, cut: all.length - items.length, version: CONTEXT_VERSION };
}

const KIND_WORDS: Record<ContextKind, string> = { verified: "from the records", owner_preference: "set by the Owner", observation: "found by Selestial" };

/** The context as prompt text: one line per item, with where it came from, and what is missing. */
export function renderContext(resolved: ResolvedContext): string {
  const lines = resolved.items.map((item) => `- ${item.text} (${KIND_WORDS[item.kind]}${item.stale ? ", may be out of date" : ""})`);
  if (resolved.cut > 0) lines.push(`- ${resolved.cut} more ${resolved.cut === 1 ? "item was" : "items were"} left out for length; read them with your tools if you need them.`);
  if (resolved.missing.length) lines.push("Not known (ask, or say so; never guess):", ...resolved.missing.map((line) => `- ${line}`));
  return lines.join("\n");
}

/** The runtime's hook: the business context text for one run's system prompt. */
export async function agentContext(ctx: QueryCtx, companyId: Id<"companies">, agent: Agent, now = Date.now()): Promise<string> {
  return renderContext(await resolveAgentContext(ctx, companyId, agent, { now }));
}

/** What is happening across the business now, for Company Chat. Open situations only. */
export async function situationLines(ctx: QueryCtx, companyId: Id<"companies">): Promise<string[]> {
  const rows = await ctx.db
    .query("situations")
    .withIndex("by_company_status_seen", (q) => q.eq("companyId", companyId).eq("status", "open"))
    .order("desc")
    .take(5);
  return rows.map((row) => `- ${clip(row.title, 120)}: ${clip(row.summary, 300)} ${clip(row.response, 200)}${row.responseState === "awaiting_owner" ? " (The Owner's decision is needed.)" : ""}`);
}
