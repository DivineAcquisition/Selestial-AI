import { Activity, Building2, CalendarCheckIcon, HandshakeIcon, Kanban, Megaphone, MessagesSquare, Newspaper, Plug, Search, Settings, ShieldCheck, Target, Users, Wallet, Workflow } from "@/components/icons";

import type { Capability } from "../../../convex/lib/support/catalog";

/** Any icon from the app's icon set. */
export type HqIcon = typeof Target;

export type HqNavItem = {
  href: string;
  label: string;
  /** One line, shown in the jump menu. */
  hint: string;
  icon: HqIcon;
  /** Who it is drawn for, when reading HQ isn't enough: a capability, or an admin. The server checks it again. */
  needs?: Capability | "admin";
  /** Extra words the jump menu matches on. */
  keywords?: string;
};

export type HqNavGroup = { id: string; label: string; items: HqNavItem[] };

/** Where HQ opens. */
export const HQ_HOME = "/sales";

/**
 * HQ's map: Selestial running its own business (docs/hq/00-architecture.md). The sidebar and the jump menu (⌘K) are
 * drawn from this list. Sales is the first section; Selestial's own dashboard and agents join it as groups of their
 * own, at their own top-level addresses, which HQ_PREFIXES in src/lib/hosts.ts must then name too, as /releases does.
 */
export const HQ_NAV: HqNavGroup[] = [
  {
    id: "sales",
    label: "Sales",
    items: [
      { href: "/sales", label: "Overview", hint: "Replies, calls, follow-ups and anything that needs a person", icon: Target, keywords: "home today dashboard attention growth" },
      { href: "/sales/demos", label: "Booked calls", hint: "Who booked, what they want help with, who came, and the emails and texts around it", icon: CalendarCheckIcon, keywords: "demo bookings calls cal.com calendar attended no-show recap reminders confirmation texts emails follow-up" },
      { href: "/sales/contacts", label: "Contacts", hint: "Every prospect and customer, with their history", icon: Users, keywords: "prospects leads people crm import csv" },
      { href: "/sales/pipeline", label: "Pipeline", hint: "Deals by stage, and new customers by setup step", icon: Kanban, keywords: "board stages opportunities implementation" },
      { href: "/sales/inbox", label: "Inbox", hint: "Texts and emails with prospects", icon: MessagesSquare, keywords: "sms email replies conversations threads" },
      { href: "/sales/journeys", label: "Journeys", hint: "Automatic follow-up, step by step", icon: Workflow, keywords: "automation sequences nurture follow-up workflows" },
    ],
  },
  {
    id: "reach",
    label: "Reach",
    items: [
      { href: "/sales/campaigns", label: "Campaigns", hint: "Where prospects come from, and how far they get", icon: Megaphone, keywords: "ads source funnel utm meta facebook loom" },
      { href: "/sales/tracking", label: "Ad tracking", hint: "Pixels, attribution and what Meta accepted", icon: Activity, needs: "admin", keywords: "meta pixel attribution events conversions schedule purchase" },
      { href: "/sales/search", label: "Search", hint: "How the public site does in search and AI answers", icon: Search, keywords: "seo google crawlers robots sitemap forms turnstile ai recommendations chatgpt claude gemini perplexity citations" },
      { href: "/sales/partners", label: "Partners", hint: "Applications, referrals, commissions and payouts", icon: HandshakeIcon, needs: "growth.partners", keywords: "affiliate referral commission payout" },
    ],
  },
  {
    id: "results",
    label: "Results",
    items: [{ href: "/sales/revenue", label: "Revenue", hint: "Recurring revenue, cash collected and cost per customer", icon: Wallet, needs: "growth.finance", keywords: "mrr churn cac spend cash refunds" }],
  },
  {
    id: "news",
    label: "Product news",
    items: [
      { href: "/releases", label: "Release notes", hint: "What shipped, who hears about it, and the emails that say so", icon: Newspaper, needs: "releases.edit", keywords: "changelog what's new updates product news email major service notice approve" },
      { href: "/releases/settings", label: "News settings", hint: "Whether update emails may go", icon: Settings, needs: "releases.edit", keywords: "sending pause time zone readiness" },
    ],
  },
  {
    id: "setup",
    label: "Set up",
    items: [
      { href: "/sales/settings", label: "Sales settings", hint: "Who sends, when, and what AI may do on its own", icon: Settings, keywords: "sender rules automation live dry run knowledge gohighlevel ghl audit log" },
      { href: "/sales/settings/booking", label: "Booking connections", hint: "Cal.com, iClosed and GoHighLevel: what is connected and what waits", icon: Plug, keywords: "cal.com webhook secret iclosed gohighlevel ghl sync reconcile health" },
      { href: "/sales/data-rights", label: "Data rights", hint: "Export or erase one person’s sales and partner data", icon: ShieldCheck, keywords: "privacy gdpr ccpa erase delete forget export opt out suppression" },
    ],
  },
];

export const HQ_NAV_ITEMS: HqNavItem[] = HQ_NAV.flatMap((group) => group.items);

/** The way back to the staff console, for everyone but the Growth role, which has no pages there. */
export const ADMIN_LINK = { href: "/staff", label: "Admin console", icon: Building2 } as const;

type Viewer = { role: string; capabilities: readonly string[] };

/** Whether an item is drawn for this person. A courtesy: every read and write is checked again on the server. */
export function mayOpen(item: HqNavItem, me: Viewer): boolean {
  if (!item.needs) return true;
  return item.needs === "admin" ? me.role === "admin" : me.capabilities.includes(item.needs);
}

export function navFor(me: Viewer): HqNavGroup[] {
  return HQ_NAV.map((group) => ({ ...group, items: group.items.filter((item) => mayOpen(item, me)) })).filter((group) => group.items.length > 0);
}

/** The item that holds a path: the longest href that is the path or a parent of it. The overview holds only itself. */
export function activeHqItem(pathname: string): HqNavItem | null {
  let best: HqNavItem | null = null;
  for (const item of HQ_NAV_ITEMS) {
    const holds = pathname === item.href || (item.href !== HQ_HOME && pathname.startsWith(`${item.href}/`));
    if (holds && (!best || item.href.length > best.href.length)) best = item;
  }
  return best;
}

export function groupOfHqItem(item: HqNavItem): HqNavGroup | undefined {
  return HQ_NAV.find((group) => group.items.includes(item));
}
