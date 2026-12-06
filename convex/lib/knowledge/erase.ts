import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { stopSource } from "../../knowledgeSources";

/**
 * Erasing a client or cleaner reaches the copies Company Knowledge keeps of them: the questions and replies that
 * named them, and the labels on usage records. Gaps and reply suggestions that came from the erased person's own
 * words are blanked and closed; elsewhere only the full name is replaced (short names are left alone, as in the
 * rest of erasure). Approved entries keep their words: they are the company's knowledge, not the person's.
 *
 * Calls with an erased client stop at once. Everything else goes page by page in scheduled steps
 * (`knowledgeErasure.step`), so a company with years of usage records or long version histories is erased
 * completely instead of only its newest rows, and never past a mutation's read limits.
 */
const ERASED = "(erased)";
const SOURCES_PER_STEP = 2000;

export type ErasePhase = "gaps" | "replies" | "uses" | "versions" | "previews";
export const ERASE_PHASES: ErasePhase[] = ["gaps", "replies", "uses", "versions", "previews"];
/** Rows read per step. Versions carry entry bodies (up to 60k characters), so they go fewer at a time. */
export const PAGE: Record<ErasePhase, number> = { gaps: 500, replies: 500, uses: 1000, versions: 60, previews: 500 };

export type EraseJob = { companyId: Id<"companies">; name: string; replacement: string; records: string[]; ownWords: boolean };
type Ref = { table: string; id: string; label: string };

function swap(value: string, name: string, replacement: string): string {
  return name.length >= 3 && value.includes(name) ? value.split(name).join(replacement) : value;
}

/**
 * Starts erasing one person from Company Knowledge. Stops their calls now and schedules the rest. Returns how many
 * call sources were stopped.
 */
export async function eraseFromKnowledge(ctx: MutationCtx, input: EraseJob): Promise<{ calls: number }> {
  const job = { ...input, name: input.name.trim() };
  const ids = new Set(job.records);
  let calls = 0;
  // A call with the erased client is their own words: the source stops, its text is purged, and what was approved
  // from it waits for a person to keep (as the company's own words) or archive.
  if (job.ownWords) {
    const sources = await ctx.db.query("knowledgeSources").withIndex("by_company_updated", (q) => q.eq("companyId", job.companyId)).take(SOURCES_PER_STEP);
    for (const source of sources) {
      if (source.kind !== "call" || !source.call || !source.call.customerIds.some((id) => ids.has(id)) || source.status === "removed") continue;
      await stopSource(ctx, source, "removed", "source_removed");
      await ctx.db.patch(source._id, { label: `Call, ${new Date(source.call.occurredAt).toISOString().slice(0, 10)}`, statusNote: "The client on this call was erased, so its transcript was deleted. Entries from it were paused." });
      calls += 1;
    }
  }
  await ctx.scheduler.runAfter(0, internal.knowledgeErasure.step, { ...job, phase: "gaps", cursor: null, erasedGaps: [] });
  return { calls };
}

/** One page of one phase. Returns the gap ids blanked on it, which later phases need to find replies made from them. */
export async function erasePage(ctx: MutationCtx, job: EraseJob & { phase: ErasePhase; cursor: string | null; erasedGaps: string[] }): Promise<{ cursor: string | null; done: boolean; blankedGaps: string[] }> {
  const { name, replacement } = job;
  const ids = new Set(job.records);
  const erasedGaps = new Set(job.erasedGaps);
  const names = (ref: Ref) => ids.has(ref.id);
  const relabel = (ref: Ref): Ref => ({ ...ref, label: ids.has(ref.id) ? replacement : swap(ref.label, name, replacement) });
  const close = (status: string) => (status === "open" ? { status: "dismissed" as const, resolvedAt: Date.now() } : {});
  const page = { cursor: job.cursor, numItems: PAGE[job.phase] };
  const blankedGaps: string[] = [];

  if (job.phase === "gaps" || job.phase === "replies") {
    const result = await ctx.db.query("knowledgeReviews").withIndex("by_company_status_updated", (q) => q.eq("companyId", job.companyId)).paginate(page);
    for (const row of result.page) {
      const d = row.detail;
      if (job.phase === "gaps") {
        if (d.kind !== "gap") continue;
        if (job.ownWords && d.affects.some(names)) {
          blankedGaps.push(row._id);
          await ctx.db.patch(row._id, { detail: { ...d, question: ERASED, affects: d.affects.filter((ref) => !names(ref)) }, ...close(row.status) });
        } else {
          const question = swap(d.question, name, replacement);
          const affects = d.affects.map(relabel);
          if (question !== d.question || affects.some((ref, i) => ref.label !== d.affects[i].label)) await ctx.db.patch(row._id, { detail: { ...d, question, affects } });
        }
      } else if (d.kind === "suggestion") {
        const fromThem = job.ownWords && (d.evidence.some((ref) => names(ref) || erasedGaps.has(ref.id)) || (name.length >= 3 && d.from.includes(name)));
        if (fromThem) {
          await ctx.db.patch(row._id, { detail: { ...d, from: swap(d.from, name, replacement), text: ERASED, uncertainty: ERASED, evidence: d.evidence.filter((ref) => !names(ref) && !erasedGaps.has(ref.id)).map(relabel) }, ...close(row.status) });
          continue;
        }
        const next = { ...d, from: swap(d.from, name, replacement), text: swap(d.text, name, replacement), uncertainty: swap(d.uncertainty, name, replacement), evidence: d.evidence.map(relabel) };
        if (JSON.stringify(next) !== JSON.stringify(d)) await ctx.db.patch(row._id, { detail: next });
      } else if (d.kind === "correction") {
        const next = { ...d, original: swap(d.original, name, replacement), corrected: swap(d.corrected, name, replacement), context: swap(d.context, name, replacement) };
        if (JSON.stringify(next) !== JSON.stringify(d)) await ctx.db.patch(row._id, { detail: next });
      }
    }
    return { cursor: result.continueCursor, done: result.isDone, blankedGaps };
  }

  if (job.phase === "uses") {
    const result = await ctx.db.query("knowledgeUses").withIndex("by_company_at", (q) => q.eq("companyId", job.companyId)).paginate(page);
    for (const use of result.page) {
      if (!use.record) continue;
      const record = relabel(use.record);
      if (record.label !== use.record.label) await ctx.db.patch(use._id, { record });
    }
    return { cursor: result.continueCursor, done: result.isDone, blankedGaps };
  }

  if (job.phase === "versions") {
    const result = await ctx.db.query("knowledgeVersions").withIndex("by_company_entry_version", (q) => q.eq("companyId", job.companyId)).paginate(page);
    for (const version of result.page as Doc<"knowledgeVersions">[]) {
      const p = version.provenance;
      if (!p || (!p.record && !p.quote)) continue;
      const record = p.record ? relabel(p.record) : undefined;
      const quote = p.quote !== undefined ? swap(p.quote, name, replacement) : undefined;
      if (record?.label !== p.record?.label || quote !== p.quote) await ctx.db.patch(version._id, { provenance: { ...p, ...(record ? { record } : {}), ...(quote !== undefined ? { quote } : {}) } });
    }
    return { cursor: result.continueCursor, done: result.isDone, blankedGaps };
  }

  const result = await ctx.db.query("knowledgePreviews").withIndex("by_company_member_created", (q) => q.eq("companyId", job.companyId)).paginate(page);
  for (const preview of result.page) {
    const question = swap(preview.question, name, replacement);
    const answer = preview.answer !== undefined ? swap(preview.answer, name, replacement) : undefined;
    if (question !== preview.question || answer !== preview.answer) await ctx.db.patch(preview._id, { question, answer });
  }
  return { cursor: result.continueCursor, done: result.isDone, blankedGaps };
}
