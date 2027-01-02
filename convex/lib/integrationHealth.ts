/**
 * One vocabulary for where an integration stands (section 19), mapped from each integration's own record rather than
 * a second state system: Settings › Connected apps (convex/integrations.ts) reads each connection as it always has,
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

/**
 * Why a card stands where it does. Given by the code that read the connection, so nothing is worked out from words meant
 * for people. Older callers that give none are read from their words, as before.
 */
export const REASONS = ["not_offered", "provider_unavailable", "not_connected", "reconnect", "permission_removed", "choose_resources", "setup_incomplete", "needs_attention", "connected"] as const;
export type Reason = (typeof REASONS)[number];

/** What a card reports today (convex/integrations.ts). */
export type CardState = { state: "connected" | "in_progress" | "ready" | "not_set_up"; detail: string | null; reason?: Reason };
/** What the connection itself knows about its last reads, where it keeps that. Never a token, an address or a provider's answer. */
export type Signals = {
  /** Consecutive failed reads or syncs, where the integration counts them. */
  failures?: number;
  /** The last read, sync, send or check with the provider that worked. */
  lastSuccessAt?: number | null;
  lastAttemptAt?: number | null;
  /** The last event the provider delivered to Selestial. */
  lastEventAt?: number | null;
  /** The provider only calls in after an address was set up there; until it has, its deliveries are unproven. */
  webhookExpected?: boolean;
  /** A safe sentence about the last failure. */
  lastError?: string | null;
  /** How often it is read without anyone asking. Absent: it works only when used, so a quiet spell isn't a fault. */
  expectedEveryMs?: number;
  /** How long without a successful read counts as late. Three missed reads when only the rhythm is known. */
  lateAfterMs?: number;
  now?: number;
};

/** Proof this old no longer says a connection used only on demand works now. */
export const PROOF_LASTS_MS = 30 * 86_400_000;
const lateAfter = (signals: Signals) => signals.lateAfterMs ?? (signals.expectedEveryMs ? signals.expectedEveryMs * 3 : undefined);

function reasonOf(card: CardState): Reason {
  if (card.reason) return card.reason;
  const detail = (card.detail ?? "").toLowerCase();
  if (card.state === "connected") return "connected";
  if (card.state === "not_set_up") return detail === "unavailable" ? "provider_unavailable" : "not_offered";
  if (card.state === "ready") return "not_connected";
  if (detail.includes("reconnect")) return "reconnect";
  if (detail === "access removed") return "permission_removed";
  if (detail.includes("choose what selestial may use")) return "choose_resources";
  return detail === "needs attention" ? "needs_attention" : "setup_incomplete";
}

const HEALTH_OF: Record<Exclude<Reason, "connected">, IntegrationHealth> = {
  not_offered: "disabled",
  provider_unavailable: "temporarily_unavailable",
  not_connected: "disconnected",
  reconnect: "reconnection_required",
  permission_removed: "permission_required",
  choose_resources: "permission_required",
  setup_incomplete: "connecting",
  needs_attention: "degraded",
};

/**
 * One health state for a card. Pure, for tests. "Healthy" needs a success recent enough to mean something: a connection
 * with no success on record, or only an old one, is "connected" and nothing more.
 */
export function healthOf(card: CardState, signals: Signals = {}): IntegrationHealth {
  const reason = reasonOf(card);
  if (reason !== "connected") return HEALTH_OF[reason];
  const failures = signals.failures ?? 0;
  if (failures >= 3) return "degraded";
  if (failures > 0) return "delayed";
  if (signals.lastSuccessAt == null) return "connected";
  const age = (signals.now ?? Date.now()) - signals.lastSuccessAt;
  const late = lateAfter(signals);
  if (late !== undefined) return age > late ? "delayed" : "healthy";
  return age > PROOF_LASTS_MS ? "connected" : "healthy";
}

/** How much is proven, apart from how it stands: configured, signed in, and really working are three things. */
export const EVIDENCE = ["disabled", "provider_unavailable", "not_connected", "setup_incomplete", "expired", "permission_missing", "degraded", "untested", "stale", "verified"] as const;
export type Evidence = (typeof EVIDENCE)[number];
export type EvidenceReading = {
  evidence: Evidence;
  words: string;
  lastSuccessAt: number | null;
  lastAttemptAt: number | null;
  lastEventAt: number | null;
  failures: number;
  expectedEveryMs: number | null;
  lastError: string | null;
  /** Whether the provider's own deliveries have been seen. Null when it sends none. */
  deliveries: "seen" | "not_seen" | null;
};

const EVIDENCE_OF: Record<Exclude<Reason, "connected">, [Evidence, string]> = {
  not_offered: ["disabled", "Not switched on here yet."],
  provider_unavailable: ["provider_unavailable", "Can't be reached or offered right now."],
  not_connected: ["not_connected", "Not connected."],
  reconnect: ["expired", "Its access ended. Reconnect it."],
  permission_removed: ["permission_missing", "Its access to what it reads was removed."],
  choose_resources: ["permission_missing", "Signed in. Choose what Selestial may use."],
  setup_incomplete: ["setup_incomplete", "Its setup isn't finished."],
  needs_attention: ["degraded", "It isn't working fully."],
};

/** Pure. */
export function evidenceOf(card: CardState, signals: Signals = {}): EvidenceReading {
  const base = {
    lastSuccessAt: signals.lastSuccessAt ?? null,
    lastAttemptAt: signals.lastAttemptAt ?? signals.lastSuccessAt ?? null,
    lastEventAt: signals.lastEventAt ?? null,
    failures: signals.failures ?? 0,
    expectedEveryMs: signals.expectedEveryMs ?? null,
    lastError: signals.lastError?.slice(0, 200) ?? null,
    deliveries: signals.lastEventAt != null ? ("seen" as const) : signals.webhookExpected ? ("not_seen" as const) : null,
  };
  const reason = reasonOf(card);
  if (reason !== "connected") return { ...base, evidence: EVIDENCE_OF[reason][0], words: EVIDENCE_OF[reason][1] };
  if (base.failures > 0) return { ...base, evidence: "degraded", words: base.failures === 1 ? "Its last read failed. It is tried again by itself." : `Its last ${base.failures} reads failed.` };
  if (base.lastSuccessAt === null) return { ...base, evidence: "untested", words: "Connected. Nothing has been read or sent through it yet, so it isn't proven." };
  const age = (signals.now ?? Date.now()) - base.lastSuccessAt;
  const late = lateAfter(signals);
  if (late !== undefined && age > late) return { ...base, evidence: "stale", words: "Its regular read is overdue." };
  if (late === undefined && age > PROOF_LASTS_MS) return { ...base, evidence: "stale", words: "It hasn't been used in over a month, so it isn't proven to work now." };
  return { ...base, evidence: "verified", words: base.deliveries === "not_seen" ? "It worked when last used. The provider hasn't delivered an event to Selestial yet." : "It worked when last used." };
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
