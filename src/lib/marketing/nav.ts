/**
 * The public site's main navigation: what each menu holds, in words. Every link goes to a page, a home section or a
 * docs page that exists. Home sections are written "/#id" so they work from any page; on the home page the header
 * scrolls to them and marks the one being read. Docs paths (DOCS_PREFIXES in src/lib/hosts.ts) are served from the
 * docs host, so they stay plain anchors and the redirect there keeps working.
 */
import { isDocsPath } from "@/lib/hosts";

import { DEPARTMENT_VIEWS } from "./catalog";
import { AGENT_PAGES, agentPagePath, type AgentPageId } from "./agent-pages";
import { BOOK_CALL_PATH, HOME_SECTIONS, NAV, TRIAL_SIGNUP_PATH } from "./content";
import { INTEGRATIONS_PATH } from "./integrations-page";
import { RESOURCES_PATH } from "../resources/paths";

/** Links the client router must not handle: in-page sections, mail, and docs pages served from the docs host. */
export const plainHref = (href: string) => href.startsWith("/#") || href.startsWith("mailto:") || isDocsPath(href);

export type NavIcon = "play" | "team" | "platform" | "control" | "plug" | "pricing" | "setup" | "guide" | "video" | "code" | "news" | "help" | "contact";

export type NavItem = { href: string; label: string; description: string; icon?: NavIcon; agent?: AgentPageId; badge?: string };

export type NavMenu = {
  id: "agents" | "platform" | "integrations" | "resources";
  label: string;
  /** Home sections that mark this menu as the one being read. */
  sections: string[];
  columns: { title?: string; items: NavItem[] }[];
  footer?: { href: string; label: string };
};

const agentItem = (id: AgentPageId, badge: string | undefined): NavItem => ({
  href: agentPagePath(id),
  label: AGENT_PAGES[id].name,
  description: AGENT_PAGES[id].headline,
  agent: id,
  badge: AGENT_PAGES[id].status === "live" ? badge : "Soon",
});

export const SITE_NAV: { menus: NavMenu[]; pricing: { href: string; label: string; section: string; description: string }; signIn: { href: string; label: string }; cta: { href: string; label: string } } = {
  menus: [
    {
      id: "platform",
      label: "How it works",
      sections: [HOME_SECTIONS.who, HOME_SECTIONS.demo, HOME_SECTIONS.seen, HOME_SECTIONS.control, HOME_SECTIONS.results, HOME_SECTIONS.platform, HOME_SECTIONS.why],
      columns: [
        {
          items: [
            { href: `/#${HOME_SECTIONS.who}`, label: "Who it’s for", description: "Residential, commercial and short-term rental cleaning companies.", icon: "team" },
            { href: `/#${HOME_SECTIONS.demo}`, label: "Try the demo", description: "Pick a message and see what Selestial does with it. Fictional records.", icon: "play" },
            { href: `/#${HOME_SECTIONS.seen}`, label: "What customers and cleaners see", description: "The texts and pages they get, in your name. Fictional company.", icon: "play" },
            { href: `/#${HOME_SECTIONS.control}`, label: "What still needs you", description: "You set the rules; discounts and exceptions come to you.", icon: "control" },
            { href: `/#${HOME_SECTIONS.results}`, label: "Your weekly summary", description: "What got booked, what got covered and what’s waiting.", icon: "platform" },
            { href: `/#${HOME_SECTIONS.platform}`, label: "The workspace", description: "Services, booking, inbox, cleaners, schedule and money.", icon: "platform" },
          ],
        },
      ],
      footer: { href: BOOK_CALL_PATH, label: "Book a call with our team" },
    },
    {
      id: "agents",
      label: "AI team",
      sections: [HOME_SECTIONS.agents, HOME_SECTIONS.coordination],
      columns: DEPARTMENT_VIEWS.map((department) => ({
        title: department.name,
        items: department.agents.map((agent) => agentItem(agent.id, agent.availability.kind === "early_bonus" ? "Early bonus" : undefined)),
      })),
      footer: { href: "/agents", label: "Meet every agent" },
    },
    {
      id: "integrations",
      label: "Integrations",
      sections: [HOME_SECTIONS.connections, HOME_SECTIONS.setup],
      columns: [
        {
          items: [
            { href: INTEGRATIONS_PATH, label: "All integrations", description: "What connects, what agents do with it, and what stays in your tool.", icon: "plug" },
            { href: `/#${HOME_SECTIONS.connections}`, label: "Featured integrations", description: "Email, calendar, texting, payments and HighLevel.", icon: "plug" },
            { href: `/#${HOME_SECTIONS.setup}`, label: "Getting set up", description: "Start with one task. On Operate, Expand and Enterprise, our team connects your tools.", icon: "setup" },
          ],
        },
      ],
    },
    {
      id: "resources",
      label: "Resources",
      sections: [HOME_SECTIONS.faq],
      columns: [
        {
          items: [
            { href: RESOURCES_PATH, label: "Free tools for owners", description: "Calculators, checklists, interview questions and texts to copy.", icon: "setup" },
            { href: "/using-selestial", label: "Using Selestial", description: "Guides for owners and teams, one task at a time.", icon: "guide" },
            { href: "/walkthroughs", label: "Walkthroughs", description: "Short recorded tours of the product.", icon: "video" },
            { href: "/developers", label: "Developers", description: "The API for inquiries, applications and signed webhooks.", icon: "code" },
            { href: "/changelog", label: "What’s new", description: "Every change to the product, as it ships.", icon: "news" },
            { href: "/using-selestial/get-help", label: "Help", description: "How to reach us and what to include.", icon: "help" },
            { href: "mailto:support@selestial.io", label: "Contact", description: "support@selestial.io", icon: "contact" },
          ],
        },
      ],
    },
  ],
  pricing: {
    href: "/pricing",
    label: "Pricing",
    section: HOME_SECTIONS.pricing,
    description: "Plans for every stage, the Expand waitlist and Enterprise.",
  },
  signIn: { href: "/sign-in", label: "Sign in" },
  cta: { href: TRIAL_SIGNUP_PATH, label: NAV.cta },
};
