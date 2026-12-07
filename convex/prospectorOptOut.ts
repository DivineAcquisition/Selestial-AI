/**
 * The opt-out link in Prospector's emails (lib/prospector/optout.ts). The key in the link is the only thing trusted.
 *
 *   unsubscribeInfo  the page's read: only the sending company's public name and whether it's already done. Never
 *                    the person's address, the business or anything Prospector learned.
 *   unsubscribe      the page's button, through the Selestial web server (PUBLIC_FORM_SECRET).
 *   oneClick         a mail program's own Unsubscribe button (List-Unsubscribe-Post), from convex/http.ts.
 *
 * A wrong or unknown key reads as an invalid link and changes nothing.
 */
import { v } from "convex/values";

import { internalMutation } from "./_generated/server";
import { publicQuery, serverMutation } from "./lib/builders";
import { userError } from "./lib/errors";
import { applyOptOut, sequenceForKey } from "./lib/prospector/optout";
import { settingsOf } from "./lib/prospector/settings";

export const unsubscribeInfo = publicQuery({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const sequence = await sequenceForKey(ctx, args.token.slice(0, 64));
    if (!sequence) return null;
    const [company, settings, contact] = await Promise.all([ctx.db.get(sequence.companyId), settingsOf(ctx, sequence.companyId), ctx.db.get(sequence.contactId)]);
    if (!company) return null;
    return { company: settings?.senderName || company.name, done: contact?.state === "opted_out" };
  },
});

export const unsubscribe = serverMutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const sequence = await sequenceForKey(ctx, args.token.slice(0, 64));
    if (!sequence) throw userError("This unsubscribe link isn't valid. Reply \"unsubscribe\" to the email instead.", "not_found");
    await applyOptOut(ctx, sequence, "link");
    return { ok: true as const };
  },
});

export const oneClick = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const sequence = await sequenceForKey(ctx, args.token.slice(0, 64));
    if (sequence) await applyOptOut(ctx, sequence, "link");
    return null;
  },
});
