/**
 * What counts as a security event, and how it is filed (section 31 of the reliability brief;
 * docs/operations/10-security-events.md). Two kinds of source:
 *
 *  - Company events already recorded by `recordEvent` (convex/lib/events.ts). The ones named here are copied into
 *    `securityEvents` as they are written, with ids and a few allowed facts only, so the staff Security view can read
 *    every company's in one place without scanning each company's history.
 *  - Signals no company record holds: a webhook whose signature failed, an API key refused, a sign-in confirmation
 *    refused, a quarantined file, a staff or support-session change, an abuse incident. Written directly by
 *    `noteSecuritySignal` (./record.ts). Noisy ones are counted per hour instead of a row each.
 */
export const SECURITY_CATEGORIES = ["sign_in", "access_refused", "permissions", "staff", "support", "exports", "deletion", "credentials", "files", "suspicious", "money"] as const;
export type SecurityCategory = (typeof SECURITY_CATEGORIES)[number];

export const SECURITY_SEVERITIES = ["info", "notice", "warning"] as const;
export type SecuritySeverity = (typeof SECURITY_SEVERITIES)[number];

export type SecurityKind = { category: SecurityCategory; severity: SecuritySeverity };

export const CATEGORY_LABELS: Record<SecurityCategory, string> = {
  sign_in: "Sign-in",
  access_refused: "Access refused",
  permissions: "Permission changes",
  staff: "Staff administration",
  support: "Support sessions",
  exports: "Data exports",
  deletion: "Deletion requests",
  credentials: "Integration credentials",
  files: "File inspection",
  suspicious: "Suspicious activity",
  money: "Unexpected money changes",
};

const k = (category: SecurityCategory, severity: SecuritySeverity): SecurityKind => ({ category, severity });

/** Company event types (`recordEvent`) that are security events. Anything not listed stays in the company's own history only. */
export const SECURITY_EVENT_TYPES: Readonly<Record<string, SecurityKind>> = {
  // Who can do what in a company.
  "member.invited": k("permissions", "info"),
  "member.joined": k("permissions", "info"),
  "member.role_changed": k("permissions", "notice"),
  "member.areas_changed": k("permissions", "info"),
  "member.removed": k("permissions", "notice"),
  "member.ownership_offered": k("permissions", "warning"),
  "member.ownership_offer_cancelled": k("permissions", "info"),
  "member.ownership_transferred": k("permissions", "warning"),
  "invitation.revoked": k("permissions", "info"),
  "invitation.reissued": k("permissions", "info"),
  "security.two_step_required": k("permissions", "notice"),
  "security.two_step_optional": k("permissions", "warning"),
  "security.sso_started": k("sign_in", "notice"),
  "security.sso_provider_changed": k("sign_in", "warning"),
  "security.sso_on": k("sign_in", "notice"),
  "security.sso_off": k("sign_in", "warning"),
  "security.sso_removed": k("sign_in", "notice"),
  "security.sso_off_asked": k("sign_in", "warning"),
  "security.sso_certificate_ending": k("sign_in", "warning"),
  "permission.changed": k("permissions", "notice"),
  // The Owner's permission for Selestial Support to change records.
  "support.access_granted": k("support", "notice"),
  "support.access_revoked": k("support", "info"),
  // Exports and deletion.
  "export.requested": k("exports", "notice"),
  "export.downloaded": k("exports", "notice"),
  "company.deletion_requested": k("deletion", "warning"),
  "company.deleted": k("deletion", "warning"),
  // Keys, secrets and connections that let something outside Selestial in, or out.
  "api_key.created": k("credentials", "notice"),
  "api_key.rotated": k("credentials", "notice"),
  "api_key.revoked": k("credentials", "info"),
  "integration.authorized": k("credentials", "notice"),
  "integration.updated": k("credentials", "info"),
  "integration.revoked": k("credentials", "info"),
  "webhook_endpoint.created": k("credentials", "notice"),
  "webhook_endpoint.secret_rotated": k("credentials", "notice"),
  "webhook_endpoint.deleted": k("credentials", "info"),
  "connector.connected": k("credentials", "notice"),
  "connector.disconnected": k("credentials", "info"),
  "google.connected": k("credentials", "notice"),
  "google.reconnected": k("credentials", "info"),
  "google.disconnected": k("credentials", "info"),
  // Access a company ended here that Google or Intuit never confirmed ending: it may still be open there.
  "google.revoke_failed": k("credentials", "warning"),
  "mailbox.revoke_failed": k("credentials", "warning"),
  "quickbooks.revoke_failed": k("credentials", "warning"),
  "google.lead_key_rotated": k("credentials", "notice"),
  "mailbox.connected": k("credentials", "notice"),
  "mailbox.disconnected": k("credentials", "info"),
  "quickbooks.disconnected": k("credentials", "info"),
  "quo.key_rotated": k("credentials", "notice"),
  "quo.disconnected": k("credentials", "info"),
  "highlevel.connected": k("credentials", "notice"),
  "stripe.connect_started": k("credentials", "notice"),
  "square.connect_started": k("credentials", "notice"),
  "square.disconnected": k("credentials", "info"),
  // Money that moved without Selestial asking, or against the company.
  "refund.found_in_stripe": k("money", "warning"),
  "refund.found_in_square": k("money", "warning"),
  "payment.disputed": k("money", "warning"),
  "charge.refunded": k("money", "notice"),
  "payment.voided": k("money", "notice"),
  "billing.account_unlocked_provisionally": k("money", "notice"),
  "billing.messaging_support_credit": k("money", "notice"),
  // Patterns worth a look.
  "suppression.lifted": k("suspicious", "notice"),
  "billing.messaging_inbound_spike": k("suspicious", "warning"),
  "quo.event_rejected": k("suspicious", "notice"),
};

/** Signals written directly (./record.ts). */
export const SECURITY_SIGNALS = {
  "sign_in.confirmation_refused": k("sign_in", "warning"),
  "sign_in.account_notice": k("sign_in", "notice"),
  "access.webhook_signature_refused": k("access_refused", "warning"),
  "access.api_key_refused": k("access_refused", "notice"),
  "access.api_scope_refused": k("access_refused", "notice"),
  "staff.added": k("staff", "notice"),
  "staff.removed": k("staff", "notice"),
  "staff.role_changed": k("staff", "notice"),
  "staff.capability_granted": k("staff", "notice"),
  "staff.capability_revoked": k("staff", "info"),
  "staff.alert_phone_changed": k("staff", "info"),
  // A staff recovery action on a company's agent run (convex/agentHealth.ts).
  "staff.agent_run_cancelled": k("staff", "notice"),
  "staff.agent_run_resumed": k("staff", "notice"),
  // Who staff alerts reach and when (convex/alertSettings.ts).
  "staff.alert_settings_changed": k("staff", "notice"),
  "support.session_started": k("support", "notice"),
  "support.session_manage": k("support", "notice"),
  "support.session_extended": k("support", "info"),
  "support.content_revealed": k("support", "warning"),
  "support.session_ended": k("support", "info"),
  "file.infected": k("files", "warning"),
  "file.type_mismatch": k("files", "notice"),
  "incident.verification_abuse": k("suspicious", "warning"),
  "incident.messaging_inbound_spike": k("suspicious", "warning"),
  "incident.billing_dispute": k("money", "warning"),
} as const satisfies Record<string, SecurityKind>;
export type SecuritySignal = keyof typeof SECURITY_SIGNALS;

/** Incident kinds (convex/lib/operations/catalog.ts) that are also security events when they open. */
export const SECURITY_INCIDENT_KINDS: Readonly<Record<string, SecuritySignal>> = {
  verification_abuse: "incident.verification_abuse",
  messaging_inbound_spike: "incident.messaging_inbound_spike",
  billing_dispute: "incident.billing_dispute",
};

/**
 * Event facts that may be copied, all short ids, kinds or names of settings. Never a reason someone typed, a
 * message, an address or a secret: anything else in an event's data stays in the company's own history.
 */
export const COPIED_FACTS = ["role", "areas", "mode", "scopes", "host", "hours", "system", "kind", "partner", "events", "paused", "feature"] as const;

/** How long a security event is kept: thirteen months, so a year-on-year look back still works. */
export const SECURITY_RETENTION_DAYS = 395;

export function securityKindOfEvent(type: string): SecurityKind | null {
  return SECURITY_EVENT_TYPES[type] ?? null;
}
