/**
 * Every documentation page, in one list: the pages written for the docs (product.ts, developers.ts) and the help
 * guides and setup guides from the tutorial catalog, adapted so one guide reads the same in the app's Help &
 * Support and on the public site. Which of them anyone may read is decided by `resolvePublished`, from the
 * deployment's publication state: the public site, the search index, the Markdown copies and llms.txt all go
 * through it, so a page unpublished in the staff console disappears from all of them together.
 */
import { TUTORIALS, reviewDue, type State, type Tutorial } from "../tutorials/catalog";
import type { ContentRow } from "../tutorials/content";
import { effectiveTutorial } from "../tutorials/content";
import { DEVELOPER_PAGES } from "./developers";
import { AUDIENCE_INFO, COLLECTIONS, CONTENT_OWNER, type Block, type DocAudience, type DocLink, type DocPage } from "./model";
import { PRODUCT_PAGES } from "./product";
import type { SearchEntry } from "./search";

export { searchPages, terms, type SearchEntry } from "./search";

/** Which collection each help guide and setup guide belongs in. A guide not listed here isn't part of the docs. */
export const TUTORIAL_COLLECTIONS: Record<string, string> = {
  "setup-company": "getting-started",
  "setup-services": "getting-started",
  "setup-clients": "getting-started",
  "setup-cleaners": "getting-started",
  "setup-communication": "getting-started",
  "setup-agents": "getting-started",
  "setup-booking-form": "getting-started",
  "setup-first-booking": "getting-started",
  "help-activate-first-agent": "getting-started",
  "help-import-records": "getting-started",
  "help-services-pricing": "clients-bookings",
  "help-share-application-link": "cleaners-field",
  "help-hiring-requirements": "cleaners-field",
  "help-connect-email": "communications",
  "help-phone-messaging": "communications",
  "help-connect-integration": "communications",
  "help-revoke-integration": "communications",
  "help-agent-controls": "account",
  "help-credits-charges": "billing",
  "help-manage-subscription": "billing",
  "help-connection-problems": "troubleshooting",
};

/** "tutorial:<id>" links become "doc:<id>", so a related guide opens as a docs page. */
function docLink(link: { label: string; href: string }): DocLink {
  return link.href.startsWith("tutorial:") ? { label: link.label, href: `doc:${link.href.slice("tutorial:".length)}` } : link;
}

/** A guide's address: its id without the "help-" prefix ("help-connect-email" is /using-selestial/connect-email). */
export function tutorialSlug(id: string): string {
  return id.replace(/^help-/, "");
}

/**
 * A help or setup guide as a docs page. Its video is shown only when the walkthrough was followed in a real
 * account (the same rule the in-app player uses); a written guide carries no video.
 */
export function fromTutorial(tutorial: Tutorial): DocPage {
  const walkthrough = Boolean(tutorial.interfaceVerifiedOn && tutorial.media && tutorial.transcript);
  const sections = tutorial.limitations.length ? [{ id: "good-to-know", title: "Good to know", blocks: [{ kind: "list", items: tutorial.limitations } satisfies Block] }] : [];
  return {
    id: tutorial.id,
    slug: tutorialSlug(tutorial.id),
    audience: "product",
    collection: TUTORIAL_COLLECTIONS[tutorial.id] ?? "getting-started",
    title: tutorial.title,
    summary: tutorial.purpose,
    availability: { status: "available" },
    plans: tutorial.plan,
    who: tutorial.role,
    prerequisites: tutorial.prerequisites,
    visual: walkthrough ? { kind: "video", tutorialId: tutorial.id } : null,
    steps: tutorial.steps,
    verify: [],
    problems: tutorial.errors ?? [],
    sections,
    openIn: tutorial.action.kind === "open" && tutorial.action.href.startsWith("/app") ? { label: tutorial.action.label, href: tutorial.action.href } : null,
    next: null,
    related: (tutorial.library?.related ?? []).map(docLink),
    feature: `guide:${tutorial.id}`,
    routes: tutorial.action.kind === "open" ? [tutorial.action.href.split("?")[0]] : [],
    verifiedOn: tutorial.library?.reviewedOn ?? tutorial.interfaceVerifiedOn ?? tutorial.docsCheckedOn,
    verifiedAgainst: tutorial.interfaceVerifiedOn ? "followed in a real account" : "checked against the screens of that release",
    owner: CONTENT_OWNER,
    keywords: [],
    visibility: "public",
    defaultState: tutorial.defaultState,
    contentVersion: tutorial.contentVersion,
  };
}

const DOC_TUTORIALS: Tutorial[] = TUTORIALS.filter((tutorial) => tutorial.id in TUTORIAL_COLLECTIONS);

/** Every page in the release, before publication. */
export const DOC_PAGES: DocPage[] = [...DOC_TUTORIALS.map(fromTutorial), ...PRODUCT_PAGES, ...DEVELOPER_PAGES];

export function docPageById(id: string): DocPage | undefined {
  return DOC_PAGES.find((page) => page.id === id);
}

export function isDocTutorial(id: string): boolean {
  return id in TUTORIAL_COLLECTIONS;
}

/** What the deployment says about publication: tutorialSettings states, and staff's edits to help guides. */
export type PublicationInput = {
  states: Map<string, State>;
  contents: Map<string, ContentRow>;
  now: number;
};

/**
 * The pages anyone may read, as they read now. A page is included only while its state is "published", it is
 * public, and (for a help guide) its last review is recent enough that the support assistant would rely on it too.
 */
export function resolvePublished(input: PublicationInput): DocPage[] {
  const out: DocPage[] = [];
  for (const tutorial of DOC_TUTORIALS) {
    if ((input.states.get(tutorial.id) ?? tutorial.defaultState) !== "published") continue;
    const now = effectiveTutorial(tutorial, input.contents.get(tutorial.id));
    if (now.library && reviewDue(now.library.reviewedOn, input.now)) continue;
    out.push(fromTutorial(now));
  }
  for (const page of [...PRODUCT_PAGES, ...DEVELOPER_PAGES]) {
    if ((input.states.get(page.id) ?? page.defaultState) !== "published") continue;
    if (page.visibility !== "public") continue;
    out.push(page);
  }
  // A link to a page that isn't published is dropped, so nobody follows a link to "not found".
  const live = new Set(out.map((page) => page.id));
  const keep = (link: DocLink | null) => (link && link.href.startsWith("doc:") && !live.has(link.href.slice(4)) ? null : link);
  return out.map((page) => ({ ...page, next: keep(page.next), related: page.related.filter((link) => keep(link) !== null) }));
}

/** The publication state before any staff change: what a deployment with no settings shows. */
export function releaseDefaults(now: number): DocPage[] {
  return resolvePublished({ states: new Map(), contents: new Map(), now });
}

export function pagePath(page: Pick<DocPage, "audience" | "slug">): string {
  return `${AUDIENCE_INFO[page.audience].path}/${page.slug}`;
}

/** The collections of one audience that have at least one published page, each with its pages in order. */
export function navigationFor(pages: DocPage[], audience: DocAudience) {
  return COLLECTIONS.filter((collection) => collection.audience === audience)
    .map((collection) => ({ ...collection, pages: pages.filter((page) => page.collection === collection.id) }))
    .filter((collection) => collection.pages.length > 0);
}

function blockText(block: Block): string {
  switch (block.kind) {
    case "p":
    case "note":
      return block.text;
    case "list":
      return block.items.join(" ");
    case "table":
      return [...block.head, ...block.rows.flat()].join(" ");
    case "code":
      return block.title ?? "";
    case "generated":
      return "";
  }
}


export function searchIndex(pages: DocPage[]): SearchEntry[] {
  return pages.map((page) => ({
    id: page.id,
    audience: page.audience,
    title: page.title,
    summary: page.summary,
    path: pagePath(page),
    collection: COLLECTIONS.find((collection) => collection.id === page.collection)?.title ?? "",
    text: [page.who, ...page.prerequisites, ...page.steps, ...page.verify, ...page.problems.flatMap((row) => [row.problem, row.fix]), ...(page.control ? [...page.control.selestial, ...page.control.you] : []), ...page.sections.flatMap((section) => [section.title, ...section.blocks.map(blockText)]), ...page.keywords].join(" "),
  }));
}

function blockMarkdown(block: Block): string {
  switch (block.kind) {
    case "p":
      return block.text;
    case "note":
      return `> ${block.text}`;
    case "list":
      return block.items.map((item, index) => (block.ordered ? `${index + 1}. ${item}` : `- ${item}`)).join("\n");
    case "table":
      return [`| ${block.head.join(" | ")} |`, `| ${block.head.map(() => "---").join(" | ")} |`, ...block.rows.map((row) => `| ${row.join(" | ")} |`)].join("\n");
    case "code":
      return `${block.title ? `${block.title}:\n\n` : ""}\`\`\`${block.lang}\n${block.code}\n\`\`\``;
    case "generated":
      return "(Reference table: see the page online.)";
  }
}

/**
 * A plain Markdown copy of a published page, for people and AI tools that read text. It holds exactly what the
 * page shows: no draft, no staff note, nothing private.
 */
export function toMarkdown(page: DocPage, origin: string): string {
  const parts: string[] = [`# ${page.title}`, page.summary];
  if (page.availability.status !== "available") parts.push(`> ${page.availability.note}`);
  if (page.plans) parts.push(`**Plans:** ${page.plans}`);
  parts.push(`**Who:** ${page.who}`);
  if (page.prerequisites.length) parts.push("## Before you start", page.prerequisites.map((item) => `- ${item}`).join("\n"));
  if (page.steps.length) parts.push("## Steps", page.steps.map((step, index) => `${index + 1}. ${step}`).join("\n"));
  if (page.control) parts.push("## What Selestial does", page.control.selestial.map((item) => `- ${item}`).join("\n"), "## What stays with you", page.control.you.map((item) => `- ${item}`).join("\n"));
  if (page.verify.length) parts.push("## Check that it worked", page.verify.map((item) => `- ${item}`).join("\n"));
  if (page.problems.length) parts.push("## Common problems", page.problems.map((row) => `- **${row.problem}** ${row.fix}`).join("\n"));
  for (const section of page.sections) parts.push(`## ${section.title}`, ...section.blocks.map(blockMarkdown));
  if (page.openIn) parts.push(`Open in Selestial: ${page.openIn.label} (${page.openIn.href})`);
  parts.push(`---\nChecked ${page.verifiedOn}. Source: ${origin}${pagePath(page)}`);
  return parts.join("\n\n") + "\n";
}

/** The llms.txt index: every published page, by audience and collection, with its Markdown copy. */
export function llmsIndex(pages: DocPage[], origin: string): string {
  const lines = ["# Selestial documentation", "", "> How cleaning companies use Selestial, and what developers can connect to. Only published pages are listed.", ""];
  for (const audience of ["product", "developers"] as const) {
    lines.push(`## ${AUDIENCE_INFO[audience].label}`, "");
    for (const collection of navigationFor(pages, audience)) {
      lines.push(`### ${collection.title}`, "");
      for (const page of collection.pages) lines.push(`- [${page.title}](${origin}${pagePath(page)}.md): ${page.summary}`);
      lines.push("");
    }
  }
  return lines.join("\n");
}
