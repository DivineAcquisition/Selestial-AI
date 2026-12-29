/** Opening shared work and the records behind it for one person, each checked as it is opened. Who may see it at all is who.ts. */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { memberMayUse } from "../../lib/areas";
import { describeRecord, type RecordTable } from "../../lib/chat/tools";
import { isOwner } from "../../lib/roles";
import { AGENT_AREAS } from "../runtime/person";
import type { Evidence, Ref } from "./schema";
import { HIRING_TABLES, linksOf, type Conversation } from "./store";
import { maySee, type Reader } from "./who";

type Ctx = QueryCtx | MutationCtx;

/** Also what it is about: an applicant's record is Recruiting's, whichever agents talk about it. */
export async function readable(ctx: Ctx, reader: Reader, id: Id<"agentConversations">): Promise<Conversation | null> {
  const conversation = await ctx.db.get(id);
  if (!conversation || !maySee(reader, conversation)) return null;
  if (memberMayUse(reader.member, reader.role, AGENT_AREAS.recruiter)) return conversation;
  return (await linksOf(ctx, id)).some((ref) => HIRING_TABLES.includes(ref.table)) ? null : conversation;
}

export type OpenRef = { table: string; id: string; label: string; href: string | null };

const HREF: Partial<Record<string, (id: string) => string>> = {
  jobs: (id) => `/app/agents/dispatch/dispatch-board?open=${id}`,
  cleaners: (id) => `/app/cleaners/${id}`,
  applications: (id) => `/app/agents/recruiter/applicants?open=${id}`,
  retentionCases: (id) => `/app/agents/retention/recovery?open=${id}`,
  careRequests: (id) => `/app/agents/customer-care/requests?open=${id}`,
  qualityCases: (id) => `/app/agents/quality/cases?open=${id}`,
  objectives: (id) => `/app/objectives/${id}`,
  situations: () => "/app",
};
const PLAIN: Partial<Record<string, string>> = { retentionCases: "Recovery case", careRequests: "Customer's request", qualityCases: "Quality case", objectives: "Objective", situations: "Staffing forecast", agentRunSteps: "Look-up" };

/**
 * One linked record for this person now, or null when they may not open it: the label comes from the record, and a record
 * that is gone, another company's or not theirs shows as nothing at all.
 */
export async function openRef(ctx: Ctx, reader: Reader, ref: Ref): Promise<OpenRef | null> {
  if (HIRING_TABLES.includes(ref.table) && !memberMayUse(reader.member, reader.role, AGENT_AREAS.recruiter)) return null;
  if (["customers", "properties", "cleaners", "jobs", "applications", "hiringNeeds", "salesOpportunities"].includes(ref.table)) {
    const described = await describeRecord({ ...ctx, company: reader.company, role: reader.role, member: reader.member } as Parameters<typeof describeRecord>[0], ref.table as RecordTable, ref.id);
    if (!described) return null;
    const label = described.label.charAt(0).toUpperCase() + described.label.slice(1);
    return { table: ref.table, id: ref.id, label, href: HREF[ref.table]?.(ref.id) ?? described.link?.href ?? null };
  }
  const table = ref.table as "retentionCases" | "careRequests" | "qualityCases" | "objectives" | "situations";
  if (!(table in PLAIN) || !(table in HREF)) return null;
  const id = ctx.db.normalizeId(table, ref.id);
  const row = id ? ((await ctx.db.get(id)) as { companyId: Id<"companies">; title?: string; restricted?: boolean } | null) : null;
  if (!row || row.companyId !== reader.companyId) return null;
  if (row.restricted && !isOwner(reader.role)) return null;
  return { table, id: ref.id, label: row.title ?? PLAIN[table]!, href: HREF[table]!(ref.id) };
}

export type OpenEvidence = { kind: Evidence["kind"]; label: string; asOf: number; record: OpenRef | null; withheld: boolean };

/** Evidence as this person may see it. What they may not open keeps its kind and time, and nothing that names it. */
export async function openEvidence(ctx: Ctx, reader: Reader, evidence: readonly Evidence[]): Promise<OpenEvidence[]> {
  const out: OpenEvidence[] = [];
  for (const row of evidence) {
    const internal = row.ref?.table === "agentRunSteps" || row.ref?.table === "agentConversationMessages" || row.ref?.table === "agentThreadMessages";
    const record = row.ref && !internal ? await openRef(ctx, reader, row.ref) : null;
    const withheld = row.ref !== undefined && !internal && record === null;
    out.push({ kind: row.kind, label: withheld ? "A record you can't open" : row.label, asOf: row.asOf, record, withheld });
  }
  return out;
}
