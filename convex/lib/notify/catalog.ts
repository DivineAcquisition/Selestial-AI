/**
 * What Selestial tells the people who run a company, by email, and who owns each notice
 * (docs/email/00-architecture.md §5). One list, read by the router, the preferences page and the tests.
 *
 * In-app records (tasks, approvals, the billing screen) always exist. These notices are layered on top,
 * so turning one off never hides anything in the product.
 */
import { v } from "convex/values";

import type { Role } from "../roles";

// ── Categories: what a person can turn on or off ─────────────────────────────────────────────────

export const NOTICE_CATEGORIES = ["security", "account", "support", "approvals", "escalations", "activity", "digest", "product"] as const;
export type NoticeCategory = (typeof NOTICE_CATEGORIES)[number];
export const noticeCategoryValidator = v.union(...NOTICE_CATEGORIES.map((c) => v.literal(c)));

export type CategoryInfo = {
  label: string;
  /** What arrives under it, in one sentence. */
  about: string;
  /** On for a person who has never changed it. */
  defaultOn: boolean;
  /**
   * Who can't turn it off. "everyone": security notices. "owner": the Owner always gets account notices
   * (a payment failing, an inbox disconnecting) because nobody else can fix them.
   */
  locked?: "everyone" | "owner";
  /** Mail a person can leave with one click (List-Unsubscribe). Never security or account notices. */
  unsubscribable: boolean;
};

export const CATEGORY_INFO: Record<NoticeCategory, CategoryInfo> = {
  security: { label: "Security", about: "Changes to who can get in, connected inboxes, where payouts go, and your company's data.", defaultOn: true, locked: "everyone", unsubscribable: false },
  account: { label: "Account & connections", about: "A payment that didn't go through, credits running out, or an inbox that needs reconnecting.", defaultOn: true, locked: "owner", unsubscribable: false },
  support: { label: "Help & Support", about: "Your own requests to Selestial Support: that we have it, our replies, when we need something from you, and when it's resolved. Every reply is also in Help & Support in the app.", defaultOn: true, unsubscribable: false },
  approvals: { label: "Approvals", about: "When an agent you've set to Ask me first wants to do something, and a reminder before its deadline.", defaultOn: true, unsubscribable: true },
  escalations: { label: "Urgent operations", about: "When a visit is at risk and Dispatch can't fix it on its own, a customer raises a serious concern, a customer case needs your decision, or a commitment to a customer is overdue.", defaultOn: true, unsubscribable: true },
  activity: { label: "What your agents did", about: "One recap a day of what agents did on their own when set to Act and notify me. Also how customer cases ended, and customer payments that failed.", defaultOn: true, unsubscribable: true },
  digest: { label: "Weekly summary", about: "Monday morning: last week's visits, payments and decisions from your records, and what's waiting on you.", defaultOn: true, unsubscribable: true },
  product: { label: "Product news", about: "An email when Selestial makes a major update. Every change is on the updates page, week by week.", defaultOn: false, unsubscribable: true },
};

/** Whether this person may turn this category off. */
export function canTurnOff(category: NoticeCategory, role: Role): boolean {
  const locked = CATEGORY_INFO[category].locked;
  return !(locked === "everyone" || (locked === "owner" && role === "owner"));
}

// ── Events: what sends a notice ──────────────────────────────────────────────────────────────────

/**
 * critical: goes at once, any hour. high and normal: go at once, outside the night hours on the company's
 * clock. digest: only as part of its own scheduled send.
 */
export type Priority = "critical" | "high" | "normal" | "digest";

/** Who gets it, by role. "connector" adds the member who connected the thing it's about. */
export type Audience = "owner" | "managers" | "everyone";

export const NOTICE_EVENTS = ["welcome", "security_change", "approval_needed", "approval_expiring", "agent_acted", "dispatch_escalation", "weekly_digest", "plan_payment_failed", "credits_running_low", "credits_exhausted", "customer_payment_failed", "inbox_reconnect", "retention_serious", "retention_attention", "retention_outcome", "quality_serious", "quality_attention", "texting_progress", "texting_attention", "activation_result", "activation_summary", "support_summary", "service_attention", "plan_access", "worker_ready", "plan_price_change", "quo_attention", "migration_complete", "recruiter_attention", "recruiter_activity", "calendar_event", "founding_claimed", "care_urgent", "care_attention", "plan_subscription", "support_received", "support_reply", "support_needs_info", "support_resolved", "support_ai_answer", "support_ai_followup", "highlevel_attention", "highlevel_request", "visit_reported", "prospector_attention", "prospector_handoff", "inbox_mention", "recruiter_ready", "email_attention", "objective_attention", "objective_result", "launch_quality", "launch_care", "booking_request", "urgent_request", "booking_confirmed_online", "customer_update_due", "customer_notice_attention"] as const;
export type NoticeEvent = (typeof NOTICE_EVENTS)[number];
export const noticeEventValidator = v.union(...NOTICE_EVENTS.map((e) => v.literal(e)));

export type EventInfo = {
  category: NoticeCategory;
  priority: Priority;
  audience: Audience;
  /** The system that owns it. Selestial sends nothing another system already sends. */
  owner: "selestial";
  /** In words, for the catalog and the preferences page. */
  when: string;
};

export const EVENT_INFO: Record<NoticeEvent, EventInfo> = {
  welcome: { category: "account", priority: "normal", audience: "owner", owner: "selestial", when: "Once, when an Owner creates a company." },
  security_change: { category: "security", priority: "critical", audience: "owner", owner: "selestial", when: "A role changes, someone is removed, an inbox is connected, the payout account changes, deletion is requested, an export is ready, or single sign-on is turned on, turned off or about to lapse." },
  approval_needed: { category: "approvals", priority: "high", audience: "managers", owner: "selestial", when: "An agent set to Ask me first proposes something. The first goes at once; any that follow within four hours come together in one email. An urgent one never waits." },
  approval_expiring: { category: "approvals", priority: "high", audience: "managers", owner: "selestial", when: "About two hours before an undecided proposal's deadline, with anything else due soon after in the same email." },
  agent_acted: { category: "activity", priority: "normal", audience: "managers", owner: "selestial", when: "An agent set to Act and notify me did something on its own. One recap a day, at 5:30 PM company time, for all your agents." },
  dispatch_escalation: { category: "escalations", priority: "critical", audience: "everyone", owner: "selestial", when: "A cleaner hasn't checked in, may not show, or nobody has taken a visit close to its start." },
  weekly_digest: { category: "digest", priority: "digest", audience: "everyone", owner: "selestial", when: "Mondays at 7:30 AM company time." },
  plan_payment_failed: { category: "account", priority: "critical", audience: "owner", owner: "selestial", when: "The Selestial plan payment is declined." },
  credits_running_low: { category: "account", priority: "normal", audience: "owner", owner: "selestial", when: "The company has used 70%, 85%, 95% or all of the month's included credits (its alert levels in Plan & Usage)." },
  credits_exhausted: { category: "account", priority: "high", audience: "owner", owner: "selestial", when: "Selestial Credits run out and AI work pauses." },
  customer_payment_failed: { category: "activity", priority: "high", audience: "managers", owner: "selestial", when: "A customer's card payment fails." },
  inbox_reconnect: { category: "account", priority: "critical", audience: "owner", owner: "selestial", when: "A connected inbox stops working." },
  retention_serious: { category: "escalations", priority: "critical", audience: "managers", owner: "selestial", when: "A customer reports a safety, damage, theft or staff-conduct concern." },
  retention_attention: { category: "escalations", priority: "high", audience: "managers", owner: "selestial", when: "A customer case needs a person's decision and no approval is already waiting, or a commitment to a customer has passed its deadline." },
  retention_outcome: { category: "activity", priority: "normal", audience: "managers", owner: "selestial", when: "A recovery, plan-change, renewal or return case closes with its recorded outcome. Part of the daily recap." },
  quality_serious: { category: "escalations", priority: "critical", audience: "owner", owner: "selestial", when: "A visit's record, a report or a conversation shows a possible safety, damage, theft, injury or conduct concern. Only the Owner sees the case." },
  quality_attention: { category: "escalations", priority: "high", audience: "managers", owner: "selestial", when: "A quality case needs a person's decision, or a correction's record did not meet its acceptance criteria." },
  texting_progress: { category: "account", priority: "normal", audience: "owner", owner: "selestial", when: "Business texting: Selestial received the setup, the carriers approved it while the number is still connecting, texting is ready, or a number is being released or moved." },
  texting_attention: { category: "account", priority: "high", audience: "owner", owner: "selestial", when: "Business texting needs the Owner (a correction, a confirmation code or another number), the carriers paused it, or the setup was turned down or stopped by a problem." },
  activation_result: { category: "activity", priority: "normal", audience: "owner", owner: "selestial", when: "The first useful result of the agent work the Owner started is ready: a draft, a form, prepared follow-ups or a decision." },
  activation_summary: { category: "activity", priority: "normal", audience: "owner", owner: "selestial", when: "The first batch of agent work the Owner started has settled: what was made, what waits on them, and anything blocked." },
  recruiter_ready: { category: "activity", priority: "normal", audience: "owner", owner: "selestial", when: "Once, when Recruiter's setup has finished: whether the application is live, whether the workforce agreement draft is ready for review, and whether the hiring inbox still needs connecting." },
  service_attention: { category: "account", priority: "high", audience: "owner", owner: "selestial", when: "Something in Selestial needs the Owner to act (reconnect an app, retry work, update an address), or a serious interruption begins. One email per problem, never one per retry." },
  plan_access: { category: "account", priority: "critical", audience: "owner", owner: "selestial", when: "The Selestial plan is unpaid: the first failed payment, the third (with the day the account locks), the lock on day 7, the agents stopping 7 days later, and the account reopening once paid." },
  migration_complete: { category: "activity", priority: "normal", audience: "owner", owner: "selestial", when: "An import in Move to Selestial finished: what came in, what needs a look, and that nothing goes live until you release it." },
  support_summary: { category: "security", priority: "high", audience: "owner", owner: "selestial", when: "Selestial Support finished a session in which it changed something: what it changed, and why it was there." },
  founding_claimed: { category: "account", priority: "high", audience: "owner", owner: "selestial", when: "Once, when Autumn's record shows the company's first payment at the founding price went through: the price, until when, and the setup step to start with." },
  plan_subscription: { category: "account", priority: "high", audience: "owner", owner: "selestial", when: "Once each, when billing confirms it: a retention discount was applied (the payments and dates), the subscription was set to end (the last day of access), it was reactivated, and access ended." },
  plan_price_change: { category: "account", priority: "high", audience: "owner", owner: "selestial", when: "Once, about 30 days before the early-user price ends: the date the plan moves to the full price, and the new price." },
  quo_attention: { category: "account", priority: "high", audience: "owner", owner: "selestial", when: "The connected Quo account stops working (a rejected key, no credits, registration, an outage) or is disconnected." },
  recruiter_attention: { category: "escalations", priority: "high", audience: "managers", owner: "selestial", when: "An applicant replied and Recruiter can't answer by itself, or a message to an applicant didn't go through." },
  recruiter_activity: { category: "activity", priority: "normal", audience: "managers", owner: "selestial", when: "New applicants and inquiries Recruiter found, in the daily recap; and at once when an applicant books an interview." },
  prospector_attention: { category: "escalations", priority: "high", audience: "managers", owner: "selestial", when: "A reply to Prospector needs a person: someone else answered, they pointed to a colleague, or Prospector can't place it. Prospector writes nothing more there until someone decides." },
  email_attention: { category: "account", priority: "high", audience: "owner", owner: "selestial", when: "Your business email needs you: it was paused (by Selestial, or to protect delivery), your domain was approved, verified or stopped verifying, or an email arrived that needs a person." },
  prospector_handoff: { category: "activity", priority: "normal", audience: "managers", owner: "selestial", when: "Prospector handed a business that wrote back to Sales, with what is known and what is still open. Not sent to whoever handed it over." },
  objective_attention: { category: "escalations", priority: "high", audience: "managers", owner: "selestial", when: "An objective you started needs a person: a decision its work is waiting on, a visit inside the coverage window with no cleaner and no offer, or a standard under its line. Once per fact, never per internal step." },
  objective_result: { category: "activity", priority: "normal", audience: "managers", owner: "selestial", when: "An objective you started reached its first verified result, or ended (achieved, partly met, missed or stopped), with what continues on its own." },
  worker_ready: { category: "activity", priority: "normal", audience: "managers", owner: "selestial", when: "A new cleaner's onboarding was approved as complete, so Dispatch can consider them for visits." },
  care_urgent: { category: "escalations", priority: "critical", audience: "managers", owner: "selestial", when: "A client reports a safety, damage, theft, injury or conduct concern, or another urgent request reaches Care. Your Care's Playbook escalation contacts are told, or every Owner and Manager." },
  care_attention: { category: "escalations", priority: "high", audience: "managers", owner: "selestial", when: "A client's request needs a person and no approval is already waiting: Care can't do it, a change was made but the client's message didn't go, or the client stopped answering." },
  highlevel_attention: { category: "account", priority: "high", audience: "owner", owner: "selestial", when: "The HighLevel connection stops working: HighLevel ended Selestial's access, or the Selestial app was removed in HighLevel." },
  highlevel_request: { category: "escalations", priority: "high", audience: "managers", owner: "selestial", when: "A client asked through HighLevel to reschedule or cancel, or complained. Care works it as usual; this tells you at once. Urgent ones come as urgent client requests instead." },
  visit_reported: { category: "activity", priority: "normal", audience: "managers", owner: "selestial", when: "A cleaner reported a visit done, or done with something left, from their job link: the checklist, the photos, and that Quality reviews it next. One email per report." },
  inbox_mention: { category: "activity", priority: "high", audience: "everyone", owner: "selestial", when: "A teammate names you with @ in an internal note on an Inbox conversation. Only the people named are told, never the person who wrote it." },
  calendar_event: { category: "activity", priority: "normal", audience: "managers", owner: "selestial", when: "Someone else puts you on a Calendar event (a meeting, appointment, training session or inspection), or moves or cancels one you are on. Only the people on it are told." },
  launch_quality: { category: "account", priority: "normal", audience: "owner", owner: "selestial", when: "Once, when the quality standards you approved in setup go live: what they check, a sample inspection, and anything still open." },
  launch_care: { category: "account", priority: "normal", audience: "owner", owner: "selestial", when: "Once, when your customer support address has been tested and works: the exact address to give out." },
  // From convex/lib/notices, once the company turns them on (docs/notifications/00-architecture.md).
  booking_request: { category: "activity", priority: "high", audience: "managers", owner: "selestial", when: "Someone sends a request from a booking page that has \u201cTell the office about each request\u201d on. One email per request." },
  urgent_request: { category: "escalations", priority: "high", audience: "managers", owner: "selestial", when: "A booking request asks for today or tomorrow, and again, once, if nobody has picked it up in the time you set." },
  booking_confirmed_online: { category: "activity", priority: "normal", audience: "managers", owner: "selestial", when: "A customer finished a booking online. Off unless your company turns it on. Once per booking." },
  customer_update_due: { category: "escalations", priority: "critical", audience: "managers", owner: "selestial", when: "A message telling a client their cleaner is late has waited for a person longer than you allow, or the promised window is about to end." },
  customer_notice_attention: { category: "escalations", priority: "high", audience: "managers", owner: "selestial", when: "A client wasn't told their visit moved or was cancelled, because the message couldn't go. The change itself stands." },
  // Help & Support (docs/support/00-architecture.md): only ever to the person who opened the request, and only
  // when SUPPORT_EMAILS=on. "critical" for the receipt only because the person just asked and is waiting for it.
  support_received: { category: "support", priority: "critical", audience: "owner", owner: "selestial", when: "Right after you send a request to Selestial Support: its reference, and that a person will read it. Only to you." },
  support_reply: { category: "support", priority: "high", audience: "owner", owner: "selestial", when: "Selestial Support replied to your request. Only to the person who asked." },
  support_needs_info: { category: "support", priority: "high", audience: "owner", owner: "selestial", when: "Selestial Support needs something from you to carry on with your request. Only to the person who asked." },
  support_resolved: { category: "support", priority: "normal", audience: "owner", owner: "selestial", when: "Selestial Support resolved your request, with what fixed it. Only to the person who asked." },
  // The email support agent (convex/supportEmailAgent.ts), only when SUPPORT_EMAIL_AGENT=on. An answer is "critical" like the
  // receipt it replaces: the person just wrote and is waiting. A check-in waits for the morning.
  support_ai_answer: { category: "support", priority: "critical", audience: "managers", owner: "selestial", when: "Selestial AI Support answered an email you sent to Selestial Support, or passed it to a person. Only to you." },
  support_ai_followup: { category: "support", priority: "high", audience: "managers", owner: "selestial", when: "A check-in about an answer you haven't replied to: two at most, and you can turn them off. Only to you." },
};

/** The roles an audience reaches. */
export function rolesFor(audience: Audience): readonly Role[] {
  return audience === "owner" ? ["owner"] : audience === "managers" ? ["owner", "manager"] : ["owner", "manager", "office"];
}

/** Hours on the company's clock when only critical notices go: 9 PM to 7 AM. */
export const NIGHT = { start: "21:00", end: "07:00" } as const;

/**
 * Small facts captured when the event happened (a name, a role, an amount), for notices whose record can
 * change afterwards. Never message text, never a token.
 */
export const noticeFactsValidator = v.record(v.string(), v.union(v.string(), v.number(), v.boolean(), v.null()));
export type NoticeFacts = typeof noticeFactsValidator.type;
