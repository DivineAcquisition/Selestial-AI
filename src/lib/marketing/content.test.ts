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
import { AGENT_SUMMARY, ANNOUNCEMENT, CONTROL, COORDINATION, DEMO, FAQ, FOOTER, HERO, HERO_JOB, LEVEL_WORDS, PRICING, SETUP, TEAM, WEEKLY } from "./content";
import { SCENARIOS } from "./scenarios";
import { COVER_TEXTS } from "./screens";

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

  it("gives every agent a page whose plan line comes from the plans on sale, never from page copy", () => {
    expect([...AGENT_PAGE_IDS].sort()).toEqual([...CATALOG_AGENTS].sort());
    for (const id of AGENT_PAGE_IDS) {
      const page = AGENT_PAGES[id];
      expect(page.status, id).toBe(agentReleased(id) ? "live" : "coming_soon");
      expect(page, id).not.toHaveProperty("plan");
      expect(page.scene.work.length, id).toBeGreaterThan(0);
      expect(page.capabilities.length, id).toBeGreaterThanOrEqual(3);
      for (const handoff of page.handoffs) expect(AGENT_PAGE_IDS, `${id} → ${handoff.agent}`).toContain(handoff.agent);
      expect(/Not released yet/.test(planLine(id)), id).toBe(page.status === "coming_soon");
    }
  });

  it("names agents the way the product does", () => {
    for (const id of ALL_AGENTS) expect(AGENT_PAGES[id].name, id).toBe(AGENT_PROFILES[id].name);
  });

  it("states the agent count from the catalog in the team introduction, and never the old 'four agents'", () => {
    expect(TEAM.lead.toLowerCase()).toContain(`${["zero", "one", "two", "three", "four", "five", "six", "seven", "eight"][ALL_AGENTS.length]} agents`);
    expect(publicCopy).not.toMatch(/four (ai |working )?agents/i);
    expect(FOOTER.availability).toContain(PLANS[onSale].name);
  });

  it("summarizes every agent, with connections that exist in the product", () => {
    const known = new Set<string>(INTEGRATION_IDS);
    for (const id of ALL_AGENTS) for (const connection of AGENT_SUMMARY[id].connections) expect(known.has(connection), `${id}: ${connection}`).toBe(true);
  });

  it("uses only released agents in the hero picture, the weekly summary and the coordination example", () => {
    const used = [HERO_JOB.dispatch.agent, ...WEEKLY.groups.flatMap((group) => group.rows.map((row) => row.agent)), ...COORDINATION.steps.map((step) => step.agent)];
    for (const agent of used) expect(agentReleased(agent), agent).toBe(true);
  });

  it("groups every catalog agent under exactly one task, each with a concrete task and what stays with the owner", () => {
    const grouped = TEAM.groups.flatMap((group) => group.agents);
    expect([...grouped].sort()).toEqual([...ALL_AGENTS].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(TEAM.groups.map((group) => group.label)).toEqual(["Fill my schedule", "Hire cleaners and cover jobs", "Keep customers coming back"]);
    for (const id of ALL_AGENTS) {
      expect(TEAM.tasks[id].task.length, id).toBeGreaterThan(20);
      expect(TEAM.tasks[id].yours.length, id).toBeGreaterThan(10);
    }
    // The groups are navigation only: the product's departments are unchanged.
    expect(DEPARTMENT_VIEWS.map((department) => department.id)).toEqual(["growth", "operations", "team"]);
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

  it("lists exactly the included agents, and no bonus agent while the plan on sale includes them all", () => {
    expect(plan.agents.map((agent) => agent.id)).toEqual([...INCLUDED_AGENTS]);
    // Quality, the only early-user bonus, joined Operate on December 19, 2026: nothing is promised as a bonus.
    expect(BONUS_AGENTS).toEqual([]);
    expect(INCLUDED_AGENTS).toContain("quality");
    expect(plan.bonus).toBeNull();
    expect(PRICING.faqs[0].a).not.toContain("Early users on the");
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

  it("shows no early-user bonus badge while the plan on sale includes every bonus agent", () => {
    expect(BONUS_AGENTS).toEqual([]);
    // The companies named as using Selestial each show their own logo, which is in public/.
    expect(HERO.usedBy.companies.map((company) => company.name)).toEqual(["Bay Area Cleaning Pros", "NovaraCleaning"]);
    for (const company of HERO.usedBy.companies) expect(existsSync(join(process.cwd(), "public", company.logo)), company.logo).toBe(true);
    expect(HERO.badge).toBeNull();
    expect(availabilityOf("quality").kind).toBe("included");
  });

  it("lets the owner choose between two distinct replies, one inside the limit and one at the standard price", () => {
    const [offer, keep] = CONTROL.decision.options;
    expect(CONTROL.decision.request).toContain("20%");
    expect(CONTROL.decision.limit).toContain("10%");
    expect([offer.label, keep.label]).toEqual(["Offer 10%", "Keep my price"]);
    expect(offer.reply).toContain("10%");
    expect(keep.reply).not.toMatch(/\d+%/);
    expect(offer.reply).not.toBe(keep.reply);
    expect(offer.record).not.toBe(keep.record);
    // Above the band a discount can only ever wait for a person.
    expect(actionDef("sales.discount_out_of_band")!.ceiling).toBe("propose");
    expect(CONTROL.decision.example).toMatch(/nothing is sent/i);
  });
});

describe("who connects the tools", () => {
  it("names exactly the plans where our team connects them (the Owner's answer, Dec 19, 2026)", () => {
    expect(SETUP.assisted).toEqual(["Operate", "Expand", "Enterprise"]);
    expect(SETUP.lead).toContain(`On ${SETUP.assisted[0]}, ${SETUP.assisted[1]} and ${SETUP.assisted[2]}, our team connects your tools`);
    expect(SETUP.lead).not.toMatch(/Recruiter/);
  });
});

describe("one job, followed through the page", () => {
  const cancellation = SCENARIOS.find((scenario) => scenario.id === "cancellation")!;
  const inquiry = SCENARIOS.find((scenario) => scenario.id === "inquiry")!;

  it("opens the walkthrough on the hero's visit, with the same day, time, address and people", () => {
    expect(DEMO.featured[0].id).toBe("cancellation");
    expect(HERO_JOB.title).toContain("Thursday’s 9 AM");
    expect(HERO_JOB.visit).toBe("Oak Street · Thursday, 9 AM");
    expect(cancellation.incoming.text).toContain("Thursday’s 9 AM at Oak Street");
    expect(cancellation.incoming.from).toMatch(/^Jo /);
    if (cancellation.output.kind !== "assignment") throw new Error("cancellation draws an assignment");
    expect(cancellation.output.visit).toBe(`${HERO_JOB.service} · Thursday, 9 AM`);
    expect(cancellation.output.address).toContain("Oak Street");
    expect(cancellation.output.candidates[0].name).toMatch(/^Priya/);
    // Jo's text is the walkthrough's own, and Priya's yes is at the time every other screen shows.
    expect(HERO_JOB.callout.text).toBe(cancellation.incoming.text);
    expect(HERO_JOB.result.when).toBe(COVER_TEXTS.ownerWhen);
    expect([HERO_JOB.callout.when, HERO_JOB.offer.when, HERO_JOB.result.when]).toEqual(["6:05 PM", "6:06 PM", "6:12 PM"]);
    // The step that runs only under an owner's setting says so, and so does what happens when nobody accepts.
    expect(HERO_JOB.fallback).toMatch(/only when you set them to Act and notify me/);
    expect(HERO_JOB.fallback).toMatch(/nobody accepts/);
  });

  it("offers visible choices that exist, and keeps every other scenario reachable", () => {
    const ids = SCENARIOS.map((scenario) => scenario.id);
    for (const item of DEMO.featured) expect(ids, item.id).toContain(item.id);
    expect(DEMO.featured.map((item) => item.label)).toEqual(["Cleaner called out", "New quote", "Change a visit"]);
  });

  it("quotes the Friday clean from the example's own rates and openings", () => {
    const pricing = inquiry.context.find((item) => item.id === "pricing")!.detail;
    expect(pricing).toContain("$120 base");
    // $120 base, two more bedrooms at $20 and one more bathroom at $25.
    expect(120 + 2 * 20 + 25).toBe(185);
    expect(inquiry.steps.some((step) => step.text.includes("$185"))).toBe(true);
    expect(inquiry.context.find((item) => item.id === "capacity")!.detail).toMatch(/Friday at 9 AM and 1 PM/);
    // The customer picks a time before anything is called booked.
    const picked = inquiry.steps.findIndex((step) => step.kind === "wait" && /picked Friday at 9 AM/.test(step.text));
    const booked = inquiry.statuses.find((status) => status.label.startsWith("Booked"))!;
    expect(picked).toBeGreaterThan(-1);
    expect(booked.after).toBeGreaterThan(picked);
  });

  it("closes with a summary that tells a sent quote, a booking, a covered visit and a finished job apart", () => {
    const done = WEEKLY.groups.find((group) => group.id === "done")!.rows.map((row) => row.kind);
    expect(done).toEqual(["Quote sent", "Visit booked", "Visit covered", "Job completed"]);
    const needs = WEEKLY.groups.find((group) => group.id === "needs")!.rows[0];
    expect(needs.text).toContain("Maria");
    expect("href" in needs && needs.href).toBe("#control");
    expect(WEEKLY.note).toMatch(/aren’t payments/);
    expect(JSON.stringify(WEEKLY)).toContain("Oak Street · Thursday, 9 AM");
  });

  it("answers the questions owners ask first, from one source", () => {
    expect(FAQ.items.slice(0, 5).map((item) => item.q)).toEqual(["What if nobody accepts the job?", "Can I review replies first?", "What if every home has a different price?", "Can I keep my current tools?", "Where do I start if I still clean houses myself?"]);
    expect(JSON.stringify(FAQ)).not.toMatch(/guarantee(d|s)? (bookings|coverage)|within \d+ (minutes|seconds)/i);
  });
});
