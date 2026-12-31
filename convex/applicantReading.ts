/**
 * Reads one applicant file in the background (docs/recruiter/12-applicant-brief.md). Scheduled by
 * applicantBriefs.prepare and .retry, and by the sweep for a read that stopped; never by the browser.
 *
 * Order: check the file for malware where a scanner is set up (a file whose check failed is not read; one
 * with malware is deleted and never read); check the file from its own bytes (type, empty, locked, damaged,
 * too large) before anything is sent or charged; reuse the reading of an identical file already read (no model, no charge); then hold one
 * credit, read with Claude, check every fact against the text, and keep the result. The credit is charged
 * only when the file was read. A run whose attempt is no longer the file's current one changes nothing.
 */
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction } from "./_generated/server";
import { recordMeter } from "./agentUsage";
import { usageMeter } from "./lib/ai/meter";
import { readStoredFile } from "./lib/files/read";
import { reserveExecution } from "./lib/billing/reserve";
import { cleanText, docxText, MAX_FILE_BYTES, MAX_IMAGE_BYTES, MAX_TEXT_CHARS, pdfEncrypted, pdfTruncated, sniff } from "./lib/recruiter/documentFiles";
import { documentReader, readerConfigured, verify, type ReaderInput } from "./lib/recruiter/documentReading";
import { fileScanner } from "./lib/recruiter/fileScan";
import { inflateRaw } from "./lib/recruiter/inflate";

type Stop = { status: "unreadable" | "unsupported" | "needs_attention"; note: string; retryable?: boolean; malware?: string[] };
type Started = { storageId: Id<"_storage">; fileName: string; role: string | null; sameAs: Id<"applicantDocuments"> | null; executionId: Id<"aiExecutions"> | null } | null;

export const read = internalAction({
  args: { documentId: v.id("applicantDocuments"), attempt: v.number() },
  handler: async (ctx, args): Promise<null> => {
    const started: Started = await ctx.runMutation(internal.applicantBriefs.startReading, args);
    if (!started) return null;
    const stop = (result: Stop, executionId?: Id<"aiExecutions">): Promise<null> => ctx.runMutation(internal.applicantBriefs.saveReading, { ...args, executionId, result: { kind: "stopped", ...result, retryable: result.retryable ?? false } });

    const read = await readStoredFile(ctx, started.storageId);
    if (!read.ok) {
      if (read.gate === "missing") return stop({ status: "unreadable", note: "The file is no longer stored. Add it again." });
      if (read.gate === "refused") return stop({ status: "unreadable", note: read.words });
      // Still being checked, or the check didn't finish: kept, and read once a check finishes.
      return stop({ status: "needs_attention", note: read.words, retryable: true });
    }
    const blob = read.blob;
    if (blob.size > MAX_FILE_BYTES) return stop({ status: "unreadable", note: "This file is larger than 10 MB. Save a smaller copy (fewer pages, or a lower-resolution photo) and add it again." });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const scan = await fileScanner()(bytes);
    if (scan.state === "failed") return stop({ status: "needs_attention", note: `${scan.why} The file is kept and wasn't read. Try again.`, retryable: true });
    if (scan.state === "infected") return stop({ status: "unreadable", note: `Malware was found in this file (${scan.threats.join(", ")}). It wasn't read or opened.`, malware: scan.threats });
    if (scan.state === "clean") await ctx.runMutation(internal.applicantBriefs.noteScan, { ...args, engine: scan.engine });
    const kind = sniff(bytes, started.fileName);
    if (kind.format === null) return stop({ status: bytes.length === 0 ? "unreadable" : "unsupported", note: kind.why });

    let input: ReaderInput;
    let localText: string | null = null;
    let cut = false;
    if (kind.format === "pdf") {
      if (pdfEncrypted(bytes)) return stop({ status: "unreadable", note: "This PDF is password-protected or locked. Save an unlocked copy and add it again." });
      if (pdfTruncated(bytes)) return stop({ status: "unreadable", note: "This PDF is damaged or was cut off. Save it again and add it again." });
      input = { kind: "pdf", fileName: started.fileName, bytes };
    } else if (kind.format === "jpg" || kind.format === "png") {
      if (bytes.length > MAX_IMAGE_BYTES) return stop({ status: "unreadable", note: "This photo is larger than 5 MB. Take it again at a lower resolution, or save it smaller, and add it again." });
      input = { kind: "image", fileName: started.fileName, bytes, mimeType: kind.format === "jpg" ? "image/jpeg" : "image/png" };
    } else {
      let raw: string;
      if (kind.format === "docx") {
        const opened = docxText(bytes, inflateRaw);
        if (!opened.ok) return stop({ status: "unreadable", note: opened.why });
        raw = opened.text;
      } else raw = new TextDecoder("utf-8").decode(bytes);
      const clean = cleanText(raw);
      if (!clean) return stop({ status: "unreadable", note: "This file has no text in it." });
      cut = clean.length > MAX_TEXT_CHARS;
      localText = clean.slice(0, MAX_TEXT_CHARS);
      input = { kind: "text", fileName: started.fileName, text: localText };
    }
    await ctx.runMutation(internal.applicantBriefs.noteFormat, { ...args, format: kind.format });

    // The same bytes were read before for this company: that reading is reused, with nothing sent or charged.
    if (started.sameAs) return ctx.runMutation(internal.applicantBriefs.saveReading, { ...args, result: { kind: "copied", from: started.sameAs } });

    if (!readerConfigured()) return stop({ status: "needs_attention", note: "Reading files isn't available right now. The file is kept; try again later.", retryable: true });
    const opened: { executionId: Id<"aiExecutions"> | null; why: string } = await ctx.runMutation(internal.applicantBriefs.openReading, args);
    if (!opened.executionId) return stop({ status: "needs_attention", note: opened.why, retryable: true });
    const held = await reserveExecution(ctx, opened.executionId);
    if (!held.ok) return stop({ status: "needs_attention", note: held.message || "Credits for reading could not be reserved. Try again.", retryable: true }, opened.executionId);

    const meter = usageMeter(paidAi(ctx, { payer: { executionId: opened.executionId }, agent: "recruiter", what: "recruiter.applicant_file_read" }));
    const outcome = await documentReader()(input, { role: started.role }, meter);
    // Every call (a first reading and any deeper one) is recorded against the file's one charge.
    await recordMeter(ctx, meter, { agent: "recruiter", task: "recruiter.applicant_file_read", executionId: opened.executionId, route: outcome.ok ? outcome.route : undefined });
    if (!outcome.ok) return stop({ status: outcome.state === "refused" ? "unreadable" : "needs_attention", note: outcome.why, retryable: outcome.state !== "refused" }, opened.executionId);

    const checked = verify(outcome.reading, localText);
    // Kept text is capped so one reading stays one record.
    let room = MAX_TEXT_CHARS;
    const segments = checked.segments.map((segment) => {
      const text = segment.text.slice(0, Math.max(0, room));
      room -= text.length;
      return { ...segment, text };
    });
    return ctx.runMutation(internal.applicantBriefs.saveReading, {
      ...args,
      executionId: opened.executionId,
      result: {
        kind: "read",
        method: localText === null ? "transcription" : "text",
        docType: checked.docType,
        sensitive: checked.sensitive ?? undefined,
        legibility: checked.legibility,
        segments,
        people: checked.people,
        others: checked.others,
        unclear: checked.unclear,
        dropped: checked.dropped,
        cut,
        byModel: outcome.byModel,
      },
    });
  },
});
