/**
 * What's new: product changes and developer changes, kept apart. An entry is written only for something that
 * shipped, with the date it shipped (taken from the code's own release notes). Nothing upcoming is listed.
 *
 * This list is the only source of public release notes: the weekly updates page, the changelog page, What's new in Help
 * & Support and the update emails all read it (docs/releases/00-runbook.md). Everything in it is public, so it holds public words
 * only. The rules an entry must pass, and the optional fields, are in ./releaseNotes.ts. An `id` never changes: it is
 * the note's address, and it is how the workspace and email know who has already seen it.
 */
import type { DocAudience } from "./model";
import type { ReleaseArea, ReleaseCategory } from "./releaseNotes";

export type ChangelogEntry = {
  id: string;
  /** The day it became available to the people it names, YYYY-MM-DD. */
  date: string;
  audience: DocAudience;
  title: string;
  body: string;
  links: { label: string; href: string }[];
  /** What kind of change it is. Older entries were written without one and stay that way. */
  category?: ReleaseCategory;
  /** The part of Selestial it belongs to. An agent's area is shown and emailed only where the plan has that agent. */
  area?: ReleaseArea;
  /** Who can use it, or what they need first, when that isn't everyone: "Owners and Managers, on Operate and Expand." */
  who?: string;
  /** How to get to it and use it, one step at a time, in the words on the screen. Written whenever something moved or works differently. */
  steps?: string[];
  /** A change worth an email of its own. HQ offers these to send; everything else waits on the updates page. */
  major?: true;
};

export const CHANGELOG: ChangelogEntry[] = [
  {
    id: "2026-12-29-square-book-again",
    date: "2026-12-29",
    audience: "product",
    category: "fixed",
    area: "booking",
    title: "Customers can book again after paying with Square",
    body: "A customer who paid through Square and chose Book another visit was told the booking was open in another tab. It now starts a new booking. You don’t need to change anything on your forms.",
    who: "Companies that take Square payments on a booking form",
    links: [],
  },
  {
    id: "2026-12-28-booking-form-payments",
    date: "2026-12-28",
    audience: "product",
    category: "action_required",
    area: "booking",
    major: true,
    title: "Check what customers pay on your booking forms",
    body: "Forms that book instantly now take a payment: your own payment policy, or a 25% deposit if you haven’t set one. This includes forms that were already live. If card payments aren’t set up yet, a form with no payment chosen takes requests instead. Forms for homes now also ask the home’s size, and new forms take payment before the address.",
    who: "Owners with a booking form that books instantly",
    steps: [
      "Open Sales, then Booking Forms, and select Booking rules.",
      "Under Payment policies, set what customers pay when they book. To let them pay later, select Allow pay after the visit. Then select Save booking rules.",
      "Open each form, choose the policy under Payment when booking, and publish.",
    ],
    links: [{ label: "Open Booking rules", href: "/app/agents/sales/booking-forms?panel=rules" }],
  },
  {
    id: "2026-12-28-two-pipelines",
    date: "2026-12-28",
    audience: "product",
    category: "improved",
    area: "sales",
    major: true,
    title: "Homes and commercial work each have their own pipeline",
    body: "Pipeline now has a Residential and a Commercial view, each with stages that match how that work is sold. A deal with a proposal or a booking under way moves by itself as that changes, and you can move the rest. The deals you already have are placed for you.",
    who: "Everyone on a plan with Sales",
    steps: ["Open Sales, then Pipeline.", "Choose Residential or Commercial at the top. Short-term rentals are with Commercial.", "Open the menu on a deal to book it, take it over or move it to another stage."],
    links: [{ label: "Open Pipeline", href: "/app/agents/sales/pipeline" }],
  },
  {
    id: "2026-12-28-cash-finishes-booking",
    date: "2026-12-28",
    audience: "product",
    category: "improved",
    area: "booking",
    title: "Cash can finish an online booking",
    body: "When a customer leaves an online booking at the payment and pays you another way, record it on their invoice. Once what’s due is covered, the visit is booked and they get the confirmation. If the time has passed or was taken, you get a task to agree on a new one.",
    who: "Owners, on Launch, Operate and Expand",
    steps: ["Open Revenue, then Invoices & Payments.", "Open the customer’s invoice and select Record payment.", "Read what it will do to the booking, confirm that you received the money, and record it."],
    links: [{ label: "Open Revenue", href: "/app/finance" }],
  },
  {
    id: "2026-12-28-fewer-agent-emails",
    date: "2026-12-28",
    audience: "product",
    category: "improved",
    area: "account",
    title: "Fewer emails from your agents",
    body: "Decisions waiting on you now come together: the first email goes right away, and anything that follows within four hours arrives in one. Urgent ones still go at once. What agents did on their own comes in one recap a day, at 5:30 PM your company’s time.",
    who: "Owners and Managers",
    steps: ["Open Settings, then My notifications, to choose which emails you get.", "Open Approvals to see everything that is waiting on you at any time."],
    links: [{ label: "Open My notifications", href: "/app/settings/notifications" }],
  },
  {
    id: "2026-12-06-docs",
    date: "2026-12-06",
    audience: "product",
    title: "Selestial documentation",
    body: "Guides for every agent, with what each does on its own, what waits for you, and how to pause it. The same guides appear in Help & Support in your workspace.",
    links: [{ label: "Working with your agents", href: "doc:docs-agent-sales" }],
  },
  {
    id: "2026-12-06-developers",
    date: "2026-12-06",
    audience: "developers",
    title: "Selestial API v1, by invitation",
    body: "Send new inquiries and job applications to a company's AI team, read their status, and receive signed webhooks when they change. Access is invite-only during the pilot; the Owner manages keys and webhooks in Settings › Developer access. The Google Ads lead-form endpoint and the import file formats are documented beside it.",
    links: [
      { label: "Selestial API reference", href: "/developers" },
      { label: "Connect your website or a partner", href: "doc:help-connect-integration" },
    ],
  },
  {
    id: "2026-12-05-marketing",
    date: "2026-12-05",
    audience: "product",
    title: "Marketing is released",
    body: "Marketing drafts campaigns, launch packages and content plans, and reads results from connected ad accounts. You approve and launch everything yourself. Each agent's rules are now under a tab called Playbook.",
    links: [{ label: "Let Marketing prepare campaigns", href: "doc:docs-agent-marketing" }],
  },
  {
    id: "2026-11-25-care",
    date: "2026-11-25",
    audience: "product",
    title: "Care is released",
    body: "Care answers clients' texts and emails from their visit, plan and invoice records, and coordinates changes through the agent that owns each one.",
    links: [{ label: "Let Care answer your clients' requests", href: "doc:docs-agent-care" }],
  },
];
