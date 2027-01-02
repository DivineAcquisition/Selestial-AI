/**
 * The proposed Prospector credits from the outside (docs/prospector/08-five-views.md, "The wallet"). Everything here is internal: no screen, Chat
 * tool or public address can add credits. Settling, refunds, ending months and adding the ledger up again work whatever the switch says, so
 * switching the wallet off never strands work or money.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery } from "./_generated/server";
import { billingState } from "./lib/billing/access";
import { eligibility } from "./lib/prospector/contacts";
import { isOn } from "./lib/prospector/release";
import { bringUpToDate, reconcile as reconcileLedger, recordPackEvent } from "./lib/prospector/wallet/ledger";
import { POLICY, productFor } from "./lib/prospector/wallet/policy";
import type { Task } from "./lib/billing/rateCards";

/**
 * One event about one pack payment, after its signature was checked where it arrived. Nothing calls this yet: no pack exists at the billing provider,
 * and making one is the Owner's decision. A backend with live billing refuses every payment here.
 */
export const packEvent = internalMutation({
  args: {
    companyId: v.id("companies"),
    event: v.object({
      eventId: v.string(),
      paymentId: v.string(),
      kind: v.union(v.literal("paid"), v.literal("failed"), v.literal("refunded")),
      live: v.boolean(),
      packId: v.string(),
      cents: v.number(),
      currency: v.string(),
      refundedCents: v.optional(v.number()),
    }),
  },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) return { state: "refused" as const, granted: 0, takenBack: 0, why: "No company with that id." };
    const billing = billingState();
    const live = args.event.live || !billing.connected || billing.env === "production";
    return recordPackEvent(ctx, company, { ...args.event, live }, Date.now(), isOn("wallet", company._id) ? null : "Prospector credits aren't on for this company.");
  },
});

const BATCH = 200;
/** Once a day: months and trials that are over are ended in the ledger on their day, used or not. */
export const endLapsed = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ ended: number }> => {
    const now = Date.now();
    const lots = await ctx.db.query("prospectorLots").withIndex("by_closed_ends", (q) => q.eq("closed", undefined).gt("endsAt", 0).lte("endsAt", now)).take(BATCH);
    for (const companyId of new Set(lots.map((lot) => lot.companyId))) {
      const company = await ctx.db.get(companyId);
      if (company) await bringUpToDate(ctx, company, now);
    }
    // More than one go holds: the rest in another. A company that is gone keeps its lot for the record, so a go that ended nothing is the last.
    const left = (await Promise.all(lots.map((lot) => ctx.db.get(lot._id)))).filter((lot) => lot && lot.closed === undefined).length;
    if (lots.length === BATCH && left < lots.length) await ctx.scheduler.runAfter(0, internal.prospectorWallet.endLapsed, {});
    return { ended: lots.length - left };
  },
});

/** Adds one company's ledger up again and says where it disagrees with itself. Changes nothing. */
export const reconcile = internalQuery({ args: { companyId: v.id("companies") }, handler: (ctx, args) => reconcileLedger(ctx, args.companyId) });

/**
 * What one company's month would have used on the proposed prices, from its own receipts on today's. For deciding, not for charging: it reads,
 * and a lookup whose address turned out no good counts as nothing, as it would have been.
 */
export const dryRun = internalQuery({
  args: { companyId: v.id("companies"), month: v.string() },
  handler: async (ctx, args) => {
    const rows: Doc<"prospectorReceipts">[] = await ctx.db.query("prospectorReceipts").withIndex("by_company_at", (q) => q.eq("companyId", args.companyId)).order("desc").take(8000);
    const mine = rows.filter((row) => row.month === args.month && row.ledger === undefined && row.status === "charged");
    const checkedAt = new Set(mine.filter((row) => row.task === "prospector_email_verification").map((row) => row.organizationId));
    const found = mine.filter((row) => row.task === "prospector_email_lookup");
    const foundAt = new Set(found.map((row) => row.organizationId));
    const byProduct: Record<string, { times: number; credits: number }> = {};
    const add = (product: keyof typeof POLICY.prices) => {
      const line = (byProduct[product] ??= { times: 0, credits: 0 });
      line.times += 1;
      line.credits += POLICY.prices[product];
    };
    let unchanged = 0;
    for (const row of mine) {
      const product = productFor(row.task as Task);
      if (!product) unchanged += row.credits;
      else if (row.task === "prospector_account_research") add(product);
      else if (row.task === "prospector_email_verification") {
        // Today any definite answer is charged. The proposal charges for an address that may be written to, as it stood when it was checked.
        const contact = row.contactId ? await ctx.db.get(row.contactId) : null;
        if (contact?.verification && eligibility({ ...contact, state: "candidate" }, contact.verification.checkedAt).ok) add(foundAt.has(row.organizationId) ? "find_and_verify" : "verify_address");
      }
    }
    const proposed = Object.values(byProduct).reduce((sum, line) => sum + line.credits, 0);
    return {
      policy: POLICY.version,
      today: mine.reduce((sum, row) => sum + row.credits, 0),
      proposed,
      byProduct,
      /** Watches and anything else the proposal leaves on today's credits. */
      unchanged,
      /** Found and never verified: charged today, and not under the proposal. */
      foundOnly: found.filter((row) => !checkedAt.has(row.organizationId)).length,
      included: POLICY.included,
      over: Math.max(0, proposed - POLICY.included),
    };
  },
});
