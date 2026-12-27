/**
 * Prospector's workspace screens: Accounts, one account, Conversations, and what a manager can do to an account.
 * The work is in lib/prospector/workspace.ts, which Chat calls too, so both do exactly the same thing.
 */
import { v } from "convex/values";

import { entitledBuilders } from "./lib/builders";
import { byHandOf } from "./lib/prospector/touches";
import { accountRecord, excludeAccountAs, handToSalesAs, listAccounts, listConversations, pauseAccountAs, resumeAccountAs, VIEWS, writeToReferredAs, type View } from "./lib/prospector/workspace";

const { companyQuery, managerMutation } = entitledBuilders({ agent: "prospector" });

const organizationId = v.id("prospectorOrganizations");

export const accounts = companyQuery({
  args: { view: v.optional(v.union(...(Object.keys(VIEWS) as View[]).map((key) => v.literal(key)))), search: v.optional(v.string()) },
  handler: (ctx, args) => listAccounts(ctx, ctx.companyId, args),
});

/** One account, everything Prospector knows and did, each fact with its source, date and confidence. */
export const account = companyQuery({
  args: { organizationId },
  handler: async (ctx, args) => {
    const record = await accountRecord(ctx, ctx.companyId, args.organizationId);
    return record ? { ...record, ...(await byHandOf(ctx, args.organizationId)) } : null;
  },
});

/** Replies from people, newest first, with what Prospector did. Mail programs' and mail servers' notes are left out. */
export const conversations = companyQuery({
  args: { include: v.optional(v.union(v.literal("people"), v.literal("all"))) },
  handler: (ctx, args) => listConversations(ctx, ctx.companyId, args),
});

/** Pauses Prospector for this account alone: nothing is prepared or sent there until it is resumed. */
export const pauseAccount = managerMutation({ windDown: true, args: { organizationId }, handler: (ctx, args) => pauseAccountAs(ctx, args) });

export const resumeAccount = managerMutation({ args: { organizationId }, handler: (ctx, args) => resumeAccountAs(ctx, args) });

/** Never contact this business: its thread ends, and its domain (or name) goes on Prospector's do-not-contact list. */
export const excludeAccount = managerMutation({ windDown: true, args: { organizationId, reason: v.optional(v.string()) }, handler: (ctx, args) => excludeAccountAs(ctx, args) });

/** A person hands a business that wrote back to Sales, with everything Prospector knows, whatever it would have done. */
export const handToSales = managerMutation({ args: { organizationId }, handler: (ctx, args) => handToSalesAs(ctx, args) });

/**
 * Write to someone a prospect pointed to. The address is verified first, like any other, and the first email is
 * prepared as usual: it waits for the first-email review if none was approved yet, and for approval under Ask me first.
 */
export const writeToReferred = managerMutation({ args: { organizationId, contactId: v.id("prospectorContacts") }, handler: (ctx, args) => writeToReferredAs(ctx, args) });
