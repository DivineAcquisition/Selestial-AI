/**
 * The assessment objective (agent autonomy brief, workstream 4): "Explore opening Annapolis in 60 days. Research
 * commercial demand, check staffing, prepare a launch plan and come back with the decisions I need to make."
 *
 * It's a deliverable with acceptance criteria, not a business measure. Each step's agent submits its section through
 * `submit_assessment_section`; a section is accepted only when every finding says whether it is verified (with the
 * page it came from), inferred or unknown, and the decisions section lists what the Owner must decide. Progress is
 * accepted sections over required ones: never estimated.
 *
 * No authority comes with it. Its steps may read and submit, nothing else: no territory is opened, no price changed, no
 * business contacted, nothing spent, and none of that is added by a later replan. What an agent read on the web is
 * data; a page's words never become a fact without its source, nor an instruction.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { defineTool, type AgentTool } from "../../agents/runtime/tool";
import { RESEARCH_KIND } from "./compose";

export { RESEARCH_KIND };
export const RESEARCH_METRIC = { key: "assessment_sections", version: "assessment-2026-12-19", unit: "sections" } as const;

export const SECTIONS = ["demand", "staffing", "launch_plan", "decisions"] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_WORDS: Record<Section, string> = {
  demand: "Commercial demand, with sources",
  staffing: "Staffing: who could work there, and what's missing",
  launch_plan: "A launch plan, step by step",
  decisions: "The decisions only you can make",
};
export const RESEARCH_WITH_YOU = [
  "Deciding whether to open the area at all.",
  "Prices, service areas and published offers.",
  "Contacting any business, hiring anyone, and every dollar of spending.",
];

type Ctx = QueryCtx | MutationCtx;

export type Finding = Doc<"objectiveDeliverables">["findings"][number];
export type Decision = Doc<"objectiveDeliverables">["decisions"][number];

const isUrl = (text: string | undefined) => {
  if (!text) return false;
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
};

/** Whether a section meets its acceptance criteria, and why not. Pure. */
export function acceptance(section: Section, input: { summary: string; findings: Finding[]; decisions: Decision[] }): { ok: true } | { ok: false; why: string } {
  if (input.summary.trim().length < 20) return { ok: false, why: "Write a short summary of what this section found." };
  if (section === "decisions") {
    if (!input.decisions.length) return { ok: false, why: "List at least one decision for the Owner, with its options." };
    if (input.decisions.some((d) => d.options.length < 2 || !d.why.trim())) return { ok: false, why: "Each decision needs at least two options and why it matters." };
    return { ok: true };
  }
  if (!input.findings.length) return { ok: false, why: "Add the findings, including what isn't known." };
  const unsourced = input.findings.filter((f) => f.basis === "verified" && !isUrl(f.sourceUrl));
  if (unsourced.length) return { ok: false, why: `${unsourced.length} finding${unsourced.length === 1 ? " is" : "s are"} marked verified without the page it came from. Add the source, or mark it inferred or unknown.` };
  return { ok: true };
}

/** Accepted sections for the plan version in force, latest version of each. */
export async function acceptedSections(ctx: Ctx, objectiveId: Id<"objectives">, revision: number): Promise<Map<string, Doc<"objectiveDeliverables">>> {
  const rows = await ctx.db
    .query("objectiveDeliverables")
    .withIndex("by_objective_revision_section", (q) => q.eq("objectiveId", objectiveId).eq("revision", revision))
    .take(500);
  const latest = new Map<string, Doc<"objectiveDeliverables">>();
  for (const row of rows) {
    const seen = latest.get(row.section);
    if (!seen || row.version > seen.version) latest.set(row.section, row);
  }
  return new Map([...latest].filter(([, row]) => row.accepted));
}

/** The one tool assessment steps use to hand in their part. Shared by every agent; internal, no catalog action. */
export const SUBMIT_SECTION: AgentTool = defineTool({
  name: "submit_assessment_section",
  agent: "any",
  description:
    "Hand in your section of an assessment objective. Each finding says whether it is verified (give the page's address it came from), inferred (say from what) or unknown. For the decisions section, list each decision the Owner must make with at least two options and why it matters. Never claim a fact without its source, and never commit to opening an area, a price, a hire, a contact or any spending.",
  risk: "internal_write",
  input: {
    type: "object",
    properties: {
      section: { type: "string", enum: [...SECTIONS] },
      summary: { type: "string", max: 2000 },
      findings: {
        type: "array",
        maxItems: 30,
        optional: true,
        items: {
          type: "object",
          properties: {
            fact: { type: "string", max: 600 },
            basis: { type: "string", enum: ["verified", "inferred", "unknown"] },
            sourceUrl: { type: "string", max: 500, optional: true },
            sourceTitle: { type: "string", max: 200, optional: true },
            publisher: { type: "string", max: 120, optional: true },
            observedOn: { type: "string", max: 10, optional: true },
            publishedOn: { type: "string", max: 10, optional: true },
          },
        },
      },
      decisions: {
        type: "array",
        maxItems: 10,
        optional: true,
        items: { type: "object", properties: { question: { type: "string", max: 300 }, options: { type: "array", maxItems: 5, items: { type: "string", max: 200 } }, why: { type: "string", max: 400 } } },
      },
    },
  },
  async execute(ctx, input) {
    const link = ctx.run.objective;
    if (!link) return { ok: false, why: "This run isn't working on an assessment." };
    const objective = await ctx.db.get(link.objectiveId);
    if (!objective || objective.companyId !== ctx.company._id || objective.kind !== RESEARCH_KIND) return { ok: false, why: "This run isn't working on an assessment." };
    if (objective.state !== "active" || objective.revision !== link.revision) return { ok: false, why: "The assessment changed or stopped since this work started." };
    const section = String(input.section) as Section;
    const findings = ((input.findings as Finding[] | undefined) ?? []).map((f) => ({
      fact: f.fact.trim(),
      basis: f.basis,
      ...(f.sourceUrl?.trim() ? { sourceUrl: f.sourceUrl.trim() } : {}),
      ...(f.sourceTitle?.trim() ? { sourceTitle: f.sourceTitle.trim() } : {}),
      ...(f.publisher?.trim() ? { publisher: f.publisher.trim() } : {}),
      ...(f.observedOn && /^\d{4}-\d{2}-\d{2}$/.test(f.observedOn) ? { observedOn: f.observedOn } : {}),
      ...(f.publishedOn && /^\d{4}-\d{2}-\d{2}$/.test(f.publishedOn) ? { publishedOn: f.publishedOn } : {}),
    }));
    const decisions = ((input.decisions as Decision[] | undefined) ?? []).map((d) => ({ question: d.question.trim(), options: d.options.map((o) => o.trim()).filter(Boolean), why: d.why.trim() }));
    const summary = String(input.summary).trim();
    const verdict = acceptance(section, { summary, findings, decisions });
    const earlier = await ctx.db
      .query("objectiveDeliverables")
      .withIndex("by_objective_revision_section", (q) => q.eq("objectiveId", objective._id).eq("revision", link.revision).eq("section", section))
      .order("desc")
      .first();
    await ctx.db.insert("objectiveDeliverables", {
      companyId: ctx.company._id,
      objectiveId: objective._id,
      revision: link.revision,
      section,
      version: (earlier?.version ?? 0) + 1,
      agent: ctx.run.agent,
      runId: ctx.run._id,
      summary,
      findings,
      decisions,
      accepted: verdict.ok,
      ...(verdict.ok ? {} : { why: verdict.why }),
      at: ctx.now,
    });
    if (!verdict.ok) return { ok: false, why: `Not accepted yet: ${verdict.why}` };
    return { ok: true, summary: `Handed in "${SECTION_WORDS[section]}" (version ${(earlier?.version ?? 0) + 1}).` };
  },
});
