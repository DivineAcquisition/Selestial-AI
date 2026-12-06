/**
 * Calls as a Company Knowledge source: a sales call that explains the offer well, a training call, a call where the
 * Owner walked a new cleaner through a procedure. HighLevel and Quo transcribe calls themselves once transcription
 * is turned on in their own apps; Selestial already holds those transcripts (HighLevel's conversation sync, and
 * Quality's reading of the phone platform). Using one costs nothing: no transcription is paid for again.
 *
 * The source is read from Selestial's own record of the call, not copied from the provider again. The daily pass
 * reads it again: a revised transcript updates its drafts like a changed file, a call whose record is gone stops the
 * source, and erasing a client the call involves stops it too (lib/knowledge/erase.ts). Owners and Managers only:
 * a call carries a client's own words.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { companyQuery, managerMutation } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { SOURCE_GONE } from "./lib/knowledge/schema";
import { collectionFor, ensureWorkspace } from "./lib/knowledge/store";
import { isManager } from "./lib/roles";
import { applyPlain, askGoAhead, releaseHolds, saveReady, stopSource } from "./knowledgeSources";

const WINDOW_MS = 90 * 86_400_000;
const LIST_LIMIT = 60;

type CallTable = "highlevelMessages" | "qualityComms";
type Call = { table: CallTable; id: string; provider: "highlevel" | "quo"; occurredAt: number; direction: "incoming" | "outgoing"; seconds: number | null; counterpart: string | null; customerIds: Id<"customers">[]; text: string };

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Quality's copy: segments with who spoke (the company, the other side, or unknown), joined into turns. */
function fromComm(row: Doc<"qualityComms">): Call | null {
  if (row.kind !== "call" || row.transcript?.status !== "completed" || !row.transcript.segments.length || row.unavailableAt !== undefined) return null;
  const turns: { who: string; text: string }[] = [];
  for (const segment of row.transcript.segments) {
    const who = segment.speakerKind === "company" ? "Company" : segment.speakerKind === "external" ? "Other side" : (segment.speaker ?? "Speaker");
    const last = turns[turns.length - 1];
    if (last && last.who === who) last.text += ` ${segment.text.trim()}`;
    else turns.push({ who, text: segment.text.trim() });
  }
  const text = turns.map((t) => `${t.who}: ${t.text}`).join("\n\n").trim();
  return text ? { table: "qualityComms", id: row._id, provider: row.provider, occurredAt: row.occurredAt, direction: row.direction, seconds: row.durationSec ?? null, counterpart: row.counterpart ?? null, customerIds: row.matchedCustomerIds, text } : null;
}

/** HighLevel's own transcription, as plain lines (HighLevel names no speaker). Quality's copy, when there is one, is used instead. */
function fromHighLevel(row: Doc<"highlevelMessages">): Call | null {
  if (row.channel !== "call" || row.transcript !== "available" || !row.transcriptText?.trim() || row.qualityCommId) return null;
  return { table: "highlevelMessages", id: row._id, provider: "highlevel", occurredAt: row.occurredAt, direction: row.direction, seconds: row.callDurationSec ?? null, counterpart: row.counterpart ?? null, customerIds: row.customerId ? [row.customerId] : [], text: row.transcriptText.trim() };
}

async function loadCall(ctx: QueryCtx, companyId: Id<"companies">, table: CallTable, id: string): Promise<Call | null> {
  if (table === "qualityComms") {
    const key = ctx.db.normalizeId("qualityComms", id);
    const row = key ? await ctx.db.get(key) : null;
    return row && row.companyId === companyId ? fromComm(row) : null;
  }
  const key = ctx.db.normalizeId("highlevelMessages", id);
  const row = key ? await ctx.db.get(key) : null;
  return row && row.companyId === companyId ? fromHighLevel(row) : null;
}

const masked = (phone: string | null) => (phone ? `a caller ending ${phone.replace(/\D/g, "").slice(-4)}` : "an unknown caller");

async function whoWith(ctx: QueryCtx, call: Call): Promise<string> {
  for (const id of call.customerIds) {
    const customer = await ctx.db.get(id);
    if (customer && customer.status !== "archived") return customer.name;
  }
  return masked(call.counterpart);
}

function dayOf(at: number, timezone: string): string {
  try {
    return new Date(at).toLocaleDateString("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" });
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
}

/** Calls from the last 90 days whose transcript HighLevel or Quo already made, newest first. Owners and Managers. */
export const recent = companyQuery({
  args: {},
  handler: async (ctx) => {
    if (!isManager(ctx.role)) return { canUse: false, calls: [] };
    const since = Date.now() - WINDOW_MS;
    const calls: Call[] = [];
    for (const row of await ctx.db.query("qualityComms").withIndex("by_company_occurred", (q) => q.eq("companyId", ctx.companyId).gte("occurredAt", since)).order("desc").take(400)) {
      const call = fromComm(row);
      if (call) calls.push(call);
    }
    for (const row of await ctx.db.query("highlevelMessages").withIndex("by_company_occurred", (q) => q.eq("companyId", ctx.companyId).gte("occurredAt", since)).order("desc").take(400)) {
      const call = fromHighLevel(row);
      if (call) calls.push(call);
    }
    calls.sort((a, b) => b.occurredAt - a.occurredAt);
    const out = [];
    for (const call of calls.slice(0, LIST_LIMIT)) {
      const used = await ctx.db.query("knowledgeSources").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", `call:${call.id}`)).first();
      out.push({
        table: call.table,
        id: call.id,
        provider: call.provider,
        occurredAt: call.occurredAt,
        direction: call.direction,
        seconds: call.seconds,
        with: await whoWith(ctx, call),
        preview: call.text.slice(0, 180),
        sourceId: used && !SOURCE_GONE.includes(used.status) ? used._id : null,
      });
    }
    return { canUse: true, calls: out };
  },
});

/** Uses one call's transcript as a source. Free: the phone platform already transcribed it. */
export const add = managerMutation({
  fullPlan: true,
  args: { table: v.union(v.literal("highlevelMessages"), v.literal("qualityComms")), id: v.string(), collectionId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const call = await loadCall(ctx, ctx.companyId, args.table, args.id);
    if (!call) throw userError("That call has no transcript Selestial can use. Transcription is turned on in HighLevel or Quo itself; calls made after that are transcribed.");
    await ensureWorkspace(ctx, ctx.companyId);
    const key = `call:${call.id}`;
    const same = (await ctx.db.query("knowledgeSources").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", key)).take(10)).find((row) => !SOURCE_GONE.includes(row.status));
    if (same) return { sourceId: same._id, duplicate: true };
    const collection = args.collectionId ? await collectionFor(ctx, ctx.companyId, args.collectionId) : null;
    const label = `Call with ${await whoWith(ctx, call)}, ${dayOf(call.occurredAt, ctx.company.timezone)}`.slice(0, 200);
    const now = Date.now();
    const revision = await sha256(call.text);
    const sourceId = await ctx.db.insert("knowledgeSources", {
      companyId: ctx.companyId,
      kind: "call",
      label,
      status: "processing",
      key,
      contentType: "text/plain",
      size: call.text.length,
      ...(call.seconds ? { mediaSeconds: call.seconds } : {}),
      keepOriginal: false,
      call: { table: call.table, id: call.id, provider: call.provider, customerIds: call.customerIds, occurredAt: call.occurredAt },
      revision,
      collectionId: collection?._id,
      addedBy: ctx.member._id,
      createdAt: now,
      updatedAt: now,
    });
    await saveReady(ctx, (await ctx.db.get(sourceId))!, { revision, method: "transcript", text: call.text.slice(0, 400_000), sections: [], warnings: warningsFor(call), byModel: true, uncertain: true });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "knowledge.source_added", actor: byMember(ctx), subject: { table: "knowledgeSources", id: sourceId }, data: { kind: "call", provider: call.provider } });
    return { sourceId, duplicate: false };
  },
});

function warningsFor(call: Call): string[] {
  return [
    `Transcribed by ${call.provider === "quo" ? "Quo" : "HighLevel"}, not by Selestial. Check names, prices and numbers before approving.`,
    "A call holds a client's own words and details. Keep only how the company works in its entries: leave out names, addresses, codes and anything personal.",
    ...(call.table === "highlevelMessages" ? ["HighLevel doesn't say who spoke, so lines aren't labelled by speaker."] : []),
  ];
}

/**
 * Reads a call source again from Selestial's record of the call (the daily pass). A revised transcript is handled
 * like a changed file; a call whose transcript is gone stops the source and holds what was approved from it.
 */
export async function refreshCall(ctx: MutationCtx, source: Doc<"knowledgeSources">): Promise<"same" | "changed" | "gone" | "skipped"> {
  if (source.kind !== "call" || !source.call || SOURCE_GONE.includes(source.status) || source.status !== "ready") return "skipped";
  const call = await loadCall(ctx, source.companyId, source.call.table, source.call.id);
  const now = Date.now();
  if (!call) {
    await stopSource(ctx, source, "deleted", "source_deleted");
    await ctx.db.patch(source._id, { statusNote: "The call's transcript is no longer in Selestial: the phone platform deleted it, or it was disconnected. Entries from it were paused." });
    return "gone";
  }
  const revision = await sha256(call.text);
  const previous = await ctx.db.query("knowledgeExtractions").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).order("desc").first();
  if (previous && previous.revision === revision) {
    await ctx.db.patch(source._id, { syncedAt: now });
    return "same";
  }
  const extractionId = await saveReady(ctx, source, { revision, method: "transcript", text: call.text.slice(0, 400_000), sections: [], warnings: warningsFor(call), byModel: true, uncertain: true });
  await ctx.db.patch(source._id, { revision, modifiedAt: now, call: { ...source.call, customerIds: call.customerIds } });
  await releaseHolds(ctx, (await ctx.db.get(source._id))!);
  if (previous?.drafted === "plain") await applyPlain(ctx, (await ctx.db.get(source._id))!, (await ctx.db.get(extractionId))!, {});
  else if (previous?.drafted === "selestial") await askGoAhead(ctx, (await ctx.db.get(source._id))!, { needs: "drafting", credits: 1, revision });
  return "changed";
}

export const refresh = internalMutation({
  args: { sourceId: v.id("knowledgeSources") },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source) notFound();
    return refreshCall(ctx, source);
  },
});
