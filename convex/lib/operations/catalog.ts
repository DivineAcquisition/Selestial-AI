/**
 * The words of Selestial's operational monitoring (docs/operations/02-incidents.md): which problems are
 * tracked, where each appears in the staff Operations workspace, how serious it is, and who acts next.
 *
 * An incident is a problem someone has to track, not every error: one row per condition, found again
 * and again by the same key, and closed only once its condition is checked and gone.
 */
import { literals } from "../statuses";

/** The staff Operations views an incident belongs to. */
export const AREAS = ["agents", "communications", "connections", "billing", "platform"] as const;
export type Area = (typeof AREAS)[number];
export const areaValidator = literals(AREAS);

export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];
export const severityValidator = literals(SEVERITIES);
export const severityRank = (severity: Severity) => SEVERITIES.indexOf(severity);

/**
 * investigating: found, not yet understood. recovering: an automatic recovery is running for it.
 * waiting_owner / waiting_provider: the next move is the company's or the provider's. needs_staff: a
 * Selestial person must act. resolved: the condition was checked and is gone.
 */
export const STATES = ["investigating", "recovering", "waiting_owner", "waiting_provider", "needs_staff", "resolved"] as const;
export type State = (typeof STATES)[number];
export const stateValidator = literals(STATES);
export type OpenState = Exclude<State, "resolved">;

/** Who has the next move, as the overview shows it. */
export function nextActor(state: State): "Selestial (automatic)" | "Owner" | "Provider" | "Selestial staff" | "Nobody" {
  if (state === "recovering" || state === "investigating") return "Selestial (automatic)";
  if (state === "waiting_owner") return "Owner";
  if (state === "waiting_provider") return "Provider";
  if (state === "needs_staff") return "Selestial staff";
  return "Nobody";
}

/** Every check that looks for incidents. Each has its own schedule; see convex/lib/operations/detectors.ts. */
export const CHECKS = [
  "agent_work",
  "chat_runs",
  "uncertain_messages",
  "owner_notices",
  "stuck_sends",
  "inbound_processing",
  "mailboxes",
  "google",
  "connectors",
  "quickbooks",
  "company_accounts",
  "texting",
  "ai_billing",
  "messaging_billing",
  "messaging_attention",
  "contractor_pay",
  "company_deletion",
  "knowledge_erasure",
  "provider_health",
  "platform_sms",
  "client_failures",
  "setup_health",
  "plan_payments",
  "file_checks",
  "scheduled_functions",
  "usage_cost",
  "ai_ceiling",
  "form_verification",
  "website",
] as const;
export type Check = (typeof CHECKS)[number];
export const checkValidator = literals(CHECKS);

/** What an incident is about. Several kinds can come from one check. */
export const KINDS = [
  // Agent work
  "agent_task_lease_expired",
  "agent_task_failed",
  "chat_run_not_closed",
  // Communications
  "message_unconfirmed",
  "owner_notice_failing",
  "send_recovery_stopped",
  "message_stuck_queued",
  "inbound_processing_failed",
  "texting_needs_owner",
  "texting_interrupted",
  "texting_failed",
  "texting_stalled",
  "texting_number_not_connected",
  // Connections
  "mailbox_reconnect",
  "mailbox_read_failing",
  "google_reconnect",
  "google_job_failed",
  "google_job_uncertain",
  "connector_reconnect",
  "quickbooks_reconnect",
  // The company's own account that agents text through, or customers pay through, stopped accepting Selestial (HighLevel, Quo, Square).
  "company_account_stopped",
  // Billing
  "ai_settlement_unverified",
  "ai_settlement_overdue",
  "ai_work_unbilled",
  "agent_run_unmetered",
  "plan_invoice_unmatched",
  "messaging_settlement_unverified",
  "messaging_settlement_overdue",
  "messaging_overdraft_floor",
  "contractor_pay_owed",
  "contractor_pay_return_failed",
  "contractor_pay_stuck",
  "contractor_pay_payouts_automatic",
  "messaging_inbound_spike",
  "messaging_unmetered",
  "early_offer_switch",
  "billing_dispute",
  // A company's AI cost this month near or past its margin budget (lib/economics/governor.ts). Staff only.
  "usage_cost_high",
  "ai_ceiling_alert",
  // Paying Selestial's own invoices from the billing workspace (convex/billingWorkspace.ts).
  "plan_payment_unconfirmed",
  // A credit pack or messaging funds whose paid invoice could belong to an identical purchase (convex/billing.ts closePaidIntents).
  "purchase_reconcile_ambiguous",
  "purchase_not_applied",
  "plan_payment_processing_long",
  // Company deletion (convex/companyDeletion.ts)
  "company_deletion_due",
  "company_deletion_failed",
  // Erasing a person from Company Knowledge (convex/knowledgeErasure.ts).
  "knowledge_erasure_stalled",
  // Selestial's own provider accounts (convex/providerHealth.ts).
  "telnyx_key_refused",
  "telnyx_unreachable",
  "telnyx_balance_low",
  // Selestial's account with an AI provider is out of credit or over a limit (lib/ai/account.ts).
  "ai_account_exhausted",
  // A Selestial-wide sending provider paused by its circuit breaker (lib/providerBreaker.ts).
  "provider_paused",
  // A daily sandbox check that failed (convex/testingCenter.ts). Never on production, where none run.
  "sandbox_check_failed",
  // Selestial's own texts (convex/platformSms.ts).
  "verification_abuse",
  "platform_sms_failing",
  // Selestial's own screens: the same failure for several people (convex/clientFailures.ts).
  "client_failure_repeated",
  // One person stopped by a failure where that is enough (lib/failures.ts BLOCKING_AREAS).
  "client_failure_blocking",
  // A company's setup and first work (convex/setup.ts, convex/configure.ts), read from the records themselves.
  "agent_task_not_started",
  "setup_build_failed",
  "setup_access_missing",
  "setup_no_result",
  "setup_draft_failed",
  "published_form_broken",
  // Uploads held because their check didn't finish (convex/fileChecks.ts).
  "file_check_held",
  "file_check_stuck",
  // Background work (scheduled Convex functions) failing again and again (section 32).
  "scheduled_function_failing",
  // Turnstile on Selestial's public forms, set up wrongly (convex/formVerification.ts).
  "form_verification_misconfigured",
  // Selestial's own website, as this backend sees it (convex/siteWatch.ts).
  "website_down",
  // Grouped: one provider failing for several companies at once.
  "provider_outage",
] as const;
export type Kind = (typeof KINDS)[number];
export const kindValidator = literals(KINDS);

/** How the overview names each kind, for staff. */
export const KIND_LABELS: Record<Kind, string> = {
  agent_task_lease_expired: "Agent step stopped reporting",
  agent_task_failed: "Agent work failed after retries",
  chat_run_not_closed: "Chat response never closed",
  message_unconfirmed: "Delivery not confirmed",
  owner_notice_failing: "Owner notifications failing",
  send_recovery_stopped: "Stuck-send recovery stopped",
  message_stuck_queued: "Messages queued and never sent",
  inbound_processing_failed: "Provider callbacks failing",
  texting_needs_owner: "Texting registration needs the owner",
  texting_interrupted: "Texting interrupted by carriers",
  texting_failed: "Texting setup failed",
  texting_stalled: "Texting setup not progressing",
  texting_number_not_connected: "Approved campaign, number not connected",
  mailbox_reconnect: "Inbox needs reconnecting",
  mailbox_read_failing: "Inbox reads failing",
  google_reconnect: "Google needs reconnecting",
  google_job_failed: "Google work failed",
  google_job_uncertain: "Google write outcome unknown",
  connector_reconnect: "Connected system needs reconnecting",
  quickbooks_reconnect: "QuickBooks needs reconnecting",
  website_down: "Selestial's website isn't answering",
  company_account_stopped: "Company's own texting or payment account stopped",
  ai_settlement_unverified: "AI credit charge unsettled",
  ai_settlement_overdue: "AI credit settlement overdue",
  ai_work_unbilled: "Finished AI work not charged",
  agent_run_unmetered: "Agent work ran without a charge in production",
  plan_invoice_unmatched: "Failed plan payment matched to no company",
  messaging_settlement_unverified: "Messaging charge unsettled",
  messaging_settlement_overdue: "Messaging settlement overdue",
  messaging_overdraft_floor: "Messaging balance at overdraft floor",
  contractor_pay_owed: "A bank took back contractor pay",
  contractor_pay_return_failed: "A company's money wasn't returned",
  contractor_pay_stuck: "A contractor pay run isn't moving",
  contractor_pay_payouts_automatic: "Contractors' money could leave Stripe by itself",
  messaging_inbound_spike: "Unusual burst of incoming texts",
  messaging_unmetered: "Messages are not being charged",
  company_deletion_due: "Company deletion due soon",
  company_deletion_failed: "Company deletion run failed",
  knowledge_erasure_stalled: "Erasure from Company Knowledge keeps failing",
  early_offer_switch: "Early-user price not moved to $299",
  billing_dispute: "Payment to Selestial disputed",
  usage_cost_high: "Company's AI cost near or past its budget",
  ai_ceiling_alert: "The monthly AI limit needs someone to look",
  telnyx_key_refused: "Telnyx refuses Selestial's API key",
  telnyx_unreachable: "Telnyx not answering",
  provider_paused: "Sends paused: provider not answering",
  sandbox_check_failed: "Sandbox check failed",
  telnyx_balance_low: "Telnyx account balance low",
  ai_account_exhausted: "AI provider account out of credit or over a limit",
  verification_abuse: "Unusual sign-in code traffic",
  platform_sms_failing: "Selestial's own texts failing",
  client_failure_repeated: "Same app failure for several people",
  client_failure_blocking: "Someone was stopped by an app failure",
  agent_task_not_started: "First work queued and never started",
  setup_build_failed: "Workspace not prepared after the plan started",
  setup_access_missing: "Plan confirmed, access not given",
  setup_no_result: "Setup finished with nothing to open",
  setup_draft_failed: "A setup draft couldn't be prepared",
  published_form_broken: "Published booking page doesn't open",
  plan_payment_unconfirmed: "Plan payment outcome unknown",
  purchase_reconcile_ambiguous: "Purchase can't be matched to one payment",
  purchase_not_applied: "Payment made, plan or credits not applied",
  plan_payment_processing_long: "Plan bank payment still processing",
  file_check_held: "Upload held: its check didn't finish",
  file_check_stuck: "Upload check never ran",
  scheduled_function_failing: "Background task failing repeatedly",
  form_verification_misconfigured: "Public form check set up wrongly",
  provider_outage: "Provider failing for several companies",
};

/**
 * Kinds whose source record ends in a final state (a failed Google job stays failed). The condition can
 * never "go away" by itself, so a staff member may close one with a written reason once it is handled.
 * Every other kind closes only when its check finds the condition gone. A company's AI cost stays high until the
 * month ends, so staff may close that one too once they have reviewed the account; it opens again if the cost
 * crosses a higher threshold.
 */
export const CLOSE_BY_HAND: ReadonlySet<Kind> = new Set<Kind>(["agent_task_failed", "google_job_failed", "texting_failed", "usage_cost_high"]);

/** A resolved incident whose condition returns within this time is reopened, not opened again. */
export const REOPEN_WITHIN_MS = 24 * 60 * 60 * 1000;
/** At most this many related records are kept on one incident; the count of occurrences keeps going. */
export const MAX_RELATED = 25;
/** A provider failing in at least this many companies inside the window is one shared incident. */
export const OUTAGE_COMPANIES = 3;
export const OUTAGE_WINDOW_MS = 30 * 60 * 1000;
/** ...and began within this time, so problems that have stood for days are not mistaken for an outage. */
export const OUTAGE_STARTED_WITHIN_MS = 2 * 60 * 60 * 1000;
