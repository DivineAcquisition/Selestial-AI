/**
 * Turns events into sentences a person can check. The words come from the event's type and the records
 * it points at; nothing here is written by a model. A type without words here is named from what it is about
 * (eventNames.ts), never by its internal name.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { nameOf } from "./eventNames";
import type { QueryCtx } from "../_generated/server";
import type { MemberAccess } from "./builders";
import { isRuleKey, RULES, type RuleKey } from "./notices/catalog";
import { qualityTaskHidden } from "./quality/cases";
import { AGENT_NAMES } from "./texting/businessState";
import { AGENT_PROFILES } from "./departments";
import { actionDef } from "./permissionCatalog";
import type { Agent } from "./statuses";
import { when } from "./time";

export type EventRef = { kind: "job"; id: Id<"jobs"> } | { kind: "approval"; id: Id<"approvals"> } | { kind: "task"; id: Id<"tasks"> };

export type Described = {
  id: Id<"events">;
  at: number;
  type: string;
  /** "integration": a connection to the Selestial API acted, named as the Owner named it. */
  actor: { kind: "member" | "agent" | "system" | "integration"; label: string; agent: Agent | null };
  /** What happened, without the actor: "offered the visit to Rosa". */
  text: string;
  /** False when there are no closer words for this event, and `text` says only what kind of thing it was about. */
  described: boolean;
  ref: EventRef | null;
};

const LEVEL_WORDS: Record<string, string> = { off: "Off", propose: "Propose", execute_and_report: "Execute and report", execute: "Execute" };

/** Outside assistants (Settings › Assistants, docs/mcp/00-architecture.md). */
const ASSISTANT_WORDS: Record<string, string> = {
  "mcp.token_created": "gave an outside assistant access",
  "mcp.token_revoked": "revoked an outside assistant's access",
  "mcp.connected": "connected an outside assistant",
  "mcp.disconnected": "disconnected an outside assistant",
  "mcp.managers_allowed": "let Managers connect assistants",
  "mcp.managers_stopped": "stopped Managers connecting assistants",
  "mcp.stopped": "stopped all assistant access",
  "mcp.resumed": "turned assistant access back on",
  "mcp.opened": "opened assistants to the company",
  "mcp.closed": "closed assistants for the company",
};

/** How the team signs in (convex/teamSecurity.ts, convex/singleSignOn.ts). */
const SIGN_IN_WORDS: Record<string, string> = {
  "security.two_step_required": "required two-step verification for everyone",
  "security.two_step_optional": "stopped requiring two-step verification",
  "security.sso_offered": "offered single sign-on to the company",
  "security.sso_not_offered": "stopped offering single sign-on to the company",
  "security.sso_started": "started setting up single sign-on",
  "security.sso_provider_changed": "changed the identity provider for single sign-on",
  "security.sso_on": "turned on single sign-on",
  "security.sso_off": "turned off single sign-on",
  "security.sso_off_asked": "asked for single sign-on to be turned off, to let the team back in",
  "security.sso_removed": "removed single sign-on",
  "security.sso_certificate_ending": "warned that the single sign-on certificate is ending",
};

/** Company Knowledge events, without titles (docs/knowledge/00-architecture.md). */
const KNOWLEDGE_WORDS: Record<string, string> = {
  "knowledge.entry_created": "started a knowledge entry",
  "knowledge.entry_submitted": "sent a knowledge entry for review",
  "knowledge.entry_approved": "approved a knowledge entry",
  "knowledge.entry_rejected": "sent a knowledge draft back",
  "knowledge.entry_archived": "archived a knowledge entry",
  "knowledge.entry_restored": "restored a knowledge entry",
  "knowledge.entry_access_changed": "changed who may use a knowledge entry",
  "knowledge.entry_held": "paused knowledge whose source went away",
  "knowledge.entry_kept": "kept paused knowledge as Selestial's own copy",
  "knowledge.source_added": "added a knowledge source",
  "knowledge.source_removed": "removed a knowledge source",
  "knowledge.source_synced": "checked a knowledge source for changes",
  "knowledge.source_lost": "lost access to a knowledge source",
  "knowledge.review_resolved": "resolved a knowledge review",
  "knowledge.gap_answered": "answered a question Selestial couldn't",
  "knowledge.correction_saved": "asked Selestial to remember a correction",
  "learning.history_staged": "staged a history file for measuring decisions",
  "learning.history_committed": "imported history for measuring decisions",
  "learning.history_rolled_back": "rolled back a history import",
  "learning.history_withdrawn": "withdrew a history file and removed its copies",
  "learning.history_expired": "removed a history file whose keeping time ended",
  "learning.decision_corrected": "corrected an agent decision for review",
  "knowledge.suggestion_received": "suggested an instruction from a visit",
  "knowledge.policy_applied": "applied a Playbook update proposed from company knowledge",
  "knowledge.collection_changed": "changed a knowledge collection",
};

/**
 * Prospector's events (docs/prospector/02-architecture.md), without the businesses' names: those are in Prospector's
 * own Activity, next to the account they belong to.
 */
const PROSPECTOR_WORDS: Record<string, string> = {
  "prospector.onboarding_started": "opened Prospector's setup",
  "prospector.confirmed": "set up Prospector: targets, outreach and the monthly limit",
  "prospector.strategy_changed": "changed Prospector's strategy",
  "prospector.batch_requested": "started a Prospector research batch",
  "prospector.batch_finished": "finished a research batch",
  "prospector.list_imported": "uploaded a list of businesses for Prospector",
  "prospector.watch_on": "turned on one of Prospector's watches",
  "prospector.watch_off": "turned off one of Prospector's watches",
  "prospector.watch_found": "found something new for a watch",
  "prospector.spotted_added": "added a business one of Prospector's watches found",
  "prospector.business_saved": "saved a business in Prospector",
  "prospector.business_unsaved": "took back a business saved in Prospector",
  "prospector.account_set_aside": "set a business aside in Prospector",
  "prospector.account_taken_up": "took a business set aside in Prospector up again",
  "prospector.lookup_requested": "asked Prospector to find a contact",
  "prospector.notice_tracked": "followed a public cleaning contract",
  "prospector.notice_dismissed": "dismissed a public cleaning contract",
  "prospector.campaign_created": "started a Prospector campaign",
  "prospector.walkthrough_hours_saved": "saved walkthrough hours",
  "prospector.campaign_search_started": "started a search for a Prospector campaign",
  "prospector.campaign_email_edited": "edited a Prospector campaign's email",
  "prospector.campaign_launched": "approved and started a Prospector campaign",
  "prospector.campaign_paused": "paused a Prospector campaign",
  "prospector.campaign_resumed": "resumed a Prospector campaign",
  "prospector.campaign_archived": "archived a Prospector campaign",
  "prospector.quote_requested": "received a quote request from Prospector's email",
  "prospector.walkthrough_booked": "received a walkthrough booking from Prospector's email",
  "prospector.walkthrough_requested": "received a walkthrough request from Prospector's email",
  "prospector.walkthrough_cancelled": "had a walkthrough cancelled by the business",
  "prospector.walkthrough_rescheduled": "had a walkthrough moved by the business",
  "prospector.request_needs_attention": "flagged a request from Prospector's email for a person",
  "prospector.provider_connect_started": "started connecting a data source for Prospector",
  "prospector.provider_connected": "connected a data source for Prospector",
  "prospector.provider_disconnected": "disconnected a data source from Prospector",
  "prospector.outreach_paused": "paused Prospector's new outreach",
  "prospector.outreach_resumed": "resumed Prospector's new outreach",
  "prospector.first_email_approved": "approved a first email Prospector prepared",
  "prospector.follow_up_approved": "approved a follow-up Prospector prepared",
  "prospector.first_email_declined": "declined a first email Prospector prepared",
  "prospector.first_email_edited": "edited Prospector's first email while reviewing it",
  "prospector.first_email_reviewed": "approved Prospector's first email, so the rest go within the limits",
  "prospector.reply_seen": "noticed a reply in the mailbox and stopped the follow-ups",
  "prospector.email_sent": "sent an email to a business",
  "prospector.email_failed": "couldn't send an email to a business",
  "prospector.email_unconfirmed": "may not have sent an email, and won't send it again",
  "prospector.email_bounced": "recorded a bounced email",
  "prospector.reply_received": "received a reply from a business",
  "prospector.qualified_reply": "recorded a qualified positive reply",
  "prospector.answer_prepared": "wrote an answer to a business",
  "prospector.answer_approved": "approved an answer Prospector wrote",
  "prospector.answer_declined": "declined an answer Prospector wrote",
  "prospector.answer_sent": "answered a business",
  "prospector.called": "called a business Prospector found",
  "prospector.visited": "visited a business Prospector found",
  "prospector.trip_planned": "chose the stops for a trip",
  "prospector.handed_off": "handed a business to Sales",
  "prospector.needs_person": "asked a person to decide what happens next with a reply",
  "prospector.thread_stopped": "ended outreach to a business",
  "prospector.opted_out": "recorded that a business asked not to be contacted",
  "prospector.account_paused": "paused Prospector for one business",
  "prospector.account_resumed": "resumed Prospector for one business",
  "prospector.account_excluded": "put a business on Prospector's do-not-contact list",
  "prospector.referral_accepted": "asked Prospector to write to someone a business pointed to",
};

export async function describeEvents(ctx: QueryCtx & Partial<Pick<MemberAccess, "role" | "member">>, company: Doc<"companies">, events: Doc<"events">[], asOf: number): Promise<Described[]> {
  const tz = company.timezone;
  const cache = new Map<string, unknown>();
  const get = async <T>(id: string, read: () => Promise<T>): Promise<T> => {
    if (!cache.has(id)) cache.set(id, await read());
    return cache.get(id) as T;
  };
  const doc = async <T extends "jobs" | "cleaners" | "customers" | "assignments" | "tasks" | "approvals" | "members" | "properties" | "invitations">(id: Id<T>) => {
    const found = (await get(id, () => ctx.db.get(id))) as unknown as (Doc<T> & { companyId: Id<"companies"> }) | null;
    // An id that points outside the company is treated as missing.
    return found && found.companyId === company._id ? (found as Doc<T>) : null;
  };
  const visit = async (jobId: Id<"jobs">) => {
    const job = await doc(jobId);
    if (!job) return "a visit";
    const customer = await doc(job.customerId);
    return `the visit ${when(job.startsAt, asOf, tz)} for ${customer?.name ?? "a customer"}`;
  };
  const cleanerName = async (id: Id<"cleaners">) => (await doc(id))?.name ?? "a cleaner";

  const out: Described[] = [];
  for (const event of events) {
    const data = event.data ?? {};
    let actor: Described["actor"];
    if (event.actor.kind === "member") actor = { kind: "member", label: (await doc(event.actor.memberId))?.name ?? "A team member", agent: null };
    else if (event.actor.kind === "agent") actor = { kind: "agent", label: AGENT_PROFILES[event.actor.agent].name, agent: event.actor.agent };
    else if (event.actor.kind === "customer") actor = { kind: "system", label: `${(await doc(event.actor.customerId))?.name ?? "A customer"} (by link)`, agent: null };
    else if (event.actor.kind === "cleaner") actor = { kind: "system", label: `${await cleanerName(event.actor.cleanerId)} (by link)`, agent: null };
    else if (event.actor.kind === "cleaner_account") actor = { kind: "system", label: `${await cleanerName(event.actor.cleanerId)} (My Work)`, agent: null };
    // An integration the Owner connected to the API (convex/lib/developer/schema.ts), by the name they gave it.
    else if (event.actor.kind === "integration") {
      const connectionId = event.actor.connectionId;
      const connection = (await get(connectionId, () => ctx.db.get(connectionId))) as Doc<"integrationConnections"> | null;
      actor = { kind: "integration", label: `${connection && connection.companyId === company._id ? connection.name : "An integration"} (integration)`, agent: null };
    } else actor = { kind: "system", label: "Selestial", agent: null };

    let text: string | null = null;
    let ref: EventRef | null = null;
    const subject = event.subject;
    const what = event.type.split(".")[1];

    if (event.type.startsWith("prospector.")) {
      text = PROSPECTOR_WORDS[event.type] ?? null;
    } else if (event.type.startsWith("notice.")) {
      // A notice's own message is listed as a message. Here is only what a person did about it, or why nobody was told.
      const rule = typeof data.rule === "string" && isRuleKey(data.rule) ? RULES[data.rule].label : "A notice";
      const about = subject.table === "jobs" ? ` for ${await visit(subject.id)}` : "";
      if (subject.table === "jobs") ref = { kind: "job", id: subject.id };
      const told = event.actor.kind === "member" && data.reason === "told_by_person";
      text =
        {
          met: told ? `told them another way: “${rule}”${about}` : `left “${rule}” to who already has it${about}`,
          blocked: data.reason === "not_chosen" ? `chose not to send “${rule}”${about}` : `could not send “${rule}”${about}${isRuleKey(String(data.rule)) && RULES[data.rule as RuleKey].critical ? ", and asked a person" : ""}`,
          failed: `could not get “${rule}” to them${about}`,
          unknown: `doesn't know whether “${rule}” reached them${about}`,
          awaiting_approval: `wrote “${rule}”${about} and is waiting for approval`,
        }[what] ?? null;
    } else if (subject.table === "jobs") {
      ref = { kind: "job", id: subject.id };
      const label = await visit(subject.id);
      text =
        { created: `scheduled ${label}`, rescheduled: `moved ${label}`, in_progress: `started ${label}`, completed: data.review === "none" ? `closed ${label} without a review of the crew's evidence` : data.review === "reviewed" ? `reviewed the crew's report and closed ${label}` : `marked ${label} complete`, completion_reported: `received the whole crew's report that ${label} is done, for review`, completion_returned: `sent the crew's report for ${label} back for correction`, edited: `changed the details of ${label}`, cancelled: `cancelled ${label}`, taken_over: `took ${label} over from Dispatch`, handed_back: `handed ${label} back to Dispatch`, customer_access_shared: `received access details from the customer for ${label}`, retry_requested: `asked Quality to review ${label} again`, report_added: `reported an issue from ${label}`, report_decided: `answered the crew's report on ${label}`, checklist_set: `set the checklist for ${label}`, checklist_item_set: `updated the checklist on ${label}`, area_confirmed: `marked ${typeof data.area === "string" ? `"${data.area}"` : "an area"} ${data.status === "complete" ? "complete" : data.status === "partial" ? "partly done" : "not done"} on ${label}`, photo_added: `added a photo to ${label}`, photo_removed: `removed a photo from ${label}`, closed_without_review: `closed ${label} without a review of the crew's evidence` }[what] ?? null;
    } else if (subject.table === "assignments") {
      const assignment = await doc(subject.id);
      if (assignment) {
        ref = { kind: "job", id: assignment.jobId };
        const [label, name] = [await visit(assignment.jobId), await cleanerName(assignment.cleanerId)];
        const cause = data.cause;
        text =
          {
            offered: `offered ${label} to ${name}`,
            reported: `reports that it offered ${label} to ${name} without asking first, as its permission allows`,
            accepted: `recorded that ${name} accepted ${label}`,
            declined: `recorded that ${name} declined ${label}`,
            expired: `closed the offer to ${name} for ${label}: no answer in time`,
            checked_in: `recorded ${name}'s check-in for ${label}`,
            attendance_confirmed: `recorded that ${name} is still coming to ${label}`,
            departed: `recorded that ${name} is on the way to ${label}`,
            departure_unconfirmed: `told the office that ${name} has not said they are on the way to ${label}`,
            delay_reported: `recorded that ${name} is running late for ${label}`,
            delay_recorded: `recorded that ${name} is running late for ${label}`,
            completion_submitted: `received ${name}'s completion of ${label}, for review`,
            no_check_in_contacted: `asked ${name} about the missing check-in for ${label}`,
            cleaner_asked: `texted ${name} to check in, send an ETA or say they cannot come, for ${label}`,
            no_check_in_alerted: `alerted the operator: ${name} has not checked in for ${label}`,
            no_show_suspected: `flagged a possible no-show by ${name} for ${label}, for a person to confirm`,
            no_show_confirmed: `confirmed ${name} as a no-show for ${label}`,
            cancelled:
              cause === "dropped"
                ? `took ${name} off ${label}: they said they cannot attend`
                : cause === "no_show"
                  ? `took ${name} off ${label}: no-show`
                  : cause === "undelivered"
                    ? `ended the offer to ${name} for ${label}: the text was not delivered`
                    : cause === "job_cancelled" ? `ended ${name}'s assignment because the job was cancelled` : cause === "job_moved" ? `ended ${name}'s assignment for the old time: the visit was moved` : cause === "job_covered" ? `withdrew the offer to ${name}: another cleaner accepted` : `released ${name} from ${label}`,
          }[what] ?? null;
      }
    } else if (subject.table === "tasks") {
      const task = await doc(subject.id);
      // Task titles may identify a restricted case. Omit the entire row, including its link.
      if (task?.agent === "quality" && task.key?.startsWith("quality.case:")) {
        if (!ctx.role || !ctx.member || await qualityTaskHidden(ctx, task, { role: ctx.role, memberId: ctx.member._id })) continue;
      }
      ref = { kind: "task", id: subject.id };
      const title = task ? `"${task.title}"` : "a task";
      text =
        {
          opened: `opened ${title}`,
          open: `picked ${title} back up`,
          next_action_set: `set the next step on ${title}`,
          updated: `updated ${title}`,
          waiting: `is waiting on a response for ${title}`,
          needs_decision: `handed ${title} to a person`,
          done: `closed ${title}`,
          cancelled: `cancelled ${title}`,
        }[what] ?? null;
    } else if (subject.table === "approvals") {
      const approval = await doc(subject.id);
      ref = { kind: "approval", id: subject.id };
      const summary = approval ? `"${approval.summary}"` : "a proposal";
      // Closed before its deadline, it was taken back because what it asked no longer applied. Only the deadline means nobody decided.
      const expired = approval && event.at < approval.decideBy ? `closed ${summary}: it no longer applied` : `closed ${summary}: nobody decided in time`;
      text = { requested: `proposed ${summary}`, approved: `approved ${summary}`, changed: `changed ${summary}`, skipped: `skipped ${summary}`, expired, carried_out: `carried out ${summary}`, not_carried_out: `could not carry out ${summary} because it was no longer valid` }[what] ?? null;
    } else if (subject.table === "cleaners" && event.type.startsWith("approval_rule.")) {
      const name = await cleanerName(subject.id);
      const customer = typeof data.customerId === "string" ? ((await doc(data.customerId as Id<"customers">))?.name ?? "a customer") : "a customer";
      text = { kept: `kept a standing rule: Dispatch does not propose ${name} for ${customer}`, removed: `removed the standing rule about ${name} and ${customer}` }[what] ?? null;
    } else if (subject.table === "cleaners") {
      const name = await cleanerName(subject.id);
      text =
        {
          created: `added ${name} as a cleaner`,
          updated: `updated ${name}'s details`,
          status_changed: `marked ${name} as ${String(data.to ?? "changed")}`,
          pay_changed: `changed ${name}'s pay`,
          availability_set: `updated the hours ${name} can work`,
          time_off_added: `added time off for ${name}`,
          time_off_removed: `removed time off for ${name}`,
          my_work_connected: `connected ${name}'s My Work sign-in`,
          my_work_disconnected: `disconnected ${name}'s My Work sign-in`,
        }[what] ?? null;
    } else if (subject.table === "timeEntries" || subject.table === "timeCorrections") {
      // Time records: never pay. The data names the visit and the cleaner.
      const jobId = typeof data.jobId === "string" ? (data.jobId as Id<"jobs">) : null;
      if (jobId) ref = { kind: "job", id: jobId };
      const label = jobId ? await visit(jobId) : "a visit";
      const name = typeof data.cleanerId === "string" ? await cleanerName(data.cleanerId as Id<"cleaners">) : "a cleaner";
      text =
        {
          work_started: `recorded ${name} on site for ${label}`,
          work_ended: `recorded ${name}'s check-out from ${label}`,
          break_started: `recorded a break for ${name} at ${label}`,
          break_ended: `recorded the end of ${name}'s break at ${label}`,
          checkout_missing: `flagged a missing check-out for ${name} at ${label}`,
          correction_requested: `received a time correction request for ${label}`,
          correction_approved: `approved a time correction for ${label}`,
          correction_declined: `declined a time correction for ${label}`,
          correction_withdrawn: `withdrew a time correction request for ${label}`,
          corrected_by_office: `corrected the time record for ${label}`,
        }[what] ?? null;
    } else if (event.type.startsWith("agent_collaboration.")) {
      // Which agents and what became of it; never what was asked or said.
      const to = typeof data.to === "string" && data.to in AGENT_PROFILES ? AGENT_PROFILES[data.to as Agent].name : "another agent";
      text = { needs_person: `needs one answer from a person for a question to ${to}`, blocked: `couldn't get an answer from ${to}`, resolved: "finished work it did with other agents", cancelled: "cancelled work agents were doing together", enabled: "turned on agents working together", disabled: "turned off agents working together", stopped: "switched off agents working together", resumed: "switched agents working together back on" }[what] ?? null;
    } else if (event.type === "audit.downloaded") {
      text = "downloaded the audit log";
    } else if (event.type.startsWith("security.")) {
      text = SIGN_IN_WORDS[event.type] ?? null;
    } else if (event.type.startsWith("mcp.")) {
      text = ASSISTANT_WORDS[event.type] ?? null;
    } else if (subject.table === "knowledgeEntries" || subject.table === "knowledgeSources" || subject.table === "knowledgeReviews" || subject.table === "knowledgeCollections") {
      // Titles stay out of the shared feed: an entry may be readable by Managers or the Owner only.
      text = KNOWLEDGE_WORDS[event.type] ?? null;
    } else if (subject.table === "customers") {
      const name = (await doc(subject.id))?.name ?? "a customer";
      text = { created: `added ${name} as a customer`, updated: `updated ${name}` }[what] ?? null;
    } else if (subject.table === "properties") {
      text = { created: "added a property", updated: "updated a property" }[what] ?? null;
    } else if (subject.table === "members") {
      const name = (await doc(subject.id))?.name ?? "a person";
      text = { invited: `invited ${name}`, joined: "joined the company", role_changed: `changed ${name}'s role to ${String(data.role ?? "")}`, removed: `removed ${name}` }[what] ?? null;
    } else if (subject.table === "invitations") {
      const invitation = await doc(subject.id);
      const name = (invitation ? await doc(invitation.memberId) : null)?.name ?? "a person";
      text =
        {
          revoked: `revoked the invitation for ${name}`,
          reissued: `sent ${name} a new invitation link`,
          accepted: `accepted the invitation for ${name} while already in the company`,
          link_copied: `copied the invitation link for ${name}`,
          email_sent: `emailed the invitation to ${name}`,
          email_failed: `could not email the invitation to ${name}`,
        }[what] ?? null;
    } else if (subject.table === "retentionCases") {
      const row = (await get(subject.id, () => ctx.db.get(subject.id))) as Doc<"retentionCases"> | null;
      const name = row && row.companyId === company._id ? `"${row.title}"` : "a retention case";
      text =
        {
          opened: `opened ${name}${data.serious ? ", a concern a person handles" : ""}`,
          needs_attention: `${name} needs a person`,
          needs_context: `${name} needs more information`,
          action_underway: `${name} is being worked on`,
          waiting_on_customer: `${name} is waiting on the customer`,
          monitoring: `${name} is being watched after its correction`,
          closed: `closed ${name}`,
          taken_over: `took over ${name} from Retention`,
          handed_back: `handed ${name} back to Retention`,
        }[what] ?? null;
    } else if (subject.table === "retentionActions") {
      text = { prepared: "prepared a step on a retention case" }[what] ?? null;
      if (event.type === "retention.reported") text = `carried out a step on a retention case under its permission${data.ok === false ? ", and it did not go through" : ""}`;
    } else if (subject.table === "retentionFeedback") {
      text = { received: `received a customer's feedback${data.hasIssue ? ", with an issue described" : ""}` }[what] ?? null;
    } else if (subject.table === "retentionSignals") {
      text = { raised: "noticed something on a client's record", cleared: "saw that an earlier mismatch is no longer on the record", dismissed: "dismissed a retention signal" }[what] ?? null;
    } else if (subject.table === "retentionLinks") {
      text = { issued: "made a private customer link", revoked: "closed a customer link", action: "recorded a change a customer made on their link" }[what] ?? null;
    } else if (subject.table === "salesOpportunities") {
      const opportunity = (await get(subject.id, () => ctx.db.get(subject.id))) as Doc<"salesOpportunities"> | null;
      const name = opportunity && opportunity.companyId === company._id ? ((opportunity.customerId ? (await doc(opportunity.customerId))?.name : null) ?? opportunity.title) : "a prospect";
      const stage = (value: unknown) => String(value ?? "").replace(/_/g, " ");
      text =
        {
          created: event.actor.kind === "integration" ? `submitted a new inquiry from ${name}` : `received an inquiry from ${name}${data.source ? ` (${stage(data.source)})` : ""}`,
          updated: `updated ${name}'s deal`,
          stage_changed: data.to === "closed_lost" ? `closed ${name}'s opportunity${data.reason ? `: ${stage(data.reason)}` : ""}` : `moved ${name}'s opportunity from ${stage(data.from)} to ${stage(data.to)}`,
          reply_received: `received a reply from ${name}`,
          booked: `booked ${name} and handed the visit to Dispatch`,
          taken_over: `took over the conversation with ${name} from the Sales agent`,
          handed_back: `handed the conversation with ${name} back to the Sales agent`,
          details_changed: `updated what is known about ${name}'s request`,
          match_resolved: data.same ? `confirmed ${name} is a customer already on record` : `confirmed ${name} is a new customer`,
          send_failed: `could not deliver a message to ${name}`,
          send_unknown: `could not confirm whether a message to ${name} went, and did not send it again`,
          run_failed: `could not finish working on ${name}'s opportunity`,
          unverified_email: `received an email on ${name}'s conversation from an address that is not theirs`,
        }[what] ?? null;
    } else if (subject.table === "salesQuotes") {
      const quote = (await get(subject.id, () => ctx.db.get(subject.id))) as Doc<"salesQuotes"> | null;
      const name = quote && quote.companyId === company._id ? ((await doc(quote.customerId))?.name ?? "a prospect") : "a prospect";
      const amount = typeof data.totalCents === "number" ? ` at $${(data.totalCents / 100).toFixed(2)}` : "";
      text = { saved: `saved ${name}'s quote${amount}`, sent: `sent ${name} their quote${amount}`, accepted: `${name} accepted their quote`, declined: `${name} declined their quote`, expired: `${name}'s quote expired` }[what] ?? null;
      // The customer's own actions on the quote page read as theirs, not the system's.
      if (what === "accepted" || what === "declined") actor = { kind: "system", label: "By quote link", agent: null };
    } else if (subject.table === "salesActions") {
      const kind = String(data.kind ?? "").replace(/_/g, " ");
      text = { prepared: `prepared a ${kind || "message"}`, sent: `sent a ${kind || "message"}` }[what] ?? (event.type === "sales.reported" ? `reports that it sent a ${kind || "message"} without asking first, as its permission allows` : null);
    } else if (subject.table === "salesFollowUps") {
      const purpose = String(data.purpose ?? "follow-up").replace(/_/g, " ");
      text = { scheduled: `planned a ${purpose} reminder`, stopped: `stopped a ${purpose} reminder`, cancelled: `cancelled a ${purpose} reminder` }[what] ?? null;
    } else if (subject.table === "salesBatches") {
      text = { first_batch_decided: `decided the Sales agent's first review batch: ${String(data.sent ?? 0)} sent, ${String(data.skipped ?? 0)} set aside` }[what] ?? null;
    } else if (subject.table === "permissions") {
      const def = typeof data.action === "string" ? actionDef(data.action) : undefined;
      text = def ? `set "${def.label}" to ${LEVEL_WORDS[String(data.to)] ?? String(data.to)}` : "changed a permission";
    } else if (subject.table === "applications" && event.actor.kind === "integration" && what === "received") {
      text = "submitted a new job application";
    } else if (subject.table === "developerAccess") {
      text = { requested: "asked Selestial for developer access", granted: "Selestial turned developer access on", declined: "Selestial declined the developer access request", suspended: "Selestial paused developer access", revoked: "Selestial revoked developer access", limits_set: "Selestial changed the API limits" }[what] ?? null;
    } else if (subject.table === "integrationConnections") {
      text = { authorized: data.kind === "partner" ? "authorized a partner integration" : "connected an integration", updated: "changed what an integration can access", revoked: "revoked an integration's access", partner_suspended: "Selestial paused a partner integration", partner_reinstated: "Selestial resumed a partner integration" }[what] ?? null;
    } else if (subject.table === "apiKeys") {
      text = { created: `created ${data.mode === "test" ? "a test" : "an"} API key`, rotated: "rotated an API key", revoked: "revoked an API key" }[what] ?? null;
    } else if (subject.table === "webhookEndpoints") {
      text = { created: "added a webhook endpoint", updated: "changed a webhook endpoint's events", enabled: "turned a webhook endpoint on", disabled: data.reason === "failures" ? "turned a webhook endpoint off after repeated failed deliveries" : "turned a webhook endpoint off", deleted: "removed a webhook endpoint", secret_rotated: "rotated a webhook signing secret" }[what] ?? null;
    } else if (subject.table === "webhookDeliveries") {
      text = event.type === "webhook.redelivered" ? "sent a webhook event again" : event.type === "webhook_endpoint.test_sent" ? "sent a test webhook event" : null;
    } else if (subject.table === "configurationPlans") {
      // Configuration plans from chat (lib/plans). A step carried out reads as the person who approved it.
      const step = typeof data.summary === "string" ? data.summary : null;
      const approved = typeof data.steps === "string" && data.steps ? data.steps.split(",").length : 0;
      text =
        {
          prepared: "prepared a setup plan for review",
          revised: "revised a setup plan",
          approved: approved ? `approved ${approved} step${approved === 1 ? "" : "s"} of a setup plan` : "approved a setup plan",
          step_done: step ? `carried out an approved step: ${step}` : "carried out an approved step of a setup plan",
          step_stopped: `stopped a setup plan step: ${typeof data.why === "string" ? data.why : "it couldn't be applied"}`,
          settled: `finished carrying out a setup plan (${String(data.state ?? "").replace(/_/g, " ")})`,
          paused: "paused a setup plan",
          resumed: "resumed a setup plan",
          canceled: "canceled a setup plan",
          expired: "closed a setup plan nobody decided on",
        }[what] ?? null;
    } else if (event.type === "agreement.accepted") {
      text = data.kind === "terms" ? "accepted the Terms of Service" : "accepted an agreement";
    } else if (subject.table === "companies") {
      text = { created: "created the company", updated: "updated the company's details", agents_paused_changed: data.paused ? `paused ${String(data.paused).split(",").map((agent) => AGENT_NAMES[agent as keyof typeof AGENT_NAMES] ?? agent).join(", ")}` : "resumed every agent", dispatch_settings_changed: "changed how Dispatch works", dispatch_policy_changed: "changed Dispatch's day-of and evidence rules", residential_playbook_applied: "turned on the Residential playbook for visits at homes", residential_playbook_changed: "changed the Residential playbook", residential_playbook_turned_off: "turned off the Residential playbook", field_saved: "changed the field settings", email_branding_changed: "changed how the company's email looks", business_settings_changed: data.sections ? `changed business settings (${String(data.sections)})` : "changed business settings", playbook_changed: event.type === "sales.playbook_changed" ? "changed the Sales Playbook" : "changed the recruiting rules" }[what] ?? null;
    }

    out.push({ id: event._id, at: event.at, type: event.type, actor, text: text ?? nameOf(event.type) ?? "made a change", described: text !== null, ref });
  }
  return out;
}
