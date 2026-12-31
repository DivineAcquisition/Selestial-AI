/**
 * AI help with a commercial walkthrough: suggestions read from its notes and photos, and notes spoken into a phone.
 *
 * Both are started by a person who has seen the price, and neither changes the walkthrough by itself. A suggestion shows
 * what it rests on and is used, changed or set aside one at a time; dictated words are added to the notes when someone
 * says so. Typing everything by hand always works and is free.
 *
 * Charging: one credit for a reading and one for a dictated note of up to 10 minutes. The same notes and photos are read
 * once; asking again returns that reading. A failure charges nothing, and a stopped worker is closed by the sweep.
 */
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { recordMeter } from "./agentUsage";
import { owned } from "./lib/access";
import { transcribe } from "./lib/ai/elevenlabs";
import { usageMeter } from "./lib/ai/meter";
import { REGISTRY } from "./lib/ai/registry";
import { recordUsage } from "./lib/ai/usage";
import { pricing } from "./lib/billing/access";
import { finishExecution, openExecution } from "./lib/billing/executions";
import { reserveExecution } from "./lib/billing/reserve";
import { entitledBuilders } from "./lib/builders";
import { commercialVerdict } from "./lib/commercial/access";
import { walkthroughReader, walkthroughReaderReady, type ReaderPhoto } from "./lib/commercial/reader";
import { checkSuggestions, countOf, findingKey, MAX_DICTATION_SECONDS, MAX_NOTES_CHARS, MAX_READ_PHOTOS, withoutCodes } from "./lib/commercial/walkthrough";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { readableUrl, readStoredFile } from "./lib/files/read";
import type { DraftBody } from "./lib/sales/draft";
import { freshUpload } from "./lib/uploads";

const { companyMutation, companyQuery } = entitledBuilders({ feature: "commercial_estimating" });

const STUCK_MS = 15 * 60_000;
const MAX_RECORDING_BYTES = 30 * 1024 * 1024;
type Findings = Record<string, string | number | boolean>;
const findingsOf = (row: Doc<"assessments">) => (row.findings ?? {}) as Findings;

/** Every word the walkthrough holds, for reading: the free notes and the written answers, with door codes taken out. */
function notesOf(row: Doc<"assessments">): string {
  const findings = findingsOf(row);
  const words = Object.entries(findings).filter(([key, value]) => typeof value === "string" && (key === "notes" || key.startsWith("note:"))).map(([, value]) => String(value));
  return withoutCodes(words.join("\n")).trim().slice(0, MAX_NOTES_CHARS);
}

async function sha(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const readings = (ctx: QueryCtx | MutationCtx, row: Doc<"assessments">) =>
  ctx.db
    .query("walkthroughReadings")
    .withIndex("by_company_assessment", (q) => q.eq("companyId", row.companyId).eq("assessmentId", row._id))
    .order("desc")
    .take(20);

/** What a step costs now, or why it can't run. Shown before anything starts. */
const priceOf = (task: "walkthrough_reading" | "knowledge_transcription") => {
  const price = pricing(task, 1);
  return price.ok ? { credits: price.credits, why: null } : { credits: null, why: price.message };
};

export const view = companyQuery({
  args: { assessmentId: v.id("assessments") },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.assessmentId);
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_estimating");
    const rows = await readings(ctx, row);
    const reading = rows.find((r) => r.kind === "reading") ?? null;
    const dictation = rows.find((r) => r.kind === "dictation" && !(r.status === "ready" && r.usedAt)) ?? null;
    const read = priceOf("walkthrough_reading");
    return {
      allowed: verdict.ok,
      why: verdict.ok ? null : verdict.words,
      open: row.status === "requested" || row.status === "scheduled",
      notes: typeof findingsOf(row).notes === "string" ? String(findingsOf(row).notes) : "",
      photos: row.photos.length,
      maxPhotos: MAX_READ_PHOTOS,
      read: !walkthroughReaderReady() ? { credits: null, why: "Reading notes and photos isn't set up yet. Enter the counts yourself." } : read,
      dictate: priceOf("knowledge_transcription"),
      reading: reading
        ? {
            _id: reading._id,
            status: reading.status,
            problem: reading.problem ?? null,
            unclear: reading.unclear ?? [],
            skipped: reading.skipped ?? [],
            suggestions: (reading.suggestions ?? []).map((s, index) => ({ ...s, index, label: countOf(s.key)?.label ?? s.key, recorded: findingsOf(row)[findingKey(s.key)] ?? null, decided: s.decided ? { used: s.decided.used, value: s.decided.value ?? null } : null })),
          }
        : null,
      dictation: dictation ? { _id: dictation._id, status: dictation.status, problem: dictation.problem ?? null, transcript: dictation.transcript ?? null } : null,
    };
  },
});

/** Reads the notes and photos as they are now. Nothing changed since the last reading: that one is shown again, free. */
export const read = companyMutation({
  fullPlan: true,
  args: { assessmentId: v.id("assessments") },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.assessmentId);
    if (row.status === "cancelled") throw userError("This walkthrough was cancelled.");
    const notes = notesOf(row);
    const photos = row.photos.slice(0, MAX_READ_PHOTOS).map((photo) => photo.storageId);
    if (!notes && !photos.length) throw userError("Add notes or photos first.");
    if (!walkthroughReaderReady()) throw userError("Reading notes and photos isn't set up yet. Enter the counts yourself.");
    const source = await sha(JSON.stringify([notes, photos]));
    const earlier = (await readings(ctx, row)).filter((r) => r.kind === "reading");
    const same = earlier.find((r) => r.status === "working" || (r.status === "ready" && r.source === source));
    if (same) return { readingId: same._id, repeated: true };
    const now = Date.now();
    const readingId = await ctx.db.insert("walkthroughReadings", { companyId: ctx.companyId, assessmentId: row._id, kind: "reading", status: "working", source, notes, photos, createdBy: ctx.member._id, createdAt: now, updatedAt: now });
    await charge(ctx, ctx.company, readingId, "walkthrough_reading", ctx.member._id);
    await ctx.scheduler.runAfter(0, internal.commercialReading.runReading, { readingId });
    return { readingId, repeated: false };
  },
});

/** Opens the one charge a row can have. Refused in words, before anything is sent, when it can't be paid. */
async function charge(ctx: MutationCtx, company: Doc<"companies">, readingId: Id<"walkthroughReadings">, task: "walkthrough_reading" | "knowledge_transcription", memberId: Id<"members">) {
  const opened = await openExecution(ctx, {
    company,
    key: `walkthrough:${readingId}`,
    agent: "sales",
    feature: "commercial_estimating",
    task,
    units: 1,
    autonomous: false,
    memberId,
    source: { table: "walkthroughReadings", id: readingId },
    link: { label: "Quotes & Proposals", path: "/app/agents/sales/quotes-proposals" },
  });
  if (!opened.ok) throw userError(opened.message || "This can't be charged right now. Nothing was started.");
  await ctx.db.patch(readingId, { executionId: opened.executionId });
}

export const job = internalQuery({
  args: { readingId: v.id("walkthroughReadings") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.readingId);
    if (!row || row.status !== "working" || !row.executionId) return null;
    const assessment = await ctx.db.get(row.assessmentId);
    return { executionId: row.executionId, notes: row.notes ?? "", recording: row.recording ?? null, photos: (row.photos ?? []).map((storageId) => ({ storageId, caption: assessment?.photos.find((p) => p.storageId === storageId)?.caption ?? null })) };
  },
});

type Job = { executionId: Id<"aiExecutions">; notes: string; recording: Id<"_storage"> | null; photos: { storageId: Id<"_storage">; caption: string | null }[] } | null;
const IMAGE = ["image/jpeg", "image/png", "image/webp", "image/gif"];

export const runReading = internalAction({
  args: { readingId: v.id("walkthroughReadings") },
  handler: async (ctx, args): Promise<null> => {
    const work: Job = await ctx.runQuery(internal.commercialReading.job, args);
    if (!work) return null;
    const stop = (problem: string): Promise<null> => ctx.runMutation(internal.commercialReading.failed, { ...args, problem });
    const held = await reserveExecution(ctx, work.executionId);
    if (!held.ok) return stop(held.message || "Credits couldn't be reserved. Try again.");
    // A photo that can't be read is skipped and named; its number stays the one the person sees.
    const photos: ReaderPhoto[] = [];
    const numbers: number[] = [];
    const skipped: number[] = [];
    for (const [i, photo] of work.photos.entries()) {
      const file = await readStoredFile(ctx, photo.storageId);
      const type = file.ok ? file.blob.type.split(";")[0]!.toLowerCase() : "";
      if (!file.ok || !IMAGE.includes(type) || file.blob.size > 5 * 1024 * 1024) skipped.push(i + 1);
      else {
        photos.push({ bytes: new Uint8Array(await file.blob.arrayBuffer()), mimeType: type as ReaderPhoto["mimeType"], caption: photo.caption });
        numbers.push(i + 1);
      }
    }
    if (!work.notes && !photos.length) return stop("None of the photos could be read. Use JPEG or PNG photos up to 5 MB, or add notes.");
    const meter = usageMeter(paidAi(ctx, { payer: { executionId: work.executionId }, agent: "sales", what: "sales.walkthrough_read" }));
    const outcome = await walkthroughReader()({ notes: work.notes, photos }, meter);
    await recordMeter(ctx, meter, { agent: "sales", task: "sales.walkthrough_read", executionId: work.executionId, route: outcome.ok ? outcome.route : undefined });
    if (!outcome.ok) return stop(outcome.why);
    const { kept } = checkSuggestions(outcome.suggestions, work.notes, photos.length);
    return ctx.runMutation(internal.commercialReading.ready, { ...args, suggestions: kept.map((s) => ({ ...s, photo: s.photo === null ? null : numbers[s.photo - 1]! })), unclear: outcome.unclear, skipped });
  },
});

const suggestion = v.object({ key: v.string(), value: v.union(v.string(), v.number()), source: v.union(v.literal("notes"), v.literal("photo")), quote: v.union(v.string(), v.null()), photo: v.union(v.number(), v.null()), conflict: v.boolean() });

export const ready = internalMutation({
  args: { readingId: v.id("walkthroughReadings"), suggestions: v.array(suggestion), unclear: v.array(v.string()), skipped: v.array(v.number()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.readingId);
    if (!row || row.status !== "working") return null;
    if (row.executionId) await finishExecution(ctx, row.executionId, { completedUnits: 1 });
    await ctx.db.patch(row._id, { status: "ready", suggestions: args.suggestions, unclear: args.unclear, skipped: args.skipped, updatedAt: Date.now() });
    return null;
  },
});

/** Ends a row that didn't work: nothing is charged, and a recording is deleted. */
async function fail(ctx: MutationCtx, row: Doc<"walkthroughReadings">, problem: string) {
  if (row.executionId) await finishExecution(ctx, row.executionId, { ended: "failed" });
  if (row.recording) await ctx.storage.delete(row.recording);
  await ctx.db.patch(row._id, { status: "failed", recording: undefined, problem: `${problem}${/charged/.test(problem) ? "" : " Nothing was charged."}`.slice(0, 400), updatedAt: Date.now() });
}

export const failed = internalMutation({
  args: { readingId: v.id("walkthroughReadings"), problem: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.readingId);
    if (row?.status === "working") await fail(ctx, row, args.problem);
    return null;
  },
});

/** Uses one suggestion, as it is or corrected, or sets it aside. Only this puts a value on the walkthrough and its site. */
export const decide = companyMutation({
  fullPlan: true,
  args: { readingId: v.id("walkthroughReadings"), index: v.number(), use: v.boolean(), value: v.optional(v.union(v.string(), v.number())) },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.readingId);
    const item = row.suggestions?.[args.index];
    const count = item ? countOf(item.key) : undefined;
    if (row.status !== "ready" || !item || !count) throw userError("That suggestion is no longer there.");
    const value = args.value ?? item.value;
    if (args.use) {
      if (count.kind === "number" ? typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value >= 10_000_000 : typeof value !== "string" || !value.trim() || value.length > 500) throw userError(count.kind === "number" ? "Enter a number above 0." : "Enter an answer.");
      if (count.kind === "choice" && !count.options.includes(value as string)) throw userError("Choose one of the answers.");
      const assessment = await owned(ctx, row.assessmentId);
      await ctx.db.patch(assessment._id, { findings: { ...findingsOf(assessment), [findingKey(item.key)]: value }, updatedAt: Date.now() });
      // A finished walkthrough was already applied to its site, so the count goes there too.
      const draft = assessment.draftId && assessment.pricingReviewedAt ? await ctx.db.get(assessment.draftId) : null;
      const body = draft?.body as DraftBody | undefined;
      if (draft && body?.proposal) {
        const sites = body.proposal.sites.map((site) => (site.key === assessment.siteKey ? { ...site, walkthrough: { ...site.walkthrough, [item.key]: value } } : site));
        await ctx.db.patch(draft._id, { body: { ...body, proposal: { ...body.proposal, sites } }, revision: draft.revision + 1, updatedAt: Date.now() });
      }
    }
    const suggestions = row.suggestions!.map((s, i) => (i === args.index ? { ...s, decided: { used: args.use, ...(args.use ? { value } : {}), by: ctx.member._id, at: Date.now() } } : s));
    await ctx.db.patch(row._id, { suggestions, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "assessment.suggestion_decided", actor: byMember(ctx), subject: { table: "assessments", id: row.assessmentId }, data: { key: item.key, used: args.use, changed: args.use && value !== item.value } });
    return null;
  },
});

export const recordingUrl = companyMutation({
  anyArea: true,
  fullPlan: true,
  args: {},
  handler: async (ctx) => ctx.storage.generateUploadUrl(),
});

/** Turns one recording into words, for a person to read before they go in the notes. */
export const dictate = companyMutation({
  fullPlan: true,
  args: { assessmentId: v.id("assessments"), storageId: v.id("_storage"), seconds: v.number(), clientKey: v.string() },
  handler: async (ctx, args) => {
    const assessment = await owned(ctx, args.assessmentId);
    const source = args.clientKey.slice(0, 80);
    const same = (await readings(ctx, assessment)).find((r) => r.kind === "dictation" && r.source === source);
    if (same) return { readingId: same._id, repeated: true };
    if (assessment.status === "completed" || assessment.status === "cancelled") throw userError("This walkthrough is closed.");
    const file = await freshUpload(ctx, args.storageId);
    if (!file) throw userError("The recording didn't finish uploading. Try again.");
    const type = (file.contentType ?? "").split(";")[0]!.toLowerCase();
    if (!type.startsWith("audio/") && type !== "video/webm" && type !== "video/mp4") throw userError("That isn't a recording.");
    if (file.size > MAX_RECORDING_BYTES || !(args.seconds > 0) || args.seconds > MAX_DICTATION_SECONDS + 5) throw userError("A spoken note can be up to 10 minutes. Record a shorter one.");
    const now = Date.now();
    const readingId = await ctx.db.insert("walkthroughReadings", { companyId: ctx.companyId, assessmentId: assessment._id, kind: "dictation", status: "working", source, recording: args.storageId, createdBy: ctx.member._id, createdAt: now, updatedAt: now });
    await charge(ctx, ctx.company, readingId, "knowledge_transcription", ctx.member._id);
    await ctx.scheduler.runAfter(0, internal.commercialReading.runDictation, { readingId });
    return { readingId, repeated: false };
  },
});

export const runDictation = internalAction({
  args: { readingId: v.id("walkthroughReadings") },
  handler: async (ctx, args): Promise<null> => {
    const work: Job = await ctx.runQuery(internal.commercialReading.job, args);
    if (!work?.recording) return null;
    const stop = (problem: string): Promise<null> => ctx.runMutation(internal.commercialReading.failed, { ...args, problem });
    const held = await reserveExecution(ctx, work.executionId);
    if (!held.ok) return stop(held.message || "Credits couldn't be reserved. Try again.");
    const address = await readableUrl(ctx, work.recording);
    if (!address.ok) return stop(address.words);
    const heard = await transcribe(paidAi(ctx, { payer: { executionId: work.executionId }, agent: "sales", what: "sales.walkthrough_dictation" }), { url: address.url, mimeType: "audio/webm" }, () => ctx.runAction(internal.recordings.measure, { url: address.url }));
    if (!heard.ok) return stop(heard.note);
    return ctx.runMutation(internal.commercialReading.heard, { ...args, text: heard.transcript.text, seconds: heard.transcript.seconds });
  },
});

export const heard = internalMutation({
  args: { readingId: v.id("walkthroughReadings"), text: v.string(), seconds: v.number() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.readingId);
    if (!row || row.status !== "working") return null;
    await recordUsage(ctx, { companyId: row.companyId, memberId: row.createdBy, feature: "knowledge_read", capability: "transcribe", model: REGISTRY.transcribe.primary, units: { audioSeconds: args.seconds }, outcome: "ok" });
    const transcript = withoutCodes(args.text.trim()).slice(0, MAX_NOTES_CHARS);
    if (!transcript) {
      await fail(ctx, row, "No speech was found in this recording.");
      return null;
    }
    if (row.executionId) await finishExecution(ctx, row.executionId, { completedUnits: 1 });
    if (row.recording) await ctx.storage.delete(row.recording);
    await ctx.db.patch(row._id, { status: "ready", transcript, recording: undefined, updatedAt: Date.now() });
    return null;
  },
});

/** Adds the dictated words to the notes, as read or corrected by the person, or throws them away. */
export const useTranscript = companyMutation({
  fullPlan: true,
  args: { readingId: v.id("walkthroughReadings"), text: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.readingId);
    if (row.kind !== "dictation" || row.status !== "ready" || row.usedAt) return null;
    const text = args.text?.trim();
    if (text) {
      const assessment = await owned(ctx, row.assessmentId);
      if (assessment.status === "completed" || assessment.status === "cancelled") throw userError("This walkthrough is closed.");
      const findings = findingsOf(assessment);
      const notes = [findings.notes, text].filter(Boolean).join("\n\n");
      if (notes.length > MAX_NOTES_CHARS) throw userError("The notes are too long. Shorten them, then add this.");
      await ctx.db.patch(assessment._id, { findings: { ...findings, notes }, updatedAt: Date.now() });
    }
    await ctx.db.patch(row._id, { usedAt: Date.now(), ...(text ? {} : { transcript: undefined }), updatedAt: Date.now() });
    return null;
  },
});

/** Closes readings whose worker stopped, so nobody waits on them and nothing stays held or stored. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("walkthroughReadings")
      .withIndex("by_status", (q) => q.eq("status", "working").lt("updatedAt", Date.now() - STUCK_MS))
      .take(50);
    for (const row of rows) await fail(ctx, row, "This stopped before it finished. Try again.");
    return rows.length;
  },
});
