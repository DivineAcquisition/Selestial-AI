/**
 * Starter actions for the page the person is on. Each one asks for something Company Chat can actually do
 * with its registered tools (convex/lib/chat/tools.ts): read and summarize records, draft a document or a
 * service draft, or prepare an action that still waits for the person's approval. None of them sends,
 * publishes, charges or launches anything. Those stay unsupported in chat and are answered with the blocker.
 *
 * Starters prefill the composer. They are never sent on the person's behalf.
 */
import type { Agent } from "../../../../convex/lib/statuses";

export type PageStarters = { label: string; starters: readonly string[] };

const ROOT = "/app";

/** Most specific first: the first prefix that matches wins. */
const BY_PREFIX: readonly [string, PageStarters][] = [
  [`${ROOT}/agents/sales/playbook`, { label: "Sales playbook", starters: ["Suggest approved answers for the questions customers ask us most.", "Explain when Sales follows up and when it hands a lead to me."] }],
  [`${ROOT}/agents/sales/internal-booking`, { label: "Internal Booking", starters: ["Which booking drafts are still waiting on something, and what?", "Help me price a recurring cleaning for a new customer."] }],
  [`${ROOT}/agents/sales/book`, { label: "This booking", starters: ["What is still missing before this booking can be confirmed?", "Check this price against our published services."] }],
  [`${ROOT}/agents/sales/booking-forms`, { label: "Booking Forms", starters: ["What would a customer see when booking our most popular service online?", "Which of our services aren't bookable online yet?"] }],
  [`${ROOT}/agents/sales`, { label: "Sales", starters: ["Which opportunities need me today?", "Summarize quotes that haven't had an answer yet."] }],
  [`${ROOT}/agents/prospector/strategy`, { label: "Prospector strategy", starters: ["Explain what Prospector may do under our current strategy and limits.", "Which industries in our service area suit our crews' free hours?"] }],
  [`${ROOT}/agents/prospector`, { label: "Prospector", starters: ["Which accounts are waiting on something, and what?", "Summarize replies Prospector handed to Sales this week."] }],
  [`${ROOT}/agents/marketing`, { label: "Marketing", starters: ["Draft a campaign brief to fill open weekday capacity.", "Draft three ad headlines for our recurring home cleaning."] }],
  [`${ROOT}/agents/retention`, { label: "Retention", starters: ["Which customers need attention this week, and why?", "Draft a check-in message for a customer who skipped two visits."] }],
  [`${ROOT}/agents/dispatch/playbook`, { label: "Dispatch playbook", starters: ["Build a room-by-room checklist for a standard home cleaning.", "Explain what happens when a cleaner declines a visit."] }],
  [`${ROOT}/agents/dispatch`, { label: "Dispatch", starters: ["Review tomorrow's staffing gaps.", "Which visits this week have no confirmed cleaner yet?"] }],
  [`${ROOT}/agents/quality`, { label: "Quality", starters: ["Summarize completed visits that are missing evidence.", "Draft a standard for move-out cleanings."] }],
  [`${ROOT}/agents/customer-care`, { label: "Care", starters: ["Which client requests are waiting on an update from us?", "Draft a reply confirming a schedule change."] }],
  [`${ROOT}/agents/recruiter`, { label: "Recruiter", starters: ["Summarize applicants waiting on me.", "Draft interview questions for a part-time cleaner role."] }],
  [`${ROOT}/services`, { label: "Services", starters: ["Draft a new service from what you know about my business.", "Compare what a deep clean leaves us after labor and supplies."] }],
  [`${ROOT}/agreements`, { label: "Agreements", starters: ["Draft a recurring home cleaning agreement from our services.", "Which terms in this agreement are still to confirm?"] }],
  [`${ROOT}/clients`, { label: "Clients", starters: ["Summarize this client's upcoming visits and open requests.", "Which clients haven't booked in 60 days?"] }],
  [`${ROOT}/cleaners`, { label: "Cleaners", starters: ["Which cleaners aren't ready for jobs yet, and what's missing?", "Build a cleaner onboarding checklist."] }],
  [`${ROOT}/calendar`, { label: "Calendar", starters: ["What's on the schedule for the dates I'm looking at?", "Is anyone uncovered on the days in view?"] }],
  [`${ROOT}/inbox`, { label: "Inbox", starters: ["Help me reply to this conversation.", "Summarize conversations still waiting on us."] }],
  [`${ROOT}/finance`, { label: "Revenue", starters: ["Which invoices are overdue, and by how much?", "Summarize this month's money in and out."] }],
  [`${ROOT}/approvals`, { label: "Approvals", starters: ["Explain the oldest approval waiting on me.", "What happens if I decline this approval?"] }],
];

export function startersFor(path: string | null | undefined): PageStarters | null {
  if (!path) return null;
  const bare = path.split("?")[0];
  for (const [prefix, starters] of BY_PREFIX) {
    if (bare === prefix || bare.startsWith(`${prefix}/`)) return starters;
  }
  return null;
}

/** What each agent is good for, as first messages to try with it. */
export const AGENT_STARTERS: Record<Agent, string[]> = {
  sales: ["Which leads have gone quiet?", "Draft a follow-up for my oldest open quote", "What's in my pipeline this week?"],
  recruiter: ["Who applied this week?", "Which applicants are waiting on me?", "Score the newest applicants"],
  dispatch: ["Which visits tomorrow have no cleaner?", "Who can cover a call-out this afternoon?", "Any visits running late today?"],
  retention: ["Which customers are going quiet?", "Show open retention cases", "Who should I check in with this week?"],
  quality: ["Review yesterday's completed visits", "Show pass rates by cleaner", "Which visits are missing photos?"],
  "customer-care": ["What care requests are open?", "Any complaints that need me?", "Summarize today's customer messages"],
  marketing: ["Draft three posts for this week", "What campaigns are running?", "Ideas for a spring promotion"],
  prospector: ["Show suitable accounts", "Which accounts still need research?", "Who looks like the best fit?"],
};
