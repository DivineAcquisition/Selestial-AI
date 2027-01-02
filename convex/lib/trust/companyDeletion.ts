/**
 * Deleting a whole company (docs/operations/07-account-closure.md): what happens to every company table,
 * and why. This is the single source of truth: the staff run (convex/companyDeletion.ts) applies it, the
 * staff console and the Owner's screen show it, and convex/companyDeletion.test.ts fails when a table
 * with a `companyId` is added to the schema without a decision here.
 *
 * Three treatments:
 *  - delete:    the rows go, with any files they hold in storage.
 *  - retain:    the rows stay because the law, the phone carriers or a payment processor need them to be
 *               producible (invoices, payments, refunds, payouts, consent and opt-out records, Selestial's
 *               own billing ledger, the record of this request). Personal content inside them is stripped
 *               where the record still makes sense without it; addresses that prove an opt-out are kept
 *               as a one-way hash.
 *  - anonymize: the row stays so retained financial rows still point at something whole (a visit, a
 *               customer, a cleaner), but names, contact details, addresses and free text are replaced with
 *               a fixed placeholder.
 *
 * Conservative by design: where it is unclear whether a record is legally required, it is retained with
 * its personal fields stripped and marked `counsel: true`, so the docs list it for counsel to decide.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { sha256Bytes } from "../agreements/hash";

export type Treatment = "delete" | "retain" | "anonymize";

/** What personal text is replaced with. One fixed value, so nothing about the person survives in it. */
export const PLACEHOLDER = "[deleted]";
/** The company row's name once deletion has finished. The row stays so retained records point at something. */
export const DELETED_COMPANY = "Deleted company";

type Row = Record<string, unknown>;

export type TablePlan = {
  table: string;
  treatment: Treatment;
  /** Why, in words staff and counsel can read. */
  reason: string;
  /** Fields replaced with the placeholder (dotted paths reach inside an object). Optional fields are removed. */
  personal?: readonly string[];
  /** Fields replaced with a one-way hash (sha256 of the trimmed, lower-cased value). */
  hashed?: readonly string[];
  /** For a retained table: rows this refuses are deleted instead (for example events that prove nothing). */
  keepRow?: (row: Row) => boolean;
  /** More changes worked out from other records, before those records are deleted. */
  derive?: (ctx: MutationCtx, row: Row) => Promise<Row>;
  /** Retained under a conservative reading; listed for counsel. */
  counsel?: boolean;
  /**
   * A retained table with nothing to strip that has no index starting with companyId: it is left alone and
   * not counted, because counting would read every company's rows.
   */
  uncounted?: boolean;
  /**
   * Tables with no companyId that hang off this one's rows, found through an index on their reference to the
   * row (for example a connection's sealed secrets, keyed by connectionId). Deleted with each row, so a sealed
   * credential never outlives the company whose connection it opened.
   */
  children?: readonly { table: string; index: string; field: string }[];
};

const del = (table: string, reason: string, extra: Partial<TablePlan> = {}): TablePlan => ({ table, treatment: "delete", reason, ...extra });
const keep = (table: string, reason: string, extra: Partial<TablePlan> = {}): TablePlan => ({ table, treatment: "retain", reason, ...extra });
const anon = (table: string, reason: string, personal: readonly string[], extra: Partial<TablePlan> = {}): TablePlan => ({ table, treatment: "anonymize", reason, personal, ...extra });

/** The hash kept in place of an address: proves a given phone or email asked to stop, without holding it. */
export function addressHash(value: string): string {
  return `sha256:${sha256Bytes(new TextEncoder().encode(value.trim().toLowerCase()))}`;
}

/** A consent record's recipient, looked up while the person's record still exists, kept only as hashes. */
async function recipientHashes(ctx: MutationCtx, row: Row): Promise<Row> {
  const recipient = row.recipient as { kind?: string; id?: string } | undefined;
  const hashes: string[] = [];
  if (recipient?.id && (recipient.kind === "customer" || recipient.kind === "cleaner" || recipient.kind === "applicant")) {
    const table = recipient.kind === "customer" ? "customers" : recipient.kind === "cleaner" ? "cleaners" : "applicants";
    const id = ctx.db.normalizeId(table, recipient.id);
    const person = id ? ((await ctx.db.get(id)) as { phone?: string; email?: string } | null) : null;
    if (person?.phone && person.phone !== PLACEHOLDER) hashes.push(`phone ${addressHash(person.phone)}`);
    if (person?.email && person.email !== PLACEHOLDER) hashes.push(`email ${addressHash(person.email)}`);
  }
  return { evidence: hashes.length ? `Recipient at company deletion: ${hashes.join("; ")}. Earlier evidence text removed.` : "Earlier evidence text removed at company deletion." };
}

/** Event types that prove consent, an opt-out, a message sent, money moving or what happened to the account. */
const KEPT_EVENT_PREFIXES = ["consent", "compliance", "suppression", "permission", "message", "texting", "invoice", "payment", "payment_intent", "refund", "tip", "team_payment", "earning", "collection", "stripe", "billing", "company", "export", "customer.erased", "cleaner.erased"];
const CODE = /^[A-Za-z0-9_.:+-]{1,64}$/;

/** Event data keeps numbers, true/false and short codes and ids; any other text is replaced. */
function eventData(_ctx: MutationCtx, row: Row): Promise<Row> {
  const data = (row.data ?? undefined) as Record<string, unknown> | undefined;
  if (!data) return Promise.resolve({});
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) out[key] = typeof value === "string" && !CODE.test(value) ? PLACEHOLDER : value;
  return Promise.resolve({ data: out });
}

/**
 * Every company table, in the order the run visits them. Consent records come first, because their
 * hashes are worked out from customer, cleaner and applicant records that are deleted or anonymized later.
 */
export const DELETION_PLAN: readonly TablePlan[] = [
  // ── Consent, opt-outs and texting registration: kept (carriers and the TCPA) ───────────────────
  keep("contactPermissions", "Proof of what each person agreed to and when they said stop. Carriers and US texting law expect consent records to be producible. Kept with the recipient as a hash.", { personal: ["evidence"], derive: recipientHashes }),
  keep("permissionHistory", "Every change to a person's consent, for the same reason. Kept with the recipient as a hash.", { personal: ["evidence"], derive: recipientHashes }),
  keep("suppressions", "Opt-outs and bounces: so a person who said stop is never contacted again. The address is kept only as a hash.", { hashed: ["address"], personal: ["sourceMessage", "note", "liftNote"] }),
  keep("consentDisclosures", "The exact consent wording recipients were shown. Needed to prove what they agreed to. Holds no personal data."),
  keep("sendIntents", "The consent check made before each send: which permission applied. The address is kept only as a hash.", { hashed: ["address"] }),
  keep("messages", "That a message was sent, on which channel, when, and under what permission: carriers expect sending records. The words, subject and links are removed; the address is kept only as a hash.", {
    hashed: ["to"],
    personal: ["subject", "replyTo", "body", "linkPath", "problem", "recipients", "notice", "salesLinks", "refusal"],
  }),
  keep("textingRequests", "The carrier registration (brand, campaign, number, release dates) Selestial filed for the company. Carriers can ask about it after the number is released.", {
    personal: ["taxIdSealed", "otp", "leaseToken", "leaseUntil", "note", "diagnostics", "problem"],
    counsel: true,
  }),
  keep("textingSubmissions", "What was filed with the carriers, with the owner's authorization. Evidence for the registration.", { counsel: true }),
  keep("textingPages", "The published opt-in, privacy and terms pages the carriers reviewed: evidence of how consent was collected.", { counsel: true }),
  keep("textingEvidence", "Evidence of the opt-in flow given to the carriers (screenshots and links), with its files.", { counsel: true }),
  keep("textingExceptions", "Holds the owner's recorded authorization to release or move the texting number.", { personal: ["internalWords"], counsel: true }),
  del("textingSetups", "The owner's working answers for texting setup, including the sealed tax id. What was filed is kept in textingSubmissions."),
  del("textingNotes", "Selestial's working notes on the texting setup; the outcome is in the registration."),
  del("textingRecommendations", "Suggestions made while setting texting up; not a record of anything filed."),
  del("numberSearches", "Lists of numbers that were for sale at one moment."),
  del("complianceProfiles", "The company's messaging settings. What was filed with carriers is kept in textingSubmissions."),
  keep("agreementAcceptances", "The company's acceptance of Selestial's Terms: the contract the service ran under."),

  // ── Customer money: kept (tax, accounting, card-network disputes) ──────────────────────────────
  keep("invoices", "Invoices: amounts, tax, dates and numbers are accounting and tax records. Line descriptions, the memo and the link part are removed.", { personal: ["lines", "memo", "publicId"] }),
  keep("payments", "Payments: amounts, dates and Stripe ids. Disputes and chargebacks can arrive for months, and they are accounting records. The browser secret and notes are removed.", { personal: ["stripe.clientSecret", "manual", "problem"] }),
  keep("refunds", "Refunds: amounts, dates and Stripe ids, for accounting and disputes. The written reason is removed.", { personal: ["reason", "problem"] }),
  keep("invoiceCredits", "Credits against invoices: part of the invoice's accounting record. The reason is removed.", { personal: ["reason"] }),
  keep("tips", "Tips: amounts paid through the company's invoices and passed to cleaners. The note is removed.", { personal: ["note"] }),
  keep("earnings", "What each cleaner earned per visit: payroll and contractor-payment (1099) records. Free-text facts are removed.", { personal: ["facts", "voidReason"], counsel: true }),
  keep("teamPayments", "Payouts to cleaners: amounts, dates and references. The note is removed.", { personal: ["note"] }),
  keep("payReleaseBatches", "Pay runs the Owner approved: who was paid what, for which days, and when. Part of the payout record. The cancel reason is removed.", { personal: ["canceled"] }),
  keep("payAutopayAuthorizations", "What the Owner authorized autopay to send: to whom, up to how much, and in which words. Part of the payout record."),
  keep("payAutopayRuns", "What happened on each autopay payday. Part of the payout record."),
  del("payAutopays", "Whether autopay was on and its next payday. It ends with the company."),
  del("achLanes", "Which bank transfer step was running. Working state only."),
  del("achBalances", "The last cleared balance Stripe reported for the company's own account."),
  del("connectBanks", "The company bank contractor pay was charged to: Stripe's references, its name and last four digits. What was charged is kept with each run."),
  del("companyStripes", "The company's own Stripe account contractors were paid from: which account it is, and its sealed key. What was paid is kept with each run."),
  del("connectPayees", "Each contractor's own Stripe payout account reference and their bank's last four digits. What was paid is kept in teamPayments."),
  del("achEnrollments", "Whether Stripe could pay each cleaner by bank transfer, and their bank's last four digits. What was paid is kept in teamPayments."),
  del("payHolds", "Pauses on paying a cleaner, with their reasons. What was paid is kept in teamPayments."),
  del("payReleaseSettings", "When the Owner wanted a reminder to review team pay."),
  del("payReleaseReminders", "Reminders to review team pay. They never paid anything."),
  del("payProviderEvents", "Receipts of payout provider notifications, kept to apply each once. The outcome is on teamPayments."),
  del("testPayouts", "The test payout provider's records. Test mode only; no real money moved."),
  del("testPayoutScenarios", "How the test payout provider should answer, for development. Test mode only."),
  keep("squareConnections", "The company's Square merchant and location ids: Square's questions about past payments and refunds reference them. The sealed tokens are removed.", { personal: ["sealedAccessToken", "sealedRefreshToken", "problem", "locationProblem"] }),
  keep("stripeAccounts", "The company's Stripe Connect account id: disputes and Stripe's questions about past payments reference it. The onboarding link is removed.", { personal: ["onboarding", "problem"] }),
  keep("presenterRuns", "Which presenter demo run the company was, kept so the demo can tell a retired run from a missing one. Holds no customer data."),
  del("presenterScenarios", "Where a presenter demo's scenarios stood. Demo data only (convex/lib/presenter)."),
  del("presenterOutbox", "The presenter demo's simulated messages. Nothing in it was ever sent (convex/lib/presenter)."),
  del("financeMessages", "Drafts of invoice and reminder messages; what was sent is in messages."),
  del("financeSettings", "The company's invoice settings."),
  del("statementLinks", "Links to cleaners' earnings statements."),
  del("expenses", "The company's own expense bookkeeping, held for the company; it had an export."),
  del("fileChecks", "Intake records of uploaded files (type, size, hash, check result). The files are deleted with the records that keep them."),
  del("drafts", "Unsaved form edits kept for 14 days so they survive a failed save; nothing in them was ever saved."),
  del("expenseReceipts", "Receipt files for the company's expenses."),
  del("expenseRules", "Rules for filing the company's expenses."),
  del("expenseImports", "Imported bank lines for the company's expenses."),
  del("payArrangements", "Pay rates agreed with cleaners; the rate applied to each visit is kept with its earning."),

  // ── Selestial's own billing ledger: kept ─────────────────────────────────────────────────────────
  keep("billingAccounts", "Selestial's billing record for the company: the plan, Autumn customer id and balances. Selestial's own accounting."),
  keep("billingDisputes", "Chargebacks on payments to Selestial: Selestial's own accounting, answered in Stripe."),
  keep("billingDunning", "Unpaid Selestial invoices and what happened to each: Selestial's own accounting."),
  keep("billingAllowances", "How much of the free initial Recruiter setup the company used: Selestial's own billing record, and what keeps the allowance to once per company. No personal data."),
  keep("billingIntents", "Purchases the company started with Selestial. The short-lived payment address is removed.", { personal: ["url", "problem"] }),
  del("billingCardSetups", "Times the Owner changed the card on file in Selestial's page. The card itself is kept by Stripe, never by Selestial; these are not needed once the company is gone."),
  del("billingProfiles", "A copy of the company's billing details and saved payment methods read from Stripe. Stripe keeps the record; the copy isn't needed once the company is gone."),
  del("billingInvoices", "A copy of the company's Selestial invoices read from Stripe for the invoice center. Stripe keeps the invoices themselves, which are Selestial's accounting record."),
  del("billingRequests", "Billing changes the Owner asked for in Selestial (default card, billing details, invoice payments). Their outcome is in the events and in Stripe."),
  del("billingCardChecks", "The $1.00 holds that checked the trial's card, each released at once. Stripe keeps its own record; these are not needed once the company is gone."),
  keep("recruiterIntros", "The booked-demo introductory Recruiter month: when it was reserved, paid and ended. Selestial's own billing record, and what keeps it to once per company. No personal data.", { personal: ["switchProblem", "releaseReason"] }),
  keep("recruiterFreePlaces", "The company's Recruiter Free place: when it was held, claimed or given back. Selestial's own billing record, and what keeps the offer to 15 companies. No personal data."),
  del("demoBookings", "The company's own Selestial demo bookings (who booked, when, and what they wanted to cover). Selestial's sales record of a person, not needed once the company is gone."),
  keep("retentionOffers", "Retention discounts the company accepted on its Selestial plan, and the invoices they applied to: Selestial's own billing record, and what keeps an offer to once in 12 months.", { personal: ["problem"] }),
  del("cancelFlows", "The Owner's answers when considering cancelling (reasons and notes). Feedback for Selestial, not needed once the company is gone."),
  keep("billingWebhooks", "Autumn and Stripe deliveries to Selestial about the company's plan: Selestial's own accounting.", { uncounted: true }),
  keep("aiExecutions", "Each piece of AI work and its credit charge: Selestial's billing ledger.", { personal: ["message", "settleProblem"] }),
  del("impactWork", "The Impact report's count of the AI team's work, made from records listed here; the billing ledger keeps what was charged."),
  del("impactDaily", "Per-day totals of the Impact report."),
  del("impactCoverage", "How far the Impact report had read the company's records."),
  del("growthEvents", "Selestial's own lifecycle milestones for the company as a Selestial customer (activated, first useful result): growth analytics about Selestial's customer, rebuilt from the records they point to."),
  keep("growthMrrChanges", "Selestial's subscription revenue ledger (plan, cents and the kind of change): accounting, like revenueEvents. No personal data."),
  del("economicsMonthly", "Selestial's monthly economics rollup for the company, rebuilt from the billing ledger, which is kept."),
  del("costGovernorMonths", "Selestial's internal running total of its own AI provider cost for the company, rebuilt from aiUsage."),
  keep("aiBudgetPeriods", "Selestial's own total of what AI providers charged for the company's work each month, and the monthly limit it is held to. Kept to check the providers' invoices. Amounts only.", { uncounted: true }),
  keep("aiSpendAttempts", "Each request Selestial sent to an AI provider for the company: which model, how much, and when. Never what was asked or answered. Kept to check the providers' invoices.", { uncounted: true }),
  keep("aiBudgetDenials", "AI requests that weren't sent because they didn't fit the monthly limit: which agent, model and amount. Cleared by age.", { uncounted: true }),
  keep("aiBudgetIncidents", "Selestial's own notices to its staff about the monthly AI limit. Amounts only.", { uncounted: true }),
  del("costGovernorEvents", "Selestial's internal cost governor thresholds and deferrals for the company: margin control, no personal data."),
  del("impactAssumptions", "The Owner's minutes and hourly rates for the Impact report's estimates."),
  keep("messagingTopUps", "Messaging balance purchases and refunds: Selestial's billing ledger.", { personal: ["invoiceUrl", "problem"] }),
  keep("messagingCharges", "What each message cost and how it was settled: Selestial's billing ledger.", { personal: ["reason", "settleProblem"] }),
  keep("messagingAttention", "Selestial staff's review of the company's messaging balance.", { personal: ["detail", "note"] }),
  keep("aiUsage", "AI usage counted against the plan, kept for billing reconciliation with the AI providers.", { personal: ["raw"] }),
  del("foundingClaims", "Business answers from a Founding Access claim (booking tool, team size, first priority), used to start setup. Billing keeps its own record of the founding price in earlyOffers."),
  del("companyIntakes", "What the Owner said about the business before their sales call (main constraint, team size, current tools) and their corrections, to order setup. Business context only."),
  del("acquisitionJourneys", "Where the company came from (campaign parameters), the advertising choice that came with it, Meta's browser cookies and the browser's user agent. Only used for Selestial's own advertising measurement."),
  keep("partnerReferrals", "Which Selestial Partner referred the company, and when: what the partner's commissions were paid against. The masked business label partners saw is cleared.", { personal: ["label"] }),
  keep("partnerCommissions", "Commissions Selestial paid a partner on the company's plan payments: Selestial's accounting. Amounts and invoice ids only, no personal data."),
  keep("revenueEvents", "Selestial's own record of each plan payment, renewal, top-up, refund and cancellation, by kind and amount: accounting. No personal data, and the campaign labels kept with a first payment name a campaign, never a person."),
  keep("metaEvents", "Which conversion events Selestial sent to Meta, when, and Meta's answer. Holds no email, browser data or personal text: what was sent is rebuilt from acquisitionJourneys at the moment of sending."),
  del("ghlTrackingJobs", "Selestial's own outbox copying this company's signup, trial, payment or cancellation into GoHighLevel. Holds the Owner's email, name and campaign visit; not needed once the company is gone."),
  keep("teamSetups", "Whether Selestial set up the company's team for the holiday offer, and when. Selestial's own record of a promise made with a purchase. The staff note is removed.", { personal: ["note"] }),
  keep("foundingPartnerGrants", "A Founding Partner grant: the complimentary Operate Selestial gave this company, and when it started and ended. Selestial's own billing record, and what stops the same grant being given twice. The invited person's name and address, the copies and the history words are removed.", { personal: ["email", "contactName", "cc", "replyTo", "senderName", "userId", "log", "delivery.cc", "delivery.problem", "endProblem", "revokeReason"] }),
  keep("earlyOffers", "The early-user plan price: when it was reserved, claimed and ended. Selestial's own billing record, and what stops a returning company getting the introductory price again. No personal data.", { personal: ["switchProblem"] }),
  // Subscriptions beyond Autumn (convex/lib/subscriptions/schema.ts).
  keep("planLimitExemptions", "Whether the company was exempt from the team limits, since when and why. Selestial's own billing record of a commercial commitment. No personal data."),
  keep("enterpriseContracts", "The Enterprise contract terms Selestial offered and the company accepted: price, credits, limits, dates and each step. Selestial's own record of a commercial agreement. Staff's free-text note is removed.", { personal: ["note", "problem"] }),
  del("planHolds", "Which cleaners and office users the Owner set inactive to fit the plan. About people and records that are deleted with the company."),
  del("limitSelections", "Who the Owner chose to keep active before a plan change. About people and records that are deleted with the company."),
  del("waitlistEntries", "A request to hear about Expand or Enterprise, linked to the company. The Growth prospect it was filed under keeps Selestial's own acquisition record under its own rules."),
  keep("chatUsage", "Monthly AI chat usage counted against the plan. Numbers only."),
  keep("mediaAllowances", "Monthly image and video usage counted against the plan. Numbers only."),

  // ── Selestial's records about the request, the account and access to it: kept ─────────────────
  keep("trustRequests", "Privacy requests, including this one: kept three years after closing, then deleted (convex/retention.ts)."),
  keep("deletionRecords", "Proof of each earlier erasure: kept three years, then deleted (convex/retention.ts)."),
  keep("companyDeletions", "Proof of this deletion: what was deleted, anonymized and kept."),
  keep("incidents", "Selestial's operational records about the service. Diagnostics text is removed.", { personal: ["diagnostics"] }),
  keep("lockdownCompanies", "Selestial's record of a restore that paused the company.", { uncounted: true }),
  keep("supportSessions", "When Selestial staff were in the company's workspace and why: Selestial's access audit.", { personal: ["changes"], counsel: true }),
  keep("supportGrants", "The owner's grants of support access: Selestial's access audit."),
  keep("supportEvents", "What staff did in the workspace: Selestial's access audit. Summaries are removed; ids and times stay.", { personal: ["summary"], counsel: true }),
  keep("securityEvents", "Selestial's security monitoring: sign-in refusals, permission changes, refused keys and webhooks. The details and the sign-in account are removed; types and times stay until the 395-day purge.", { personal: ["detail", "account"] }),
  // Help & Support requests: the company's words and Selestial's replies go with the company; who handled what stays.
  del("supportRequests", "The company's requests to Selestial Support: what they asked, in their words."),
  del("supportMessages", "The conversation on each support request."),
  del("supportNotes", "Staff notes about the company's support requests."),
  del("supportAttachments", "Screenshots and files on support requests, with the files themselves."),
  del("supportDrafts", "Unsent support requests."),
  del("supportEmailCases", "Where automatic email support stands on each request."),
  del("supportEmailTurns", "What automatic email support checked and drafted for each request."),
  del("supportEmailOptOuts", "Who turned automatic support check-ins off."),
  del("supportChecks", "When someone last asked Selestial to check a part of the account again."),
  // The support assistant: conversations are supportRequests above; these are its runs and daily counts.
  del("supportAssistantRuns", "Each support assistant answer's run: its state, tokens and cost."),
  del("supportAssistantStats", "Daily counts of questions, answers and escalations to the support assistant."),
  // Help & Support fixes: the company's own record of each fix. What staff changed stays in supportEvents above.
  del("supportFixes", "Each fix confirmed from Help & Support: what it was, before and after, and who confirmed it."),
  keep("supportAudit", "Who at Selestial handled each support request and when: codes, ids and times only."),

  // ── The people: anonymized where money points at them, deleted otherwise ─────────────────────
  anon("customers", "Retained invoices and payments point at the customer. The row stays as an anchor with every personal detail removed.", [
    "name", "email", "phone", "preferences", "privateNotes", "communication", "relationshipNote", "archivedReason", "source",
  ]),
  anon("properties", "Retained invoices point at the property (sales tax can depend on where the work was done). The address and every note are removed.", [
    "label", "address", "accessInstructions", "parking", "crewNotes", "clientNotes", "officeNotes", "details", "geo", "geoMiss",
  ], { counsel: true }),
  anon("cleaners", "Retained earnings and payouts point at the cleaner. The row stays with every personal detail and the photo removed.", [
    "name", "email", "phone", "skills", "serviceAreas", "preferredAreas", "photoStorageId", "checkIn", "rehireRestriction",
  ]),
  anon("jobs", "Retained invoices and earnings point at the visit: its date, price and status stay. Instructions and notes are removed.", [
    "scope", "instructions", "cancelReason", "completionReview", "completionReturns", "completionReturn", "recovery", "serviceSnapshot", "customerAccess",
  ]),
  anon("assignments", "Retained earnings point at the assignment: its pay and times stay. Locations and notes are removed.", [
    "scope", "endReason", "checkIn.lat", "checkIn.lng", "checkIn.accuracyM", "late.reason", "contact", "completion.note",
  ]),
  anon("applications", "Hiring records: a line that an application for a role existed, how far it got and why it ended, with no person in it (the same line convex/lib/recruiter/retention.ts keeps).", [
    "roleSeen", "contact", "facts", "nextAction", "closure.note",
  ], { counsel: true }),
  anon("hiringDecisions", "The decision on each application, with the written reason removed.", ["reason"], { counsel: true }),
  del("applicants", "Applicants' names and contact details."),
  del("members", "The company's memberships. Sign-in accounts (Clerk users) are not deleted: a person may belong to other companies."),
  del("invitations", "Invitations to join the company."),
  del("notificationPreferences", "Each member's notification choices."),
  del("memberNotices", "In-app notices to members."),
  del("tutorialProgress", "Members' progress through tutorials."),
  del("tutorialReports", "Feedback on tutorials."),
  del("tutorialEvents", "Tutorial views."),

  // ── Operational records: deleted ─────────────────────────────────────────────────────────────────
  del("integrationRequests", "Requests for integrations."),
  del("agentAccessRequests", "Requests for agents."),
  del("dataExports", "Earlier exports of the company's records, with their files."),
  del("availabilityWindows", "Cleaners' weekly availability."),
  del("timeOff", "Cleaners' time off."),
  del("tasks", "Agent and team tasks."),
  del("permissions", "The company's agent permission settings."),
  del("approvals", "Agent approvals and their reasons."),
  del("approvalRules", "Standing rules kept from approval decisions."),
  del("actionLinks", "Cleaners' job and offer links."),
  del("coverageRequests", "Requests to cover a visit."),
  del("valueAssumptions", "The Owner's minutes for the value report's estimate."),
  del("performanceViews", "Each person's Performance dashboard layout and saved views."),
  del("performanceGoals", "The Owner's Performance goals and their earlier versions."),
  del("checklistItems", "Visit checklists."),
  del("checklistAreas", "Areas of visit checklists with photos or a confirmation of their own."),
  del("checklistTemplates", "Checklist templates."),
  del("evidence", "Photos from visits, with their files."),
  del("jobReports", "Reports cleaners wrote about visits."),
  // Field operations (convex/lib/field/schema.ts).
  del("timeEntries", "Cleaners' check-in, check-out and break times."),
  del("timeCorrections", "Requests to correct those times, and the decisions."),
  del("cleanerAccounts", "Cleaners' My Work sign-ins."),
  // The mobile app (convex/lib/mobile/schema.ts).
  del("mobileInstallations", "Phones registered for the mobile app's notifications."),
  del("mobileNotices", "The mobile app's notification center."),
  del("replyReadings", "How cleaners' replies were read."),
  del("toolRuns", "Agent tool calls."),
  del("hiringNeeds", "Open roles."),
  del("recruiterSetups", "Recruiter setup workspaces."),
  del("hiringRoleSets", "The list of roles set up together, and the email about them."),
  del("recruiterSetupChanges", "Changes made through the Recruiter setup workspace."),
  del("configurationPlans", "Setup plans prepared in chat: goals, approvals and progress."),
  del("configurationPlanSteps", "The steps of those plans, with their inputs and results."),
  // Selestial Workflows (convex/lib/workflows/schema.ts).
  del("workflowDrafts", "Workflow drafts not yet published."),
  del("customWorkflowWatches", "Which records a running workflow listens to."),
  del("customWorkflowSteps", "What each workflow run did, step by step."),
  del("customWorkflowRuns", "Records going through the company's own workflows."),
  del("customWorkflowTests", "Test runs of the company's own workflows."),
  del("customWorkflowRevisions", "Published revisions of the company's own workflows."),
  del("customWorkflows", "Workflows the company made, and their drafts."),
  del("workflowRevisions", "Published workflow revisions: who published what, when, and what it changed."),
  del("workflowTestRuns", "Workflow Test runs: the settings tested and how each fictional case ended."),
  del("workflowTests", "One-setting tests: the change tried, who started and ended it, and why it ended."),
  del("recruiterOnboardings", "Recruiter's guided setup: answers, milestones and preparation status."),
  del("mailboxConnections", "Connected inboxes, disconnected and revoked first."),
  // Quo (convex/quo.ts): the company's own phone account. What was sent is kept in messages.
  del("quoConnections", "The connected Quo account: its sealed API key and webhook secret, and which numbers agents may use.", {
    children: [{ table: "quoSecrets", index: "by_connection", field: "connectionId" }],
  }),
  del("smsConversations", "Which number each texting conversation runs on. The messages themselves are kept in messages."),
  del("smsInbound", "Texts received through Quo. Opt-outs they carried are kept in contactPermissions and suppressions."),
  del("inboxNotes", "The team's internal notes on Inbox conversations."),
  del("inboxPresence", "Who had an Inbox conversation open, for the last minute."),
  del("inboxReads", "How far each person had read each Inbox conversation."),
  del("inboxSavedReplies", "The team's saved replies."),
  del("inboxMedia", "Pictures sent and received in Inbox conversations, with the stored pictures."),
  del("inboxAssists", "Writing help people asked for in the Inbox. What it cost stays in aiExecutions."),
  // The agent runtime (convex/agents/runtime/schema.ts).
  del("agentRuns", "Agent runs: the goal, the model's working conversation (redacted), status and cost."),
  del("agentRunSteps", "Every step an agent run took: tool calls, decisions and outputs (redacted)."),
  del("agentRuntimeSettings", "Per-agent runtime settings: on or off, budget, send cap and tone notes."),
  del("agentRuntimeCompany", "The company's kill switch for agent actions."),
  del("agentDailyUsage", "Daily counts of agent runs, sends and cost."),
  del("agentRoutines", "Work an agent repeats on a schedule someone asked for: its note, how often and until when."),
  del("agentMemories", "What agents remember about the company and its customers, applicants and cleaners, and the Owner's notes."),
  // Agents' shared work (convex/agents/collab/schema.ts).
  del("agentConversations", "Work agents did together: what it was about, who may see it, the limits set on it and how it ended."),
  del("agentConversationLinks", "Which records each piece of shared work is about."),
  del("agentRequests", "Questions agents asked one another, who owed the next step, and how each ended."),
  del("agentConversationMessages", "What agents and people said in shared work, with what each answer was checked against."),
  del("agentContinuations", "Which waiting work each answer went back to."),
  del("agentSubscriptions", "Changes to a record an agent asked to be told about, and until when."),
  del("collaborationSettings", "Whether agents may work together for the company, its budget and notices, and who switched it."),
  // The intelligence layer (convex/intelligence/schema.ts).
  del("situations", "Situations found across the business (such as not enough cleaner time), with the forecast behind them."),
  del("agentHandoffs", "Task contracts from one agent to another: objective, facts, allowed actions, budget and outcome."),
  del("experimentObservations", "How this company's capacity checks compared under a shadow experiment's thresholds: counts only."),
  del("decisionRecords", "How each response was decided: evidence and its source, alternatives, checks and reliability."),
  del("internalCompanyMarks", "Whether Selestial marked the company as one of its own internal test companies, and each change to that."),
  del("outcomeRecords", "What each tracked agent action came to: the action, its evidence and whether its outcome was verified."),
  // Objectives (convex/lib/objectives/schema.ts): what the team was asked to accomplish and how it went.
  del("objectives", "What the company asked its team to accomplish, its target, dates and result."),
  del("objectiveRevisions", "Each version of an objective's plan."),
  del("objectiveEvidence", "Which records counted toward an objective, by reference only."),
  del("objectiveEvents", "What happened along the way for each objective."),
  del("objectiveSettings", "Whether Selestial switched objectives off for the company and why, and the Owner's stop."),
  del("objectiveDeliverables", "The sections of a research objective's report, each version and its sources."),
  del("objectiveStepStates", "Where each step of an objective's plan stands, worked out from the plan."),
  // Agent autonomy (docs/agent-autonomy): standing grants, public research, the MCP server and provider checks.
  del("standingGrants", "Standing permissions the Owner gave an agent for a repeated action, with their limits."),
  del("standingGrantUses", "Each use of a standing permission, counted against its limits."),
  del("publicResearchRuns", "Public web research an agent ran, its sources and findings. What it cost stays in aiExecutions."),
  del("mcpTokens", "Access tokens for outside assistants (hashes of their secrets only)."),
  del("mcpConnections", "Outside assistants people connected by signing in: who, which assistant and what it may do."),
  del("mcpCalls", "What each outside assistant asked through the MCP server, and the answer given."),
  del("providerChecks", "Results of the company's connection readiness checks."),
  // Agent chat (convex/agents/chat/schema.ts).
  del("agentThreads", "Agent chats and each agent's feed."),
  del("agentThreadMessages", "Messages in agent chats and feed posts, with attached pictures."),
  del("agentChatFiles", "Pictures attached in agent chat, with their files."),
  del("agentThreadReads", "When each person last read an agent thread."),
  // The company's own HighLevel sub-account (convex/highlevel.ts). Not Selestial's acquisition account.
  del("highlevelConnections", "The connected HighLevel sub-account, its setup choices and health."),
  del("highlevelCredentials", "Sealed HighLevel tokens (deleted on disconnect; any left are deleted here)."),
  del("highlevelMessages", "Texts, emails and call details read from HighLevel, with HighLevel's transcriptions."),
  del("highlevelMirrors", "What Selestial last wrote into HighLevel (ids and fingerprints). The copies in HighLevel are the company's, in its own account."),
  del("highlevelContacts", "Which HighLevel contact is which customer, applicant or cleaner."),
  del("highlevelLocationChoices", "One-hour records of an agency install's sub-accounts waiting for an Owner to choose one. No tokens."),
  // Bringing a business to Selestial (convex/migration.ts): working import data, with the uploaded files.
  del("migrations", "Imports from a previous system: the working record of what was brought in."),
  del("migrationFiles", "Files uploaded for an import, with the stored files."),
  del("migrationRows", "Rows read from those files while the import was reviewed."),
  del("migrationRuns", "Each import run and its counts."),
  del("migrationLinks", "Which record each imported row became, kept for undo."),
  del("importedHistory", "Past visits imported from a previous system, for reference only; they were never invoiced here."),
  del("migrationSourceReports", "A source export's migration report."),
  keep("openingBalances", "Amounts customers already owed when the company moved to Selestial: part of the record of money owed. Notes are removed.", { personal: ["notes"], counsel: true }),
  // Agent Controls (convex/lib/controls): settings and their history.
  del("controlChanges", "Changes the company made to agent settings."),
  del("playbookVersions", "Earlier and later values of the company's Playbook settings."),
  del("allowanceDays", "Daily counts of agent work against the company's own limits."),
  del("allowanceReservations", "Holds on those daily limits for work in progress."),
  del("mailboxCredentials", "Sealed mailbox authorizations (deleted when the inbox is disconnected; any left are deleted here)."),
  del("oauthStates", "Ten-minute mailbox sign-in records."),
  del("sourceMessages", "Emails read from the company's inbox."),
  keep("emailSenders", "The company's Selestial email addresses. Kept so an address is never given to another company: mail to it is refused, never delivered to someone else."),
  del("emailSettings", "How the company's business email is set up: names, signature, replies and limits."),
  del("emailBranding", "How the company's email looked: each save of its logo, colors and layout."),
  del("emailThreads", "Business email conversations: who they were with and who owned them. The messages sent are kept in messages."),
  del("emailInbound", "Emails received on the company's business email, with their attachments."),
  del("emailDomains", "The company's own sending domain requests and their DNS records."),
  del("recruiterFindings", "What Recruiter found about applications and the messages it prepared."),
  del("inboxRuns", "Records of each read of the hiring inbox, kept 30 days."),
  del("applicantLinks", "Applicants' links."),
  del("formSessions", "Applicants' answers."),
  del("applicationForms", "The company's application forms."),
  del("applicationFormVersions", "Published versions of application forms."),
  del("applicantAttachments", "Applicants' files."),
  del("applicantImports", "Batches of applicant files added for reading."),
  del("applicantDocuments", "Applicant files added for Applicant Brief, with their files."),
  del("applicantDocumentReadings", "What was read from applicant files."),
  del("applicantDocumentLinks", "Which applicant each file is about."),
  del("applicantBriefs", "Applicant briefs."),
  del("applicantBriefChanges", "The history of each applicant brief."),
  del("screenings", "Screening of applications."),
  del("screeningRubrics", "The rules each role is screened by, while being edited."),
  del("screeningRubricVersions", "Approved versions of each role's screening rules."),
  del("matchEvaluations", "Results of screening applications by a role's rules."),
  del("matchEvidence", "What was learned about an applicant after they applied."),
  del("matchBackfills", "Records of screening earlier applications again."),
  del("applicationSearch", "The search copy of each application. It holds the applicant's name."),
  del("applicationSearchState", "How far a company's search copy was built."),
  del("applicantViews", "Applicant lists people saved."),
  del("hiringPolicies", "The Owner's standing permission for each role's hiring path."),
  del("standingAgreements", "The working agreement an Owner signed ahead for each role."),
  del("hiringRoutes", "Where each application was on its role's hiring path."),
  del("phoneScreens", "Notes from guided phone screens."),
  del("interviewSlots", "Interview times."),
  del("interviews", "Interviews."),
  del("hiringOffers", "Offers to applicants."),
  del("onboardingHandoffs", "New-hire handoffs."),
  del("calendarEvents", "Calendar meetings, appointments, time away, training sessions and inspections."),
  del("memberHours", "Members' weekly working hours."),
  del("conversations", "Company Chat conversations."),
  del("chatMessages", "Company Chat messages, with attachments."),
  del("chatRuns", "Company Chat responses."),
  del("chatActionSteps", "What Company Chat did."),
  del("chatArtifacts", "Company Chat drafts."),
  del("chatArtifactVersions", "Versions of Company Chat drafts."),
  del("companyKnowledge", "What the company taught its agents."),
  del("chatUploads", "Chat uploads, with their files."),
  del("knowledgeChunks", "A search index of company knowledge."),
  del("knowledgeCollections", "Knowledge collections."),
  del("knowledgeEntries", "Company knowledge entries."),
  del("knowledgeVersions", "Versions of company knowledge."),
  del("knowledgePassages", "A search index of approved company knowledge."),
  del("knowledgeSources", "Knowledge sources, with any original files kept."),
  del("knowledgeExtractions", "Text read from knowledge sources."),
  del("knowledgeReviews", "Knowledge review items."),
  del("knowledgeUses", "Which knowledge supported agents' work."),
  // Learning from operations (convex/lib/learning/schema.ts): history kept for measurement only, decision cases, their evaluations, corrections and replays.
  del("historyImports", "History files brought in for measuring decisions, with their mapping, authority and withdrawal."),
  del("historyRows", "The mapped cells of history files waiting to be imported."),
  del("historyRecords", "History records kept apart from live records, for measurement only."),
  del("learningCases", "Agent decisions captured for review, as they stood when made."),
  del("learningEvaluations", "What captured decisions came to."),
  del("learningCorrections", "Owner corrections of captured decisions."),
  del("learningReplays", "Replays of captured decisions; nothing was sent."),
  del("knowledgeErasures", "Erasures of a client or cleaner from Company Knowledge that were still running."),
  del("knowledgeEvalQuestions", "Questions for testing what Selestial knows."),
  del("knowledgePreviews", "Answers from Test what Selestial knows."),
  del("agreements", "The company's own agreements with its customers and cleaners; the company had an export."),
  del("agreementVersions", "Versions of the company's agreements."),
  del("agreementLinks", "Links between agreements and records."),
  del("agreementComments", "Comments on agreements."),
  del("agreementTemplates", "Agreement templates."),
  del("agreementTemplateVersions", "Versions of agreement templates."),
  del("agreementFiles", "Agreement files, with the files."),
  del("agreementSignatureRequests", "Signature requests on the company's agreements, with the signed files; the company had an export."),
  del("agreementSigningLinks", "Signing links."),
  del("googleConnections", "Google connections, disconnected and revoked first."),
  del("googleCredentials", "Sealed Google authorizations (deleted on disconnect; any left are deleted here)."),
  del("googleOAuthStates", "Ten-minute Google sign-in records."),
  del("stripeSignIns", "Stripe sign-ins in progress, as hashes. Each is deleted within the hour anyway."),
  del("squareOAuthStates", "Ten-minute Square authorization records, with any sealed tokens waiting for confirmation."),
  del("googleResources", "Google calendars, sheets and accounts chosen."),
  del("googleJobs", "Google work, cancelled on disconnect."),
  del("googleCalendarLinks", "Calendar event references."),
  del("googleWatches", "Google notification channels."),
  del("googleReviews", "Google reviews and draft replies."),
  del("googleLeads", "Leads from Google."),
  del("googleLeadKeys", "Lead-form key hashes."),
  del("googleConversions", "Conversions sent to Google Ads; Google holds its own copy."),
  del("googleAdDrafts", "Ad drafts."),
  del("googleChoices", "Short-lived lists from Google."),
  del("googleSheetSources", "Worksheet names and preview rows read from spreadsheets the Owner picked."),
  del("googleBusy", "Short-lived busy times."),
  del("googleEvents", "Short-lived copies of events on the Google calendars shown."),
  del("googleAdsSnapshots", "Ads reports."),
  del("googleTravel", "Cached drive times."),
  del("googleDriveTexts", "Text read from Drive files."),
  del("googleSettings", "Google settings."),
  del("quickbooksConnections", "QuickBooks connections, disconnected and revoked at Intuit first."),
  del("auditEntries", "Who changed what in the company."),
  del("ssoConnections", "The company's single sign-on, removed at the sign-in service first."),
  del("quickbooksRecords", "Which record in QuickBooks is which record here. What was written in QuickBooks is the company's and stays there."),
  del("quickbooksCredentials", "Sealed QuickBooks tokens (deleted on disconnect; any left are deleted here)."),
  del("quickbooksStates", "Ten-minute QuickBooks sign-in records."),
  del("connectorConnections", "Jobber and Housecall Pro connections, disconnected first."),
  del("connectorCredentials", "Sealed Jobber authorizations (deleted on disconnect; any left are deleted here)."),
  del("connectorStates", "Ten-minute Jobber sign-in records."),
  del("connectorReads", "Copies of another system's client list."),
  del("jobberRecords", "Records kept as they are in Jobber; Jobber keeps the originals."),
  del("jobberFindings", "What agents noticed in the records kept from Jobber."),
  del("jobberActions", "Actions agents prepared from the records kept from Jobber."),
  del("jobberInvites", "The invitation to keep Jobber in sync, which frees its place."),
  del("jobberSyncRuns", "Progress records of Jobber imports."),
  del("jobberWebhookEvents", "Jobber's notices that a record changed; they hold ids, not the records."),
  del("subcontractors", "Subcontractor companies and contacts."),
  del("workerAffiliations", "Which cleaners work for which subcontractor."),
  del("requirementDefinitions", "The company's cleaner requirements."),
  del("workerRequirements", "Cleaners' documents and checks, with their files."),
  del("availabilityExceptions", "Cleaners' one-off availability."),
  del("skillClaims", "Cleaners' skills."),
  del("crews", "Crews."),
  del("crewMemberships", "Crew members."),
  del("portalLinks", "Cleaner portal links."),
  del("portalCodes", "One-time portal codes."),
  del("onboardingConfigs", "The company's guided onboarding content and its versions."),
  del("trainingProgress", "Cleaners' training progress."),
  del("payoutPreferences", "How cleaners would like to be paid."),
  del("taxDocuments", "Cleaners' tax documents, sealed numbers and files. The Owner downloads each finished W-9 from the cleaner's profile to keep it for their own tax records."),
  del("followUps", "Follow-ups with cleaners."),
  del("coachingNotes", "Coaching notes about cleaners."),
  del("recordDisputes", "Cleaners' disputes about their records."),
  del("personnelRequests", "Personnel requests."),
  del("clientContacts", "Customers' contacts."),
  del("clientViews", "The client directory's search rows."),
  del("servicePlans", "Customers' service plans."),
  del("clientNotes", "Internal notes about customers."),
  del("inboundMessages", "Texts and emails customers sent. Opt-outs among them are kept in suppressions and consent records."),
  del("mediaAssets", "Images and videos, with their files."),
  del("mediaJobs", "Image and video work."),
  del("creativeSets", "Creative sets and their briefs."),
  del("creativeItems", "The ads in creative sets."),
  del("creativeQuotes", "Prices shown for creative sets. What was charged is kept with the other billing records."),
  del("services", "The service catalog."),
  del("serviceVersions", "Versions of services."),
  del("serviceDrafts", "Service drafts."),
  del("serviceDraftEdits", "Selestial's edits to service drafts, kept so they can be undone."),
  del("serviceChanges", "Service changes."),
  del("propertyPrices", "Prices for particular properties."),
  del("pricingProfiles", "Pricing settings."),
  del("serviceQuotes", "Price calculations."),
  del("serviceImports", "Imported price lists."),
  del("researchBriefs", "Market research."),
  del("researchSources", "Market research sources."),
  del("bookingSettings", "Booking page settings and logo."),
  del("bookingExperiences", "Booking pages, with their images."),
  del("bookingExperienceVersions", "Published versions of booking pages."),
  del("bookingSessions", "Customers' booking sessions."),
  del("bookingHolds", "Held booking times."),
  del("bookingLinks", "The private links booking messages carried."),
  del("noticeSettings", "Which notices the company sends."),
  del("noticeTemplates", "The company's own words for its notices."),
  del("noticeObligations", "What clients and cleaners were told about their visits, and what became of it."),
  del("customerCredits", "Credit the company owed its customers."),
  del("creditUses", "Which bookings that credit was used on."),
  del("bookingCodes", "Hashes of codes sent to customers to use their credit."),
  del("referralCodes", "Customers' referral codes."),
  del("referrals", "Which customers came through another's code."),
  del("paymentAuthorizations", "Customers' permissions to charge a saved card, with Stripe's ids for it on the company's own account."),
  del("cardForms", "Card forms customers opened, with Stripe's ids for them on the company's own account."),
  del("protectionLinks", "Customers' private card links."),
  del("holdOperations", "Requests made to Stripe about holds on customers' cards. What was collected is in payments."),
  del("paymentHolds", "Holds on customers' cards. None is still in place when a company is deleted; what was collected is in payments."),
  del("bookingWaitlist", "Email addresses left by people outside the service area."),
  del("bookingImages", "Booking page images and the logo in its email, with their files."),
  del("bookingAcceptances", "Customers' acceptance of the company's booking terms; the company's own records, which it had an export of.", ),
  del("bookingEvents", "Booking page analytics."),
  del("salesOpportunities", "Sales inquiries."),
  del("salesDrafts", "Sales drafts."),
  del("salesQuotes", "Quotes."),
  del("bookings", "Bookings; the visits and invoices they made are anonymized or kept."),
  del("capacityHolds", "Held capacity."),
  del("recurringPlans", "Recurring plans."),
  del("recurringPlanVersions", "Versions of recurring plans."),
  del("planVisits", "Planned visits."),
  del("recurringPlanIndex", "Recurring's list of plans."),
  del("recurringCounts", "Totals of that list."),
  del("recurringDirty", "Rows of that list waiting to be worked out again."),
  del("recurringIssues", "What needed a person about a recurring client."),
  del("recurringControls", "What the company switched on and off in Recurring, and why."),
  del("recurringOperations", "Recurring's own background work."),
  del("recurringDrafts", "Recurring plans being set up."),
  del("recurringMoneyDays", "Daily totals of what recurring clients paid; the payments are kept."),
  del("membershipOffers", "Memberships the company offered."),
  del("membershipVersions", "Their published terms."),
  del("memberships", "Who had one."),
  del("membershipLots", "The visits each month of a membership gave."),
  del("membershipEntries", "How those visits were used."),
  del("planLinks", "Clients' private plan pages."),
  del("planAsks", "What clients asked for on them."),
  del("moneyChecks", "When the company's recurring invoices were checked."),
  del("moneyDifferences", "What those checks found; the invoices and payments are kept."),
  del("proposals", "Proposals."),
  del("proposalVersions", "Versions of proposals."),
  del("proposalResponses", "Customers' responses to proposals; the company's own records, which it had an export of."),
  del("assessments", "Site assessments, with their photos."),
  del("walkthroughSchedules", "The hours, length and buffer for walkthroughs booked from Prospector's links."),
  del("serviceSetups", "Service setups."),
  del("walkthroughReadings", "Suggestions and dictated notes from walkthroughs, with any recording not yet deleted."),
  del("bidEstimates", "Bid estimates: labor, costs and margins."),
  del("serviceContracts", "Service contracts; the signed agreements are kept or deleted with agreements."),
  del("contractFees", "Each contract's fixed monthly fee."),
  del("feePeriods", "Which invoice each month's fee has; the invoices are kept or deleted with Finance."),
  del("contractRenewals", "When each contract ends, its reminders and what was decided."),
  del("siteMonths", "That a site's recorded costs for a month were confirmed as complete."),
  del("siteInspections", "Site inspections: what was checked on a visit, and what was found."),
  del("clientReports", "Monthly reports to commercial clients, as they were sent."),
  del("branches", "The company's operating branches."),
  del("supplyItems", "Supplies the company keeps, and what each costs."),
  del("siteSupplies", "What is on hand at each site and in the storeroom."),
  del("supplyMoves", "Every delivery, use, transfer and count of a supply."),
  del("siteEquipment", "Equipment, where it is and its condition."),
  del("workOrders", "Work orders for sites, and what was decided."),
  del("portalGrants", "Which client contacts may open the facility portal, and for which sites."),
  del("portalRequests", "What a client's contact asked for in the facility portal."),
  del("serviceCommitments", "The response and resolution times a contract promises."),
  del("commitmentClocks", "How long each client request took against what the contract promises."),
  del("facilities", "What each building asks for, who works there, and its floor plans."),
  del("facilityAlerts", "When people were told a building's shift was short."),
  del("contractVersions", "Each contract's scope of work."),
  del("scopeObligations", "Monthly and quarterly tasks owed under contracts."),
  del("salesMessages", "Sales conversations."),
  del("salesActions", "Sales agent actions."),
  del("salesRuns", "Sales agent runs."),
  del("salesFollowUps", "Sales follow-ups."),
  del("salesBatches", "Sales batches."),
  del("companySetups", "Setup progress."),
  del("setupWork", "Setup work."),
  del("websiteReads", "Reads of the company's website."),
  del("websitePages", "The words of the company's website, until they became drafts."),
  del("clientImportRuns", "Client imports."),
  del("importedRecords", "Imported record references."),
  del("companyFacts", "Facts about the company."),
  del("activations", "First agent work."),
  del("activationTasks", "First agent work steps."),
  del("configOutputs", "What business setup prepared."),
  del("launches", "What the Owner approved to go live."),
  del("launchItems", "What each approval published, piece by piece."),
  del("launchLog", "The record of what a launch did."),
  del("staffingPlans", "Seven-day staffing plans."),
  del("retentionPrograms", "Repeat-business sequences."),
  del("launchCreatives", "Marketing drafts made at launch (the files are in Creative Studio)."),
  del("retentionSignals", "Retention signals."),
  del("retentionCases", "Retention cases."),
  del("retentionEntries", "Retention case history."),
  del("retentionActions", "Retention actions."),
  del("retentionFeedback", "Customer feedback."),
  del("retentionLinks", "Customer care links."),
  del("retentionRuns", "Retention runs."),
  // Quality (convex/lib/quality/schema.ts). Preserved evidence is preserved from the company's ordinary routines, never from its own deletion.
  del("qualityStandards", "Quality standards and their versions."),
  del("qualityReviews", "Visit reviews."),
  del("qualityCases", "Quality cases."),
  del("qualityFindings", "Findings."),
  del("qualityEntries", "Quality case history."),
  del("qualityEvidence", "Evidence references pinned to cases."),
  del("qualityRequests", "Requests to cleaners and customers."),
  del("qualitySubmissions", "Statements and answers."),
  del("qualityFiles", "Files uploaded through Quality links (the stored files are deleted with them)."),
  del("qualityCorrections", "Correction scopes and verifications."),
  del("qualityImprovements", "Improvement proposals."),
  del("qualityRuns", "Quality runs."),
  del("qualityConnections", "Phone platform connections."),
  del("qualityCredentials", "Sealed phone platform keys (deleted on disconnect; any left are deleted here)."),
  del("qualityComms", "Calls, texts and transcripts read from a phone platform."),
  del("qualityExtracts", "Readings of those conversations."),
  del("qualityAssociations", "Which visit each conversation was linked to."),
  // Marketing (convex/lib/marketing/schema.ts).
  del("marketingSetups", "Marketing setup."),
  del("marketingCampaigns", "Campaign plans and what was recorded at launch."),
  del("marketingCampaignVersions", "Campaign versions."),
  del("marketingRuns", "Marketing runs."),
  del("marketingResults", "Reported ad results."),
  del("marketingTouches", "Which bookings and inquiries named a campaign."),
  del("marketingContentItems", "The organic content plan."),
  del("marketingResearch", "Marketing research."),
  del("marketingReviews", "Weekly campaign reviews."),
  del("marketingHandoffs", "Marketing handoffs."),
  del("marketingConnections", "The Meta ad account connection, with its sealed token."),
  del("marketingImports", "Results and lead imports."),
  del("marketingAdAuthorizations", "Ad-spend authorizations."),
  del("marketingLaunches", "Launch plans across channels, and their approvals."),
  del("marketingLaunchVersions", "Earlier versions of launch plans."),
  del("marketingAdAccounts", "What each connected ad account said about itself."),
  del("marketingActions", "Marketing's published posts and campaign changes, as recorded."),
  del("marketingPublishConnections", "The Meta publishing connection, with its sealed token."),
  del("marketingMetaGrants", "The Meta connections for leads, conversion feedback and campaigns, with their sealed tokens."),
  del("marketingLeadForms", "Which Meta forms were used and what their questions meant."),
  del("marketingLeadDeliveries", "Each Meta lead's arrival, by its number."),
  del("marketingExternalCampaigns", "Campaigns seen in the connected ad account."),
  del("marketingAdStats", "What the ad account reported, by day."),
  del("marketingConversionEvents", "Outcomes sent to the company's own Meta dataset."),
  del("marketingMetaOperations", "What Selestial asked Meta to make or change."),
  del("marketingCreativeSets", "Ad creative sets and their briefs."),
  del("marketingCreativeItems", "The ads in each creative set."),
  del("marketingCreativeRevisions", "Every version of those ads' words and plans."),
  del("marketingCreativeRenders", "Which files were made for them."),
  del("marketingCreativePresets", "Saved ad mixes."),
  del("marketingQuotes", "Customer reviews saved for reuse, with how each person agreed."),
  del("marketingCreativeUses", "Which ad version ran in which launch."),
  // Care (convex/lib/clientCare/schema.ts).
  del("careRequests", "Care requests."),
  del("careMessages", "Clients' messages as Care read them."),
  del("careEntries", "Care request history."),
  del("careSteps", "Care's prepared and carried-out steps."),
  del("careRuns", "Care runs."),
  // Prospector (convex/lib/prospector/schema.ts). Research about other businesses goes; what proves a charge, an email
  // sent or a request not to be written to stays, without its words and with addresses only as hashes.
  del("prospectorSettings", "Prospector's strategy, limits and the Owner's confirmation."),
  del("prospectorOrganizations", "Businesses Prospector found or the company uploaded, and where each stood."),
  del("prospectorLocations", "The places those businesses operate."),
  del("prospectorContacts", "People at those businesses: names, titles and email addresses, with their verification."),
  del("prospectorFacts", "What research found about those businesses, with its sources."),
  del("prospectorRuns", "Prospector's research batches and their progress."),
  del("prospectorProviders", "The company's data sources and their states."),
  del("prospectorProviderCredentials", "An Apollo connection, which Selestial no longer offers, with its sealed tokens. A credential never outlives its company."),
  del("prospectorOAuthStates", "One-time states for connecting a data source."),
  del("prospectorImports", "Uploaded lists: file names, counts and why rows were skipped."),
  del("prospectorSequences", "Outreach threads: which contact, which approach, and when the next email was due."),
  del("prospectorCampaigns", "Prospector campaigns: their names, audiences, asks, schedules and the Owner's approvals."),
  del("prospectorEnrollments", "Which businesses each campaign chose, left out or wrote to."),
  del("prospectorDrafts", "Previewed first emails for a campaign's businesses, and edits to them."),
  del("prospectorTouches", "Calls and visits the team made to those businesses: how each ended, and the notes."),
  del("prospectorWatches", "What Prospector watches for the company, and when it last looked."),
  del("prospectorSpotted", "Businesses, bids and public posts those watches found, with their sources."),
  del("prospectorLinks", "The walkthrough and quote links in Prospector's emails, with how often each page was opened."),
  del("prospectorRequests", "Walkthrough and quote requests made from those links: who asked, for which site, and where each went."),
  keep("prospectorMessages", "That a prospecting email was sent or received, when, and how it ended: commercial-email sending records. The words, subject and sender are removed; the recipient is kept only as a hash.", {
    hashed: ["to"],
    personal: ["subject", "body", "problem", "summary", "from"],
    counsel: true,
  }),
  keep("prospectorExclusions", "Requests not to be written to by the company's prospecting: proof an opt-out was honoured. The address, domain or name is kept only as a hash.", { hashed: ["value"], personal: ["reason"], counsel: true }),
  keep("prospectorReceipts", "Each paid Prospector lookup or AI step and its credit charge: Selestial's billing ledger, beside the AI executions it settles.", { personal: ["note"] }),
  keep("prospectorSpend", "Prospector's monthly credit totals: Selestial's billing ledger. No personal data."),
  del("migrationRecords", "Records brought from another system."),
  // Developer access: the API and its webhooks (convex/lib/developer/schema.ts). A credential never outlives its company.
  del("developerAccess", "Whether the company could use the Selestial API, and Selestial's decisions about it."),
  del("integrationConnections", "The integrations the Owner connected to the API."),
  del("apiKeys", "API keys (hashes of their secrets only)."),
  del("apiRecords", "Which inquiries and applications an integration sent, by the API's ids."),
  del("apiIdempotency", "Answers kept for a day so a retried request gets the same answer."),
  del("apiRequests", "The 30-day log of API requests: routes, outcomes and times, never their contents."),
  del("webhookEndpoints", "Where integrations' webhook events were sent, with each endpoint's sealed signing secret."),
  del("webhookEvents", "Webhook events (ids and statuses only)."),
  del("webhookDeliveries", "Webhook delivery attempts and their outcomes."),
  del("migrationImportRuns", "Migration imports."),

  // ── Last: the event log, so the deletion's own events are judged with the rest ──────────────────
  keep("events", "The events that prove consent, opt-outs, messages sent, money moving and what happened to the account. Other events are deleted; text inside kept events is removed.", {
    keepRow: (row) => typeof row.type === "string" && KEPT_EVENT_PREFIXES.some((prefix) => row.type === prefix || (row.type as string).startsWith(prefix.includes(".") ? prefix : `${prefix}.`)),
    derive: eventData,
  }),
];

export const PLAN_BY_TABLE: ReadonlyMap<string, TablePlan> = new Map(DELETION_PLAN.map((plan) => [plan.table, plan]));

/**
 * Fields of the companies row cleared when it becomes a tombstone. Its id stays, so retained rows point at it.
 * Every settings object goes: each can hold the Owner's words, people's names, phone numbers or member ids.
 */
export const COMPANY_TOMBSTONE_CLEARS = [
  "sso",
  "dispatch",
  "dispatchPolicy",
  "residentialPlaybook",
  "coverRule",
  "quoteRule",
  "customWorkflows",
  "applicationReminderRule",
  "complaintRule",
  "returnOfferRule",
  "pausedWorkflows",
  "workflowTests",
  "workflows",
  "recruiter",
  "cleaners",
  "retention",
  "quality",
  "fieldOps",
  "clientCare",
  "sales",
  "businessSettings",
  "settingsRevision",
  "setupReviewHiddenAt",
  "controlsRevision",
  "setupKey",
  "createdBy",
  "messagingPause",
  "assistants",
  "foundingProfile",
  "payTiers",
  "aiFeatures",
  "security",
  "ownershipOffer",
] as const;

/**
 * Every other field of the companies row, and why the tombstone keeps it: its id and redacted name, deletion
 * bookkeeping, and what billing reads. Each field of the table belongs in exactly one of the two lists
 * (convex/zzAuditDefaultsB.test.ts checks), so a new companies field fails that check until it is decided here.
 */
export const COMPANY_TOMBSTONE_KEEPS: Readonly<Record<string, string>> = {
  name: "Replaced with DELETED_COMPANY: what staff screens and retained records show.",
  timezone: "Required. The company's clock, the one its retained records were dated on. Not personal.",
  pausedAgents: "Set to every agent, so nothing can act for the company.",
  closingAt: "Deletion bookkeeping: no member, agent or link page can act once it is set.",
  deletedAt: "Deletion bookkeeping: when the deletion finished.",
  suspendedAt: "Set at deletion if not already: nothing is sent for the company.",
  billingLockedAt: "Billing: set and cleared only by billing (convex/billingLock.ts).",
  billingStoppedAt: "Billing: set and cleared only by billing (convex/billingLock.ts).",
  plan: "Billing: the verified plan, written only by billing sync; Staff › Account Economics shows it.",
  agentBonuses: "Billing: the early-user Quality grant, written only by billing sync.",
  excludeFromCounts: "Keeps a test or demo company out of public counts. Not personal.",
  servicesMigratedAt: "Marks the one-time services migration done, so it never runs on the tombstone.",
  createdAt: "Required. When the company was created. Not personal.",
  budgetRootId: "Which company's monthly AI limit this one counted towards, so deleting a workspace never gives a business a second one. An id only.",
};

// ── Scrubbing a row against its validator ─────────────────────────────────────────────────────────

/** A loose view of a Convex validator, enough to make a replacement that still passes it. */
export type LooseValidator = {
  kind: string;
  isOptional?: string;
  fields?: Record<string, LooseValidator>;
  members?: LooseValidator[];
  element?: LooseValidator;
  value?: unknown;
  tableName?: string;
};

/** Replaces every piece of text inside a value with the placeholder; keeps numbers, ids, literals and booleans. */
export function scrubValue(value: unknown, validator: LooseValidator | undefined): unknown {
  if (value === undefined || value === null || !validator) return value;
  switch (validator.kind) {
    case "string":
      return PLACEHOLDER;
    case "any":
      return typeof value === "string" ? PLACEHOLDER : typeof value === "object" ? null : value;
    case "array":
      return Array.isArray(value) ? value.map((item) => scrubValue(item, validator.element)) : value;
    case "record": {
      if (typeof value !== "object") return value;
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = scrubValue(item, validator.value as LooseValidator);
      return out;
    }
    case "object": {
      if (typeof value !== "object") return value;
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = scrubValue(item, validator.fields?.[key]);
      return out;
    }
    case "union": {
      const members = validator.members ?? [];
      if (members.every((member) => member.kind === "literal")) return value;
      if (typeof value === "string") return members.some((member) => member.kind === "string") ? PLACEHOLDER : value;
      if (typeof value === "object" && !Array.isArray(value)) {
        const match = members.find(
          (member) =>
            member.kind === "object" &&
            Object.entries(member.fields ?? {}).every(([key, field]) => field.kind !== "literal" || (value as Record<string, unknown>)[key] === field.value) &&
            Object.keys(value as Record<string, unknown>).every((key) => key in (member.fields ?? {})),
        );
        return match ? scrubValue(value, match) : value;
      }
      if (Array.isArray(value)) {
        const array = members.find((member) => member.kind === "array");
        return array ? scrubValue(value, array) : value;
      }
      return value;
    }
    default:
      return value;
  }
}

/**
 * The patch that removes one field (a dotted path reaches inside an object): optional fields go, required
 * ones get the placeholder in their own shape.
 */
function scrubPath(row: Row, path: string, fields: Record<string, LooseValidator>, patch: Row) {
  const [head, ...rest] = path.split(".");
  const validator = fields[head];
  if (!validator || row[head] === undefined) return;
  if (rest.length === 0) {
    patch[head] = validator.isOptional === "optional" ? undefined : scrubValue(row[head], validator);
    return;
  }
  const inner = (patch[head] ?? row[head]) as Row;
  if (!inner || typeof inner !== "object" || validator.kind !== "object" || !validator.fields) return;
  const nested: Row = { ...inner };
  const innerPatch: Row = {};
  scrubPath(inner, rest.join("."), validator.fields, innerPatch);
  for (const [key, value] of Object.entries(innerPatch)) {
    if (value === undefined) delete nested[key];
    else nested[key] = value;
  }
  patch[head] = nested;
}

/** The patch a plan makes to one retained or anonymized row. Empty when nothing changes. */
export async function planPatch(ctx: MutationCtx, plan: TablePlan, row: Row, fields: Record<string, LooseValidator>): Promise<Row> {
  const patch: Row = {};
  for (const path of plan.personal ?? []) scrubPath(row, path, fields, patch);
  for (const field of plan.hashed ?? []) {
    const value = row[field];
    if (typeof value === "string" && value && !value.startsWith("sha256:")) patch[field] = addressHash(value);
  }
  if (plan.derive) Object.assign(patch, await plan.derive(ctx, row));
  return patch;
}

/** Every file id a value holds, read from its validator. */
export function storageIds(value: unknown, validator: LooseValidator | undefined, out: Set<string> = new Set()): Set<string> {
  if (value === undefined || value === null || !validator) return out;
  if (validator.kind === "id" && validator.tableName === "_storage" && typeof value === "string") out.add(value);
  else if (validator.kind === "object" && typeof value === "object") for (const [key, item] of Object.entries(value as Row)) storageIds(item, validator.fields?.[key], out);
  else if (validator.kind === "array" && Array.isArray(value)) for (const item of value) storageIds(item, validator.element, out);
  else if (validator.kind === "union") for (const member of validator.members ?? []) storageIds(value, member, out);
  else if (validator.kind === "record" && typeof value === "object") for (const item of Object.values(value as Row)) storageIds(item, validator.value as LooseValidator, out);
  return out;
}

/** Deletes a stored file if it is still there. Returns whether one was deleted. */
export async function deleteFile(ctx: MutationCtx, id: string): Promise<boolean> {
  const storageId = ctx.db.system.normalizeId("_storage", id);
  if (!storageId) return false;
  const file = await ctx.db.system.get(storageId);
  if (!file) return false;
  await ctx.storage.delete(storageId as Id<"_storage">);
  return true;
}

// ── What staff and the Owner are told ─────────────────────────────────────────────────────────────

export type RetentionSummary = { treatment: Treatment; table: string; reason: string; counsel: boolean }[];

export function retentionSummary(): RetentionSummary {
  return DELETION_PLAN.map((plan) => ({ treatment: plan.treatment, table: plan.table, reason: plan.reason, counsel: plan.counsel === true }));
}

/** What is kept, in plain words, for the Owner's screen. */
export const KEPT_FOR_OWNER: readonly { what: string; why: string }[] = [
  { what: "Opt-out and consent records", why: "So nobody who asked not to be contacted is contacted again, and because phone carriers require proof of permission. Phone numbers and emails in them are kept only as a scrambled code that can't be turned back into the number." },
  { what: "That messages were sent", why: "When, on which channel and under what permission, because carriers require it. The words of the messages are deleted." },
  { what: "Invoices, payments, refunds, tips and payouts", why: "Amounts, dates and payment ids, for tax and accounting and because card disputes can arrive months later. Names, addresses and descriptions are removed." },
  { what: "Your texting registration", why: "The brand and campaign filed with the carriers, and your authorization to release the number." },
  { what: "Selestial's billing for your plan", why: "Selestial's own accounting." },
  { what: "This request and the record of the deletion", why: "Proof of what was done. Kept for three years after it closes." },
];

/**
 * The empty companies browser tests left on the live backend on November 15 and 16, 2026. Their people are made-up
 * example.com accounts, so no Owner can ask for the deletion, and each Monday their summary emails were refused in a
 * burst that held up everyone's email (December 21 and 28). A fixed list, never a rule: no other company can match it.
 * Staff delete them once with `companyDeletion.deleteTests`; the list can go when none is left.
 */
export const OLD_TEST_COMPANIES: string[] = [
  "kx7a5wwf5s6ame6rwta723wktx8j87jb", // E2E Cleaning mwibrxct
  "kx774tdj68dnvv9j1d3ejsvkeh8j8g6s", // E2E Cleaning mwic28hz
  "kx7ephfk7p2m7pxz1snwmkd3h98j9rb6", // E2E Cleaning mwic9dyo
  "kx7cpdvw7weg7xv11p0rvj9kn58jap44", // Repro mwij730o
  "kx78j088y11tq55753nz1pcjdn8jbtcz", // Repro mwij84u2
  "kx78mdgmpx0kp22pj60k19mjhn8jbkwq", // Repro mwij9ufb
  "kx76q8zv2wkmtfy3czq9k75a218jaffd", // E2E Cleaning mwijbdi0
  "kx7cde2qyzkhjy0wqcjgwngc3d8jabm9", // E2E Cleaning mwijhpnv
  "kx7ckejw421rh1c9bhavy356gd8ja82a", // E2E Cleaning mwijw6z7
  "kx798gszffzh4fq7jg32w92w3h8jb3mw", // E2E Cleaning mwikrpi9
  "kx72mbyqhe6rj8bg6sjb29v6n58jahqp", // E2E Cleaning mwiw2sot
  "kx7cxp2bpkq141ck4gq3mefpxx8jajnm", // E2E New mwiw2sot
  "kx7eea4sbnvy67mc1q2whye6298jbnrn", // E2E Cleaning mwiwhteq
  "kx75960jfbk8az09qwf02fdxpd8janhf", // E2E New mwiwhteq
  "kx78jvmy9d6cypgfr8xg6nrxkd8jbnpf", // E2E Cleaning mwiwtqqa
  "kx71hk4y6p19k2yngn8fe9q7wn8jamxd", // E2E New mwiwtqqa
  "kx7572j07466c3e9qbafcqhdh58jb6er", // Avatar check mwiyh7i9
  "kx72qdkkbztnygsz5thwyfg8bx8jac9j", // Shot check mwiz8xif
  "kx7bcjyn7fy7s0chtfcg7w9gj58jaqwn", // Shot check mwizxp6x
  "kx73zb1pmwyfq9k2vbeavga1xx8jbfmn", // Shot check mwj00da9
  "kx77wxvtbdnn9qvrq7sa9fgrxx8janzp", // Shot check mwj08rep
  "kx7bw8xjcjvh59aybhyysnkprs8jbz95", // Shot check mwj09tyc
];
/**
 * Test companies people at Selestial made by hand, named by Selestial's owner for deletion on December 28, 2026. They have
 * real sign-ins, so what is checked is different: no active plan, and no client, visit, invoice or payment in them.
 */
export const NAMED_TEST_COMPANIES: string[] = [
  "kx799enyhcjqy9sfed7pac758x8kf2d4", // asdfasdf
  "kx768vvnkh26xeg8pbpnyx4g898m87jt", // Test OB Recruiter
  "kx79rz8vasmywc9qemg95j6r5x8mvjqy", // Rose Test Cleaning
];
/** What staff type to confirm. */
export const DELETE_TESTS_PHRASE = "DELETE TEST COMPANIES";
