/**
 * What each agent may do, action by action (brief, sections 7 and 11 to 14). The catalog is code: an
 * owner chooses a level per action, and cannot invent an action. Nearly every action may be raised as far as Act (the
 * Owner's decision of December 9, 2026; see `ceiling`); what no agent may ever do is PERSON_ONLY, which is not an action.
 * Permission to send a reminder does not grant permission to discount a service.
 */
import { literals, type Agent } from "./statuses";

export const LEVELS = ["off", "propose", "execute_and_report", "execute"] as const;
export type Level = (typeof LEVELS)[number];
export const levelValidator = literals(LEVELS);

export function rank(level: Level): number {
  return LEVELS.indexOf(level);
}

export type ActionDef = {
  key: string;
  agent: Agent;
  label: string;
  /** The level the brief names as the default once the company trusts this action. */
  standard: Level;
  /**
   * The most an owner may grant. Act for every action (the Owner's decision of December 9, 2026), except sending a
   * hiring offer and moving a candidate forward, which follow a person's hiring decision, and an out-of-band
   * discount, which no agent carries out: those stay on "propose", meaning a person approves every time.
   */
  ceiling: Level;
  /** A customer, cleaner or applicant sees the result. These start on Propose in every new company. */
  outsider: boolean;
  /** Money moves. The owner sets a limit per action and per day. */
  money: boolean;
  /**
   * Where a new company starts, when the Owner decided it differently from the review-first rule. Only Client
   * Care's verified answers, invoice look-ups and acknowledgments (the Owner's decision of November 25, 2026).
   */
  initial?: Level;
};

const action = (key: string, agent: Agent, label: string, standard: Level, options: Partial<Pick<ActionDef, "ceiling" | "outsider" | "money" | "initial">> = {}): ActionDef => ({
  key,
  agent,
  label,
  standard,
  ceiling: options.ceiling ?? "execute",
  outsider: options.outsider ?? true,
  money: options.money ?? false,
  ...(options.initial ? { initial: options.initial } : {}),
});

export const ACTIONS: readonly ActionDef[] = [
  action("dispatch.request_acceptance", "dispatch", "Send the first offers for a visit", "execute"),
  action("dispatch.send_replacement_offer", "dispatch", "Offer a visit to the next cleaner after a no or no answer", "execute"),
  action("dispatch.run_backup_coverage", "dispatch", "Find cover when a cleaner drops out or does not arrive", "execute_and_report"),
  action("dispatch.broadcast_offer", "dispatch", "Ask several cleaners at once for one opening", "propose"),
  action("dispatch.declare_no_show", "dispatch", "Declare a no-show once the contact steps have run", "propose", { outsider: false }),
  action("dispatch.request_urgent_hire", "dispatch", "Ask Recruiter for an urgent hire", "execute", { outsider: false }),
  action("dispatch.send_reminder", "dispatch", "Send reminders and confirmations", "execute"),
  action("dispatch.act_on_cleaner_reply", "dispatch", "Act on a cleaner's text: on the way, still coming, running late, can't come, or declining an offer", "execute_and_report"),
  action("dispatch.notify_running_late", "dispatch", "Tell a customer a visit is running late", "execute_and_report"),
  action("dispatch.close_visit", "dispatch", "Close a visit on clean evidence", "execute_and_report", { outsider: false }),
  action("dispatch.reassign_confirmed_visit", "dispatch", "Reassign a confirmed visit", "propose"),
  action("dispatch.availability_check_in", "dispatch", "Ask cleaners to confirm their availability, and check in with cleaners who have had no work", "execute"),
  // Jobber (docs/integrations/jobber/phase-4.md). Off until the Owner turns each one on; a change to Jobber is
  // offered only once its mutation is verified (convex/lib/jobber/writes.ts), and never runs without reporting.
  action("dispatch.jobber_assign_visit", "dispatch", "Assign team members to a visit in Jobber", "propose", { initial: "off" }),
  action("dispatch.jobber_reschedule_visit", "dispatch", "Move a visit to a new time in Jobber", "propose", { initial: "off" }),
  action("dispatch.override_time_between_jobs", "dispatch", "Override the time-between-jobs rule", "propose", { outsider: false }),

  action("sales.reply_and_quote", "sales", "Reply, collect details and send a quote from the rules", "execute"),
  action("sales.follow_up", "sales", "Send follow-up messages", "execute"),
  action("sales.discount_in_band", "sales", "Discount inside the allowed band", "execute_and_report", { money: true }),
  action("sales.draft_ad_campaign", "sales", "Draft a Google Ads campaign (costs nothing; the Owner approves and turns it on)", "execute", { outsider: false }),
  action("sales.confirm_booking", "sales", "Book an accepted quote: hold the time and send the customer the booking steps", "execute_and_report"),
  action("sales.jobber_quote_follow_up", "sales", "Follow up on an open Jobber quote, by Selestial text or email (never through Jobber)", "propose", { initial: "off" }),
  action("sales.discount_out_of_band", "sales", "Discount outside the band, custom or commercial price", "propose", { ceiling: "propose", money: true }),

  action("retention.request_feedback", "retention", "Request feedback, invite a review, send reminders", "execute"),
  action("retention.offer_recurring_plan", "retention", "Offer a recurring plan at the standard price", "execute"),
  action("retention.recover_payment", "retention", "Payment recovery messages and retries", "execute", { money: true }),
  action("retention.remedy_within_limit", "retention", "Re-clean or credit inside the limit", "execute_and_report", { money: true }),
  action("retention.refund_above_limit", "retention", "Refund or compensation above the limit", "propose", { money: true }),
  action("retention.cancel_on_request", "retention", "Cancel on the customer's request", "execute"),
  action("retention.send_case_message", "retention", "Write to a customer about an open concern: acknowledge it, ask a question, explain the scope, or ask whether a correction worked", "execute_and_report"),
  action("retention.apply_plan_change", "retention", "Carry out a customer's own request to skip, pause or resume their recurring service", "execute_and_report"),
  action("retention.reactivation_offer", "retention", "Send a return offer to an eligible former customer", "propose"),
  action("retention.hand_off", "retention", "Hand work on a case to Dispatch, Sales, Quality or Revenue", "execute", { outsider: false }),
  action("retention.draft_review_reply", "retention", "Draft replies to Google reviews (a person approves before anything is posted)", "execute", { outsider: false }),

  // Quality (convex/lib/quality). A finding, a disciplinary decision, a pay change or a serious-incident
  // decision is never an action here: findings are suggested and reviewed by a person, and the rest is PERSON_ONLY.
  action("quality.review_completion", "quality", "Review a completed visit against the standard that applied and recommend approval, a request or an investigation (the manager still closes the visit)", "execute", { outsider: false }),
  action("quality.request_cleaner_evidence", "quality", "Ask a cleaner for a missing photo, a short answer, or their account of what happened, through a private link", "execute_and_report"),
  action("quality.remind_outstanding", "quality", "Remind the person responsible about a quality request they have not answered", "execute_and_report"),
  action("quality.open_case", "quality", "Open a quality case from a review, a report, a conversation or a confirmed pattern", "execute", { outsider: false }),
  action("quality.prepare_correction", "quality", "Prepare a correction's scope and acceptance criteria and hand it to Retention to arrange with the customer", "execute_and_report", { outsider: false }),
  action("quality.customer_clarification", "quality", "Prepare a focused question for a customer and hand it to Retention, which owns the conversation", "propose"),
  action("quality.verify_correction", "quality", "Verify a correction visit's record against the acceptance criteria", "execute", { outsider: false }),
  action("quality.propose_improvement", "quality", "Propose a change to a checklist, booking question, scope wording, training or inspection frequency (a person decides)", "execute", { outsider: false }),

  // Care (convex/lib/clientCare). Every change it makes is carried out by the function that owns it
  // (Dispatch's move, Retention's plan change, the visit's cancellation), checked again when it runs.
  action("care.answer_question", "customer-care", "Answer a client's question from the visit, plan and invoice records", "execute", { initial: "execute" }),
  action("care.acknowledge", "customer-care", "Acknowledge a client's request and ask only for what is missing or unclear", "execute", { initial: "execute" }),
  action("care.send_invoice_link", "customer-care", "Tell a client what an existing invoice shows and send its secure payment link", "execute", { initial: "execute" }),
  action("care.complaint_intake", "customer-care", "Acknowledge a complaint and open or link the Quality and Retention cases (no findings, refunds or promises)", "execute", { initial: "execute" }),
  action("care.send_update", "customer-care", "Send a promised update about a request that is still being worked", "execute"),
  action("care.update_preferences", "customer-care", "Record a client's preference for one visit, a property or every future visit", "execute_and_report"),
  action("care.update_access", "customer-care", "Replace a property's access instructions with what the client sent", "execute_and_report"),
  action("care.reschedule_visit", "customer-care", "Move one visit to a time Dispatch can cover, inside the change notice", "execute_and_report"),
  action("care.skip_visit", "customer-care", "Skip a recurring visit, or cancel a one-time visit, inside the change notice", "execute_and_report"),
  action("care.change_plan", "customer-care", "Pause or end a recurring service at the client's request", "execute_and_report"),
  // It raises what the client pays, so the Owner always hears about it.
  action("care.add_extra", "customer-care", "Add a published extra to an upcoming visit at its current price, once the client accepts it", "execute_and_report"),
  action("care.apply_fee", "customer-care", "Apply a late-change fee the client's agreement or Care's Playbook sets", "propose", { money: true }),
  action("care.hand_off", "customer-care", "Hand a request to Sales, Dispatch, Quality, Retention or Revenue", "execute", { outsider: false }),

  // Marketing (convex/lib/marketing). Drafting, reading and research reach no one outside the company. Since the
  // Owner's decision of December 18, 2026, Marketing may also publish and run ads, each its own permission so that
  // approving a post never authorizes spend and connecting an account never authorizes a launch (docs/marketing/
  // 02-execution.md). Every one of them starts on Ask me first or Off, in every company. Anything that spends also
  // needs the Owner's written ad-spend authorization for that campaign (convex/marketingSpend.ts): a level alone
  // never authorizes spending, and raising the total an authorization allows is always the Owner's.
  action("marketing.draft_campaign", "marketing", "Draft a campaign: audience, offer, message, ad copy and its launch package (nothing is published or spent)", "execute", { outsider: false }),
  action("marketing.draft_content_plan", "marketing", "Draft a month of organic posts for you to approve (publishing them is a separate permission)", "execute", { outsider: false }),
  action("marketing.read_results", "marketing", "Read results from connected Meta and Google ad accounts (read-only: nothing in either account changes)", "execute", { outsider: false }),
  action("marketing.review_results", "marketing", "Review launched campaigns each week and recommend what to keep, change or stop (you decide)", "execute", { outsider: false }),
  action("marketing.gather_research", "marketing", "Gather research from your records, reviews, keyword ideas, your website and what you upload", "execute", { outsider: false }),
  action("marketing.hand_off", "marketing", "Hand a capacity, lead or customer question to Sales, Dispatch, Retention, Quality, Care or Recruiter", "execute", { outsider: false }),
  action("marketing.schedule_post", "marketing", "Schedule an approved post to publish on your connected Facebook Page, Instagram account or Google Business Profile", "propose"),
  action("marketing.publish_post", "marketing", "Publish an approved post now on your connected Facebook Page, Instagram account or Google Business Profile", "propose"),
  action("marketing.create_paused_campaign", "marketing", "Create an approved campaign in your connected ad account, paused (nothing runs or spends)", "propose", { outsider: false }),
  action("marketing.pause_paid_campaign", "marketing", "Pause a running campaign Selestial created (stops spending)", "propose", { outsider: false }),
  // Spending. Off until the Owner turns each on, and never past the campaign's ad-spend authorization.
  action("marketing.activate_paid_campaign", "marketing", "Turn on a paused campaign so it starts spending, within the budget you authorized for it", "propose", { money: true, initial: "off" }),
  action("marketing.resume_paid_campaign", "marketing", "Turn a paused campaign back on, within the budget you authorized for it", "propose", { money: true, initial: "off" }),
  action("marketing.adjust_budget", "marketing", "Change a running campaign's daily budget inside the range you authorized for it", "propose", { money: true, initial: "off" }),

  // Prospector (convex/lib/prospector; docs/prospector/01-decisions.md). Research and contact finding reach no one
  // outside the company. Every email to a business is an outsider action and starts on Ask me first; the Owner's
  // Prospector confirmation is what may raise first emails, follow-ups and answers to "Act and notify me" (decision 7).
  action("prospector.research_accounts", "prospector", "Find and research commercial businesses in your service area for the industries you chose (uses credits within your Prospector limit)", "execute", { outsider: false }),
  action("prospector.find_contacts", "prospector", "Identify who buys cleaning at a suitable business, and find and verify their work email (uses credits within your Prospector limit)", "execute", { outsider: false }),
  action("prospector.send_outreach", "prospector", "Send a first email to a new commercial contact from your outreach inbox", "execute_and_report"),
  action("prospector.send_follow_up", "prospector", "Send up to the follow-ups your strategy allows when a first email gets no reply", "execute_and_report"),
  action("prospector.reply_and_qualify", "prospector", "Answer a prospect's basic question from approved company knowledge and ask what Sales needs to know", "execute_and_report"),
  action("prospector.hand_off", "prospector", "Hand qualified interest to Sales with its full context; Sales then owns the conversation", "execute", { outsider: false }),
  // Selestial's own actions for agents (convex/agents/tools/appActions.ts): what a person asks for in agent chat runs as
  // Company Chat would run it for them; anything Chat confirms, or the agent starts on its own, waits for a person.
  action("recruiter.app_action", "recruiter", "Do what you ask in chat with Selestial's own actions (records, drafts, booking forms, tasks); anything Chat would confirm still comes to you", "execute", { outsider: false }),
  action("sales.app_action", "sales", "Do what you ask in chat with Selestial's own actions (records, drafts, booking forms, tasks); anything Chat would confirm still comes to you", "execute", { outsider: false }),
  action("dispatch.app_action", "dispatch", "Do what you ask in chat with Selestial's own actions (records, drafts, booking forms, tasks); anything Chat would confirm still comes to you", "execute", { outsider: false }),
  action("customer-care.app_action", "customer-care", "Do what you ask in chat with Selestial's own actions (records, drafts, booking forms, tasks); anything Chat would confirm still comes to you", "execute", { outsider: false }),
  action("retention.app_action", "retention", "Do what you ask in chat with Selestial's own actions (records, drafts, booking forms, tasks); anything Chat would confirm still comes to you", "execute", { outsider: false }),
  action("quality.app_action", "quality", "Do what you ask in chat with Selestial's own actions (records, drafts, booking forms, tasks); anything Chat would confirm still comes to you", "execute", { outsider: false }),
  action("marketing.app_action", "marketing", "Do what you ask in chat with Selestial's own actions (records, drafts, booking forms, tasks); anything Chat would confirm still comes to you", "execute", { outsider: false }),
  action("prospector.app_action", "prospector", "Do what you ask in chat with Selestial's own actions (records, drafts, booking forms, tasks); anything Chat would confirm still comes to you", "execute", { outsider: false }),
  action("sales.publish_booking_form", "sales", "Publish a booking form Sales prepared (always your approval first)", "propose", { ceiling: "propose", outsider: false }),
  // Setup from an agent's own chat (agents/tools/configuration.ts): only when a person asks there, as that person. Each
  // change takes effect for real people, so it always waits for approval of its exact preview.
  action("sales.configure", "sales", "Publish services and approve service changes when you ask in Sales chat, after the exact preview is approved, and prepare workflow drafts to review", "execute", { outsider: false }),
  action("dispatch.configure", "dispatch", "Change Dispatch timing, reminders and escalation when you ask in Dispatch chat, after the exact preview is approved, and prepare workflow drafts to review", "execute", { outsider: false }),
  action("care.configure", "customer-care", "Change messaging rules and email names and signature, and approve company knowledge, when you ask in Customer Care chat, after the exact preview is approved", "execute", { outsider: false }),

  action("recruiter.acknowledge_and_collect", "recruiter", "Acknowledge, answer questions, request missing details", "execute"),
  // An owner opt-in (decided November 15 and confirmed November 22, 2026): only a published fixed requirement, decided in code from the answers.
  action("recruiter.decline_fixed_requirement", "recruiter", "Decline an applicant who doesn't meet a published fixed requirement (decided from their answers, never on judgment)", "execute_and_report"),
  action("recruiter.run_interview", "recruiter", "Coordinate and run the interview", "execute"),
  action("recruiter.advance_candidate", "recruiter", "Move a candidate forward, mark a cleaner ready", "propose", { ceiling: "propose", outsider: false }),
  action("recruiter.close_applications", "recruiter", "Close applications in bulk without contacting anyone, and erase applicants' details when you ask", "propose", { ceiling: "propose", outsider: false }),
  action("recruiter.send_invitation", "recruiter", "Email an applicant the application link", "execute"),
  action("recruiter.follow_up", "recruiter", "Remind an applicant about an unfinished application", "execute"),
  action("recruiter.reply_inquiry", "recruiter", "Reply to someone asking about work with the open roles and the application link", "execute"),
  action("recruiter.interview_reminder", "recruiter", "Remind an applicant of their booked interview", "execute"),
  action("recruiter.answer_questions", "recruiter", "Answer an applicant's routine question from the role's approved details and the Hiring FAQ", "execute"),
  action("recruiter.send_offer", "recruiter", "Send a hiring offer on terms the Owner approved", "propose", { ceiling: "propose" }),
  // The hiring path (lib/recruiter/match/policy.ts). Each does nothing by itself: it also needs the Owner's own approval of
  // one role's exact offer, rules, openings and dates. Off until the Owner turns each on, and never raised by an agent
  // mode. A person's own offer stays on recruiter.send_offer, which nothing here changes.
  action("recruiter.send_standing_offer", "recruiter", "Send the offer you approved for a role to an applicant who meets every requirement, on a role whose hiring path you approved", "execute_and_report", { initial: "off" }),
  action("recruiter.send_standing_agreement", "recruiter", "Prepare and send the working agreement you approved and signed ahead for a role, and add your signature once the new cleaner has signed", "execute_and_report", { initial: "off" }),
  action("recruiter.activate_worker", "recruiter", "Make a new cleaner active once every check needed for work is done, on a role whose hiring path you approved", "execute_and_report", { initial: "off", outsider: false }),
  action("recruiter.onboarding_reminder", "recruiter", "Send onboarding links and remind new cleaners about unfinished steps", "execute"),
  action("recruiter.urgent_outreach", "recruiter", "Contact existing applicants about an urgent staffing need", "propose"),
  // Setup from Recruiter's own chat (docs/chat/configuration-actions.md): only when a person asks there, as that
  // person, with the same functions as the setup workspace. Drafts reach nobody; publishing always waits for the Owner.
  action("recruiter.prepare_setup", "recruiter", "Prepare hiring setup drafts (role, application, message wording, reminder timing, workflow drafts) when you ask in Recruiter chat", "execute", { outsider: false }),
  action("recruiter.publish_application", "recruiter", "Publish an application or change an open role, after the Owner approves the exact preview", "propose", { ceiling: "propose", outsider: false }),
];

/** These need a person at any setting. They are not permissions, so nothing can switch them on. */
export const PERSON_ONLY: readonly { key: string; label: string }[] = [
  // This label is the published wording of the Terms and the Security Overview (src/lib/trust/documents), and a
  // test holds them equal. It changes only with a new published version, which the Owner dates. Declining an
  // applicant on a published fixed requirement (recruiter.decline_fixed_requirement) is an Owner opt-in that
  // Agent Controls shows with a legal-review caution; nothing decided on judgment is ever an agent's.
  { key: "person.cleaner_consequence", label: "Any consequence for a cleaner, including rejecting or ending a worker" },
  { key: "person.after_background_check", label: "Any decision that follows a background check" },
  { key: "person.pay_run", label: "Paying out a pay run" },
  { key: "person.change_prices_pay_policies", label: "Changing prices, pay rates or policies" },
  { key: "person.legal_injury_damage_dispute", label: "Anything legal, an injury, property damage or a payment dispute" },
];

const BY_KEY = new Map(ACTIONS.map((def) => [def.key, def]));

export function actionDef(key: string): ActionDef | undefined {
  return BY_KEY.get(key);
}

/** Every company starts with review: anything an outsider sees begins on Propose, whatever it loosens to later. */
export function initialLevel(def: ActionDef): Level {
  if (def.initial) return def.initial;
  return def.outsider && rank(def.standard) > rank("propose") ? "propose" : def.standard;
}
