import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";
import { COMING_SOON, type ComingSoonAgent } from "@/lib/app/coming-soon";
import { AGENTS } from "@/lib/app/navigation";

import { PLANNED_AGENT_IDS } from "../../../../convex/lib/agentAccess/schema";
import { AGENT_CATALOG } from "../../../../convex/lib/billing/catalog";

let data: Record<string, unknown> = {};
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));

const { ComingSoonAgentPage } = await import("./agent-page");

/** The page is checked with a made-up agent, so its words can change without touching this test. */
const EXAMPLE: ComingSoonAgent = {
  id: "marketing",
  name: "Example agent",
  department: "Growth",
  pitch: "An example pitch.",
  scene: { trigger: { title: "Something arrives", detail: "An example" }, work: ["Works it"], outcomes: [{ title: "Something comes out", detail: "An example" }] },
  capabilities: [{ tab: "Campaigns", title: "A capability", detail: "What it does.", mock: "calendar" }],
  availableNow: [{ label: "Creative Studio", detail: "Usable today.", path: "/app/agents/marketing/content-creative" }],
  plan: "Not released yet.",
};

const render = () =>
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c1" as never, name: "Alpha", timezone: "UTC", role: "office" }}>
      <ComingSoonAgentPage agent={EXAMPLE} />
    </CompanyProvider>,
  );

describe("coming-soon agent pages", () => {
  it("cover exactly the agents not built yet, which the backend accepts requests for, promising no plan before release", () => {
    const planned = AGENTS.filter((agent) => agent.workflow === "planned").map((agent) => agent.id).sort();
    expect(Object.keys(COMING_SOON).sort()).toEqual(planned);
    expect([...PLANNED_AGENT_IDS].sort()).toEqual(planned);
    for (const agent of Object.values(COMING_SOON).filter((row): row is ComingSoonAgent => Boolean(row))) {
      const nav = AGENTS.find((row) => row.id === agent.id)!;
      // Each capability lives under a tab the sidebar already shows for that agent.
      for (const capability of agent.capabilities) expect(nav.tabs.map((tab) => tab.label), `${agent.id}: ${capability.tab}`).toContain(capability.tab);
      // The catalog already says which plans will include it; the page promises none before release.
      expect(AGENT_CATALOG[agent.id].plans.length, agent.id).toBeGreaterThan(0);
      expect(agent.plan, agent.id).not.toMatch(/Operate|Expand|Recruiter/);
      expect(agent.plan).toMatch(/Not released yet/);
    }
  });

  it("shows what the agent will do, the worked example, and a request for early access that turns nothing on", () => {
    data = { "agentAccess:mine": { requested: false, mine: false, people: 0, firstAt: null, status: null } };
    const html = render();
    for (const text of ["Coming soon", "Example agent", "Watch it work", "An example. Names and numbers are made up.", "Asking turns nothing on", "Request early access"]) expect(html, text).toContain(text);
  });

  it("says when you've asked, and points to what works today", () => {
    data = { "agentAccess:mine": { requested: true, mine: true, people: 2, names: ["Maria", "Sam"], firstAt: 1, status: "requested" } };
    const html = render();
    expect(html).toContain("on the early access list");
    expect(html).toContain("2 people at your company have asked for early access.");
    expect(html).toContain("Available today");
    expect(html).toContain('href="/app/agents/marketing/content-creative"');
  });
});
