/**
 * Reading a stored file's bytes in an action, under the serving rules (convex/lib/files/intake.ts).
 *
 * Every action that reads an uploaded file (to send it to a model, a provider or a customer's Drive) goes through
 * `readStoredFile` instead of ctx.storage.get. A file still being checked has its check brought forward here,
 * once, so a reader started right after an upload doesn't fail for nothing. A held or quarantined file is not
 * read, and the reader is given one plain sentence to pass on.
 *
 * Exempt, because they read a file to inspect it rather than to use it: the intake inspection itself
 * (convex/lib/files/inspect.ts), and the first-bytes checks of texting evidence and support attachments. Also
 * exempt: files Selestial wrote itself and never took from anyone (the rehearsal marker).
 */
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import type { FileGate, FileStatus } from "./intake";
import { inspectNow } from "./inspect";

type Ctx = Pick<ActionCtx, "runQuery" | "runMutation" | "storage">;

export type StoredRead = { ok: true; blob: Blob } | { ok: false; gate: Exclude<FileGate, "ready"> | "missing"; words: string };

export const READ_WORDS: Record<Exclude<FileGate, "ready"> | "missing", string> = {
  checking: "This file is still being checked, so it wasn't read yet. It's usually ready within a few minutes.",
  unfinished: "The check on this file didn't finish, so it wasn't read. Try the check again, or upload the file again.",
  refused: "The file check didn't accept this file, so it wasn't read.",
  missing: "The file is no longer stored.",
};

/** The reason a refused file wasn't read, in the words of its check, so the person knows what to upload instead. */
const REFUSED_WORDS: Partial<Record<FileStatus, string>> = {
  rejected: "The file's contents do not match its type, so it wasn't read. Upload the original file.",
  infected: "The virus check flagged this file, so it wasn't read.",
  missing: "The file didn't arrive, so it wasn't read. Upload it again.",
};

const wordsFor = (gate: Exclude<FileGate, "ready">, status: FileStatus | null) => (gate === "refused" && status ? (REFUSED_WORDS[status] ?? READ_WORDS.refused) : READ_WORDS[gate]);

/** Whether the file may be read now, bringing a first check forward if it hasn't run yet. */
export async function readableGate(ctx: Ctx, storageId: Id<"_storage">): Promise<FileGate> {
  return (await gateNow(ctx, storageId)).gate;
}

async function gateNow(ctx: Ctx, storageId: Id<"_storage">): Promise<{ gate: FileGate; status: FileStatus | null }> {
  const found = await ctx.runQuery(internal.fileChecks.gateFor, { storageId });
  // Only a first check is brought forward. One waiting to be tried again keeps its wait, so a busy reader can't
  // use up the retries.
  if (found.gate !== "checking" || !found.checkId || found.attempts > 0) return found;
  await inspectNow(ctx, found.checkId);
  return await ctx.runQuery(internal.fileChecks.gateFor, { storageId });
}

export async function readStoredFile(ctx: Ctx, storageId: Id<"_storage">): Promise<StoredRead> {
  const { gate, status } = await gateNow(ctx, storageId);
  if (gate !== "ready") return { ok: false, gate, words: wordsFor(gate, status) };
  const blob = await ctx.storage.get(storageId);
  return blob ? { ok: true, blob } : { ok: false, gate: "missing", words: READ_WORDS.missing };
}

/** A short-lived address for a provider to fetch the file from, under the same rules. */
export async function readableUrl(ctx: Ctx, storageId: Id<"_storage">): Promise<{ ok: true; url: string } | { ok: false; words: string }> {
  const { gate, status } = await gateNow(ctx, storageId);
  if (gate !== "ready") return { ok: false, words: wordsFor(gate, status) };
  const url = await ctx.storage.getUrl(storageId);
  return url ? { ok: true, url } : { ok: false, words: READ_WORDS.missing };
}
