/**
 * "What this agent knows": the business context an agent's runs read (convex/intelligence/context.ts), by section,
 * each line with where it came from, how fresh it is and what kind of fact it is, and the company memory every agent
 * reads, with who wrote it. Owner only, since memory is the Owner's to edit (agentRuntime.editMemory, deleteMemory).
 * No prompt text is returned: only the facts, as the agent receives them, and their sources.
 */
import { ownerQuery } from "./lib/builders";
import { agentValidator } from "./lib/statuses";
import { resolveAgentContext, type Section } from "./intelligence/context";
import { isLive, verificationOf } from "./agents/memory/store";

const SECTION_WORDS: Record<Section, string> = {
  company: "Your business",
  owner_confirmed: "What you confirmed",
  situations: "Happening now",
  services: "Services and prices",
  team: "Team",
  hiring: "Hiring",
  decisions: "Recent decisions",
};

const KIND_WORDS = { verified: "From your records", owner_preference: "Set by you", observation: "Found by Selestial" } as const;

/** Where a person checks or changes a source. */
const SOURCE_HREF: Record<string, string> = {
  companies: "/app/settings/business",
  companyFacts: "/app/knowledge",
  serviceVersions: "/app/services",
  situations: "/app",
  decisionRecords: "/app/decisions",
  cleaners: "/app/cleaners",
  hiringNeeds: "/app/agents/recruiter",
};

const MEMORY_LIMIT = 50;

export const forAgent = ownerQuery({
  args: { agent: agentValidator },
  handler: async (ctx, args) => {
    const now = Date.now();
    const resolved = await resolveAgentContext(ctx, ctx.companyId, args.agent, { now });
    const sections = new Map<Section, { section: Section; label: string; lines: { text: string; kind: string; asOf: number; stale: boolean; href: string | null }[] }>();
    for (const item of resolved.items) {
      if (!sections.has(item.section)) sections.set(item.section, { section: item.section, label: SECTION_WORDS[item.section], lines: [] });
      sections.get(item.section)!.lines.push({ text: item.text, kind: KIND_WORDS[item.kind], asOf: item.asOf, stale: item.stale, href: SOURCE_HREF[item.source.table] ?? null });
    }
    const memories = await ctx.db
      .query("agentMemories")
      .withIndex("by_company_scope", (q) => q.eq("companyId", ctx.companyId).eq("scope", "company"))
      .order("desc")
      .take(MEMORY_LIMIT);
    return {
      agent: args.agent,
      sections: [...sections.values()],
      missing: resolved.missing,
      withheld: resolved.withheld.map((s) => SECTION_WORDS[s]),
      // Company memory: every agent reads it. An agent's own note is not a confirmed fact, and the page says so.
      // Only what agents still read: not replaced by an edit, and not expired.
      memories: memories.filter((row) => isLive(row, now)).map((row) => ({
        memoryId: row._id,
        kind: row.kind,
        text: row.text,
        by: row.source === "owner" ? "You" : row.source === "approval" ? "Your decision" : "An agent (not confirmed)",
        confirmed: verificationOf(row) === "confirmed",
        expiresAt: row.expiresAt ?? null,
        updatedAt: row.updatedAt,
      })),
      version: resolved.version,
    };
  },
});
