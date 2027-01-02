/** What a call through HighLevel came to. On its own, so reading a call pulls in nothing that routes one. */
import type { Doc } from "../../_generated/dataModel";

/** HighLevel's call outcomes (spec: pending, completed, answered, busy, no-answer, failed, canceled, voicemail). */
const MISSED = ["no-answer", "busy", "canceled"];
const ANSWERED = ["completed", "answered"];

/** Whether HighLevel has given the call's outcome; anything else (pending, ringing) is still on its way to one. */
export function callStatusFinal(status: string | undefined): boolean {
  const s = status?.toLowerCase();
  return !!s && (MISSED.includes(s) || ANSWERED.includes(s) || s === "failed" || s === "voicemail");
}

/** What a call through HighLevel was, once HighLevel says. `pending` (or no status yet): not known, nothing done. */
export function callOutcome(row: Pick<Doc<"highlevelMessages">, "channel" | "callStatus" | "callDurationSec">): "voicemail" | "missed" | "answered" | "failed" | "pending" {
  const status = row.callStatus?.toLowerCase();
  if (row.channel === "voicemail" || status === "voicemail") return "voicemail";
  if (status && MISSED.includes(status)) return "missed";
  if (status === "failed") return "failed";
  if ((status && ANSWERED.includes(status)) || (row.callDurationSec ?? 0) > 0) return "answered";
  return "pending";
}
