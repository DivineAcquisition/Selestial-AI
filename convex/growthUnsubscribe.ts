/**
 * Stopping Growth email from the link in one (convex/lib/growth/unsubscribe.ts). The token names one outbound
 * Growth email; using it revokes email consent for that prospect and suppresses the address it went to, so no
 * Growth email, automated or by hand, reaches it again. The page shows nothing about the person: only whether
 * these emails are already off.
 */
import { v } from "convex/values";

import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { publicQuery, serverMutation } from "./lib/builders";
import { cancelQueued, growthEvent, isSuppressed, setConsent, suppress } from "./lib/growth/records";
import { growthMessageForToken } from "./lib/growth/unsubscribe";

const INVALID = "This unsubscribe link isn't valid. You can reply \"unsubscribe\" to any of our emails instead.";

/** What the unsubscribe page may show: whether Growth email to this address is already off. Nothing else. */
export const info = publicQuery({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const message = await growthMessageForToken(ctx, args.token);
    if (!message) return null;
    // Erased at the person's request: the address went, and stays suppressed (lib/growth/dataRights.ts keepSuppressed).
    if (!message.to) return { off: true };
    return { off: await isSuppressed(ctx, message.to, "email") };
  },
});

async function stop(ctx: MutationCtx, token: string, via: "page" | "one_click"): Promise<{ ok: true } | { ok: false; why: string }> {
  const message = await growthMessageForToken(ctx, token);
  if (!message) return { ok: false, why: INVALID };
  // Erased: every address the person was known by is already suppressed, and there is nothing left to change.
  if (!message.to) return { ok: true };
  // Already done: a second press, or the mail program and the page both, changes nothing.
  if (await isSuppressed(ctx, message.to, "email")) return { ok: true };
  await suppress(ctx, message.to, "email", via === "one_click" ? "Unsubscribed with the mail program's button" : "Unsubscribed from the link in a Growth email", message.prospectId);
  await setConsent(ctx, message.prospectId, "email", "revoked", { source: "unsubscribe_link", note: via === "one_click" ? "Pressed Unsubscribe in their mail program" : "Used the unsubscribe link in a Growth email", messageId: message._id });
  await cancelQueued(ctx, message.prospectId, "They unsubscribed from Growth email", "email");
  await growthEvent(ctx, { key: `email_unsubscribed:${message.prospectId}`, kind: "email_unsubscribed", phase: "execution", prospectId: message.prospectId, ref: { table: "growthMessages", id: message._id }, words: "Unsubscribed from Growth email" });
  return { ok: true };
}

/** The page's button. The site adds the secret it shares with the backend (src/app/g/actions.ts). */
export const unsubscribe = serverMutation({
  args: { token: v.string() },
  handler: async (ctx, args) => stop(ctx, args.token, "page"),
});

/** The mail program's own Unsubscribe button (RFC 8058): a POST with the token, and nothing else. */
export const oneClick = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    await stop(ctx, args.token, "one_click");
    return null;
  },
});
