/**
 * The offline queue's rules, kept free of native modules so they are unit tested (rules.test.ts).
 *
 * Only two things wait for a connection: checklist ticks and visit photos. Time punches, accepting or declining,
 * submitting, issues, approvals and anything with money always need the server at the moment they happen.
 */
export type ChecklistState = "pending" | "done" | "skipped";
export type PhotoKind = "before" | "after" | "item" | "issue";

export type OpPayload =
  | { kind: "checklist"; itemId: string; state: ChecklistState; skipReason?: string; expected?: ChecklistState }
  | { kind: "photo"; photoKind: PhotoKind; itemId?: string; areaKey?: string; file: string; mime: string; bytes: number; storageId?: string; uploadedAt?: number };

/** waiting: not sent yet; sending: on its way; received: the server confirmed it; conflict / failed: needs the person. */
export type OpState = "waiting" | "sending" | "received" | "conflict" | "failed";

export type Op = {
  id: string;
  owner: string;
  company: string;
  assignment: string;
  payload: OpPayload;
  state: OpState;
  attempts: number;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
};

export const LIMITS = { ops: 80, photos: 30, photoBytes: 15 * 1024 * 1024, totalBytes: 200 * 1024 * 1024 };
/** The backend keeps an uploaded file attachable for 2 hours (convex/lib/uploads.ts); re-upload well before that. */
export const UPLOAD_REUSE_MS = 90 * 60_000;
export const RECEIVED_KEEP_MS = 10 * 60_000;

export type AddResult = { ok: true; replaces: string | null } | { ok: false; reason: string };

/** Whether a new op fits, and which waiting op it replaces (a newer tick on the same item replaces the older one). */
export function admit(existing: readonly Op[], next: Pick<Op, "owner" | "company" | "assignment" | "payload">): AddResult {
  const open = existing.filter((op) => op.state !== "received");
  if (next.payload.kind === "checklist") {
    const { itemId } = next.payload;
    const same = open.find((op) => op.state === "waiting" && op.assignment === next.assignment && op.payload.kind === "checklist" && op.payload.itemId === itemId);
    if (same) return { ok: true, replaces: same.id };
    if (open.length >= LIMITS.ops) return { ok: false, reason: "Too many changes are waiting to send. Connect to send them first." };
    return { ok: true, replaces: null };
  }
  if (next.payload.bytes > LIMITS.photoBytes) return { ok: false, reason: "Photos must be 15 MB or smaller." };
  const photos = open.filter((op) => op.payload.kind === "photo");
  if (photos.length >= LIMITS.photos) return { ok: false, reason: "30 photos are already waiting to send. Connect to send them first." };
  const bytes = photos.reduce((sum, op) => sum + (op.payload.kind === "photo" ? op.payload.bytes : 0), 0);
  if (bytes + next.payload.bytes > LIMITS.totalBytes) return { ok: false, reason: "Waiting photos are using too much space. Connect to send them first." };
  if (open.length >= LIMITS.ops) return { ok: false, reason: "Too many changes are waiting to send. Connect to send them first." };
  return { ok: true, replaces: null };
}

/**
 * When an op replaces an older waiting tick on the same item, the server should still compare against what the phone
 * first saw, so a change someone else made meanwhile is caught as a conflict instead of overwritten.
 */
export function merged(previous: Op | undefined, payload: OpPayload): OpPayload {
  if (!previous || previous.payload.kind !== "checklist" || payload.kind !== "checklist") return payload;
  return { ...payload, expected: previous.payload.expected ?? payload.expected };
}

export type Outcome = "received" | "conflict" | "failed" | "retry" | "lost_access";

/** How a refusal from the server is handled. Connection problems retry; the person's own words decide the rest. */
export function classify(error: unknown): { outcome: Outcome; message: string } {
  const data = (error as { data?: { code?: string; message?: string } } | null)?.data;
  const code = data && typeof data === "object" ? data.code : undefined;
  const message = data && typeof data === "object" && typeof data.message === "string" ? data.message : "";
  if (!data) {
    const text = error instanceof Error ? error.message : String(error);
    return { outcome: "retry", message: /network|fetch|connect|timed? ?out|offline/i.test(text) ? "Waiting for a connection." : "Couldn't send yet. It will try again." };
  }
  if (code === "not_found" || code === "not_allowed" || code === "gone") return { outcome: "lost_access", message: message || "You no longer have access to this visit." };
  if (/already marked|screen is up to date/i.test(message) || code === "conflict") return { outcome: "conflict", message };
  return { outcome: "failed", message: message || "The server didn't accept this change." };
}

/** Next try after `attempts` failed tries: 5s, 15s, 45s … capped at 10 minutes. */
export function backoff(attempts: number): number {
  return Math.min(5_000 * 3 ** Math.max(0, attempts), 10 * 60_000);
}

/** What the visit screen says about one op. */
export function label(op: Pick<Op, "state" | "lastError">): string {
  switch (op.state) {
    case "waiting":
      return "Waiting to send";
    case "sending":
      return "Sending…";
    case "received":
      return "Received";
    case "conflict":
      return op.lastError ?? "Changed on another device";
    case "failed":
      return op.lastError ?? "Not sent";
  }
}

export function summary(ops: readonly Op[]): { waiting: number; attention: number } {
  return {
    waiting: ops.filter((op) => op.state === "waiting" || op.state === "sending").length,
    attention: ops.filter((op) => op.state === "conflict" || op.state === "failed").length,
  };
}
