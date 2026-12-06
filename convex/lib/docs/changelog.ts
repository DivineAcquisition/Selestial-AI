/**
 * What's new: product changes and developer changes, kept apart. An entry is written only for something that
 * shipped, with the date it shipped (taken from the code's own release notes). Nothing upcoming is listed.
 */
import type { DocAudience } from "./model";

export type ChangelogEntry = { id: string; date: string; audience: DocAudience; title: string; body: string; links: { label: string; href: string }[] };

export const CHANGELOG: ChangelogEntry[] = [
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
