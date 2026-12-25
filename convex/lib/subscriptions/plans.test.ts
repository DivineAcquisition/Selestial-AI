import { describe, expect, it } from "vitest";

import { AGENT_CATALOG, AGENT_IDS, agentReleased, APPROVED_INCLUDED_CREDITS, EARLY_BONUS_AGENTS, FULL_PLANS, PLAN_FEATURES, PLAN_IDS, planIncludesAgent, planIncludesFeature, planOnSale, PLANS, PLANS_ON_SALE } from "../billing/catalog";
import * as plans from "./plans";
import { cardHighlights, comingSoonAgents, comparisonGroups, CORE_PLANS, ENTERPRISE_CAPABILITIES, ENTERPRISE_CONSULTATION, isUpgrade, mayStart, OBJECTIVES, OPERATE_BADGE, PLAN_LIMITS, priceVisible, RELEASABLE_PLANS, RELEASE_DEFAULTS, RELEASE_STATES, releasedAgentCount, shownPublicly, TIER_COPY, waitlistOnly } from "./plans";

/** Every string this module would put in front of a customer, functions excluded. */
const copy = JSON.stringify({ ...Object.fromEntries(Object.entries(plans).filter(([, value]) => typeof value === "object")), groups: comparisonGroups(), highlights: CORE_PLANS.map(cardHighlights) });

describe("the commercial catalog reads the billing catalog", () => {
  it("knows every billing plan, and the three core plans are full plans", () => {
    for (const plan of PLAN_IDS) expect(PLAN_LIMITS, plan).toHaveProperty(plan);
    for (const plan of CORE_PLANS) expect(FULL_PLANS, plan).toContain(plan);
  });

  it("counts released agents only, from the agent catalog", () => {
    expect(releasedAgentCount("essentials")).toBe(3);
    expect(releasedAgentCount("operate")).toBe(8);
    for (const plan of CORE_PLANS) expect(releasedAgentCount(plan)).toBe(AGENT_IDS.filter((agent) => planIncludesAgent(plan, agent) && agentReleased(agent)).length);
    // Prospector is released on Operate and Expand (the Owner's decision of December 18, 2026): nothing is coming soon.
    expect(comingSoonAgents("essentials")).toEqual([]);
    expect(comingSoonAgents("operate").map((agent) => agent.id)).toEqual(AGENT_IDS.filter((agent) => planIncludesAgent("operate", agent) && !agentReleased(agent)));
  });

  it("puts the catalog's numbers on each card", () => {
    const essentials = cardHighlights("essentials").map((row) => row.text);
    expect(essentials).toEqual(["3 AI agents", "1,500 monthly AI credits", "Up to 5 active cleaners", "Booking and client management", "Three active objectives"]);
    const operate = cardHighlights("operate").map((row) => row.text);
    expect(operate).toEqual(["8 AI agents", "5,000 monthly AI credits", "Up to 25 active cleaners", "Cross-agent coordination", "Ten active objectives", "Guided setup"]);
    expect(cardHighlights("expand").map((row) => row.text)[0]).toBe(`All ${AGENT_IDS.filter((agent) => planIncludesAgent("expand", agent)).length} AI agents`);
    for (const plan of CORE_PLANS) expect(copy).toContain(APPROVED_INCLUDED_CREDITS[plan].toLocaleString("en-US"));
  });

  it("shows objectives as included on every core plan, never as coming soon", () => {
    expect(OBJECTIVES.built).toBe(true);
    expect(OBJECTIVES.limits).toEqual({ essentials: 3, operate: 10, expand: 30 });
    for (const plan of ["essentials", "operate"] as const) expect(cardHighlights(plan).find((row) => row.text.endsWith("active objectives"))?.status).toBe("available");
    expect(JSON.stringify(comparisonGroups().find((group) => group.id === "objectives"))).not.toMatch(/coming soon/i);
  });

  it("marks Expand's planned capabilities apart from what works today", () => {
    const expand = Object.fromEntries(cardHighlights("expand").map((row) => [row.text, row.status]));
    expect(expand["Multiple operating locations"]).toBe(PLAN_FEATURES.team_governance.built ? "available" : "planned");
    expect(expand["Commercial acquisition"]).toBe(agentReleased("prospector") ? "available" : "coming_soon");
    expect(expand["Advanced quality control"]).toBe("available");
  });
});

describe("the comparison never promises what a server check refuses", () => {
  const groups = comparisonGroups();
  const rows = groups.flatMap((group) => group.rows);

  it("has the brief's groups, each collapsible on the page", () => {
    expect(groups.map((group) => group.label)).toEqual(["AI workforce", "Business operations", "Booking and scheduling", "Hiring and team management", "Customer communication", "AI objectives", "Workflow customization", "Reporting and intelligence", "Locations and territories", "Integrations", "Security and permissions", "Support and implementation"]);
  });

  it("matches every agent row to the agent catalog and the release flags", () => {
    for (const row of rows) {
      if (row.source.kind !== "agent") continue;
      for (const plan of CORE_PLANS) {
        const cell = row.cells[plan];
        const included = planIncludesAgent(plan, row.source.agent);
        if (!included) expect(cell.kind, `${row.id} on ${plan}`).toBe("not_included");
        else expect(cell.kind, `${row.id} on ${plan}`).toBe(agentReleased(row.source.agent) ? "included" : "coming_soon");
      }
    }
    expect(rows.filter((row) => row.source.kind === "agent").map((row) => (row.source as { agent: string }).agent).sort()).toEqual([...AGENT_IDS].sort());
  });

  it("shows the Owner's decided rows exactly", () => {
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
    // Prospector is on Operate and Expand (the Owner's decision of December 18, 2026), not on Launch.
    expect(byId["agent:prospector"].cells).toEqual({ essentials: { kind: "not_included" }, operate: { kind: "included" }, expand: { kind: "included" } });
    // Quality is on Operate and Expand (the Owner's decision of December 19, 2026), not on Launch.
    expect(byId["agent:quality"].cells).toEqual({ essentials: { kind: "not_included" }, operate: { kind: "included" }, expand: { kind: "included" } });
    expect(EARLY_BONUS_AGENTS).toContain("quality");
    for (const agent of ["sales", "recruiter", "dispatch"]) expect(Object.values(byId[`agent:${agent}`].cells).every((cell) => cell.kind === "included"), agent).toBe(true);
    for (const agent of ["retention", "customer-care", "marketing"]) expect(byId[`agent:${agent}`].cells).toMatchObject({ essentials: { kind: "not_included" }, operate: { kind: "included" }, expand: { kind: "included" } });
  });

  it("matches every feature row to the plan features, built or not", () => {
    for (const row of rows) {
      if (row.source.kind !== "feature" || row.id === "feature:client_triage") continue;
      for (const plan of CORE_PLANS) {
        const included = planIncludesFeature(plan, row.source.feature);
        const cell = row.cells[plan];
        if (!included) expect(cell.kind, `${row.id} on ${plan}`).toBe("not_included");
        else if (PLAN_FEATURES[row.source.feature].built) expect(cell.kind, `${row.id} on ${plan}`).toBe("included");
        else expect(["coming_soon", "planned"], `${row.id} on ${plan}`).toContain(cell.kind);
      }
    }
  });

  it("states the team limits as the limits enforce them", () => {
    for (const row of rows) {
      if (row.source.kind !== "limit") continue;
      for (const plan of CORE_PLANS) expect(row.cells[plan]).toEqual({ kind: "value", text: String(PLAN_LIMITS[plan]![row.source.resource]) });
    }
    expect(PLAN_LIMITS.essentials).toEqual({ office_users: 2, active_cleaners: 5, locations: 1 });
    expect(PLAN_LIMITS.operate).toEqual({ office_users: 5, active_cleaners: 25, locations: 1 });
    expect(PLAN_LIMITS.expand).toEqual({ office_users: 15, active_cleaners: 75, locations: 3 });
    expect(PLAN_LIMITS.recruiter).toBeNull();
  });
});

describe("release states", () => {
  it("start where the Owner's rollout puts them, and agree with the plans on sale by default", () => {
    expect(RELEASE_DEFAULTS).toEqual({ essentials: "internal_testing", operate: "public", expand: "waitlist", enterprise: "waitlist" });
    for (const plan of RELEASABLE_PLANS) if (plan !== "enterprise") expect(planOnSale(plan), plan).toBe(RELEASE_DEFAULTS[plan] === "public");
    expect([...PLANS_ON_SALE]).toEqual(["operate"]);
  });

  it("decide who may start a new subscription, and Enterprise is never bought online", () => {
    const anyone = { testCompany: false, invited: false };
    for (const state of RELEASE_STATES) expect(mayStart("enterprise", state, { testCompany: true, invited: true }), state).toBe(false);
    expect(mayStart("expand", "waitlist", { testCompany: true, invited: true })).toBe(false);
    expect(mayStart("expand", "invitation_only", anyone)).toBe(false);
    expect(mayStart("expand", "invitation_only", { testCompany: false, invited: true })).toBe(true);
    expect(mayStart("essentials", "internal_testing", anyone)).toBe(false);
    expect(mayStart("essentials", "internal_testing", { testCompany: true, invited: false })).toBe(true);
    expect(mayStart("essentials", "public", anyone)).toBe(true);
    for (const state of ["draft", "retired"] as const) expect(mayStart("operate", state, { testCompany: true, invited: true })).toBe(false);
  });

  it("show a plan publicly only when it is public or on a waitlist", () => {
    expect(RELEASE_STATES.filter(shownPublicly)).toEqual(["waitlist", "invitation_only", "public"]);
    expect(RELEASE_STATES.filter(waitlistOnly)).toEqual(["waitlist", "invitation_only"]);
  });
});

describe("prices", () => {
  it("never shows Expand's internal price to a prospective customer, and Enterprise never has one", () => {
    expect(PLANS.expand.monthlyCents).toBe(699_00);
    expect(priceVisible("expand", "waitlist")).toBe(false);
    expect(priceVisible("expand", "invitation_only")).toBe(false);
    expect(priceVisible("expand", "invitation_only", { invited: true })).toBe(true);
    expect(priceVisible("expand", "waitlist", { onThisPlan: true })).toBe(true);
    expect(priceVisible("expand", "public")).toBe(true);
    for (const state of RELEASE_STATES) expect(priceVisible("enterprise", state, { onThisPlan: true, invited: true })).toBe(false);
    for (const plan of ["essentials", "operate", "recruiter"] as const) expect(priceVisible(plan, "public")).toBe(true);
  });

  it("keeps every dollar amount out of the customer copy except the public prices, and $699 never", () => {
    expect(copy).not.toMatch(/\$\s?499|499(\.00)?\s*(\/|a|per)\s*month|69900/);
    for (const amount of copy.match(/\$\d[\d,]*/g) ?? []) expect(["$0"], amount).toContain(amount);
    expect(JSON.stringify(ENTERPRISE_CAPABILITIES)).not.toMatch(/\$|price|from \d/i);
  });
});

describe("customer words", () => {
  it("use one waitlist wording, Recommended rather than an unverified Most Popular, and a working consultation link", () => {
    expect(TIER_COPY.expand.cta.label).toBe("Join the Expand Waitlist");
    expect(TIER_COPY.enterprise.cta.label).toBe("Join the Enterprise Waitlist");
    expect(TIER_COPY.operate.badge).toBe(OPERATE_BADGE);
    expect(OPERATE_BADGE).toBe("Recommended");
    expect(copy).not.toMatch(/most popular/i);
    expect(ENTERPRISE_CONSULTATION.href).toBe("/book-a-call");
  });

  it("never use countdowns or scarcity", () => {
    expect(copy).not.toMatch(/\d+ (of \d+ )?(places|spots|seats) left|countdown|ends in \d|hurry|only \d+ left|today only/i);
  });

  it("never call Care part of Essentials, and name client triage apart from the agents", () => {
    const workforce = comparisonGroups()[0].rows;
    expect(workforce.find((row) => row.id === "agent:customer-care")!.cells.essentials.kind).toBe("not_included");
    expect(planIncludesFeature("essentials", "client_triage")).toBe(true);
    expect(AGENT_CATALOG["customer-care"].plans).not.toContain("essentials");
  });
});

describe("plan order", () => {
  it("ranks plans by price, so a move down is a downgrade", () => {
    expect(isUpgrade(null, "essentials")).toBe(true);
    expect(isUpgrade("recruiter", "essentials")).toBe(true);
    expect(isUpgrade("essentials", "operate")).toBe(true);
    expect(isUpgrade("operate", "essentials")).toBe(false);
    expect(isUpgrade("expand", "operate")).toBe(false);
    const byPrice = [...PLAN_IDS].sort((a, b) => PLANS[a].monthlyCents - PLANS[b].monthlyCents);
    for (let i = 1; i < byPrice.length; i += 1) expect(isUpgrade(byPrice[i - 1], byPrice[i]), `${byPrice[i - 1]} → ${byPrice[i]}`).toBe(true);
  });
});
