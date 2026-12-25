/**
 * Public research for agents (agent autonomy brief, workstream 5). Prospector researches accounts under
 * "prospector.research_accounts"; Marketing under "marketing.gather_research". The gate applies each agent's own level,
 * plan and pause, and a run started from an outside message can't widen who is researched (only what to look up).
 *
 * Research never contacts anyone, verifies an email address, or supplies an approved company claim: its findings go to a
 * person or to the existing verification and sending workflows, which check suppression and eligibility themselves.
 */
import type { Agent } from "../statuses";
import { defineTool, type AgentTool } from "../../agents/runtime/tool";
import { startResearch } from "./start";

const ACTION: Partial<Record<Agent, string>> = { prospector: "prospector.research_accounts", marketing: "marketing.gather_research" };

export function researchTool(agent: "prospector" | "marketing"): AgentTool {
  return defineTool({
    name: "research_public",
    agent,
    description:
      "Search public sources (the web; X when asked) for facts you need: recently opened businesses, public RFPs, local expansion news. Send only the question and the place, never a customer's, applicant's or contact's details. It runs in the background and charges one research brief from the company's credits; an identical question within a day is reused at no charge. Read the results with read_research. Findings are leads to review, not permission to contact anyone.",
    risk: "internal_write",
    action: ACTION[agent],
    input: {
      type: "object",
      properties: {
        question: { type: "string", max: 400 },
        location: { type: "string", max: 80 },
        domains: { type: "array", maxItems: 5, optional: true, items: { type: "string", max: 120 }, description: "Only these sites, e.g. an official procurement portal." },
        includeX: { type: "boolean", optional: true },
        fresh: { type: "boolean", optional: true, description: "Time-sensitive: don't reuse today's answer." },
      },
    },
    async review(_ctx, input) {
      const question = String(input.question);
      // A question carrying an email address or a phone number would send personal details to a public search.
      if (/[\w.+-]+@[\w-]+\.[\w.]+|\+?\d[\d\s().-]{8,}\d/.test(question)) return { summary: "Research", refuse: "Ask without email addresses or phone numbers: research sends only the question and the place." };
      return { summary: `Research: ${question.slice(0, 120)} (${String(input.location).slice(0, 60)})` };
    },
    async execute(ctx, input) {
      const started = await startResearch(ctx, {
        company: ctx.company,
        agent,
        runId: ctx.run._id,
        ask: { question: String(input.question), location: String(input.location), ...(Array.isArray(input.domains) ? { domains: input.domains as string[] } : {}), ...(input.includeX === true ? { includeX: true } : {}) },
        ...(ctx.run.requestedBy ? { memberId: ctx.run.requestedBy.memberId } : {}),
        autonomous: !ctx.run.requestedBy || ctx.run.requestedBy.via !== "person",
        fresh: input.fresh === true,
      });
      if (started.state === "unavailable" || started.state === "held") return { ok: false, why: started.why ?? "Research didn't run." };
      return { ok: true, summary: started.cached ? "Reused today's answer to the same question." : "Research started; read the results with read_research.", result: { researchId: started.researchId, state: started.state, cached: started.cached } };
    },
  });
}

export const READ_RESEARCH: AgentTool = defineTool({
  name: "read_research",
  agent: "any",
  description: "Read a public research request's findings: each with its source, whether it is verified, inferred or unknown, any disagreement between sources, and what to do next. Businesses the company already knows are left out.",
  risk: "read",
  input: { type: "object", properties: { researchId: { type: "string", max: 64 } } },
  async execute(ctx, input) {
    const id = ctx.db.normalizeId("publicResearchRuns", String(input.researchId));
    const run = id ? await ctx.db.get(id) : null;
    if (!run || run.companyId !== ctx.company._id) return { ok: false, why: "No such research." };
    if (run.state !== "done") return { ok: true, summary: `Research is ${run.state}${run.why ? `: ${run.why}` : "."}`, result: { state: run.state, why: run.why ?? null } };
    return {
      ok: true,
      summary: `${run.findings.length} finding${run.findings.length === 1 ? "" : "s"}${run.skippedKnown ? `, ${run.skippedKnown} already known left out` : ""}.`,
      result: { state: run.state, note: run.why ?? null, findings: run.findings.map((f) => ({ business: f.business, fact: f.fact, basis: f.basis, source: f.sourceUrl, openedOn: f.openedOn, publishedOn: f.publishedOn, conflict: f.conflict, next: f.nextAction })) },
      display: [{ kind: "records", title: "Research findings", items: run.findings.slice(0, 12).map((f) => ({ title: f.business, subtitle: f.fact.slice(0, 140), badge: f.conflict ? "Sources disagree" : f.basis === "verified" ? "Verified" : f.basis === "inferred" ? "Inferred" : "Unknown", ...(f.sourceUrl ? { href: f.sourceUrl } : {}) })) }],
    };
  },
});
