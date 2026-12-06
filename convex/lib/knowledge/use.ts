/**
 * Consulting Company Knowledge for a piece of work, and keeping the record of it (docs/knowledge/00-architecture.md,
 * sections 5 and 6). Every caller, Company Chat and the seven agents, goes through `consult`: it retrieves with the
 * reader's permissions, records which approved versions supported the work (`knowledgeUses`), and opens or updates a
 * knowledge gap in Needs review when nothing reliable was found.
 *
 * The usage record keeps entry ids and versions, the purpose and a link to the record, never the words sent or the
 * question's answer, so it is no back door to restricted content: the Agent usage view re-checks each entry's access
 * before naming it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { publishedByKey } from "../services/store";
import { allowed, forModel, readerLabel, readerName, retrieve, type Reader, type Retrieved, type WorkContext } from "./retrieve";
import type { KnowledgeReader } from "./schema";
import { openReview, terms } from "./store";

export type RecordLink = { table: string; id: string; label: string };

export type Consulted = Retrieved & {
  /** The block to put in the model's prompt: quoted, untrusted company material. */
  block: string;
};

const QUESTION_LIMIT = 300;

/** A gap is the same gap when it asks about the same things, whatever the wording's order or filler words. */
export function gapKey(question: string): string {
  const words = [...new Set(terms(question))].sort().slice(0, 12);
  return `gap:${words.join("-").slice(0, 160) || "general"}`;
}

export async function consult(
  ctx: MutationCtx,
  input: {
    companyId: Id<"companies">;
    reader: Reader;
    /** What is being asked or worked on, in words: the client's message, the visit's service, the question. */
    query: string;
    context?: WorkContext;
    /** Short words for the work, for example "reply to a lead" or "preview". */
    purpose: string;
    record?: RecordLink;
    /** Whether the work cannot be done well without an answer (a client asked a direct question). */
    blocking?: boolean;
    /** Test what Selestial knows records its use but never opens gaps from a test. */
    recordGap?: boolean;
    limit?: number;
  },
): Promise<Consulted> {
  const result = await retrieve(ctx, { companyId: input.companyId, reader: input.reader, query: input.query, context: input.context, limit: input.limit });
  const external = input.reader.kind === "agent" && input.reader.audience === "external";
  const outcome = result.conflicts.length ? "conflict" : result.missing ? "missing" : "supported";
  await ctx.db.insert("knowledgeUses", {
    companyId: input.companyId,
    reader: readerName(input.reader),
    purpose: input.purpose.slice(0, 120),
    cited: dedupe(result.passages.map((p) => ({ entryId: p.entryId, version: p.version }))),
    outcome,
    ...(input.record ? { record: { table: input.record.table, id: input.record.id, label: input.record.label.slice(0, 120) } } : {}),
    ...(input.reader.kind === "member" ? { memberId: input.reader.memberId } : {}),
    at: Date.now(),
  });
  if (result.missing && input.recordGap !== false && terms(input.query).length) {
    await noteGap(ctx, { companyId: input.companyId, reader: input.reader, question: input.query, record: input.record, blocking: input.blocking ?? false });
  }
  return { ...result, block: forModel(result, { external }) };
}

function dedupe(rows: { entryId: Id<"knowledgeEntries">; version: number }[]) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.entryId}:${row.version}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * One open gap per question: asked again, its count and the agents and records it affects grow; a blocking ask makes
 * it blocking. Visible to Owners and Managers, who answer it.
 */
export async function noteGap(ctx: MutationCtx, input: { companyId: Id<"companies">; reader: Reader; question: string; record?: RecordLink; blocking: boolean }): Promise<Id<"knowledgeReviews">> {
  const key = gapKey(input.question);
  const agent = readerLabel(readerName(input.reader));
  const now = Date.now();
  const open = (await ctx.db.query("knowledgeReviews").withIndex("by_company_key", (q) => q.eq("companyId", input.companyId).eq("key", key)).take(20)).find((row) => row.status === "open" && row.kind === "gap");
  const before = open?.detail.kind === "gap" ? open.detail : null;
  const affects = [...(before?.affects ?? [])];
  if (input.record && !affects.some((a) => a.table === input.record!.table && a.id === input.record!.id)) affects.push({ table: input.record.table, id: input.record.id, label: input.record.label.slice(0, 120) });
  const blocking = (before?.blocking ?? false) || input.blocking;
  return openReview(ctx, {
    companyId: input.companyId,
    kind: "gap",
    key,
    detail: {
      kind: "gap",
      question: before?.question ?? input.question.trim().slice(0, QUESTION_LIMIT),
      agents: [...new Set([...(before?.agents ?? []), agent])],
      affects: affects.slice(-10),
      blocking,
      occurrences: (before?.occurrences ?? 0) + 1,
      lastAt: now,
    },
    access: "managers",
    priority: blocking ? "blocking" : "normal",
  });
}

// ── For agents ──────────────────────────────────────────────────────────────────────────────────

export type AgentName = Exclude<KnowledgeReader, "chat">;

/** The work's client, property, service and area, from the records an agent has at hand. Other companies' ids are ignored. */
export async function workContext(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  from: { customerId?: Id<"customers"> | null; propertyId?: Id<"properties"> | null; jobId?: Id<"jobs"> | null; serviceIds?: string[]; serviceKeys?: string[]; area?: string | null },
): Promise<WorkContext> {
  const context: WorkContext = {};
  const job = from.jobId ? await ctx.db.get(from.jobId) : null;
  const ownJob = job && job.companyId === companyId ? job : null;
  const customerId = from.customerId ?? ownJob?.customerId;
  const customer = customerId ? await ctx.db.get(customerId) : null;
  if (customer?.companyId === companyId) context.customerId = customer._id;
  const propertyId = from.propertyId ?? ownJob?.propertyId;
  const property = propertyId ? await ctx.db.get(propertyId) : null;
  if (property?.companyId === companyId) {
    context.propertyId = property._id;
    if (property.address?.postalCode) context.area = property.address.postalCode;
  }
  if (from.area) context.area = from.area;
  const serviceIds = new Set<Id<"services">>();
  for (const raw of [...(from.serviceIds ?? []), ...(ownJob?.serviceSnapshot?.serviceId ? [ownJob.serviceSnapshot.serviceId] : [])]) {
    const id = ctx.db.normalizeId("services", raw);
    const service = id ? await ctx.db.get(id) : null;
    if (service?.companyId === companyId) serviceIds.add(service._id);
  }
  for (const key of from.serviceKeys ?? []) {
    const found = await publishedByKey(ctx, companyId, key);
    if (found) serviceIds.add(found.service._id);
  }
  if (serviceIds.size) context.serviceIds = [...serviceIds];
  return context;
}

/** One agent consulting knowledge for one piece of work. `audience` is who reads what it produces. */
export async function agentConsult(
  ctx: MutationCtx,
  input: {
    companyId: Id<"companies">;
    agent: AgentName;
    audience: "external" | "team" | "managers";
    query: string;
    context?: WorkContext;
    purpose: string;
    record?: RecordLink;
    blocking?: boolean;
    /** False where the query is the work's own description rather than a question someone asked. */
    recordGap?: boolean;
    limit?: number;
  },
): Promise<Consulted> {
  return consult(ctx, { ...input, reader: { kind: "agent", agent: input.agent, audience: input.audience } });
}

/**
 * The company's approved standards and instructions for one visit, read live for the cleaner's job page: what
 * Dispatch may give the crew, for this service, client and property. Read again each time the page loads, so an
 * archived, held or restricted entry disappears from the page at once; nothing is copied onto the visit.
 */
export async function visitGuidance(ctx: QueryCtx, job: Doc<"jobs">): Promise<{ title: string; text: string }[]> {
  const found = await visitFindings(ctx, job);
  return found.passages.map((p) => ({ title: p.title, text: p.text.replace(/^[^\n]*\n\n/, "").slice(0, 1200) }));
}

/** Records that Dispatch gave a visit's guidance to the crew, when a cleaner takes the visit. */
export async function recordVisitGuidance(ctx: MutationCtx, job: Doc<"jobs">): Promise<void> {
  const found = await visitFindings(ctx, job);
  const service = job.serviceSnapshot?.name ?? job.serviceType;
  await ctx.db.insert("knowledgeUses", {
    companyId: job.companyId,
    reader: "dispatch",
    purpose: "Visit instructions for the crew",
    cited: dedupe(found.passages.map((p) => ({ entryId: p.entryId, version: p.version }))),
    outcome: found.conflicts.length ? "conflict" : found.passages.length ? "supported" : "missing",
    record: { table: "jobs", id: job._id, label: service.slice(0, 120) },
    at: Date.now(),
  });
}

const VISIT_LIMIT = 6;

/**
 * Standards that match the visit's service, then every approved instruction written for this very client or
 * property (a cleaner's approved suggestion, a gate code note), whatever its words: those always reach the crew.
 */
async function visitFindings(ctx: QueryCtx, job: Doc<"jobs">): Promise<Retrieved> {
  const context = await workContext(ctx, job.companyId, { jobId: job._id });
  const service = job.serviceSnapshot?.name ?? job.serviceType;
  const now = Date.now();
  const found = await retrieve(ctx, { companyId: job.companyId, reader: VISIT_READER, query: `${service} visit instructions standards checklist supplies access`, context, limit: 4, now });
  if (!context.customerId && !context.propertyId) return found;
  const have = new Set<string>(found.passages.map((p) => p.entryId));
  const passages = [...found.passages];
  const approved = await ctx.db.query("knowledgeEntries").withIndex("by_company_status", (q) => q.eq("companyId", job.companyId).eq("status", "approved")).take(500);
  for (const entry of approved) {
    if (passages.length >= VISIT_LIMIT) break;
    if (have.has(entry._id)) continue;
    const forThisPlace = (context.propertyId && entry.appliesTo.propertyIds?.includes(context.propertyId)) || (context.customerId && entry.appliesTo.customerIds?.includes(context.customerId));
    if (!forThisPlace || !allowed(entry, VISIT_READER, context, now)) continue;
    const first = (await ctx.db.query("knowledgePassages").withIndex("by_company_entry", (q) => q.eq("companyId", job.companyId).eq("entryId", entry._id)).take(20)).filter((p) => p.version === entry.liveVersion).sort((a, b) => a.position - b.position)[0];
    if (!first) continue;
    const collection = await ctx.db.get(entry.collectionId);
    passages.push({ ref: `K${passages.length + 1}`, entryId: entry._id, version: first.version, title: entry.title, collection: collection?.name ?? "", kind: entry.kind, text: first.text, scope: "This client or property", external: entry.external, sourceLabel: null });
  }
  return { ...found, passages, missing: passages.length === 0 && found.playbook.length === 0 };
}

/** The crew are the company's own workforce: they read team knowledge, never Owner- or Manager-only entries. */
const VISIT_READER: Reader = { kind: "agent", agent: "dispatch", audience: "team" };
