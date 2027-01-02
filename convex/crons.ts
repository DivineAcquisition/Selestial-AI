import { cronJobs } from "convex/server";

import { internal } from "./_generated/api";

const crons = cronJobs();

// Launch: a step whose worker went away, and a drawing that stopped, are started again.
crons.interval("launch: pick up stalled steps and waits", { minutes: 3 }, internal.launch.sweep, {});
crons.interval("launch: restart stalled marketing drafts", { minutes: 10 }, internal.launchCreative.sweep, {});

// Deadlines are kept by the system, not by a page someone has open.
crons.interval("file intake: retry stuck checks, delete old quarantined files", { hours: 1 }, internal.fileChecks.sweep, {});
crons.interval("drafts: delete unsaved edits kept longer than 14 days", { hours: 24 }, internal.drafts.purge, {});
crons.interval("received email: restart stalled processing, remove content past retention", { hours: 1 }, internal.emailInbound.sweep, {});
crons.interval("single sign-on: tell Owners whose certificate is ending", { hours: 24 }, internal.singleSignOn.certificates, {});
crons.interval("custom email domains: read verification from the email service", { hours: 1 }, internal.emailDomains.sweep, {});
crons.interval("team pay: autopay paydays an Owner authorized (off unless ACH_AUTOPAY is on)", { minutes: 5 }, internal.payAutopay.sweep, {});
crons.interval("team pay: open the review reminder when a review day comes (never pays)", { hours: 1 }, internal.payRelease.remindSweep, {});
crons.interval("expire unanswered offers", { minutes: 5 }, internal.assignments.expireDue, {});
crons.interval("expire undecided approvals", { minutes: 15 }, internal.approvals.expireDue, {});
crons.interval("objectives: re-read due objectives from the records (catches missed events and deadlines)", { minutes: 15 }, internal.objectives.sweep, {});
crons.interval("setup records its later milestones", { hours: 1 }, internal.setupProgress.catchUp, {});

// Dispatch looks over the coming days for visits that still have no cleaner.
crons.interval("dispatch looks for uncovered visits", { minutes: 15 }, internal.dispatch.sweep, {});

// The day of service: reminders that are due, arrivals that are overdue, visits running over.
crons.interval("dispatch watches the day of service", { minutes: 5 }, internal.dispatchOps.monitor, {});

// Finance: card payments and refunds still in flight are read back from Stripe when its notification is late,
// and payments a customer started and abandoned are stopped. Nothing is ever charged or refunded again here.
crons.interval("finance reconciles payments with Stripe", { minutes: 10 }, internal.financeStripe.reconcile, {});
crons.interval("QuickBooks: copy what changed on invoices", { minutes: 10 }, internal.quickbooksSync.sweep, {});
crons.interval("finance reconciles payments with Square", { minutes: 10 }, internal.financeSquarePay.reconcile, {});
crons.interval("finance collects agreed balances a finished visit's own run missed", { hours: 1 }, internal.financeAutopay.sweep, {});
crons.interval("finance looks at card holds whose own alarm was lost", { minutes: 10 }, internal.paymentHolds.sweep, {});
crons.interval("finance reads card forms customers left open", { minutes: 10 }, internal.cardForms.sweep, {});
crons.interval("finance refreshes Square authorizations", { hours: 12 }, internal.financeSquare.sweep, {});
// Finance: Selestial prepares the payment reminders each open invoice is due for. It prepares only; a person approves every send.
crons.interval("finance prepares payment reminders", { hours: 1 }, internal.financeMessages.sweep, {});
// Finance: completed jobs get each cleaner's earnings worked out. Nothing is approved or paid here.
crons.interval("finance works out team earnings", { minutes: 15 }, internal.teamPay.sweep, {});

// A text whose send started and never finished is marked unconfirmed, never quietly sent again.
crons.interval("find sends that never finished", { minutes: 5 }, internal.messaging.sweepStuck, {});
// Work whose job died (convex/stuckWork.ts): each is asked for again while it is still wanted, or closed with a reason and handed to a person.
crons.interval("find work whose job stopped part way", { minutes: 10 }, internal.stuckWork.sweep, {});
// A message still waiting long past its time lost the job that was to send it: tried again within the hour, never later.
crons.interval("find messages whose send was lost", { minutes: 5 }, internal.messaging.sweepWaiting, {});
// Possibly hiring-related mail nobody decided on keeps its sender and subject for 14 days, then only its id.
crons.interval("recruiter clears undecided possibly-hiring mail", { hours: 1 }, internal.recruiterPossible.expire, {});
// One summary an hour of what Recruiter found, never a notice per email; and its run records kept 30 days.
crons.interval("recruiter summarizes new applicants", { hours: 1 }, internal.recruiter.summaries, {});
crons.interval("recruiter drops old inbox run records", { hours: 24 }, internal.recruiterInbox.pruneRuns, {});
// The Monday summary at 7 AM company time, and reminders two hours before a proposal's deadline.
crons.interval("notices: weekly summary and approval reminders", { hours: 1 }, internal.notifications.hourly, {});

// A company's data export can be downloaded for a day; then its file is deleted.
crons.interval("expire company data exports", { minutes: 15 }, internal.dataRights.expireExports, {});

// The log of what outside assistants asked for is kept 30 days (convex/lib/mcp/access.ts).
crons.daily("assistants: delete old call records", { hourUTC: 9, minuteUTC: 13 }, internal.mcpAccess.purge, {});

// Requests to Selestial and deletion records are kept three years after they close (Privacy notice).
crons.daily("delete requests and deletion records past retention", { hourUTC: 7, minuteUTC: 17 }, internal.retention.purge, {});

// Recruiter: the hiring inbox, reminders that are due, interviews coming up, and records past their retention date.
crons.interval("recruiter reads the hiring inboxes", { minutes: 10 }, internal.recruiterInbox.sweep, {});
crons.interval("recruiter follows up on unfinished applications", { minutes: 30 }, internal.recruiter.followUps, {});
// Applicant Brief: a file whose reading stopped is marked to try again; one left waiting is scheduled again; an import
// nobody finished for 30 days is dropped with its files.
crons.interval("recruiter recovers applicant file readings", { minutes: 5 }, internal.applicantBriefs.sweep, {});
crons.interval("recruiter gives up on a reply whose drafting was lost", { minutes: 10 }, internal.recruiterDrafts.sweep, {});
crons.interval("recruiter sends interview reminders", { minutes: 15 }, internal.recruiter.interviewReminders, {});
crons.interval("recruiter removes applicant details past retention", { hours: 24 }, internal.recruiter.retention, {});

// Recruiter's hiring paths (docs/recruiter/15-screening-and-hiring-path.md): applications whose next look has come, and
// permissions that ran out. Does nothing where no Owner approved a path. The applicant search copy: built where it isn't
// whole, and checked against the records a batch at a time.
crons.interval("recruiter moves approved hiring paths along", { minutes: 5 }, internal.hiringPath.sweep, {});
crons.interval("recruiter sends agreements an Owner signed ahead", { minutes: 15 }, internal.hiringAgreement.sweep, {});
crons.daily("recruiter looks over each role's applicants", { hourUTC: 14, minuteUTC: 37 }, internal.screeningRules.watchAll, {});
crons.interval("recruiter checks the applicant search copy", { hours: 1 }, internal.applicantSearch.sweep, {});

// The agent runtime (convex/agents): a run whose worker stopped is closed honestly, and once a day the sweeps that
// look for work no event announces, only where the Owner turned the runtime on.
crons.interval("agent runtime closes stalled runs", { minutes: 5 }, internal.agents.runtime.loop.sweep, {});
// Agents working together (convex/agents/collab): deadlines, answers a crash left undelivered, and watches past their time.
crons.interval("agents working together: deadlines and repair", { minutes: 5 }, internal.agents.collab.deliver.sweep, {});
crons.interval("agents working together: watches", { minutes: 15 }, internal.agents.collab.subscriptions.expire, {});
crons.daily("agents working together: old conversations go", { hourUTC: 8, minuteUTC: 41 }, internal.agents.collab.erase.purge, {});
crons.daily("agent runtime daily sweeps", { hourUTC: 15, minuteUTC: 23 }, internal.agents.triggers.schedule.daily, {});

// Situational awareness (convex/intelligence): demand against capacity for the next two weeks, per company with work
// ahead. Deterministic, no model; one open situation per company, resolved when the days fit again.
crons.interval("intelligence checks demand against capacity", { hours: 3 }, internal.intelligence.api.sweep, {});
// Continuous improvement: what people did with agents' work becomes proposals for staff, and shadow experiments are
// tallied and stopped when a guardrail trips (convex/intelligence/improvementJobs.ts). Recommends only.
crons.interval("intelligence reviews what people did with agents' work", { hours: 6 }, internal.intelligence.api.review, {});
// Verified outcomes: an action whose window ended with no evidence closes as not achieved, in plain words
// (convex/intelligence/outcomes.ts). Reads and writes only outcome records.
crons.interval("intelligence closes outcome windows", { hours: 1 }, internal.intelligence.api.closeOutcomes, {});
// Shared situation detectors: inquiries waiting, quotes unanswered, visits without a cleaner, complaints before a visit
// and more, read from each lane's own records (convex/intelligence/detectors.ts). Observes only.
crons.interval("intelligence detects situations across lanes", { hours: 2 }, internal.intelligence.api.detectSweep, {});

// Company Chat: a response whose worker stopped reporting is closed honestly instead of spinning forever.
crons.interval("chat closes interrupted responses", { minutes: 2 }, internal.chatRuns.sweep, {});
// Configuration plans whose executor stopped answering: a lapsed step is put back (it was rolled back) and the plan goes on.
crons.interval("configuration plans pick up stalled steps", { minutes: 2 }, internal.configurationPlans.sweep, {});

// Services: what a company still had in the old Settings list is copied into Services. It finds nobody once all are done.
crons.interval("services: copy old Settings lists into Services", { hours: 1 }, internal.services.moveOldLists, {});

// Agreements: signing requests past their expiry are closed, renewal dates open a task for a person (never a renewal), and abandoned uploads are removed.
crons.interval("find agreements whose send was lost", { minutes: 10 }, internal.agreementSigning.sweepWaiting, {});
crons.interval("expire agreement signing requests", { minutes: 30 }, internal.agreementSigning.sweep, {});
crons.daily("remind about agreement renewals and expiries", { hourUTC: 13, minuteUTC: 11 }, internal.agreementRenewals.sweep, {});
// Service plans keep their visits booked about four weeks ahead.
crons.daily("service plans book their visits ahead", { hourUTC: 10, minuteUTC: 47 }, internal.servicePlans.bookAll, {});
crons.daily("service plans charged by the month bill the month that begins", { hourUTC: 13, minuteUTC: 23 }, internal.servicePlans.billMonths, {});
// Property prices: two weeks before a review or end date the Owner gets a task; past an end date it is marked ended.
crons.daily("remind about property price review and end dates", { hourUTC: 12, minuteUTC: 23 }, internal.propertyPrices.sweep, {});
crons.daily("remove abandoned agreement uploads", { hourUTC: 8, minuteUTC: 29 }, internal.agreementFiles.cleanup, {});
// Creative Studio: a generation whose worker went quiet is followed again (video) or reported (image), never resent.
crons.interval("creative studio follows up quiet generations", { minutes: 5 }, internal.media.sweep, {});
crons.interval("creative sets: holds, renders and lost steps", { minutes: 5 }, internal.creativeProduction.sweep, {});
crons.interval("creative sets: premium requests whose cost is still open", { hours: 1 }, internal.higgsfieldJobs.reconcile, {});
// Billing: settlements that failed are retried, holds left behind by stopped work are released, and work that never reported back is closed.
crons.interval("billing settles and recovers AI work", { minutes: 5 }, internal.billing.sweep, {});
// Selestial's own conversion events to Meta: retries that are due, sends interrupted mid-flight, held events once delivery is on.
crons.interval("acquisition: reconcile iClosed calls and contacts", { minutes: 15 }, internal.iclosedSync.reconcile, {});
crons.interval("acquisition: booking-incomplete grace period", { minutes: 10 }, internal.prospects.bookingIncompleteSweep, {});
// A cleaning company's own HighLevel (shared by its agents): catch what webhooks missed, look for late transcriptions.
crons.interval("highlevel: read connected sub-accounts", { minutes: 10 }, internal.highlevelSync.sweep, {});
// And once a day, what each sub-account allows and its name and number (convex/highlevel.ts `check`).
crons.daily("highlevel: check connected sub-accounts", { hourUTC: 11, minuteUTC: 7 }, internal.highlevel.checkSweep, {});
crons.interval("acquisition: GoHighLevel sync retries", { minutes: 5 }, internal.prospects.syncSweep, {});
crons.interval("acquisition: Selestial-sent prospect messages", { minutes: 5 }, internal.prospects.messageSweep, {});
// Growth (docs/growth/00-architecture.md): Selestial's own acquisition messages, journeys, lifecycle and MRR ledger.
crons.interval("growth: deliver due messages and settle stuck sends", { minutes: 5 }, internal.growthInbox.sweep, {});
crons.interval("growth: run due journey steps", { minutes: 5 }, internal.growthJourneys.kick, {});
crons.interval("growth: observe paid accounts' onboarding, migration and activation", { hours: 1 }, internal.growthLifecycle.sweep, {});
crons.daily("growth: record changes in recurring revenue", { hourUTC: 6, minuteUTC: 17 }, internal.growthRevenue.mrrSweepAll, {});
// Booked sales calls (docs/sales/demo-follow-up.md): late or interrupted messages, calls with no outcome recorded, and old records.
crons.interval("demo follow-up: settle due messages", { minutes: 5 }, internal.demoSequence.sweep, {});
crons.daily("demo follow-up: delete old records", { hourUTC: 8, minuteUTC: 41 }, internal.demoSequence.purge, {});
// Product news (docs/releases/00-runbook.md): reads the public changelog for what is approved, drafts the digests an admin
// asked for, and settles sends that lost their worker. With nothing approved and no digest turned on it does nothing.
crons.interval("release notes: check what is approved, draft digests, settle sends", { minutes: 5 }, internal.releaseWorker.tick, {});
crons.daily("release notes: delete old delivery addresses", { hourUTC: 8, minuteUTC: 53 }, internal.releaseWorker.purge, {});
crons.interval("meta conversions outbox", { minutes: 10 }, internal.metaConversions.sweep, {});
crons.interval("gohighlevel trial funnel tracking", { minutes: 5 }, internal.ghlTracking.sweep, {});
crons.interval("gohighlevel demo video watch progress", { minutes: 5 }, internal.demoVideo.sweep, {});
// Prospector's watches (docs/prospector/07-watches.md): the ones an Owner turned on, when their next look is due.
crons.interval("prospector watches take their next look", { hours: 1 }, internal.prospectorWatches.sweep, {});
// Marketing reads what Google and Meta report for launched campaigns (read-only calls), and reviews each one weekly.
// The sweep publishes posts at their scheduled time (each checked again first) and pauses a campaign Selestial runs
// when its ad-spend authorization ends or its emergency stop or limits trip (docs/marketing/02-execution.md).
crons.interval("marketing reads reported results", { hours: 6 }, internal.marketingReviews.readSweep, {});
crons.interval("marketing reads connected Meta ad accounts", { hours: 6 }, internal.marketingAdCampaigns.sweep, {});
crons.interval("marketing finishes Meta leads that were stopped", { minutes: 10 }, internal.marketingLeadDelivery.sweep, {});
crons.interval("marketing looks for Meta leads that never arrived", { hours: 1 }, internal.marketingLeadDelivery.reconcileSweep, {});
crons.interval("marketing conversion feedback the Owner turned on", { minutes: 15 }, internal.marketingConversions.sweep, {});
crons.weekly("marketing weekly campaign reviews", { dayOfWeek: "monday", hourUTC: 14, minuteUTC: 23 }, internal.marketingReviews.weeklySweep, {});
crons.interval("marketing publishes scheduled posts and enforces ad-spend limits", { minutes: 5 }, internal.marketingExecution.sweep, {});
// Prospector: a research batch whose worker vanished, or that waited on a source or a limit, goes on; open charges a vanished worker left are released.
crons.interval("prospector research batches recover", { minutes: 10 }, internal.prospectorWork.sweep, {});
// Prospector's emails that are due, inside each recipient's sending hours and the mailbox's daily limit.
crons.interval("prospector outreach sends", { minutes: 5 }, internal.prospectorSend.tick, {});

// Prospector campaigns the Owner set to "Keep finding matches": at most one bounded search a week each.
crons.interval("prospector campaigns keep finding matches", { hours: 6 }, internal.prospectorCampaigns.keepFinding, {});

// Walkthrough and quote requests from Prospector links whose routing to Sales didn't finish.
crons.interval("prospector link requests retry routing", { minutes: 5 }, internal.prospectorPublic.retry, {});
// Replies to Prospector's emails that reached the outreach mailbox itself, and mail servers' bounce notices.
crons.interval("prospector reads replies in outreach mailboxes", { minutes: 10 }, internal.prospectorInbox.sweep, {});
crons.interval("unpaid plans: lock on day 7, stop systems 7 days later", { hours: 1 }, internal.billingLock.sweep, {});
crons.interval("plan payments: check processing and unconfirmed payments with Stripe", { minutes: 15 }, internal.billingWorkspace.reconcilePayments, {});
// The early-user offer: unpaid reservations give their place back, the one reminder 30 days before, and the move to $349 at month 12.
crons.interval("early-user offer: reservations, reminder and month-12 move", { hours: 1 }, internal.earlyOffer.sweep, {});
crons.interval("retention offers: confirm discounts Stripe didn't answer about", { hours: 1 }, internal.cancellation.sweep, {});
crons.interval("Recruiter introductory month: abandoned checkouts and the move to $69", { hours: 1 }, internal.recruiterOffer.sweep, {});
// A partner payout whose answer never came, or whose send was cut off: looked up at Stripe, and sent once if it never was.
crons.interval("partner payouts: finish the ones left part way", { hours: 1 }, internal.partners.sweepPayouts, {});
// Founding Partner grants: the one reminder 30 days before the complimentary months end, and ending the plan at the end (no charge).
crons.interval("founding partner grants: reminder and end of complimentary access", { hours: 1 }, internal.foundingPartners.sweep, {});
crons.interval("messaging charges settle and recover", { minutes: 5 }, internal.messagingBilling.sweep, {});
crons.interval("texting number monthly fees", { hours: 6 }, internal.texting.chargeNumbers, {});
// Telnyx callbacks can be lost: a registration the carriers are working on is checked if it has been quiet for six hours.
crons.interval("texting registrations reconcile", { minutes: 30 }, internal.texting.reconcile, {});
// An approved registration can later be suspended by the carriers; texts stop until it is restored.
crons.interval("texting registrations still approved", { hours: 24 }, internal.texting.checkAllActive, {});

// Google: the job worker, calendar sync and watches, reviews, Local Services leads, conversions, drive times and Gmail watches.
crons.interval("google works its queue", { minutes: 1 }, internal.googleWork.tick, {});
crons.interval("google calendar sync and watches", { minutes: 10 }, internal.googleCalendar.sweep, {});
crons.interval("google business profile reviews", { minutes: 60 }, internal.googleBusiness.sweep, {});
crons.interval("google local services leads", { minutes: 15 }, internal.googleAds.sweepLocalServices, {});
crons.interval("google conversions for booked jobs", { minutes: 30 }, internal.googleAds.sweepConversions, {});
crons.interval("google ads results by campaign", { hours: 6 }, internal.googleAds.sweepResults, {});
crons.interval("google drive times for coming visits", { minutes: 30 }, internal.googleRoutes.sweep, {});
crons.daily("renew gmail push watches", { hourUTC: 9, minuteUTC: 41 }, internal.recruiterGmailWatch.sweep, {});

// Cleaners: routine follow-ups (each re-checked before it goes) and requirements that pass their validity.
crons.interval("cleaners follow-ups", { minutes: 30 }, internal.cleanerFollowUps.sweep, {});
crons.interval("cleaners requirements that expire", { minutes: 60 }, internal.requirements.expireDue, {});
// Booking Experiences: holds that ended, and sessions customers walked away from.
crons.daily("referrals: thank whoever sent a customer whose visit is settled", { hourUTC: 14, minuteUTC: 11 }, internal.bookingOps.settleReferrals, {});
crons.interval("bookings let go of ended holds", { minutes: 5 }, internal.bookingOps.sweep, {});

// A migration import whose background step stopped picks up from its last checkpoint (convex/migration.ts).
crons.interval("migration imports resume after an interruption", { minutes: 2 }, internal.migration.sweep, {});

// Sales: lapsed holds and Dispatch handoffs that need another try; recurring plans made to their horizon.
crons.interval("sales bookings sweep", { minutes: 10 }, internal.bookings.sweep, {});
crons.interval("recurring plans make their visits", { hours: 6 }, internal.plans.sweep, {});
crons.interval("proposals past their expiry", { hours: 1 }, internal.proposals.sweep, {});
// Walkthrough readings and dictated notes whose worker stopped: closed, their credits released, their recording deleted.
crons.interval("walkthrough readings that stopped", { minutes: 15 }, internal.commercialReading.sweep, {});
crons.interval("building shifts that are close and still short", { minutes: 15 }, internal.commercialFacilities.sweep, {});
crons.interval("contract fees and renewals that are due", { hours: 6 }, internal.commercialBilling.sweep, {});
crons.interval("contract response and resolution times", { minutes: 5 }, internal.commercialCommitments.sweep, {});
crons.interval("bid calculator numbers nobody continued", { hours: 1 }, internal.commercialHandoff.sweep, {});
crons.interval("sales follow-up reminders", { minutes: 30 }, internal.pipeline.sweep, {});
// The Sales agent: runs that never finished, overdue next steps, expired quotes, and reminders whose timer was lost.
crons.interval("sales agent picks up what a missed trigger left", { minutes: 5 }, internal.salesAgent.sweep, {});

// Retention: reconciles plans, visits, billing and agreements; reads back handoffs; closes questions nobody answered; retries unfinished work.
// Quality: reviews, requests and corrections waiting on someone, retries with backoff, and work that can resume.
crons.interval("quality keeps its work moving", { minutes: 10 }, internal.qualityWork.sweep, {});
// Quality: calls, texts and late transcripts from a connected phone platform, when the Owner turned reading on.
crons.interval("quality reads the connected phone platform", { minutes: 10 }, internal.qualityComms.sweep, {});
crons.interval("retention reconciles and follows through", { minutes: 10 }, internal.retentionWork.sweep, {});
// Only inboxes connected for Care & Retention, and only where the Owner turned reading on.
// The Care & Retention inbox is read for Care since November 25, 2026 (docs/care/00-architecture.md).
crons.interval("client care reads customer replies in care inboxes", { minutes: 10 }, internal.retentionInbox.sweep, {});
// Care: runs whose worker died, requests due a follow-up or a promised update.
crons.interval("client care keeps its requests moving", { minutes: 5 }, internal.clientCareWork.sweep, {});
// Selestial Workflows: one-setting tests end by themselves when the change does clearly worse, after their full
// length, or when their revision is no longer live (docs/workflows/15-one-setting-tests.md).
crons.daily("workflow tests: guardrails and endings", { hourUTC: 9, minuteUTC: 43 }, internal.workflowsTests.guard, {});

// Activation: steps whose worker never reported back are retried or failed, running batches get their next
// tick, and blocked first work is checked again. Each step is re-checked before it runs; nothing runs twice.
// Company setup: a plan bought from setup whose confirmation never arrived is asked about again; a paid build whose worker vanished goes on.
crons.interval("setup purchases reconcile with billing", { minutes: 5 }, internal.setup.sweepAttempts, {});
crons.interval("activation recovers and resumes first work", { minutes: 5 }, internal.activation.sweep, {});
crons.interval("Recruiter setup resumes prepared work", { minutes: 5 }, internal.recruiterOnboarding.sweep, {});
crons.interval("business setup recovers interrupted preparation", { minutes: 5 }, internal.configure.sweep, {});

// Operations: each monitoring check runs on its own schedule (convex/lib/operations/detectors.ts). Checks read
// records through indexes only and never call a provider or a model; what they find becomes an incident.
crons.interval("operations checks find and verify incidents", { minutes: 5 }, internal.operations.tick, {});
// Staff alerts go out grouped: one message per staff member with everything waiting (convex/lib/operations/alerts.ts).
crons.interval("operations alerts reach staff", { minutes: 5 }, internal.operations.sendStaffAlerts, {});
// Help & Support (docs/support/00-architecture.md): replies and email waiting on staff, grouped; new requests go at once.
crons.interval("support alerts reach staff", { minutes: 5 }, internal.supportMail.sendStaffAlerts, {});
// The email support agent (convex/supportEmailAgent.ts): lost turns, check-ins, silence and overdue handoffs. Nothing is due while it has no cases.
crons.interval("support email agent does what is due", { minutes: 5 }, internal.supportEmailAgent.sweep, {});
crons.interval("support files past their time are removed", { hours: 24 }, internal.supportMail.sweep, {});
// The support assistant: answers whose worker stopped are closed; conversations nobody escalated go after 90 days.
crons.interval("support assistant closes interrupted answers", { minutes: 2 }, internal.supportAssistant.sweep, {});
crons.interval("support assistant conversations past 90 days are removed", { hours: 24 }, internal.supportAssistant.purge, {});
// Selestial's own website, asked from here (convex/siteWatch.ts). Vercel asks the same of this backend (src/app/api/watch).
crons.interval("the website answers", { minutes: 5 }, internal.siteWatch.probe, {});
// Selestial's own Telnyx account, read only: the key still works, Telnyx answers, and the balance (convex/providerHealth.ts).
crons.interval("providers answer a read-only health check", { hours: 1 }, internal.providerHealth.probe, {});
// Selestial's OpenAI account still pays: one word embedded, so staff hear it ran out before a customer does.
crons.interval("the AI provider account still pays", { hours: 1 }, internal.providerHealth.probeAi, {});
// The Testing Center's checks, once a day and only on the sandbox (convex/testingCenter.ts). Nothing is sent or charged.
crons.daily("testing center sandbox checks", { hourUTC: 8, minuteUTC: 19 }, internal.testingCenter.smoke, {});
// Admin Support Sessions past their hour end and send the owner their summary. Requests already refuse them.
crons.interval("support sessions end when they expire", { minutes: 1 }, internal.support.expireDue, {});
// The Impact report (convex/impact.ts): each company's completed AI work is read into the ledger, from where the last run stopped.
crons.interval("impact collector reads completed work", { minutes: 30 }, internal.impact.kick, {});
// Staff Account Economics (convex/economics.ts): this month's and last month's rollups, replaced whole each run.
crons.interval("account economics rollups refresh", { hours: 6 }, internal.economics.kick, { both: true });

// Field operations (docs/field/00-architecture.md): properties of the coming week's visits are located for the Live Jobs
// map, a few at a time, from the Census geocoder; work sessions left open well after a visit are flagged for a person.
crons.interval("field properties are located for the map", { minutes: 30 }, internal.fieldGeo.sweep, {});
crons.interval("field flags missing check-outs", { minutes: 30 }, internal.fieldTime.sweep, {});
// Jobber: interrupted imports resume, deliveries stuck waiting are read again, and each connected account is
// reconciled every six hours to catch what webhooks missed (convex/jobberSync.ts). Nothing is written to Jobber.
crons.interval("jobber sync resumes and reconciles", { minutes: 10 }, internal.jobberSync.sweep, {});

// Company Knowledge: Test what Selestial knows answers are deleted after 30 days (convex/knowledgePreview.ts).
crons.interval("knowledge test answers expire", { hours: 6 }, internal.knowledgePreview.purgeOld, {});
// History files for measuring decisions are removed when their "kept until" day passes (convex/learning.ts).
crons.interval("history files past their keeping time are removed", { hours: 24 }, internal.learning.expireImports, {});
// Company Knowledge: review dates that passed open "Due for review"; expired entries leave the index (convex/knowledgeMaintenance.ts).
crons.interval("knowledge review dates and expiry", { hours: 24 }, internal.knowledgeMaintenance.sweep, {});
// Company Knowledge: an erasure of a client or cleaner whose step failed starts again from its last page (convex/knowledgeErasure.ts).
crons.interval("knowledge erasure resume", { hours: 1 }, internal.knowledgeErasure.resume, {});
// The Selestial API: statuses that changed without an event are caught up, lost webhook attempts are retried
// (every 30 minutes), and the request log, kept answers and old webhook events are deleted (daily).
crons.interval("api records and webhook deliveries catch up", { minutes: 30 }, internal.developerWebhooks.sweep, {});
crons.interval("api logs and old webhook events are deleted", { hours: 24 }, internal.developerWebhooks.cleanup, {});

// The Inbox: who had a conversation open is removed once nobody has refreshed it for a day.
crons.interval("inbox presence is cleared", { hours: 1 }, internal.inbox.sweepPresence, {});

// Rate-limit counters whose window ended long ago are deleted, so the table holds only live counts.
crons.interval("old rate-limit counters are deleted", { hours: 6 }, internal.rateLimits.prune, {});
// Security events are kept thirteen months (convex/lib/security/catalog.ts SECURITY_RETENTION_DAYS).
crons.interval("old security events are deleted", { hours: 24 }, internal.securityEvents.purge, {});

// The company's own workflows: a run whose moment passed without its job, after an outage or a failed step, is looked at again.
crons.interval("custom workflows: runs whose moment passed", { minutes: 15 }, internal.workflowRuns.sweep, {});

// Contractor pay over Stripe Connect: a run whose next step was lost is taken up again, so no company's money is ever left waiting.
crons.interval("contractor pay: runs that should have moved", { minutes: 5 }, internal.connectPay.sweep, {});

// The monthly AI ceiling (docs/economics/11-ai-ceiling.md): sends whose worker stopped are found, and once a day the ledger is
// compared with the older cost record and staff hear about prices that are about to go out of date.
crons.interval("ai ceiling: find sends that never reported back", { minutes: 5 }, internal.aiBudget.sweep, {});
crons.daily("ai ceiling: compare with the usage record", { hourUTC: 9, minuteUTC: 37 }, internal.aiBudget.daily, {});

// Recurring (docs/recurring/00-architecture.md): a list worked out from the plans. These do nothing until RECURRING_WORKSPACE is on.
crons.interval("recurring: look again at plans time has changed", { minutes: 10 }, internal.recurringSweep.sweep, {});
crons.interval("recurring: go on with work that stopped part way", { minutes: 15 }, internal.recurringSweep.resume, {});
crons.daily("recurring: give members the month that begins", { hourUTC: 9, minuteUTC: 21 }, internal.memberships.sweep, {});
crons.daily("recurring: check that clients' money agrees", { hourUTC: 8, minuteUTC: 23 }, internal.recurringMoney.checkAll, {});

export default crons;
