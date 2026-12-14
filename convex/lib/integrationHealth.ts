/**
 * One vocabulary for where an integration stands (section 19), mapped from each integration's own record rather than
 * a second state system: Settings › Integrations (convex/integrations.ts) reads each connection as it always has,
 * and this names its health and says, for the ones that need the Owner, what keeps working and what waits.
 *
 * Nothing here holds or returns a token, key or provider answer: only a state, a few times and counts, and words.
 */
import type { IntegrationId } from "./integrations";

export const INTEGRATION_HEALTH = [
  "connected",
  "connecting",
  "healthy",
  "delayed",
  "degraded",
  "reconnection_required",
  "permission_required",
  "temporarily_unavailable",
  "disabled",
  "disconnected",
] as const;
export type IntegrationHealth = (typeof INTEGRATION_HEALTH)[number];

/** The states that need someone to act, and so carry a notice. */
export const NEEDS_OWNER: readonly IntegrationHealth[] = ["reconnection_required", "permission_required", "degraded"];

/** What a card reports today (convex/integrations.ts). */
export type CardState = { state: "connected" | "in_progress" | "ready" | "not_set_up"; detail: string | null };
/** What the connection itself knows about its last reads, where it keeps that. */
export type Signals = {
  /** Consecutive failed reads or syncs, where the integration counts them. */
  failures?: number;
  /** The last read or sync that worked. */
  lastSuccessAt?: number | null;
  /** How long without a successful read counts as late. */
  lateAfterMs?: number;
  now?: number;
};

/** The words each card uses today, mapped to one health state. Pure, for tests. */
export function healthOf(card: CardState, signals: Signals = {}): IntegrationHealth {
  const detail = (card.detail ?? "").toLowerCase();
  if (card.state === "not_set_up") return detail === "unavailable" ? "temporarily_unavailable" : "disabled";
  if (card.state === "ready") return "disconnected";
  if (card.state === "in_progress") {
    if (detail.includes("reconnect")) return "reconnection_required";
    if (detail === "access removed" || detail.includes("choose what selestial may use")) return "permission_required";
    if (detail === "needs attention") return "degraded";
    return "connecting";
  }
  // Connected: healthy unless its own reads have been failing, or have not worked for longer than expected.
  const failures = signals.failures ?? 0;
  if (failures >= 3) return "degraded";
  if (failures > 0) return "delayed";
  if (signals.lastSuccessAt != null && signals.lateAfterMs && (signals.now ?? Date.now()) - signals.lastSuccessAt > signals.lateAfterMs) return "delayed";
  return "healthy";
}

/** What waits while an integration needs the Owner, and what goes on regardless. Names as the Integrations page shows them. */
export const EFFECTS: Partial<Record<IntegrationId, { name: string; pauses: string; stillWorks: string }>> = {
  gmail: { name: "Gmail", pauses: "Inbox monitoring", stillWorks: "Recruiter can still accept applications through your application link." },
  "google-calendar": { name: "Google Calendar", pauses: "Calendar sync", stillWorks: "Visits are still scheduled in Selestial." },
  "google-drive": { name: "Google Drive", pauses: "Reading and saving Drive files", stillWorks: "What is already in Company Knowledge stays available." },
  "google-sheets": { name: "Google Sheets", pauses: "Importing from Google Sheets", stillWorks: "What you already imported stays." },
  "google-business-profile": { name: "Google Business Profile", pauses: "Review replies and profile updates", stillWorks: "Reviews already in Selestial stay." },
  "google-ads": { name: "Google Ads", pauses: "Ads reporting", stillWorks: "Your ads keep running in Google." },
  "google-local-services-ads": { name: "Google Local Services Ads", pauses: "Local Services reporting", stillWorks: "Your ads keep running in Google." },
  "quickbooks-online": { name: "QuickBooks Online", pauses: "Syncing with QuickBooks", stillWorks: "Invoicing and payments in Selestial carry on." },
  highlevel: { name: "HighLevel", pauses: "Syncing with HighLevel", stillWorks: "Your agents keep working from what is already in Selestial." },
  square: { name: "Square", pauses: "Card payments through Square", stillWorks: "Everything else keeps working." },
  stripe: { name: "Stripe", pauses: "Card payments through Stripe", stillWorks: "Everything else keeps working." },
  quo: { name: "Quo", pauses: "Texting through Quo", stillWorks: "Email and everything else keep working." },
  "texting-number": { name: "your texting number", pauses: "Texting from your number", stillWorks: "Email and everything else keep working." },
};

const VERB: Partial<Record<IntegrationHealth, string>> = {
  reconnection_required: "needs to be reconnected",
  permission_required: "needs permission again",
  degraded: "isn't working fully",
};

/** The notice for a card that needs the Owner, or null. */
export function noticeOf(id: IntegrationId, health: IntegrationHealth): { title: string; body: string; pauses: string } | null {
  if (!NEEDS_OWNER.includes(health)) return null;
  const effect = EFFECTS[id] ?? { name: "This integration", pauses: "What it does", stillWorks: "Other features keep working." };
  const name = effect.name.charAt(0).toUpperCase() + effect.name.slice(1);
  return {
    title: `${name} ${VERB[health]}`,
    body: `${effect.stillWorks} ${effect.pauses} will resume once ${effect.name} is ${health === "degraded" ? "working again" : "connected"}.`,
    pauses: effect.pauses,
  };
}
