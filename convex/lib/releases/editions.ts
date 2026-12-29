/**
 * An edition's steps, and the only places they change (docs/releases/00-runbook.md):
 *
 *   draft → needs_review → approved (waiting to be live) or scheduled (and for its time) → sending → sent
 *
 * An approval is for exact words, an exact audience and an exact time. If any of them differs when it matters, or the note
 * isn't on the public page, or the time was missed, the edition goes back to a person with the reason. Nothing here
 * publishes: the public changelog changes only with a reviewed release, and this waits for it.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { CHANGELOG } from "../docs/changelog";
import { entryRevision, newestFirst, RELEASE_CATEGORIES } from "../docs/releaseNotes";
import { DOC_AUDIENCES, type DocAudience } from "../docs/model";
import { wordsOf } from "./audience";
import { approvalDigest, MAX_ITEMS } from "./content";
import { suggestedRule } from "./rules";
import { localDay, nextMonthly, nextWeekly, PREPARE_AHEAD, WINDOW } from "./schedule";
import type { EditionStatus } from "./schema";
import { sendingOpen, type ReleaseSettings } from "./settings";

export type Edition = Doc<"releaseEditions">;

export const EDITABLE: readonly EditionStatus[] = ["draft", "needs_review"];
/** Approved, and not finished: watched by the worker. */
export const ACTIVE: readonly EditionStatus[] = ["approved", "scheduled", "sending"];
export const FINAL: readonly EditionStatus[] = ["sent", "canceled", "failed"];

/** Whether the approval on record is for this edition exactly as it is now. */
export function approvalHolds(edition: Edition): boolean {
  const { approval } = edition;
  return approval !== undefined && approval.revision === edition.revision && approval.digest === approvalDigest(wordsOf(edition), { mode: approval.mode, sendAt: approval.sendAt, timezone: approval.timezone });
}

/** Back to a person, with no approval left to act on. */
export async function hold(ctx: MutationCtx, edition: Edition, reason: string, now: number): Promise<void> {
  await ctx.db.patch(edition._id, { status: "needs_review", approval: undefined, pausedFrom: undefined, hold: { at: now, reason: reason.slice(0, 300) }, updatedAt: now });
}

/** The notes of an edition this release doesn't have, or has in other words. */
export function notReleased(edition: Edition): string[] {
  const live = new Map(CHANGELOG.map((entry) => [entry.id, entryRevision(entry)]));
  return edition.items.filter((item) => live.get(item.entry.id) !== entryRevision(item.entry)).map((item) => item.entry.title);
}

const dayWords = (count: number) => (count === 1 ? "1 note" : `${count} notes`);

/**
 * After the public page was read, or its time came: go on, wait, or go back to a person. Sending starts here and nowhere
 * else, and only from an approval that still holds, for notes seen live on the public page.
 */
export async function advance(ctx: MutationCtx, id: Id<"releaseEditions">, now: number): Promise<"started" | "waiting" | "held" | "done"> {
  const edition = await ctx.db.get(id);
  if (!edition || (edition.status !== "approved" && edition.status !== "scheduled")) return "done";
  const { approval } = edition;
  if (!approval || !approvalHolds(edition)) {
    await hold(ctx, edition, "It isn’t the version that was approved any more. Read it again and approve it.", now);
    return "held";
  }
  if (edition.publication.state === "live" && approval.mode === "publish_only") return "done";
  if (now > approval.until) {
    await hold(ctx, edition, approval.mode === "schedule" ? "Its time passed before it could go. Choose a new time and approve it again." : "Its notes didn’t go live in time. Check the release, then approve it again.", now);
    return "held";
  }
  if (edition.publication.state !== "live" || approval.mode === "publish_only") return "waiting";
  if (approval.sendAt !== undefined && now < approval.sendAt) return "waiting";
  if (!(await sendingOpen(ctx, undefined, edition.reach)).ok) return "waiting";
  await ctx.db.patch(id, { status: "sending", startedAt: edition.startedAt ?? now, listing: edition.listing ?? { cursor: null, done: false }, hold: undefined, updatedAt: now });
  await ctx.scheduler.runAfter(0, internal.releaseWorker.list, { editionId: id });
  return "started";
}

/** Closes an edition once every address is settled. */
export async function finish(ctx: MutationCtx, id: Id<"releaseEditions">, now: number): Promise<boolean> {
  const edition = await ctx.db.get(id);
  if (!edition || edition.status !== "sending" || !edition.listing?.done) return false;
  const first = (state: Doc<"releaseDeliveries">["state"]) =>
    ctx.db
      .query("releaseDeliveries")
      .withIndex("by_edition_state", (q) => q.eq("editionId", id).eq("state", state))
      .first();
  if ((await first("queued")) || (await first("sending"))) return false;
  const reached = (await first("accepted")) ?? (await first("delivered")) ?? (await first("unconfirmed")) ?? (await first("bounced")) ?? (await first("complained"));
  const failed = await first("failed");
  if (reached) await ctx.db.patch(id, { status: "sent", finishedAt: now, updatedAt: now });
  else if (failed) await ctx.db.patch(id, { status: "failed", finishedAt: now, hold: { at: now, reason: "The email service refused every address. Check the news address, then make a new edition." }, updatedAt: now });
  else await ctx.db.patch(id, { status: "canceled", finishedAt: now, hold: { at: now, reason: "Nobody was eligible when it went, so nothing was sent." }, updatedAt: now });
  return true;
}

/** Puts an edition's waiting addresses back to work: after a pause, or when their timers were lost. */
export async function kick(ctx: MutationCtx, id: Id<"releaseEditions">, now: number): Promise<number> {
  const edition = await ctx.db.get(id);
  if (edition?.status !== "sending") return 0;
  if (!edition.listing?.done) await ctx.scheduler.runAfter(0, internal.releaseWorker.list, { editionId: id });
  const rows = await ctx.db
    .query("releaseDeliveries")
    .withIndex("by_edition_state", (q) => q.eq("editionId", id).eq("state", "queued"))
    .take(200);
  let at = 0;
  for (const row of rows) if (row.dueAt <= now) await ctx.scheduler.runAfter((at += 1) * PACE, internal.releaseWorker.deliver, { deliveryId: row._id });
  return rows.length;
}
/** Between two emails: well inside what the email service takes in a second, with room for the mail people are waiting for. */
export const PACE = 600;

// ── Digests ──────────────────────────────────────────────────────────────────────────────────────

/** Editions whose notes are spoken for. A publication alone isn't an email, so its notes still belong in a digest. */
const emails = (edition: Edition) => edition.status !== "canceled" && edition.status !== "failed" && edition.approval?.mode !== "publish_only";

/** What the next digest would gather: public notes no email of this kind has taken, the most useful first. */
export function gather(input: { kind: "weekly" | "monthly"; audience: DocAudience; editions: readonly Edition[]; history: readonly string[] }): Edition["items"] {
  const taken = new Set(input.history);
  for (const edition of input.editions) {
    // A recap may repeat what a weekly digest said, because its readers don't get those. It never repeats another recap.
    if (!emails(edition) || (input.kind === "monthly" && edition.kind === "weekly")) continue;
    for (const item of edition.items) taken.add(item.entry.id);
  }
  const fresh = newestFirst(CHANGELOG).filter((entry) => entry.audience === input.audience && !taken.has(entry.id));
  const rank = (category: (typeof RELEASE_CATEGORIES)[number] | undefined) => ["action_required", "new", "improved", "fixed", undefined].indexOf(category);
  return fresh
    .map((entry, at) => ({ entry, at }))
    .sort((a, b) => rank(a.entry.category) - rank(b.entry.category) || a.at - b.at)
    .slice(0, input.kind === "monthly" ? 5 : MAX_ITEMS)
    .map(({ entry }) => ({ entry, ...(suggestedRule(entry) ? { rule: suggestedRule(entry)! } : {}) }));
}

/**
 * Drafts the digests due within two days, for a person to read. One for each day, however often this runs. With nothing
 * new there is no edition. What ships after the draft waits for the next one, so an approval always covers what goes.
 */
export async function prepareDigests(ctx: MutationCtx, settings: ReleaseSettings, now: number): Promise<number> {
  const due: { kind: "weekly" | "monthly"; at: number }[] = [];
  if (settings.weekly.prepare) due.push({ kind: "weekly", at: nextWeekly(now, settings.timezone, settings.weekly) });
  if (settings.monthly.prepare) due.push({ kind: "monthly", at: nextMonthly(now, settings.timezone, settings.monthly) });
  let made = 0;
  for (const { kind, at } of due) {
    if (at - now > PREPARE_AHEAD) continue;
    for (const audience of DOC_AUDIENCES) {
      const key = `${kind}:${audience}:${localDay(at, settings.timezone)}`;
      const exists = await ctx.db
        .query("releaseEditions")
        .withIndex("by_key", (q) => q.eq("key", key))
        .first();
      if (exists) continue;
      const editions = await ctx.db.query("releaseEditions").withIndex("by_created").order("desc").take(300);
      const items = gather({ kind, audience, editions, history: settings.history });
      if (!items.length) continue;
      await ctx.db.insert("releaseEditions", {
        kind,
        audience,
        key,
        status: "needs_review",
        subject: "",
        preheader: "",
        intro: "",
        items,
        revision: 1,
        sendAt: at,
        publication: { state: "not_checked" },
        hold: { at: now, reason: `Prepared on schedule with ${dayWords(items.length)}. It goes only if someone approves it.` },
        createdAt: now,
        updatedAt: now,
      });
      made += 1;
    }
  }
  return made;
}

/** The time of a digest nobody approved has passed: it stays, unsent, and says so. */
export async function noteMissed(ctx: MutationCtx, now: number): Promise<void> {
  for (const status of EDITABLE) {
    const rows = await ctx.db
      .query("releaseEditions")
      .withIndex("by_status", (q) => q.eq("status", status))
      .order("desc")
      .take(50);
    for (const row of rows) if (row.sendAt !== undefined && now > row.sendAt + WINDOW) await ctx.db.patch(row._id, { sendAt: undefined, hold: { at: now, reason: "Its time passed without an approval, so nothing went. Choose a new time, or cancel it to give its notes back to the next digest." }, updatedAt: now });
  }
}
