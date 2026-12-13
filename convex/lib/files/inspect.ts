/**
 * One inspection of a recorded file (convex/lib/files/intake.ts). Run by `fileChecks.inspect` when a file is
 * admitted, and brought forward by a reader that needs the bytes before the scheduled run has happened
 * (convex/lib/files/read.ts). Running it twice is harmless: a check settles only while it is still "checking".
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import { fileScanner } from "../recruiter/fileScan";
import { SCAN_MAX_BYTES, SCAN_RETRIES, signatureMatches, sniff, type FileStatus } from "./intake";

type Ctx = Pick<ActionCtx, "runQuery" | "runMutation" | "storage">;
type Verdict = { status: FileStatus; scanner?: string; reason?: string };

async function scan(blob: Blob): Promise<Verdict> {
  const outcome = await fileScanner()(new Uint8Array(await blob.arrayBuffer()));
  if (outcome.state === "not_configured") return { status: "not_scanned" };
  if (outcome.state === "clean") return { status: "clean", scanner: outcome.engine };
  if (outcome.state === "infected") return { status: "infected", scanner: "ClamAV", reason: outcome.threats.join(", ") };
  return { status: "scan_failed", scanner: "ClamAV", reason: outcome.why };
}

export async function inspectNow(ctx: Ctx, checkId: Id<"fileChecks">): Promise<void> {
  const row: Doc<"fileChecks"> | null = await ctx.runQuery(internal.fileChecks.checkFor, { checkId });
  if (!row || row.status !== "checking") return;
  const settle = (status: FileStatus, extra: { detected?: string; scanner?: string; reason?: string } = {}) => ctx.runMutation(internal.fileChecks.settle, { checkId, status, ...extra });
  // A Knowledge recording can be hundreds of megabytes: it is never loaded here, as its reader never loads it.
  if (row.policy === "knowledge" && row.size > SCAN_MAX_BYTES) {
    await settle("not_scanned", { reason: "Too large for the virus check; Knowledge reads it by its own rules." });
    return;
  }
  const blob = await ctx.storage.get(row.storageId);
  if (!blob) {
    await settle("missing", { reason: "The stored file was not there." });
    return;
  }
  const detected = sniff(new Uint8Array(await blob.slice(0, 512).arrayBuffer()));
  // Knowledge decides formats itself (it reads HTML and Markdown as text); every other path must match its type.
  if (row.policy !== "knowledge" && !signatureMatches(row.declaredType, detected)) {
    await settle("rejected", { detected, reason: `Declared ${row.declaredType || "no type"}, but the contents look like ${detected}.` });
    return;
  }
  // A file stored before intake existed gets the type check only (the owner's decision): it stays served.
  if (row.policy === "legacy") {
    await settle("not_scanned", { detected, reason: "Stored before file checks existed: its type was checked, it was not scanned." });
    return;
  }
  const verdict = await scan(blob);
  if (verdict.status === "scan_failed" && (row.attempts ?? 0) < SCAN_RETRIES) {
    await ctx.runMutation(internal.fileChecks.scanLater, { checkId, attempts: row.attempts ?? 0, detected, reason: verdict.reason });
    return;
  }
  await settle(verdict.status, { detected, scanner: verdict.scanner, reason: verdict.reason });
}
