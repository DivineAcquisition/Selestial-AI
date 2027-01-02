/**
 * /llms.txt for the public site: who Selestial is, what each agent does and whether it is available, how control
 * works, the price, and where the authoritative pages are. llms.txt is an informal convention some AI tools read
 * (llmstxt.org), not a standard any search engine requires or ranks by; it is offered because it is cheap and exact.
 *
 * Every sentence is read from the same definitions the website uses (agent pages, the billing catalog, the FAQ), so it
 * can't say more than the site does. Other products are named only in its comparison section, linking the
 * /compare pages (the Owner's decision of December 14, 2026), never as integrations. It states no customer result,
 * rating or count.
 * The documentation's own index stays on the docs host (convex/lib/docs/catalog.ts llmsIndex).
 */
import type { HostMap } from "../hosts";
import { AGENT_PAGES, agentPagePath, type AgentPageId } from "../marketing/agent-pages";
import { DEFAULT_SALE, DEPARTMENT_VIEWS, PLAN_FACTS, availabilityOf, includesLine, trialLine, type AgentId, type Sale } from "../marketing/catalog";
import { ANSWERS } from "../marketing/agent-answers";
import { BOOK_CALL_PATH, CONTROL, FAQ, FOOTER, HERO, LEVEL_WORDS, PRICING, SITE_DESCRIPTION } from "../marketing/content";
import { CHECKED_ON_WORDS, COMPARE_HUB, COMPARE_IDS, COMPARE_PATH, COMPETITORS, comparePath } from "../marketing/compare";
import { INTEGRATIONS_PATH, integrationsByCategory } from "../marketing/integrations-page";
import { PRICING_PATH } from "../pricing/paths";
import { publishedResources, resourcePath, RESOURCES_HUB, RESOURCES_PATH } from "../resources/content";
import { canonicalUrl } from "./public-pages";

export const IDENTITY =
  "Selestial is AI office software for cleaning companies. It helps teams respond to leads, hire cleaners and cover last-minute schedule changes. Its AI agents work from the company's own records, within permissions the owner sets, and bring the owner the decisions that matter.";

/** The kinds of cleaning business the product asks about at sign-up (src/lib/marketing/content.ts EARLY_ACCESS). */
export const SERVES = ["residential cleaning companies", "commercial and office cleaning companies", "short-term rental turnover cleaning companies", "companies that combine these"];

function status(id: AgentId, sale: Sale): string {
  const availability = availabilityOf(id, sale);
  switch (availability.kind) {
    case "included":
      return `Available. ${availability.label}.`;
    case "early_bonus":
      return `Available. Included for early users on the ${PLAN_FACTS.early.price} price.`;
    case "not_on_sale":
      return "Released, not in the plan on sale today.";
    case "not_released":
      return "Coming soon. Not released yet; no date is promised.";
  }
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** `sale` is the plans on sale now (src/lib/pricing/load.ts loadSale), so the prices here are the pricing page's. */
export function siteLlmsTxt(map: HostMap, fallbackOrigin: string, sale: Sale = DEFAULT_SALE): string {
  const url = (path: string) => canonicalUrl(path, map, fallbackOrigin);
  // The documentation lives on the docs host once it is set (src/lib/hosts.ts), and on this host before.
  const docsOrigin = map.docs ?? map.public ?? fallbackOrigin;
  const docs = (path: string) => `${docsOrigin}${path}`;
  const lines: string[] = [
    "# Selestial",
    "",
    `> ${IDENTITY}`,
    "",
    oneLine(SITE_DESCRIPTION),
    "",
    `Selestial is for cleaning company owners, operators, managers and office staff at ${SERVES.slice(0, -1).join(", ")} and ${SERVES.at(-1)}.`,
    "",
    "## Agents",
    "",
    "Each agent owns one area of the business. Agents hand work to each other (Sales hands confirmed bookings to Dispatch, Care has changes done by the agent that owns them) and bring the owner anything outside the permissions they were given.",
    "",
  ];
  for (const department of DEPARTMENT_VIEWS) {
    lines.push(`### ${department.name}`, "", oneLine(department.purpose), "");
    for (const agent of department.agents) {
      const page = AGENT_PAGES[agent.id as AgentPageId];
      if (!page) continue;
      lines.push(`- [${page.name}](${url(agentPagePath(page.id))}): ${oneLine(page.pitch)} Status: ${status(agent.id, sale)}`);
      if (page.bringsToYou.length) lines.push(`  - Always brought to the owner: ${page.bringsToYou.map((item) => item.replace(/\.$/, "")).join("; ")}.`);
    }
    lines.push("");
  }
  const dispatch = ANSWERS.dispatch?.example;
  if (dispatch) {
    lines.push("## When a cleaner calls out", "", ...dispatch.start.map((step) => `- ${step.text}`), "");
    for (const ending of dispatch.endings) lines.push(`### ${ending.title}`, "", ...ending.steps.map((step) => `- ${step.text}`), "");
    lines.push(dispatch.label, "");
  }
  lines.push(
    "## Selestial AI",
    "",
    "The assistant inside the workspace: ask about your business and have work done, in plain words. It can give a task to one of the agents, which then works under that agent's own permissions; it never widens what an agent may do.",
    "",
    "## How owners stay in control",
    "",
    oneLine(CONTROL.lead),
    "",
    ...Object.values(LEVEL_WORDS).map((level) => `- ${level.label}: ${level.body}`),
    "",
    "## Pricing",
    "",
    ...sale.map((plan) => `- ${plan.name}: ${plan.price}/month.${plan.early ? ` ${plan.early.price}/month for your first ${plan.early.months} months, then ${plan.price}, for the first ${plan.early.places} companies while places last.` : ""}`),
    `- ${includesLine(sale)}`,
    ...(trialLine(sale) ? [`- ${trialLine(sale)}`] : []),
    `- ${PRICING.allowanceNote}`,
    `- ${PRICING.usageNote}`,
    `- ${PRICING.services}`,
    `- ${PRICING.cancel}`,
    `- Details: [Pricing](${url(PRICING_PATH)})`,
    "",
    "## Connections",
    "",
    `Working today: ${integrationsByCategory(true)
      .flatMap((category) => category.items.map((item) => item.name))
      .join(", ")}. Owners can also import clients and properties from their current software's export or a spreadsheet; importing changes nothing in the other system. [Integrations](${url(INTEGRATIONS_PATH)})`,
    "",
    "## Compared with other software",
    "",
    `${COMPARE_HUB.lead} Other products are described from their makers' own pages as read on ${CHECKED_ON_WORDS}. Moving from any of them is an export and an import, not a connection.`,
    "",
    ...COMPARE_IDS.map((id) => `- [Selestial vs ${COMPETITORS[id].name}](${url(comparePath(id))}): ${COMPETITORS[id].kind.charAt(0).toLowerCase()}${COMPETITORS[id].kind.slice(1)}.`),
    "",
    "## Free resources for cleaning companies",
    "",
    `[${RESOURCES_HUB.title}](${url(RESOURCES_PATH)}). ${RESOURCES_HUB.lead}`,
    "",
    ...publishedResources().map((resource) => `- [${resource.name}](${url(resourcePath(resource.id))}): ${resource.gives}`),
    "",
    "## Common questions",
    "",
    ...FAQ.items.flatMap((item) => [`### ${item.q}`, "", oneLine(item.a), ""]),
    "## Pages",
    "",
    `- [Home](${url("/")})`,
    `- [The agents](${url("/agents")})`,
    `- [Pricing](${url(PRICING_PATH)})`,
    `- [Integrations](${url(INTEGRATIONS_PATH)})`,
    `- [Compare](${url(COMPARE_PATH)}): Selestial beside Jobber, Housecall Pro and BookingKoala.`,
    `- [Book a call](${url(BOOK_CALL_PATH)}): talk with the team about the right setup.`,
    `- [Security](${url("/security")})`,
    `- [Privacy notice](${url("/privacy")})`,
    `- [Terms of service](${url("/terms")})`,
    "",
    "## Documentation",
    "",
    `- [Using Selestial](${docs("/using-selestial")}): how cleaning companies set up and work with Selestial.`,
    // The docs host's own /llms.txt indexes every published guide. Before that host is set, /llms.txt is this file.
    ...(map.docs ? [`- [Documentation index for AI tools](${docs("/llms.txt")}): every published guide, each with a Markdown copy.`] : []),
    `- [All published guides in one file](${docs("/llms-full.txt")})`,
    `- [Developers](${docs("/developers")}): the invite-only Selestial API, with its [OpenAPI document](${docs("/developers/openapi.json")}).`,
    `- [What's new, week by week](${url("/updates")})`,
    `- [Changelog](${docs("/changelog")})`,
    "",
    "## Notes",
    "",
    `- ${HERO.usedBy.label}, as named on the home page: ${HERO.usedBy.companies.map((company) => company.name).join(", ")}.`,
    `- ${FOOTER.note}`,
    "- Selestial does not publish customer results, ratings or performance statistics.",
    "",
  );
  return lines.join("\n");
}
