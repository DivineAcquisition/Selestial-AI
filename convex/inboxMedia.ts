/**
 * Keeping the pictures that come with texts (lib/inbox/media.ts). Telnyx holds an inbound picture at its own URL for a
 * limited time only, so it is fetched once, right away, and stored with the conversation. A picture that can't be
 * fetched is noted on the conversation with the reason; the text itself was already received and handled.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { admitFile } from "./lib/files/intake";
import { INBOUND_MAX, INBOUND_TYPES } from "./lib/inbox/media";
import { blocksExternal } from "./lib/presenter/identity";

const FETCH_TIMEOUT_MS = 20_000;

export const source = internalQuery({
  args: { mediaId: v.id("inboxMedia") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.mediaId);
    if (!row || row.state !== "fetching" || !row.sourceUrl) return null;
    return { url: row.sourceUrl, contentType: row.contentType, companyId: row.companyId };
  },
});

export const fetchInbound = internalAction({
  args: { mediaId: v.id("inboxMedia") },
  handler: async (ctx, args) => {
    const row = await ctx.runQuery(internal.inboxMedia.source, { mediaId: args.mediaId });
    if (!row) return null;
    if (blocksExternal()) {
      await ctx.runMutation(internal.inboxMedia.settle, { mediaId: args.mediaId, outcome: { ok: false, reason: "Pictures aren't fetched on this demo backend." } });
      return null;
    }
    let response: Response;
    try {
      response = await fetch(row.url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "follow" });
    } catch {
      await ctx.runMutation(internal.inboxMedia.settle, { mediaId: args.mediaId, outcome: { ok: false, reason: "The picture couldn't be fetched from the carrier in time." } });
      return null;
    }
    const type = (response.headers.get("content-type") ?? row.contentType).toLowerCase().split(";")[0].trim();
    const length = Number(response.headers.get("content-length") ?? "0");
    if (!response.ok || !INBOUND_TYPES.includes(type) || length > INBOUND_MAX) {
      await response.body?.cancel().catch(() => undefined);
      const reason = !response.ok ? "The carrier no longer had the picture." : length > INBOUND_MAX ? "The picture was larger than 15 MB, so it wasn't kept." : "It wasn't a picture, so it wasn't kept.";
      await ctx.runMutation(internal.inboxMedia.settle, { mediaId: args.mediaId, outcome: { ok: false, reason } });
      return null;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > INBOUND_MAX || bytes.byteLength === 0) {
      await ctx.runMutation(internal.inboxMedia.settle, { mediaId: args.mediaId, outcome: { ok: false, reason: bytes.byteLength === 0 ? "The picture was empty." : "The picture was larger than 15 MB, so it wasn't kept." } });
      return null;
    }
    const storageId = await ctx.storage.store(new Blob([bytes.slice().buffer], { type }));
    await ctx.runMutation(internal.inboxMedia.settle, { mediaId: args.mediaId, outcome: { ok: true, storageId, contentType: type, size: bytes.byteLength } });
    return null;
  },
});

export const settle = internalMutation({
  args: {
    mediaId: v.id("inboxMedia"),
    outcome: v.union(v.object({ ok: v.literal(true), storageId: v.id("_storage"), contentType: v.string(), size: v.number() }), v.object({ ok: v.literal(false), reason: v.string() })),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.mediaId);
    // Removed meanwhile (an erasure, a deletion): nothing is kept.
    if (!row || row.state !== "fetching") {
      if (args.outcome.ok) await ctx.storage.delete(args.outcome.storageId);
      return null;
    }
    if (!args.outcome.ok) {
      await ctx.db.patch(row._id, { state: "failed", reason: args.outcome.reason, sourceUrl: undefined });
      return null;
    }
    // Every stored file is checked like any upload; the picture is shown once it passes.
    const admitted = await admitFile(ctx, { storageId: args.outcome.storageId, policy: "photo", source: "inbox_mms", companyId: row.companyId, fromLink: true });
    if ("refused" in admitted) {
      await ctx.storage.delete(args.outcome.storageId);
      await ctx.db.patch(row._id, { state: "refused", reason: admitted.refused, sourceUrl: undefined });
      return null;
    }
    await ctx.db.patch(row._id, { state: "stored", storageId: args.outcome.storageId, contentType: args.outcome.contentType, size: args.outcome.size, sourceUrl: undefined, reason: undefined });
    return null;
  },
});
