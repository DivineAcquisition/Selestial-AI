import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { stopSource } from "../../knowledgeSources";

/**
 * Erasing a client or cleaner reaches the copies Company Knowledge keeps of them: the questions and replies that
 * named them, and the labels on usage records. Gaps and reply suggestions that came from the erased person's own
 * words are blanked and closed; elsewhere only the full name is replaced (short names are left alone, as in the
 * rest of erasure). Approved entries keep their words: they are the company's knowledge, not the person's.
 */
const MAX_ROWS = 5000;
const ERASED = "(erased)";

type Ref = { table: string; id: string; label: string };

function swap(value: string, name: string, replacement: string): string {
  return name.length >= 3 && value.includes(name) ? value.split(name).join(replacement) : value;
}

export async function eraseFromKnowledge(
  ctx: MutationCtx,
  input: { companyId: Id<"companies">; name: string; replacement: string; records: string[]; ownWords: boolean },
): Promise<{ blanked: number; renamed: number }> {
  const name = input.name.trim();
  const ids = new Set(input.records);
  const names = (ref: Ref) => ids.has(ref.id);
  const relabel = (ref: Ref): Ref => ({ ...ref, label: ids.has(ref.id) ? input.replacement : swap(ref.label, name, input.replacement) });
  let blanked = 0;
  let renamed = 0;
  const erasedGaps = new Set<string>();

  // A call with the erased client is their own words: the source stops, its text is purged, and what was approved
  // from it waits for a person to keep (as the company's own words) or archive.
  if (input.ownWords) {
    const sources = await ctx.db.query("knowledgeSources").withIndex("by_company_updated", (q) => q.eq("companyId", input.companyId)).take(MAX_ROWS);
    for (const source of sources) {
      if (source.kind !== "call" || !source.call || !source.call.customerIds.some((id) => ids.has(id)) || source.status === "removed") continue;
      await stopSource(ctx, source, "removed", "source_removed");
      await ctx.db.patch(source._id, { label: `Call, ${new Date(source.call.occurredAt).toISOString().slice(0, 10)}`, statusNote: "The client on this call was erased, so its transcript was deleted. Entries from it were paused." });
      blanked += 1;
    }
  }
  const reviews = [];
  for (const status of ["open", "resolved", "dismissed"] as const) {
    reviews.push(...(await ctx.db.query("knowledgeReviews").withIndex("by_company_status_updated", (q) => q.eq("companyId", input.companyId).eq("status", status)).take(MAX_ROWS)));
  }
  const close = (status: string) => (status === "open" ? { status: "dismissed" as const, resolvedAt: Date.now() } : {});
  for (const row of reviews) {
    const d = row.detail;
    if (d.kind !== "gap") continue;
    if (input.ownWords && d.affects.some(names)) {
      erasedGaps.add(row._id);
      await ctx.db.patch(row._id, { detail: { ...d, question: ERASED, affects: d.affects.filter((ref) => !names(ref)) }, ...close(row.status) });
      blanked += 1;
    } else {
      const question = swap(d.question, name, input.replacement);
      const affects = d.affects.map(relabel);
      if (question !== d.question || affects.some((ref, i) => ref.label !== d.affects[i].label)) {
        await ctx.db.patch(row._id, { detail: { ...d, question, affects } });
        renamed += 1;
      }
    }
  }
  for (const row of reviews) {
    const d = row.detail;
    if (d.kind === "suggestion") {
      const fromThem = input.ownWords && (d.evidence.some((ref) => names(ref) || erasedGaps.has(ref.id)) || (name.length >= 3 && d.from.includes(name)));
      if (fromThem) {
        await ctx.db.patch(row._id, { detail: { ...d, from: swap(d.from, name, input.replacement), text: ERASED, uncertainty: ERASED, evidence: d.evidence.filter((ref) => !names(ref) && !erasedGaps.has(ref.id)).map(relabel) }, ...close(row.status) });
        blanked += 1;
        continue;
      }
      const next = { ...d, from: swap(d.from, name, input.replacement), text: swap(d.text, name, input.replacement), uncertainty: swap(d.uncertainty, name, input.replacement), evidence: d.evidence.map(relabel) };
      if (JSON.stringify(next) !== JSON.stringify(d)) {
        await ctx.db.patch(row._id, { detail: next });
        renamed += 1;
      }
    } else if (d.kind === "correction") {
      const next = { ...d, original: swap(d.original, name, input.replacement), corrected: swap(d.corrected, name, input.replacement), context: swap(d.context, name, input.replacement) };
      if (JSON.stringify(next) !== JSON.stringify(d)) {
        await ctx.db.patch(row._id, { detail: next });
        renamed += 1;
      }
    }
  }

  const uses = await ctx.db.query("knowledgeUses").withIndex("by_company_at", (q) => q.eq("companyId", input.companyId)).order("desc").take(MAX_ROWS);
  for (const use of uses) {
    if (!use.record) continue;
    const record = relabel(use.record);
    if (record.label !== use.record.label) {
      await ctx.db.patch(use._id, { record });
      renamed += 1;
    }
  }

  const versions = await ctx.db.query("knowledgeVersions").withIndex("by_company_entry_version", (q) => q.eq("companyId", input.companyId)).take(MAX_ROWS);
  for (const version of versions) {
    const p = version.provenance;
    if (!p || (!p.record && !p.quote)) continue;
    const record = p.record ? relabel(p.record) : undefined;
    const quote = p.quote !== undefined ? swap(p.quote, name, input.replacement) : undefined;
    if (record?.label !== p.record?.label || quote !== p.quote) {
      await ctx.db.patch(version._id, { provenance: { ...p, ...(record ? { record } : {}), ...(quote !== undefined ? { quote } : {}) } });
      renamed += 1;
    }
  }

  const previews = await ctx.db.query("knowledgePreviews").withIndex("by_company_member_created", (q) => q.eq("companyId", input.companyId)).take(MAX_ROWS);
  for (const preview of previews) {
    const question = swap(preview.question, name, input.replacement);
    const answer = preview.answer !== undefined ? swap(preview.answer, name, input.replacement) : undefined;
    if (question !== preview.question || answer !== preview.answer) {
      await ctx.db.patch(preview._id, { question, answer });
      renamed += 1;
    }
  }
  return { blanked, renamed };
}
