/** Keeping, showing and retiring what imported notes seem to say (schema.ts). One way in for every importer. */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { FINDING_WORDS, readNote } from "./noteFacts";

type Ctx = QueryCtx | MutationCtx;
export type Finding = Doc<"importedFindings">;
/** The most kept for one client, from every source together. */
const PER_CLIENT = 60;

const fold = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
const same = (a: Pick<Finding, "kind" | "evidence">, b: Pick<Finding, "kind" | "evidence">) => a.kind === b.kind && fold(a.evidence) === fold(b.evidence);

export async function findingsOf(ctx: Ctx, companyId: Id<"companies">, customerId: Id<"customers">): Promise<Finding[]> {
  return ctx.db
    .query("importedFindings")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId))
    .take(PER_CLIENT * 2);
}

/**
 * Reads one note for a client and keeps what is new. The same words seen again (the file imported twice, the note read
 * again tomorrow) add nothing, whatever a person decided about them: a decision is never asked for twice.
 */
export async function keepFindings(
  ctx: MutationCtx,
  input: { companyId: Id<"companies">; customerId: Id<"customers">; note: string | undefined; source: Finding["source"]; from: string; writtenAt?: number; migrationId?: Id<"migrations">; noteId?: string; now: number },
): Promise<number> {
  if (!input.note?.trim()) return 0;
  const found = readNote(input.note);
  if (!found.length) return 0;
  const before = await findingsOf(ctx, input.companyId, input.customerId);
  let kept = 0;
  for (const row of found) {
    if (before.length + kept >= PER_CLIENT || before.some((old) => same(old, row))) continue;
    await ctx.db.insert("importedFindings", {
      companyId: input.companyId,
      customerId: input.customerId,
      ...row,
      source: input.source,
      from: input.from.slice(0, 120),
      ...(input.writtenAt !== undefined ? { writtenAt: input.writtenAt } : {}),
      ...(input.migrationId ? { migrationId: input.migrationId } : {}),
      ...(input.noteId ? { noteId: input.noteId } : {}),
      state: "suggested",
      createdAt: input.now,
    });
    kept += 1;
  }
  return kept;
}

/** Everything read for a client that goes away with them (an undone import, an erased person). */
export async function dropFindings(ctx: MutationCtx, companyId: Id<"companies">, customerId: Id<"customers">): Promise<number> {
  const rows = await findingsOf(ctx, companyId, customerId);
  for (const row of rows) await ctx.db.delete(row._id);
  return rows.length;
}

/** One finding in a line an agent can use, saying plainly what standing it has. */
export function findingLine(row: Finding): string {
  const label = FINDING_WORDS[row.kind];
  if (row.state === "confirmed") return `${label}: ${row.says} (from ${row.from}, confirmed by the team).`;
  if (row.state === "dismissed") return `Not true, whatever an old note says: ${label.toLowerCase()}, "${row.evidence}". The team set it aside.`;
  const caution =
    row.kind === "commitment" ? " Don't honour it or deny it: a person decides."
      : row.kind === "old_price" ? " Not today's price."
        : row.kind === "do_not_contact" ? " Don't write to them first until a person decides."
          : "";
  return `${label}, not confirmed: ${row.says}. ${row.from} says "${row.evidence}".${caution}`;
}
