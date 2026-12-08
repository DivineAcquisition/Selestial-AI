/**
 * Pictures in Inbox conversations (docs/inbox/00-architecture.md §6).
 *
 *  - In: a picture that came with a text (Telnyx MMS) is fetched from Telnyx at once, because Telnyx keeps it only
 *    for a limited time, and kept in Selestial's storage with the conversation (an inboxMedia row). It goes through
 *    the same file check as every upload (lib/files/intake.ts, policy "photo"), and it is shown only once it passes.
 *  - Out: a person attaches a photo to a reply. It is sent as MMS from Selestial's own number only (Quo and HighLevel
 *    carry their own texts), charged as one outbound picture message, and kept with the conversation.
 *
 * The rows go with the company's export and with its deletion, and a customer's erasure removes the pictures in
 * their conversations (lib/trust/erase.ts).
 */
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { fileUrl } from "../files/intake";
import type { InboundMedia } from "../messaging/telnyx";

const MB = 1024 * 1024;

/** Kept from an inbound text: pictures only. Anything else (a contact card, a video, audio) is noted and not kept. */
export const INBOUND_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp", "image/heic"];
export const INBOUND_MAX = 15 * MB;

/**
 * Sent from the Inbox. Carriers deliver picture messages reliably only up to about 1 MB, so the browser shrinks a photo
 * before it uploads it (src/components/app/screens/inbox/photo.ts) and anything larger is refused here.
 * NOT VERIFIED against Telnyx's live limits in this build.
 */
export const OUTBOUND_TYPES = ["image/jpeg", "image/png", "image/gif"];
export const OUTBOUND_MAX = 1 * MB;
export const OUTBOUND_WORDS = "a JPEG, PNG or GIF photo up to 1 MB";

export async function keepInboundMedia(ctx: MutationCtx, input: { companyId: Id<"companies">; conversationId: Id<"smsConversations">; inboundId: Id<"smsInbound">; items: InboundMedia[]; at: number }): Promise<void> {
  for (const item of input.items.slice(0, 10)) {
    const picture = INBOUND_TYPES.includes(item.contentType);
    const tooBig = item.size !== null && item.size > INBOUND_MAX;
    const id = await ctx.db.insert("inboxMedia", {
      companyId: input.companyId,
      conversationId: input.conversationId,
      direction: "in",
      inboundId: input.inboundId,
      ...(picture && !tooBig ? { sourceUrl: item.url } : {}),
      contentType: item.contentType.slice(0, 80),
      ...(item.size !== null ? { size: item.size } : {}),
      state: picture && !tooBig ? "fetching" : "refused",
      ...(picture ? (tooBig ? { reason: "The picture was larger than 15 MB, so it wasn't kept." } : {}) : { reason: "Only pictures are kept. This attachment was a different kind of file." }),
      at: input.at,
    });
    if (picture && !tooBig) await ctx.scheduler.runAfter(0, internal.inboxMedia.fetchInbound, { mediaId: id });
  }
}

/** The storage URLs Telnyx fetches the picture of an outgoing text from. Only pictures that passed the file check. */
export async function mediaUrlsFor(ctx: MutationCtx, messageId: Id<"messages">): Promise<string[]> {
  const rows = await ctx.db
    .query("inboxMedia")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .take(5);
  const out: string[] = [];
  for (const row of rows) {
    if (row.state !== "stored" || !row.storageId) continue;
    const url = await fileUrl(ctx, row.storageId);
    if (url) out.push(url);
  }
  return out;
}

/** Removes the pictures kept for these rows, and the rows. Used by erasure and deletion. */
export async function dropMedia(ctx: MutationCtx, rows: { _id: Id<"inboxMedia">; storageId?: Id<"_storage"> }[]): Promise<number> {
  for (const row of rows) {
    if (row.storageId) await ctx.storage.delete(row.storageId).catch(() => undefined);
    await ctx.db.delete(row._id);
  }
  return rows.length;
}
