import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { AGENT_PROFILES } from "../../../convex/lib/departments";
import { INTEGRATION_IDS } from "../../../convex/lib/integrations";
import { AGENT_CATALOG, AGENT_IDS as CATALOG_AGENTS, agentReleased, EARLY_BONUS_AGENTS, EARLY_OFFER, PLANS, PLANS_ON_SALE } from "../../../convex/lib/billing/catalog";
import { actionDef, PERSON_ONLY } from "../../../convex/lib/permissionCatalog";
import { AGENT_PAGE_IDS, AGENT_PAGES } from "./agent-pages";
import { ALL_AGENTS, availabilityOf, BONUS_AGENTS, DEPARTMENT_VIEWS, INCLUDED_AGENTS, planLine } from "./catalog";
import * as content from "./content";
import { AGENT_SUMMARY, ANNOUNCEMENT, CONTROL, COORDINATION, DEPARTMENTS_SECTION, FOOTER, HERO, HOME_SCREEN, LEVEL_WORDS, PRICING } from "./content";

const dollars = (cents: number) => `$${cents / 100}`;
const onSale = PLANS_ON_SALE[0];

/** Every string the content module would put on the page, functions excluded. */
const publicCopy = JSON.stringify(Object.fromEntries(Object.entries(content).filter(([, value]) => typeof value === "object")));

describe("agent availability and plan inclusions", () => {
  it("covers every agent in the billing catalog once, in the product's departments", () => {
    expect([...ALL_AGENTS].sort()).toEqual([...CATALOG_AGENTS].sort());
    for (const department of DEPARTMENT_VIEWS) for (const agent of department.agents) expect(AGENT_CATALOG[agent.id].department, agent.id).toBe(department.id);
  });

  it("calls an agent included only when the plan on sale includes it, and a bonus only when the early offer adds it", () => {
    for (const id of ALL_AGENTS) {
      const availability = availabilityOf(id);
      const inPlan = AGENT_CATALOG[id].plans.includes(onSale);
      if (!agentReleased(id)) expect(availability.kind, id).toBe("not_released");
      else if (inPlan) expect(availability.kind, id).toBe("included");
      else if ((EARLY_BONUS_AGENTS as readonly string[]).includes(id)) expect(availability.kind, id).toBe("early_bonus");
      else expect(availability.kind, id).toBe("not_on_sale");
    }
    expect([...INCLUDED_AGENTS].sort()).toEqual(CATALOG_AGENTS.filter((id) => agentReleased(id) && AGENT_CATALOG[id].plans.includes(onSale)).sort());
    expect([...BONUS_AGENTS]).toEqual(EARLY_BONUS_AGENTS.filter((id) => agentReleased(id) && !AGENT_CATALOG[id].plans.includes(onSale)));
  });

  it("gives every agent a page whose plan line comes from the catalog, never from page copy", () => {
    expect([...AGENT_PAGE_IDS].sort()).toEqual([...CATALOG_AGENTS].sort());
    for (const id of AGENT_PAGE_IDS) {
      const page = AGENT_PAGES[id];
      expect(page.status, id).toBe(agentReleased(id) ? "live" : "coming_soon");
      expect(page.plan, id).toBe(planLine(id));
      expect(page.scene.work.length, id).toBeGreaterThan(0);
      expect(page.capabilities.length, id).toBeGreaterThanOrEqual(3);
      for (const handoff of page.handoffs) expect(AGENT_PAGE_IDS, `${id} → ${handoff.agent}`).toContain(handoff.agent);
      if (page.status === "coming_soon") expect(page.plan, id).toMatch(/Not released yet/);
    }
  });

  it("names agents the way the product does", () => {
    for (const id of ALL_AGENTS) expect(AGENT_PAGES[id].name, id).toBe(AGENT_PROFILES[id].name);
  });

  it("states the agent count from the catalog, and never the old 'four agents'", () => {
    expect(HERO.trust.toLowerCase()).toContain(`${["zero", "one", "two", "three", "four", "five", "six", "seven", "eight"][ALL_AGENTS.length]} agents`);
    expect(publicCopy).not.toMatch(/four (ai |working )?agents/i);
    expect(FOOTER.availability).toContain(PLANS[onSale].name);
  });

  it("summarizes every agent, with connections that exist in the product", () => {
    const known = new Set<string>(INTEGRATION_IDS);
    for (const id of ALL_AGENTS) for (const connection of AGENT_SUMMARY[id].connections) expect(known.has(connection), `${id}: ${connection}`).toBe(true);
  });

  it("uses only released agents in the hero picture, the department flows and the coordination example", () => {
    const used = [...HOME_SCREEN.records.map((record) => record.agent), ...Object.values(DEPARTMENTS_SECTION.flows).flatMap((flow) => flow.steps.map((step) => step.agent)), ...COORDINATION.steps.map((step) => step.agent)];
    for (const agent of used) expect(agentReleased(agent), agent).toBe(true);
  });
});

describe("pricing", () => {
  const plan = PRICING.plans[0];

  it("shows only the plan on sale, at the catalog's price", () => {
    expect(PRICING.plans).toHaveLength(PLANS_ON_SALE.length);
    expect(plan.id).toBe(onSale);
    expect(plan.name).toBe(PLANS[onSale].name);
    expect(plan.price).toBe(dollars(PLANS[onSale].monthlyCents));
  });

  it("states the approved early-user offer exactly, with no counter and no countdown", () => {
    expect(EARLY_OFFER.plan).toBe(onSale);
    expect(plan.offer.price).toBe(dollars(EARLY_OFFER.monthlyCents));
    expect(plan.offer.terms).toBe(`for your first ${EARLY_OFFER.months} months, then ${dollars(PLANS[onSale].monthlyCents)}`);
    expect(plan.offer.note).toContain(`first ${EARLY_OFFER.places} companies`);
    expect(publicCopy).not.toMatch(/\d+ (of \d+ )?(places|spots|seats) left|countdown|ends in \d|hurry|only \d+ left/i);
  });

  it("lists exactly the included agents, and the bonus agent apart from them", () => {
    expect(plan.agents.map((agent) => agent.id)).toEqual([...INCLUDED_AGENTS]);
    expect([plan.bonus.id]).toEqual([...BONUS_AGENTS]);
    // The early-user bonus is named where the agents are explained, not in the section lead (which covers every plan).
    expect(PRICING.faqs[0].a).toContain(AGENT_PROFILES[BONUS_AGENTS[0]].name);
  });

  it("uses only dollar amounts the catalog has", () => {
    const allowed = new Set([dollars(PLANS[onSale].monthlyCents), dollars(EARLY_OFFER.monthlyCents)]);
    const pricingCopy = JSON.stringify(PRICING);
    for (const amount of pricingCopy.match(/\$\d[\d,]*/g) ?? []) expect(allowed.has(amount), amount).toBe(true);
  });
});

describe("control", () => {
  it("draws every example and dial action from the permission catalog, with its real ceiling", () => {
    for (const example of CONTROL.examples) {
      const def = actionDef(example.key);
      expect(def, example.key).toBeDefined();
      expect(def!.agent, example.key).toBe(example.agent);
    }
    for (const action of CONTROL.dial.actions) {
      const def = actionDef(action.key);
      expect(def, action.key).toBeDefined();
      expect(action.ceiling, action.key).toBe(def!.ceiling);
      expect(Object.keys(LEVEL_WORDS)).toContain(action.ceiling);
    }
  });

  it("shows an out-of-band discount waiting because the catalog never lets it act alone", () => {
    const discount = CONTROL.examples.find((example) => example.result === "waits")!;
    expect(actionDef(discount.key)!.ceiling).toBe("propose");
  });

  it("lists the person-only decisions as the catalog words them", () => {
    expect(CONTROL.personOnly).toEqual(PERSON_ONLY.map((item) => item.label));
  });
});

describe("the announcement and the hero label", () => {
  it("state the approved early offer from the catalog, with no counter or deadline", () => {
    expect(ANNOUNCEMENT.text).toContain(dollars(EARLY_OFFER.monthlyCents));
    expect(ANNOUNCEMENT.text).toContain(`first ${EARLY_OFFER.months} months, then ${dollars(PLANS[EARLY_OFFER.plan].monthlyCents)}`);
    expect(ANNOUNCEMENT.text.toLowerCase()).toContain(`first ${EARLY_OFFER.places} companies`);
    expect(ANNOUNCEMENT.short).toContain(dollars(EARLY_OFFER.monthlyCents));
    expect(ANNOUNCEMENT.short).toContain(`first ${EARLY_OFFER.months} months`);
    expect(`${ANNOUNCEMENT.text} ${ANNOUNCEMENT.short}`).not.toMatch(/left|ends|hurry|today only|\d+ of \d+/i);
    expect(ANNOUNCEMENT.link.href).toBe(`/#${PRICING.id}`);
    // The id follows the offer, so a changed offer is shown again to people who closed the old one.
    expect(ANNOUNCEMENT.id).toContain(dollars(EARLY_OFFER.monthlyCents));
  });

  it("names the early-user bonus agent and links to its page", () => {
    expect(BONUS_AGENTS.length).toBeGreaterThan(0);
    // The companies named as using Selestial each show their own logo, which is in public/.
    expect(HERO.usedBy.companies.map((company) => company.name)).toEqual(["Bay Area Cleaning Pros", "NovaraCleaning"]);
    for (const company of HERO.usedBy.companies) expect(existsSync(join(process.cwd(), "public", company.logo)), company.logo).toBe(true);
    expect(HERO.badge.href).toBe(`/agents/${BONUS_AGENTS[0]}`);
    expect(HERO.badge.text).toContain(AGENT_PROFILES[BONUS_AGENTS[0]].name);
    expect(HERO.badge.short).toContain(AGENT_PROFILES[BONUS_AGENTS[0]].name);
    expect(availabilityOf(BONUS_AGENTS[0]).kind).toBe("early_bonus");
  });

  it("approves only the option the decision record offers, inside the discount band", () => {
    const decision = HOME_SCREEN.records.find((record) => record.state === "decision")!;
    expect("options" in decision && decision.options[0]).toBe("Offer 10%");
    expect(HOME_SCREEN.approved.detail).toContain("10%");
  });
});
