/**
 * Selestial's documentation: the shape of a page, the two audiences, and the collections each audience reads
 * (docs/docs-hub/00-architecture.md).
 *
 * This is an allowlist. A page exists only if it is written here (or is a help guide or setup guide from the
 * tutorial catalog), and it is shown only while its publication state is "published" on the deployment
 * (tutorialSettings, the same table and staff controls the help library uses). Nothing in the repository's
 * docs/ folder is ever published: that folder holds internal architecture and operating procedure.
 *
 * Pure data and pure functions: shared by Convex (publication, the support assistant), the public docs pages and
 * the in-app help.
 */
import type { State } from "../tutorials/catalog";
import type { Agent } from "../statuses";

/** Who a page is written for. "product" is the Using Selestial view; "developers" the Developers view. */
export const DOC_AUDIENCES = ["product", "developers"] as const;
export type DocAudience = (typeof DOC_AUDIENCES)[number];

export const AUDIENCE_INFO: Record<DocAudience, { label: string; path: string; question: string }> = {
  product: { label: "Using Selestial", path: "/using-selestial", question: "How do I get this working for my business?" },
  developers: { label: "Developers", path: "/developers", question: "How do I connect to Selestial safely and reliably?" },
};

/**
 * Who may read a page. Only "public" exists today. A page for signed-in people, or a restricted developer page,
 * needs its own server-side check before this list grows; the public site refuses anything that isn't "public".
 */
export const VISIBILITIES = ["public"] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export type Collection = { id: string; audience: DocAudience; title: string; description: string };

/**
 * The collections, in reading order. A collection with no published page is not shown: navigation is never
 * filled with empty pages. The coverage register (coverage.ts) lists what each collection still lacks.
 */
export const COLLECTIONS: readonly Collection[] = [
  { id: "getting-started", audience: "product", title: "Getting started", description: "Set up your company, your services and your first agent work." },
  { id: "agents", audience: "product", title: "Working with your agents", description: "What each agent does, what it needs, and what stays yours." },
  { id: "clients-bookings", audience: "product", title: "Clients, services and bookings", description: "Services, pricing, clients and the links your customers use." },
  { id: "cleaners-field", audience: "product", title: "Cleaners and field operations", description: "Hiring, cleaner links and evidence from the visit." },
  { id: "communications", audience: "product", title: "Communications and integrations", description: "Email, texting and the apps you connect." },
  { id: "billing", audience: "product", title: "Billing and usage", description: "Your plan, credits and communication charges." },
  { id: "account", audience: "product", title: "Account, permissions and security", description: "Who can do what, approvals and agent permissions." },
  { id: "troubleshooting", audience: "product", title: "Troubleshooting", description: "When something isn't working, and how to get help." },
  { id: "dev-overview", audience: "developers", title: "Overview and access", description: "What you can connect to today, and what isn't available yet." },
  { id: "dev-inbound", audience: "developers", title: "Sending data to Selestial", description: "Endpoints a company configures in another system to deliver data in." },
  { id: "dev-files", audience: "developers", title: "Import file formats", description: "The columns Selestial's importers read." },
  { id: "dev-integrations", audience: "developers", title: "Connected apps", description: "How each provider connection is authorized and what it may do." },
];

export function collectionById(id: string): Collection | undefined {
  return COLLECTIONS.find((collection) => collection.id === id);
}

/** Whether the feature works today, said plainly. Planned work is never written as available. */
export type Availability =
  | { status: "available" }
  /** Works, with a limit an owner should know before starting (a plan, a connection, a part not built). */
  | { status: "limited"; note: string }
  /** Not available. Used only on pages that exist to say so (the Developers API page). */
  | { status: "not_available"; note: string };

/** Content blocks for free sections (developer pages, advanced detail). Text is plain: no HTML, no markdown. */
export type Block =
  | { kind: "p"; text: string }
  | { kind: "list"; items: string[]; ordered?: boolean }
  | { kind: "code"; lang: "bash" | "js" | "json" | "csv" | "http" | "text"; title?: string; code: string }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "note"; tone: "info" | "caution"; text: string }
  /**
   * Reference drawn from the code at render time, so it can't drift: the connected apps list
   * (src/lib/app/integrations.ts), the client import's header matching (clients/importing.ts) and the import
   * templates' columns (public/templates).
   */
  | { kind: "generated"; id: GeneratedId };

export const GENERATED_IDS = ["integrations", "client-columns", "templates"] as const;
export type GeneratedId = (typeof GENERATED_IDS)[number];

export type Section = { id: string; title: string; blocks: Block[] };

/**
 * The visual a page leads with. Every one is either a reviewed recording (a published tutorial's video, with its
 * captions and transcript) or an illustration drawn with fictional records, labelled as an example. None of them
 * calls Selestial, sends anything, or changes a record.
 */
export type Visual =
  | { kind: "video"; tutorialId: string }
  | { kind: "walkthrough"; id: string }
  | { kind: "workflow"; agent: Agent }
  | { kind: "permissions"; agent: Agent }
  | { kind: "timeline"; id: string }
  | { kind: "before_after"; id: string }
  | { kind: "decision"; id: string }
  | { kind: "levels" };

/**
 * A link a page offers. "/app/…" opens the workspace (through sign-in when needed, which brings the person back
 * to it); "doc:<id>" opens another page, shown only while that page is published.
 */
export type DocLink = { label: string; href: string };

/** A shipped feature, for the coverage register. */
export type FeatureId = string;

export type DocPage = {
  id: string;
  /** The page's address under its audience's path. Never changes once published: a move adds a redirect (REDIRECTS). */
  slug: string;
  audience: DocAudience;
  collection: string;
  /** Task-oriented: what the reader wants to get done. */
  title: string;
  /** One or two sentences: the outcome. */
  summary: string;
  availability: Availability;
  /** Which plans include it, in the plan's own names. Null when every plan does. */
  plans: string | null;
  /** Whose job the steps are. */
  who: string;
  prerequisites: string[];
  visual: Visual | null;
  steps: string[];
  /** For an agent's page: the generated permission table and person-only list come from the code (agents.ts). */
  agent?: Agent;
  /** What the agent (or Selestial) does, and what the reader keeps in their hands. */
  control?: { selestial: string[]; you: string[] };
  /** How to tell it worked. Watching a walkthrough is never one of them. */
  verify: string[];
  problems: { problem: string; fix: string }[];
  /** Progressive disclosure: advanced configuration and reference, folded by default. */
  sections: Section[];
  /** The workspace page the steps happen on, offered as "Open in Selestial". Must exist (coverage tests). */
  openIn: DocLink | null;
  next: DocLink | null;
  related: DocLink[];
  feature: FeatureId;
  /** The workspace routes the page describes, checked against the navigation (coverage tests). */
  routes: string[];
  /** YYYY-MM-DD: every label quoted was checked against the screens and code of `verifiedAgainst`. */
  verifiedOn: string;
  /** The release the page was checked against: a commit on main. */
  verifiedAgainst: string;
  /** Who keeps it current. */
  owner: string;
  /** Searched as well as the text, for words people use that the page doesn't. */
  keywords: string[];
  visibility: Visibility;
  defaultState: State;
  /** Bumped when the words change. */
  contentVersion: number;
};

/** Every page written in this repository is checked against this release before it is published. */
export const RELEASE_CHECKED = { on: "2026-12-06", commit: "5f33ac9" } as const;

export const CONTENT_OWNER = "Selestial Support";

/** Old addresses of pages that moved, so links never break. Path → new path. */
export const REDIRECTS: Record<string, string> = {};
