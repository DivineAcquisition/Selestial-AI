/**
 * Trusted Google sources (docs/knowledge/00-architecture.md › Trusted sources).
 *
 * An Owner may mark a Drive file, folder or spreadsheet chosen as knowledge as trusted. Then what Selestial reads from
 * it is approved without a review each time it changes: a price list or a roster kept in a sheet stays current for
 * agents on its own. The Owner's approval is given once, in advance, and stays theirs:
 *
 *  - It holds only while the member who gave it is still an active Owner of the company. A demoted or removed Owner's
 *    trust stops at once, and everything from the source waits for review again.
 *  - Only versions made from the source's current reading are approved: drafts split by headings (free) and drafts
 *    Selestial organized after a person agreed to the credit. Nothing paid happens because a source is trusted.
 *  - A version with an unfinished "[FILL IN]" or no text is never approved, and the usual checks against other
 *    entries still run, so a conflict is still raised for a person.
 *  - Rows that left a trusted spreadsheet (a removed tab, a shorter sheet) are archived, so agents never quote a price
 *    or a person that is no longer in it. A person can restore an archived entry.
 *
 * Every approval is recorded as approved by the trusting Owner, with a note that it was automatic.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { roleOf } from "../roles";
import { SOURCE_GONE } from "./schema";
import { approveVersion, archiveEntry, canApprove, versionOf } from "./store";

/** The most entries approved in one step: a folder of 50 files splits into many entries, the rest follow on the next read. */
const APPROVE_PAGE = 80;

export type Trust = { memberId: Id<"members">; resource: Doc<"googleResources"> };

/** Whether the Owner who trusted this choice still may: an active Owner of the same company. */
export async function trustHolds(ctx: QueryCtx | MutationCtx, resource: Doc<"googleResources">): Promise<Id<"members"> | null> {
  if (resource.kind !== "drive_source" || !resource.trustedBy || resource.access === "lost") return null;
  const member = await ctx.db.get(resource.trustedBy);
  if (!member || member.companyId !== resource.companyId || member.status !== "active" || roleOf(member.role) !== "owner") return null;
  return member._id;
}

/** The trust a knowledge source has through the Google choice that brought it in, if any. */
export async function trustOf(ctx: QueryCtx | MutationCtx, source: Doc<"knowledgeSources">): Promise<Trust | null> {
  if (source.kind !== "drive" || !source.drive?.resourceId) return null;
  const resource = await ctx.db.get(source.drive.resourceId);
  if (!resource || resource.companyId !== source.companyId) return null;
  const memberId = await trustHolds(ctx, resource);
  return memberId ? { memberId, resource } : null;
}

const NOTE = "Approved automatically: its Google source is trusted, so changes to it don't wait for review.";

/**
 * Approves what is waiting from a trusted source: the newest version of each of its entries, when that version was
 * made from the source's current reading. Returns how many were approved. Does nothing for a source that isn't trusted.
 */
export async function approveTrusted(ctx: MutationCtx, source: Doc<"knowledgeSources">): Promise<number> {
  if (source.status !== "ready") return 0;
  const trust = await trustOf(ctx, source);
  if (!trust) return 0;
  const entries = await ctx.db.query("knowledgeEntries").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).take(500);
  let approved = 0;
  for (const entry of entries) {
    if (approved >= APPROVE_PAGE) break;
    if (entry.status === "archived" || entry.detachedAt !== undefined || entry.hold || entry.liveVersion === entry.latestVersion) continue;
    // The Owner's trust covers what the Owner could approve: an Owner-only entry is the Owner's, and they are one.
    if (!canApprove("owner", entry.access)) continue;
    const row = await versionOf(ctx, entry, entry.latestVersion);
    if (!row || (row.state !== "draft" && row.state !== "in_review")) continue;
    if (row.provenance?.sourceId !== source._id || (source.revision !== undefined && row.provenance.revision !== source.revision)) continue;
    if (!row.body.trim() || /\[FILL IN/i.test(`${row.title} ${row.summary ?? ""} ${row.body}`)) continue;
    await approveVersion(ctx, entry, row.version, { decidedBy: trust.memberId, actor: { kind: "system" }, note: NOTE });
    approved += 1;
  }
  return approved;
}

/**
 * Archives the entries a trusted source no longer has: a section or a sheet that left it, or a part of a sheet that
 * shrank. `titles` are the sections of the current reading. Untrusted sources are left alone: a person decides.
 */
export async function retireMissing(ctx: MutationCtx, source: Doc<"knowledgeSources">, titles: string[]): Promise<number> {
  if (SOURCE_GONE.includes(source.status) || !(await trustOf(ctx, source))) return 0;
  const keep = new Set(titles.map((t) => t.trim().toLowerCase()));
  const entries = await ctx.db.query("knowledgeEntries").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).take(500);
  let retired = 0;
  for (const entry of entries) {
    if (entry.status === "archived" || entry.detachedAt !== undefined || keep.has(entry.title.trim().toLowerCase())) continue;
    const latest = await versionOf(ctx, entry, entry.latestVersion);
    // Only what the source wrote: an entry a person rewrote under another title is theirs to archive.
    if (latest?.provenance?.sourceId !== source._id) continue;
    await archiveEntry(ctx, entry, { resolution: "It is no longer in its trusted Google source." });
    retired += 1;
  }
  return retired;
}
