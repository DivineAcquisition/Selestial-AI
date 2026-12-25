/**
 * The shared contract every Selestial workflow is described by (docs/workflows/02-capability-map.md §Contract).
 * One typed entry per workflow says who owns each effect, which permission gates it, which existing domain
 * function carries it out, what proves it happened and what happens when it is interrupted. The editor's
 * highlighting, the Test run's trace and the capability map are checked against it (catalog.test.ts), so they
 * cannot drift from the code that runs.
 *
 * A workflow here coordinates existing domain actions; it never adds a second way to send, assign or charge.
 * Pure: no reads, no writes.
 */
import type { Agent } from "../statuses";
import { APPLICATION_REMINDERS } from "./applicationReminders";
import { CALLOUT } from "./callout";
import { COMPLAINT_HANDLING } from "./complaint";
import { RETURN_OFFERS } from "./returnOffers";
import { QUOTE_FOLLOW_UP } from "./quoteFollowUp";

/** Who performs an effect: an agent through its own domain functions, a person, or Selestial itself (events, notices). */
export type Owner = Agent | "person" | "selestial";

export type StepKind = "trigger" | "agent" | "message" | "wait" | "person" | "end";

export type StepContract = {
  /** The step's id on the map (src/lib/app/dispatch-flows.ts) and in Test run traces (simulate.ts). Stable across versions. */
  id: string;
  kind: StepKind;
  owner: Owner;
  /** The permission (lib/permissionCatalog.ts) whose level decides whether it acts, asks first or stays off. */
  authority?: string;
  /** The existing function that performs it, as `path#export` from the convex folder. */
  handler: string;
  /** What proves it happened: a record or event a person can open. */
  evidence: string;
  /** What happens when it fails, or the process stops part-way. */
  recovery: string;
  /** What it can cost the company. Test runs cost nothing. */
  cost: "none" | "sms" | "email";
};

export type WorkflowContract = {
  key: string;
  agent: Agent;
  title: string;
  /** The real business event that starts it, and the function that records that event. */
  trigger: { event: string; handler: string };
  /** The plan feature or agent access it needs, in words. */
  entitlement: string;
  /** Where each setting is stored: the domain setting the agent already reads. */
  settings: Record<string, string>;
  steps: readonly StepContract[];
  /** Every way it ends without a person stepping in, in words. */
  stops: readonly string[];
  /** Who it can message, and how: for "which workflows can contact a customer" in chat. */
  reaches: { people: readonly ("customers" | "cleaners" | "applicants")[]; words: string };
};

/** "Cover a cleaner callout": Dispatch's cover sequence under the owner's published rule (docs/workflows/03-callout-cover.md). */
export const CALLOUT_CONTRACT: WorkflowContract = {
  key: CALLOUT,
  agent: "dispatch",
  title: "Cover a cleaner callout",
  trigger: { event: "coverage.opened", handler: "lib/dispatch/coverage.ts#openCoverageRequest" },
  entitlement: "Dispatch on the company's plan; Selestial Workflows switched on by Selestial staff (companies.workflows) to publish or run the rule.",
  settings: {
    offerMinutes: "companies.dispatchPolicy.backupOfferWindowMinutes, written through dispatchOps.saveDispatchRules",
    withinHours: "companies.coverRule.withinHours",
    maxAttempts: "companies.coverRule.maxAttempts",
    careUpdate: "companies.coverRule.careUpdate",
  },
  steps: [
    { id: "lost", kind: "trigger", owner: "dispatch", handler: "lib/dispatch/coverage.ts#openCoverageRequest", evidence: "A coverage request, one per lost assignment, pinned to the rule revision in force", recovery: "A repeated drop-out finds the request already open and adds nothing", cost: "none" },
    { id: "regular", kind: "end", owner: "dispatch", authority: "dispatch.send_replacement_offer", handler: "lib/dispatch/workflow.ts#coverJob", evidence: "Offers on the regular answer window", recovery: "Dispatch's sweep picks the visit up again", cost: "sms" },
    { id: "find", kind: "agent", owner: "dispatch", handler: "lib/dispatch/eligibility.ts#rankCleaners", evidence: "The ranked candidates in the cover event", recovery: "Read again at every step; nothing is cached", cost: "none" },
    { id: "approve", kind: "person", owner: "person", authority: "dispatch.run_backup_coverage", handler: "lib/approvalQueue.ts#requestApproval", evidence: "An approval in Approvals bound to the cleaner, visit and pay", recovery: "An undecided approval expires; the place is held for a person", cost: "none" },
    { id: "held", kind: "end", owner: "person", handler: "lib/dispatch/workflow.ts#coverJob", evidence: "The open cover task", recovery: "Stays open until a person acts", cost: "none" },
    { id: "offer", kind: "message", owner: "dispatch", authority: "dispatch.run_backup_coverage", handler: "lib/dispatch/offers.ts#placeOffer", evidence: "An offered assignment with its deadline, and the offer text in the outbox", recovery: "A text that cannot go out ends the offer without using an ask; quiet hours hold it and move the deadline", cost: "sms" },
    { id: "wait", kind: "wait", owner: "dispatch", handler: "assignments.ts#expireOne", evidence: "The assignment's answer, or its expiry at the deadline", recovery: "A wake-up at the deadline, with the 5-minute expiry sweep as the fallback", cost: "none" },
    { id: "covered", kind: "end", owner: "dispatch", handler: "lib/dispatch/assignmentState.ts#answerOffer", evidence: "An accepted assignment, checked again on acceptance; competing offers withdrawn; the request filled", recovery: "A late or second acceptance is refused", cost: "sms" },
    { id: "care", kind: "agent", owner: "customer-care", handler: "lib/dispatch/handoffs.ts#handOff", evidence: "One Care task with the draft for a person to review", recovery: "Once per request (careUpdateAt); without Care on the plan the draft goes to the Inbox for a person", cost: "none" },
    { id: "you", kind: "person", owner: "selestial", handler: "lib/notify/route.ts#notifyMembers", evidence: "The cover-unresolved notice naming each cleaner asked", recovery: "A notice is sent once per request; the cover task stays open", cost: "email" },
    { id: "hire", kind: "agent", owner: "recruiter", authority: "dispatch.request_urgent_hire", handler: "lib/dispatch/handoffs.ts#handOff", evidence: "A Recruiter task due by the visit's start", recovery: "One task per visit", cost: "none" },
    { id: "unresolved", kind: "end", owner: "person", handler: "lib/dispatch/coverage.ts#settleCoverage", evidence: "The request marked unresolved", recovery: "The cover task stays with a person; with no ask limit, Dispatch asks again if someone becomes eligible", cost: "none" },
    { id: "stopped", kind: "end", owner: "person", handler: "lib/dispatch/coverage.ts#settleCoverage", evidence: "The request cancelled or filled by hand; open offers withdrawn", recovery: "Nothing further is sent", cost: "none" },
  ],
  stops: ["Someone accepts and is verified", "The ask limit is reached or nobody is left to ask: the owner is alerted", "A person assigns someone by hand", "The visit is cancelled or completed, or its time has passed", "Selestial staff switch Workflows off: Dispatch covers as it did before"],
  reaches: { people: ["cleaners"], words: "Texts cleaners cover offers. It never messages the customer itself: with the Care update on, Care drafts the customer's update for a person to review and send." },
};

/** "Follow up a sent quote": Sales' reminder sequence under the owner's published rule (docs/workflows/04-quote-follow-up.md). */
export const QUOTE_CONTRACT: WorkflowContract = {
  key: QUOTE_FOLLOW_UP,
  agent: "sales",
  title: "Follow up a sent quote",
  trigger: { event: "quote.sent", handler: "lib/sales/agentQuotes.ts#markSent" },
  entitlement: "Sales on the company's plan; Selestial Workflows switched on by Selestial staff (companies.workflows) to publish or run the rule.",
  settings: {
    kinds: "companies.quoteRule.kinds",
    steps: "companies.quoteRule.steps",
    message: "companies.quoteRule.message",
  },
  steps: [
    { id: "quote", kind: "trigger", owner: "sales", authority: "sales.reply_and_quote", handler: "lib/sales/actions.ts#sendAction", evidence: "The quote marked sent, and the first reminder planned with the rule revision it follows", recovery: "Planning the same reminder twice plans it once (its key)", cost: "sms" },
    { id: "playbook", kind: "end", owner: "sales", handler: "lib/sales/agentFollowUps.ts#sequenceHours", evidence: "A reminder planned on the Playbook's quote timing, with no rule on it", recovery: "As any Playbook reminder", cost: "sms" },
    { id: "wait", kind: "wait", owner: "sales", handler: "lib/sales/agentFollowUps.ts#planFollowUp", evidence: "A scheduled reminder with its due time, reason and the rule revision it follows", recovery: "A wake-up at the due time (salesFollowUps.due); a reminder that came due is checked again before anything is written", cost: "none" },
    { id: "remind", kind: "message", owner: "sales", authority: "sales.follow_up", handler: "lib/sales/actions.ts#sendAction", evidence: "The reminder marked sent, in the wording its sequence was pinned with, the message in the outbox, the next reminder planned on the same revision; where AI writes part of it, the charge and the checked words with the reminder (workflowWriting.ts)", recovery: "One reminder per key: a second wake-up finds it handled; quiet hours hold the text. AI's words that fail the checks are not used: the fallback words go, with the reason kept", cost: "sms" },
    { id: "approve", kind: "person", owner: "person", authority: "sales.follow_up", handler: "lib/sales/actions.ts#routeAction", evidence: "A drafted follow-up in Approvals", recovery: "A draft that a reply or a change makes stale is withdrawn and never sent", cost: "none" },
    { id: "stopped", kind: "end", owner: "sales", handler: "lib/sales/agentFollowUps.ts#dueProblem", evidence: "The reminder stopped, with the reason kept", recovery: "Nothing further is sent", cost: "none" },
    { id: "you", kind: "end", owner: "person", handler: "lib/sales/actions.ts#sendAction", evidence: "The opportunity's next action set for a person after the last reminder", recovery: "Sales sends no more until a person decides", cost: "none" },
  ],
  stops: ["The customer replies, accepts, books or declines", "The quote is revised, withdrawn or expires", "The customer opts out", "A person takes over", "The last reminder goes: a person decides what happens next", "Selestial staff switch Workflows off: Sales follows its Playbook timing again"],
  reaches: { people: ["customers"], words: "Texts or emails a customer who was sent a quote, on the channel they used. Any reply from them, a complaint included, stops the next reminder." },
};

/** "Remind applicants to finish": Recruiter's link and reminders under the owner's published times (docs/workflows/05-application-reminders.md). */
export const APPLICATION_CONTRACT: WorkflowContract = {
  key: APPLICATION_REMINDERS,
  agent: "recruiter",
  title: "Remind applicants to finish",
  trigger: { event: "application.received", handler: "lib/recruiter/intake.ts#ingestMessage" },
  entitlement: "Recruiter on the company's plan, the Recruiter plan included; Selestial Workflows switched on by Selestial staff (companies.workflows) to publish or run the rule.",
  settings: {
    hours: "companies.applicationReminderRule.hours",
    message: "companies.applicationReminderRule.message",
  },
  steps: [
    { id: "arrives", kind: "trigger", owner: "recruiter", handler: "lib/recruiter/invitations.ts#routeApplication", evidence: "The application on file with its source, address and role, and the link prepared as a finding", recovery: "Routing the same application again does the one next thing; a second notification adds nothing", cost: "none" },
    { id: "send_link", kind: "person", owner: "person", authority: "recruiter.send_invitation", handler: "recruiterFindings.ts#send", evidence: "The prepared link in Recruiter's findings, sent when a person chooses Send", recovery: "A prepared link that went stale can no longer be sent", cost: "none" },
    { id: "link", kind: "message", owner: "recruiter", authority: "recruiter.send_invitation", handler: "lib/recruiter/invitations.ts#sendInvitation", evidence: "The invitation in the outbox; once accepted, the application invited and pinned to the reminder revision it follows", recovery: "One invitation per application unless a person sends it again; sending hours hold it", cost: "email" },
    { id: "wait", kind: "wait", owner: "recruiter", handler: "lib/recruiter/invitations.ts#followUpSweep", evidence: "The reminder finding scheduled for its due time, and the revision the application follows", recovery: "The sweep runs every half hour and reads the application again each time", cost: "none" },
    { id: "send_reminder", kind: "person", owner: "person", authority: "recruiter.follow_up", handler: "recruiterFindings.ts#send", evidence: "The prepared reminder in Recruiter's findings", recovery: "A reminder that went stale (they finished, asked, withdrew) can no longer be sent", cost: "none" },
    { id: "remind", kind: "message", owner: "recruiter", authority: "recruiter.follow_up", handler: "lib/recruiter/invitations.ts#sendFollowUp", evidence: "The reminder in the outbox under its own key, in the wording the application was invited under, counted once the email service accepts it; where AI writes part of it, the charge and the checked words on the finding (workflowWriting.ts)", recovery: "One reminder per key; sending hours hold it, and it is checked again at the moment it goes. AI's words that fail the checks are not used: the fallback words go, with the reason kept", cost: "email" },
    { id: "finished", kind: "end", owner: "person", handler: "applicantPages.ts#submit", evidence: "The submitted application, read against the role's requirements, as a decision for a person", recovery: "Any reminder still waiting is refused at the moment it would go", cost: "none" },
    { id: "stopped", kind: "end", owner: "recruiter", handler: "lib/recruiter/outbox.ts#sendProblem", evidence: "The reminder not sent, with the reason kept on the message", recovery: "Nothing further is sent", cost: "none" },
    { id: "you", kind: "end", owner: "person", handler: "lib/recruiter/invitations.ts#followUpSweep", evidence: "A task for a person: not finished after the last reminder, or the link closed", recovery: "Silence is never a rejection; a person decides", cost: "none" },
  ],
  stops: ["The applicant finishes the form: a person decides who advances", "They withdraw, or ask not to be contacted", "They ask a question: reminders wait until it is answered", "A person takes the application over", "The role closes or the link closes", "The last reminder goes: a person decides what happens next", "Selestial staff switch Workflows off: Recruiter follows its Playbook reminder times again"],
  reaches: { people: ["applicants"], words: "Emails applicants the application link and reminders (by text only if they agreed to texts). It never messages customers." },
};

/** "Handle a client's complaint": Care's acknowledgment and promised updates under the owner's schedule (docs/workflows/12-complaint-handling.md). */
export const COMPLAINT_CONTRACT: WorkflowContract = {
  key: COMPLAINT_HANDLING,
  agent: "customer-care",
  title: "Handle a client's complaint",
  trigger: { event: "care_request.opened", handler: "lib/clientCare/requests.ts#openRequest" },
  entitlement: "Customer Care on the company's plan; Selestial Workflows switched on by Selestial staff (companies.workflows) to publish or run the rule.",
  settings: {
    waits: "companies.complaintRule.waits",
    seriousHours: "companies.complaintRule.seriousHours",
  },
  steps: [
    { id: "reported", kind: "trigger", owner: "customer-care", handler: "lib/clientCare/workflows.ts#advance", evidence: "The Care request, read as a complaint, with the client's words and the visit it is about", recovery: "Working the same request again does the one next thing; a second message adds to it", cost: "none" },
    { id: "acknowledge", kind: "message", owner: "customer-care", authority: "care.complaint_intake", handler: "lib/clientCare/steps.ts#routeStep", evidence: "The complaint step done, its message in the outbox, and the request pinned to the revision of the update schedule it follows", recovery: "One step per request version (its key); quiet hours hold the text. A step that fails leaves the request with a person", cost: "sms" },
    { id: "approve", kind: "person", owner: "person", authority: "care.complaint_intake", handler: "lib/clientCare/steps.ts#carryOut", evidence: "The prepared step in Approvals, bound to the request version", recovery: "A step a later message makes stale is re-checked and never carried out on the old version", cost: "none" },
    { id: "review", kind: "agent", owner: "retention", handler: "lib/retention/recovery.ts#openRecovery", evidence: "The Retention recovery case linked to the request, with Quality's review of the visit", recovery: "One case per concern: a second complaint about the same visit adds to it", cost: "none" },
    { id: "owner", kind: "person", owner: "person", handler: "lib/clientCare/requests.ts#moveRequest", evidence: "The request marked urgent and waiting on the Owner, with Care's finding that it is serious", recovery: "Stays with the Owner until they act", cost: "none" },
    { id: "wait", kind: "wait", owner: "customer-care", handler: "lib/clientCare/workflows.ts#followThrough", evidence: "The update promised to the client and when Care looks again (nextCheckAt)", recovery: "Care's sweep reads the request again at that time; nothing is cached", cost: "none" },
    { id: "check_in", kind: "message", owner: "customer-care", authority: "care.send_update", handler: "lib/clientCare/workflows.ts#followThrough", evidence: "The check-in in the outbox under its own key, and the next update promised", recovery: "One check-in per promise (its key); quiet hours hold the text", cost: "sms" },
    { id: "wrote_again", kind: "agent", owner: "customer-care", handler: "lib/retention/cases.ts#addEntry", evidence: "The client's words added to the recovery case as evidence", recovery: "The promised update stays as it was", cost: "sms" },
    { id: "held", kind: "agent", owner: "retention", handler: "lib/retention/concerns.ts#openConcernsFor", evidence: "The return offer back to prepared, with the reason", recovery: "The same offer can be submitted again once the concern is resolved", cost: "none" },
    { id: "resolved", kind: "end", owner: "person", handler: "lib/clientCare/requests.ts#resolveRequest", evidence: "The recovery case closed and the request resolved, with the outcome", recovery: "A person confirms the client knows the outcome", cost: "none" },
    { id: "stopped", kind: "end", owner: "person", handler: "lib/clientCare/requests.ts#moveRequest", evidence: "The request held by a person, or the client's opt-out kept", recovery: "Care sends nothing by itself until a person hands it back", cost: "none" },
    { id: "you", kind: "end", owner: "person", handler: "lib/clientCare/workflows.ts#followThrough", evidence: "The request waiting on the Owner: the review is taking longer than promised", recovery: "Care sends no more updates; a person decides what to tell the client", cost: "none" },
  ],
  stops: ["Quality and Retention finish the review: a person tells the client the outcome", "The client asks not to be contacted", "A person takes the request over", "The last promised update passes: a person decides what to tell the client", "Selestial staff switch Workflows off: Care follows its Playbook update interval again"],
  reaches: { people: ["customers"], words: "Texts or emails a client who complained, on the channel they used: the acknowledgment and the promised updates. It never states findings, fault or refunds, and holds any return offer until the complaint is resolved." },
};

/** "Invite former customers back": Retention's daily return offers under the owner's rule (docs/workflows/13-return-offers.md). */
export const RETURN_OFFER_CONTRACT: WorkflowContract = {
  key: RETURN_OFFERS,
  agent: "retention",
  title: "Invite former customers back",
  trigger: { event: "retention.daily", handler: "retentionWork.ts#sweep" },
  entitlement: "Retention on the company's plan; Selestial Workflows switched on by Selestial staff (companies.workflows) to publish or run the rule.",
  settings: {
    afterDays: "companies.returnOfferRule.afterDays",
    perWeek: "companies.returnOfferRule.perWeek",
    followUpDays: "companies.returnOfferRule.followUpDays",
  },
  steps: [
    { id: "daily", kind: "trigger", owner: "retention", handler: "retentionWork.ts#sweep", evidence: "One return_offers run per company per local day (retentionRuns, its key)", recovery: "A second sweep the same day finds the run already queued; a run that stops is retried", cost: "none" },
    { id: "eligible", kind: "agent", owner: "retention", handler: "lib/retention/relationships.ts#prepareWorkflowOffers", evidence: "The former customers read with why each is eligible or not, oldest last service first, within the week's allowance", recovery: "Read again every day; nothing is cached", cost: "none" },
    { id: "offer", kind: "message", owner: "retention", authority: "retention.reactivation_offer", handler: "lib/retention/relationships.ts#prepareReturnFor", evidence: "A Re-engagement case pinned to the revision, with the offer in Retention's standard words", recovery: "One case per customer per day (its key); a customer already asked in 90 days is not asked again", cost: "sms" },
    { id: "approve", kind: "person", owner: "person", authority: "retention.reactivation_offer", handler: "lib/retention/actions.ts#submitAction", evidence: "The offer in Approvals, whatever the permission says, with its exact words", recovery: "Undecided, nothing is sent and the case stays open for a person", cost: "none" },
    { id: "held", kind: "agent", owner: "retention", handler: "lib/retention/concerns.ts#openConcernsFor", evidence: "The offer back to prepared, with the open concern or complaint named", recovery: "The same offer can be submitted again once the concern is resolved", cost: "none" },
    { id: "wait", kind: "wait", owner: "retention", handler: "lib/retention/recovery.ts#closeQuiet", evidence: "The case waiting on the customer until its due time", recovery: "Retention's upkeep reads the case again every ten minutes", cost: "none" },
    { id: "follow_up", kind: "message", owner: "retention", authority: "retention.reactivation_offer", handler: "lib/retention/recovery.ts#followUpOffer", evidence: "One follow-up on the same case, in Approvals", recovery: "Never a second follow-up (its key)", cost: "sms" },
    { id: "returned", kind: "end", owner: "retention", handler: "lib/retention/cases.ts#closeCase", evidence: "The case closed as reactivated when a service is completed after the offer", recovery: "A person can reopen the conversation", cost: "none" },
    { id: "replied", kind: "end", owner: "person", handler: "lib/retention/recovery.ts#followUpOffer", evidence: "The case waiting on a person: the customer wrote after the offer", recovery: "Retention sends nothing more on this offer; a person reads their answer and replies", cost: "none" },
    { id: "no_answer", kind: "end", owner: "retention", handler: "lib/retention/recovery.ts#closeQuiet", evidence: "The case closed as no response", recovery: "They are not asked again for 90 days", cost: "none" },
  ],
  stops: ["The customer answers", "A service is completed for them", "The customer asks not to be contacted", "A person declines the offer in Approvals", "Nobody answers after the last message: the case closes as no response", "Selestial staff switch Workflows off: Retention prepares no offer by itself"],
  reaches: { people: ["customers"], words: "Texts or emails former customers Retention may contact for marketing, after a person approves each message: one return offer in Retention's standard words, and at most one follow-up. It names no price or discount and is held while a concern or complaint is open." },
};

export const CONTRACTS: readonly WorkflowContract[] = [CALLOUT_CONTRACT, QUOTE_CONTRACT, APPLICATION_CONTRACT, COMPLAINT_CONTRACT, RETURN_OFFER_CONTRACT];
