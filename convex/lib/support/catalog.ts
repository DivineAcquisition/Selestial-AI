/**
 * Admin Support Sessions (docs/operations/03-support-sessions.md): what Selestial staff may do inside a
 * company's workspace, and how long for.
 *
 * Staff capabilities are code, like the agents' permission catalog. A staff member holds their role's base
 * capabilities plus any a staff admin granted them by name. Sensitive capabilities are never part of a
 * role: each is granted to a person, with a reason, and the grant is recorded.
 */
import { literals } from "../statuses";

export const CAPABILITIES = [
  /** Open a company's workspace in View mode: configuration, workflow state, records. Message content stays hidden. */
  "workspace.view",
  /** Correct configuration and drafts, and work tasks, inside a Manage session. */
  "records.edit",
  /** Pause agents, retry eligible failed work, read an inbox or registration again. */
  "agents.recover",
  /** Actions that reach a customer, cleaner or applicant. None is opened to support sessions yet. */
  "communications.send",
  /** Credits, balances, refunds and plans. None is opened to support sessions yet. */
  "billing.adjust",
  /** Deleting or cancelling things that cannot be brought back. None is opened to support sessions yet. */
  "records.destroy",
  /** Emergency suspension: stop every outbound message for a company until it is lifted. */
  "outbound.suspend",
  /**
   * Onboarding evidence and notes: open evidence files on a texting case, record Selestial's internal review
   * of them, write internal staff notes, and track onboarding exceptions. Never an owner attestation.
   */
  "onboarding.evidence",
  /**
   * Help & Support requests (docs/support/00-architecture.md): read and answer companies' requests, write
   * staff-only notes, assign, change status and resolve. Opens no workspace: that is still a support session.
   */
  "support.requests",
  /** Help library guides: edit their words, publish a reviewed version, and confirm a guide is still accurate. */
  "guides.edit",
  /**
   * Growth (docs/growth/00-architecture.md): Selestial's OWN prospects and customers, never a company's records.
   * Read the Growth workspace: contacts, pipeline, conversations, journeys and campaigns. Opens no company workspace.
   */
  "growth.read",
  /** Edit Growth contacts, triage, tasks, notes, stages (never "paid"), scopes and campaigns; import contacts. */
  "growth.edit",
  /** Send Growth SMS and email by hand, take over conversations, and release them. */
  "growth.send",
  /** Publish journeys, switch Growth automation live, and record agreed setup scope. Granted per person. */
  "growth.publish",
  /** Export contacts, merge duplicates and associate a prospect with a Selestial account. Granted per person. */
  "growth.export",
  /** Change the Growth sender identity, approved knowledge and automation limits. Granted per person. */
  "growth.senders",
  /** See Growth revenue, MRR, cash and costs. */
  "growth.finance",
  /** Selestial Partners (convex/partners.ts): see partners, applications, referrals, the ledger and payouts. */
  "growth.partners",
  /** Approve, reject or suspend partners, place holds, and correct a referral's partner. Granted per person. */
  "growth.partnerReview",
  /** Add manual commission adjustments and write-offs. Granted per person. */
  "growth.partnerLedger",
  /** Publish program rules and pause all payouts. Granted per person. */
  "growth.partnerRules",
  /** Prepare and release payout batches. Granted per person. */
  "growth.partnerPayouts",
  /** HQ › Release notes: draft product news, say who each note is for, and stop an edition. */
  "releases.edit",
  /** Approve exact words to be published or emailed, resume, and turn product news on. */
  "releases.approve",
] as const;
export type Capability = (typeof CAPABILITIES)[number];
export const capabilityValidator = literals(CAPABILITIES);

export const CAPABILITY_LABELS: Record<Capability, { label: string; detail: string; sensitive: boolean }> = {
  "workspace.view": { label: "View workspaces", detail: "Open a company's workspace to inspect setup, workflows and records. Message content stays hidden unless revealed with a reason.", sensitive: false },
  "records.edit": { label: "Edit records", detail: "In Manage mode: correct business settings, service drafts and texting details, and work tasks.", sensitive: false },
  "agents.recover": { label: "Recover agent work", detail: "In Manage mode: pause agents, retry failed first work, read an inbox or a registration again.", sensitive: false },
  "communications.send": { label: "Communication actions", detail: "Anything that reaches a customer, cleaner or applicant. Granted per person.", sensitive: true },
  "billing.adjust": { label: "Billing adjustments", detail: "Credits, balances, refunds and plans. Granted per person.", sensitive: true },
  "records.destroy": { label: "Destructive actions", detail: "Deleting or cancelling what cannot be restored. Granted per person.", sensitive: true },
  "outbound.suspend": { label: "Emergency suspension", detail: "Stop every outbound message for a company until it is lifted. Admins have it; granted to others per person.", sensitive: true },
  "support.requests": { label: "Help & Support requests", detail: "Read and answer companies' help requests, write staff-only notes, assign, change status and resolve. Opens no workspace.", sensitive: false },
  "guides.edit": { label: "Edit help guides", detail: "Edit the help library's guides and publish a reviewed version. Owners see only what is published.", sensitive: false },
  "growth.read": { label: "Growth: read", detail: "Open Selestial's own Growth workspace: prospects, pipeline, conversations, journeys and campaigns. Opens no company workspace.", sensitive: false },
  "growth.edit": { label: "Growth: edit", detail: "Create, import and update Selestial's prospects, triage, tasks, scopes and campaigns.", sensitive: false },
  "growth.send": { label: "Growth: send", detail: "Send SMS and email to Selestial's prospects by hand and take over conversations.", sensitive: false },
  "growth.publish": { label: "Growth: publish", detail: "Publish journeys, switch Growth automation live, and record agreed setup scope.", sensitive: true },
  "growth.export": { label: "Growth: export and merge", detail: "Export contacts, merge duplicates and associate a prospect with a Selestial account.", sensitive: true },
  "growth.senders": { label: "Growth: senders and rules", detail: "Change the Growth sender identity, approved knowledge, sending windows, limits and budgets.", sensitive: true },
  "growth.finance": { label: "Growth: revenue", detail: "See Growth revenue, MRR, collected cash and known provider costs.", sensitive: false },
  "growth.partners": { label: "Partners: read", detail: "See Selestial Partners: applications, partners, referrals, commissions and payouts.", sensitive: false },
  "growth.partnerReview": { label: "Partners: review and attribution", detail: "Approve, reject or suspend partners, place payout holds, and correct which partner a referral belongs to.", sensitive: true },
  "growth.partnerLedger": { label: "Partners: adjust commissions", detail: "Add manual commission adjustments and write-offs, each with a reason.", sensitive: true },
  "growth.partnerRules": { label: "Partners: program rules", detail: "Publish program rules after legal review and pause every payout.", sensitive: true },
  "growth.partnerPayouts": { label: "Partners: release payouts", detail: "Prepare and release monthly payout batches that send money.", sensitive: true },
  "releases.edit": { label: "Release notes: draft and stop", detail: "Draft product news about shipped changes, choose who each note is for, and pause or cancel an edition. Sees counts, never recipients.", sensitive: false },
  "releases.approve": { label: "Release notes: approve and send", detail: "Approve exact words for publication or email, resume a paused edition, and turn product news on.", sensitive: true },
  "onboarding.evidence": { label: "Onboarding evidence and notes", detail: "Open texting-setup evidence files, record Selestial's internal review of them, write internal notes and track onboarding exceptions. In a workspace, only inside a support session; changes need Manage.", sensitive: false },
};

/** What each staff role holds without a grant. Reviewers work the request queues and open no workspace. */
export const ROLE_CAPABILITIES: Record<"admin" | "support" | "reviewer" | "growth", readonly Capability[]> = {
  admin: ["workspace.view", "records.edit", "agents.recover", "outbound.suspend", "onboarding.evidence", "support.requests", "guides.edit", "growth.read", "growth.edit", "growth.send", "growth.publish", "growth.export", "growth.senders", "growth.finance", "growth.partners", "releases.edit", "releases.approve"],
  support: ["workspace.view", "records.edit", "agents.recover", "onboarding.evidence", "support.requests", "guides.edit"],
  reviewer: ["onboarding.evidence"],
  /**
   * Growth personnel: work Selestial's own prospects and conversations. No company workspace, no staff
   * administration; publishing, exports, senders and revenue are granted to each person by an admin.
   */
  growth: ["growth.read", "growth.edit", "growth.send"],
};

export function capabilitiesOf(staff: { role: "admin" | "support" | "reviewer" | "growth"; capabilities?: readonly Capability[] }): Set<Capability> {
  return new Set<Capability>([...ROLE_CAPABILITIES[staff.role], ...(staff.capabilities ?? [])]);
}

/** A session lasts an hour, and can be extended by an hour at a time with a fresh verification. */
export const SESSION_MS = 60 * 60 * 1000;
/** Starting a session, switching to Manage and revealing content need a second factor this recent. */
export const RECENT_VERIFICATION_MINUTES = 10;
/** Any staff console read or write needs a second factor confirmed this recently (a working day). */
export const STAFF_VERIFIED_SESSION_MINUTES = 12 * 60;
/** Staff capabilities whose writes need a second factor confirmed in the last RECENT_VERIFICATION_MINUTES. */
export function needsRecentVerification(capability: Capability | undefined, adminOnly: boolean | undefined): boolean {
  return Boolean(adminOnly) || (capability !== undefined && CAPABILITY_LABELS[capability].sensitive);
}
/** An owner's grant of Manage access lasts this long unless they end it sooner. */
export const GRANT_DEFAULT_HOURS = 24;
export const GRANT_MAX_HOURS = 72;

/** The name a company sees for anything done in a support session. Never the owner's or a member's name. */
export const SUPPORT_NAME = "Selestial Support";
/** The support member row's address. It never receives mail: support members are never notice recipients. */
export const SUPPORT_EMAIL = "support-session@selestial.invalid";

/**
 * Customer, cleaner and applicant words that a View session shows only after "Reveal content". Each
 * table lists the fields replaced, and the address fields masked, in query results. Mutations always see
 * the stored values, so nothing redacted is ever written back.
 */
export const REDACTED_FIELDS: Record<string, { hide: readonly string[]; mask?: readonly string[] }> = {
  messages: { hide: ["body", "subject"], mask: ["to"] },
  inboundMessages: { hide: ["body"], mask: ["from"] },
  // The Inbox's own copy of each text received (platform review P4-023: shown in View mode without Reveal).
  smsInbound: { hide: ["body"] },
  // The Inbox's internal notes, the writing help (it quotes the conversation) and the pictures texts carried.
  inboxNotes: { hide: ["body"] },
  inboxAssists: { hide: ["draft", "text"] },
  inboxMedia: { hide: ["storageId", "sourceUrl"] },
  // A client's own texts and emails on a Client Care request (platform review P4-057: shown in View mode without Reveal).
  careMessages: { hide: ["text"] },
  // Business email: what people wrote in, and who the conversation is with.
  emailInbound: { hide: ["text", "replyText", "html", "subject"], mask: ["from"] },
  emailThreads: { hide: ["subject"], mask: ["counterpart"] },
  financeMessages: { hide: ["body", "subject"] },
  cardForms: { hide: ["clientSecret"] },
  protectionLinks: { hide: ["publicId"] },
  salesMessages: { hide: ["body", "subject"] },
  salesActions: { hide: ["body", "subject"] },
  salesFollowUps: { hide: ["preview"] },
  sourceMessages: { hide: ["excerpt", "subject"] },
  replyReadings: { hide: ["excerpt"] },
  retentionEntries: { hide: ["text"] },
  // A drafted message to a customer, kept as an object: its subject and body are hidden, the rest stays.
  retentionActions: { hide: ["message"] },
  chatMessages: { hide: ["text"] },
  // Agents' shared work can carry what a customer reported and a cleaner's name.
  agentConversations: { hide: ["subject", "preview", "outcome"] },
  agentRequests: { hide: ["question", "expected"] },
  agentConversationMessages: { hide: ["text", "recommendation"] },
};
export const HIDDEN_WORDS = "Hidden in support session";
