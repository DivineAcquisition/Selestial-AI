/**
 * The public site's main navigation: what each menu holds, in words. Every link goes to a page, a home section or a
 * docs page that exists. Home sections are written "/#id" so they work from any page; on the home page the header
 * scrolls to them and marks the one being read. Docs paths (DOCS_PREFIXES in src/lib/hosts.ts) are served from the
 * docs host, so they stay plain anchors and the redirect there keeps working.
 */
import { isDocsPath } from "@/lib/hosts";

import { DEPARTMENT_VIEWS } from "./catalog";
import { AGENT_PAGES, agentPagePath, type AgentPageId } from "./agent-pages";
import { BOOK_CALL_PATH, HOME_SECTIONS, NAV, PRICING } from "./content";
import { INTEGRATIONS_PATH } from "./integrations-page";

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
      id: "agents",
      label: "Agents",
      sections: [HOME_SECTIONS.agents],
      columns: DEPARTMENT_VIEWS.map((department) => ({
        title: department.name,
        items: department.agents.map((agent) => agentItem(agent.id, agent.availability.kind === "early_bonus" ? "Early bonus" : undefined)),
      })),
      footer: { href: "/agents", label: "Meet every agent" },
    },
    {
      id: "platform",
      label: "Platform",
      sections: [HOME_SECTIONS.demo, HOME_SECTIONS.coordination, HOME_SECTIONS.control, HOME_SECTIONS.platform],
      columns: [
        {
          items: [
            { href: `/#${HOME_SECTIONS.demo}`, label: "See it work", description: "Seven situations, played step by step with fictional records.", icon: "play" },
            { href: `/#${HOME_SECTIONS.coordination}`, label: "How the agents coordinate", description: "Each step goes to the agent that owns it.", icon: "team" },
            { href: `/#${HOME_SECTIONS.control}`, label: "You stay in control", description: "Permission per action; decisions that stay yours.", icon: "control" },
            { href: `/#${HOME_SECTIONS.platform}`, label: "The workspace", description: "Services, booking, inbox, cleaners, schedule and money.", icon: "platform" },
          ],
        },
      ],
      footer: { href: BOOK_CALL_PATH, label: "Book a call with our team" },
    },
    {
      id: "integrations",
      label: "Integrations",
      sections: [HOME_SECTIONS.connections, HOME_SECTIONS.setup],
      columns: [
        {
          items: [
            { href: INTEGRATIONS_PATH, label: "All integrations", description: "What connects, what agents do with it, and what stays in your tool.", icon: "plug" },
            { href: `/#${HOME_SECTIONS.connections}`, label: "Featured integrations", description: "Email, calendar, texting, payments and the tools you already use.", icon: "plug" },
            { href: `/#${HOME_SECTIONS.setup}`, label: "Getting set up", description: "How Selestial gets ready for your business; migration scoped apart.", icon: "setup" },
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
    href: `/#${HOME_SECTIONS.pricing}`,
    label: "Pricing",
    section: HOME_SECTIONS.pricing,
    description: `${PRICING.plans[0].name}: ${PRICING.plans[0].offer.price}${PRICING.plans[0].offer.period} ${PRICING.plans[0].offer.terms}.`,
  },
  signIn: { href: "/sign-in", label: "Sign in" },
  cta: { href: BOOK_CALL_PATH, label: NAV.cta },
};
