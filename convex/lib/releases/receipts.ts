/**
 * What the email service later says about product news, and what an unsubscribe does. Reports come late, twice and out of
 * order; each only ever moves a row forward. "Accepted" means the service took it. Only a report makes it "delivered".
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { recordEvent } from "../events";
import { emailOn, preferencesOf, setEmail, type Via } from "../notify/preferences";
import { roleOf } from "../roles";

type Delivery = Doc<"releaseDeliveries">;

/**
 * Turns Product news off for this address, in every company it belongs to: the email named none of them, so there is no
 * one company to turn it off for.
 */
export async function stopNews(ctx: MutationCtx, address: string, via: Via, now: number): Promise<number> {
  const members = await ctx.db
    .query("members")
    .withIndex("by_email_status", (q) => q.eq("email", address).eq("status", "active"))
    .take(100);
  let changed = 0;
  for (const member of members) {
    const result = await setEmail(ctx, { companyId: member.companyId, member, role: roleOf(member.role), category: "product", on: false, via, now });
    if (!result.changed) continue;
    changed += 1;
    await recordEvent(ctx, { companyId: member.companyId, type: "notifications.changed", actor: { kind: "member", memberId: member._id }, subject: { table: "members", id: member._id }, data: { category: "product", on: false, via } });
  }
  return changed;
}

/** Whether Product news is on for this address in any company. */
export async function newsOn(ctx: QueryCtx | MutationCtx, address: string): Promise<boolean> {
  const members = await ctx.db
    .query("members")
    .withIndex("by_email_status", (q) => q.eq("email", address).eq("status", "active"))
    .take(100);
  for (const member of members) if (emailOn(await preferencesOf(ctx, member.companyId, member._id), "product", roleOf(member.role))) return true;
  return false;
}

export async function receiptFor(ctx: MutationCtx, row: Delivery, outcome: string): Promise<void> {
  const now = Date.now();
  const settled = row.state === "bounced" || row.state === "complained";
  switch (outcome) {
    case "delivered":
      if (!settled && row.state !== "delivered") await ctx.db.patch(row._id, { state: "delivered", deliveredAt: now, message: undefined, reason: undefined, updatedAt: now });
      return;
    case "bounced":
    case "suppressed": {
      if (row.state !== "complained") await ctx.db.patch(row._id, { state: "bounced", reason: outcome === "bounced" ? "The address rejected it" : "The email service won’t deliver to this address", message: undefined, updatedAt: now });
      // The same inbox whatever the mail is about, so nothing of Selestial's goes there until the person says it works again.
      const reason = outcome === "bounced" ? ("bounce" as const) : ("provider" as const);
      const listed = await ctx.db
        .query("noticeSuppressions")
        .withIndex("by_address", (q) => q.eq("address", row.address))
        .take(20);
      if (!listed.some((entry) => entry.clearedAt === undefined && entry.reason === reason)) await ctx.db.insert("noticeSuppressions", { address: row.address, reason, at: now });
      return;
    }
    case "complained":
      if (row.complainedAt === undefined) {
        await ctx.db.patch(row._id, { state: "complained", complainedAt: now, message: undefined, updatedAt: now });
        // They called news spam, not their account's notices: news stops everywhere, and a failed payment still reaches them.
        await stopNews(ctx, row.address, "complaint", now);
      }
      return;
    case "failed":
      if (row.state === "accepted" || row.state === "unconfirmed") await ctx.db.patch(row._id, { state: "failed", reason: "The email service couldn’t deliver it", message: undefined, updatedAt: now });
      return;
    default:
      // Delayed, or a step that changes nothing.
      return;
  }
}

/** One report from the email service, if it is about product news (convex/messaging.ts applyReceipt). */
export async function applyReleaseReceipt(ctx: MutationCtx, report: { provider: string; providerMessageId: string; outcome: string }): Promise<boolean> {
  const row = await ctx.db
    .query("releaseDeliveries")
    .withIndex("by_provider_message", (q) => q.eq("provider", report.provider).eq("providerMessageId", report.providerMessageId))
    .first();
  if (!row) return false;
  await receiptFor(ctx, row, report.outcome);
  return true;
}
