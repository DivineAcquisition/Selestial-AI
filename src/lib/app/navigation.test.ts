import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { AGENT_PROFILES, DEPARTMENTS as BACKEND_DEPARTMENTS } from "../../../convex/lib/departments";
import { AGENTS as BACKEND_AGENTS } from "../../../convex/lib/statuses";
import { AGENT_IDS, AGENT_RUN_PAGES, OBJECTIVE_PAGES,
  WORKFLOW_PAGES,
  MIGRATION_PAGES, AGREEMENT_PAGES, KNOWLEDGE_PAGES, BOOKING_PAGES, MARKETING_PAGES, PROSPECTOR_PAGES, RECRUITER_PAGES, AGENTS, CLEANER_PAGES, CLIENT_PAGES, SALES_PAGES, SALES_WORKSPACE_TAB, SETUP_PAGES, HELP_PAGES, APP_ROOT, BADGE_KINDS, CHAT_PAGES, SERVICES_PAGES, FINANCE_PAGES, DEFAULT_DEPARTMENT, DEPARTMENT_IDS, DEPARTMENTS, EXISTING_ROUTES, FOOTER_ITEMS, HOME_ITEMS, LANDING_PATH, NAV_GROUPS, NAV_ITEMS, PERSISTENT_ITEMS, PHONE_BAR, SETTINGS_PAGES, INTEGRATION_PAGES, DEVELOPER_PAGES, SHARED_ITEMS, SIDEBAR_SECTIONS, type Badge } from "./navigation";
import {
  activeFor,
  agentsIn,
  allDestinations,
  breadcrumbsFor,
  disclosedTabs,
  hrefFor,
  initialSidebarState,
  linkTo,
  mayShow,
  parseSidebarState,
  phoneBarActive,
  placeOf,
  resolvePath,
  selectDepartment,
  serializeSidebarState,
  sidebarStorageKey,
  syncToPath,
  toggleCollapsed,
  toggleAgent,
  topBadge,
} from "./navigation-helpers";

// ── The pages that really exist, read from the app directory ────────────────────────────────────────

function pagePatterns(dir: string, segments: string[] = []): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...pagePatterns(full, /^\(.*\)$/.test(name) ? segments : [...segments, name]));
    else if (name === "page.tsx") out.push(`/${segments.join("/")}`);
  }
  return out;
}

const PAGES = pagePatterns(path.join(process.cwd(), "src/app"));
const APP_PAGES = PAGES.filter((pattern) => pattern === APP_ROOT || pattern.startsWith(`${APP_ROOT}/`));

/** True when a concrete path is served by a page pattern such as /app/departments/[department]. */
function served(concrete: string, pattern: string): boolean {
  const [a, b] = [concrete.split("/").filter(Boolean), pattern.split("/").filter(Boolean)];
  if (b.at(-1)?.startsWith("[[...")) return a.length >= b.length - 1 && b.slice(0, -1).every((part, index) => part.startsWith("[") || part === a[index]);
  return a.length === b.length && b.every((part, index) => part.startsWith("[") || part === a[index]);
}
const hasPage = (concrete: string) => PAGES.some((pattern) => served(concrete, pattern));

// ── The structure the owner set. This is the specification; the definition must equal it. ────────────

const SPEC: Record<string, Record<string, string[]>> = {
  Growth: {
    // Marketing, live from December 5, 2026: Creative Studio keeps the content-creative address; the old tabs redirect.
    Marketing: ["Campaigns", "Creative Studio", "Results", "Playbook"],
    // Prospector, from December 7, 2026: its Overview is the agent's page; the Playbook tab opens "Adjust strategy".
    Prospector: ["Accounts", "Conversations", "Playbook"],
    // Internal Booking got its own tab on November 24, 2026, between Pipeline and Quotes & Proposals.
    Sales: ["Pipeline", "Internal Booking", "Quotes & Proposals", "Follow-ups", "Conversations", "Booking Forms", "Playbook"],
    Retention: ["Needs Attention", "Recovery", "Continuity & Renewals", "Re-engagement", "Playbook"],
  },
  Operations: {
    Dispatch: ["Dispatch Board", "Schedule", "Offers & Coverage", "Live Jobs", "Action Links", "Playbook"],
    Quality: ["Reviews", "Cases", "Corrections", "Standards", "Insights", "Playbook"],
    // Care, live from November 25, 2026: its Overview is the agent's page. Every agent's rules tab reads "Playbook".
    "Care": ["Requests", "Follow-ups", "Playbook"],
  },
  Team: {
    Recruiter: ["Applicants", "Interviews", "Application forms", "Playbook"],
  },
};

const KEBAB = /^[a-z]+(-[a-z]+)*$/;
const duplicates = (values: string[]) => values.filter((value, index) => values.indexOf(value) !== index);

describe("the navigation definition", () => {
  const tabs = {
    marketing: "campaigns content-creative results setup",
    prospector: "accounts conversations strategy",
    sales: "pipeline internal-booking quotes-proposals follow-ups calls-messages booking-forms playbook",
    retention: "needs-attention recovery continuity-renewals re-engagement playbook",
    dispatch: "dispatch-board schedule offers-coverage live-jobs action-links playbook",
    quality: "reviews cases corrections standards insights playbook",
    "customer-care": "requests follow-ups care-setup",
    recruiter: "applicants interviews forms hiring-setup",
  };
  it.each(AGENTS)("keeps $label links, active ownership, role visibility and release gates", agent => {
    const root = "/app/agents/" + agent.id;
    // Every agent is released (Prospector on December 17, 2026).
    const released = true;
    expect(linkTo(agent.id)).toBe(released ? root : null);
    expect(activeFor(root)).toMatchObject({agent:agent.id,tab:null});
    expect(agent.tabs.map(tab => tab.id)).toEqual(tabs[agent.id].split(" "));
    for (const tab of agent.tabs) {
      const address = root + "/" + tab.id;
      expect(tab.path).toBe(address);
      expect(linkTo(agent.id + "." + tab.id)).toBe(released ? address : null);
      expect(tab.availability.status).toBe(released ? "live" : "planned");
      for (const role of ["owner", "manager", "office"] as const) expect(mayShow(tab, role)).toBe(true);
      expect(activeFor(address + "?open=demo")).toMatchObject({ agent:agent.id, tab:tab.id });
      expect(breadcrumbsFor(address).at(-1)).toEqual({label:tab.label, href:released ? address : null});
    }
  });
  it("has the departments, agents and work tabs the owner set, in that order", () => {
    const built: Record<string, Record<string, string[]>> = {};
    for (const department of DEPARTMENTS) {
      built[department.label] = Object.fromEntries(agentsIn(department.id).map((agent) => [agent.label, agent.tabs.map((tab) => tab.label)]));
    }
    expect(built).toEqual(SPEC);
    // Object equality ignores key order, so the order is checked on its own.
    expect(DEPARTMENTS.map((row) => row.label)).toEqual(Object.keys(SPEC));
    for (const department of DEPARTMENTS) expect(agentsIn(department.id).map((agent) => agent.label)).toEqual(Object.keys(SPEC[department.label]));
    expect(AGENTS).toHaveLength(8);
    // The department tabs sit directly above the agents they list; the company-wide shortcuts come first.
    expect(SIDEBAR_SECTIONS).toEqual(["business", "persistent", "departments", "agents", "shared", "footer"]);
    // Calendar sits directly under Approvals (November 23, 2026).
    // Chat moved up next to Inbox on December 9, 2026 (the Company consolidation).
    // Search left the sidebar on December 30, 2026, at the owner's request: it is the button in the header, and Cmd/Ctrl+K.
    expect(PERSISTENT_ITEMS.map((item) => item.label)).toEqual(["Home", "Approvals", "Calendar", "Inbox", "Chat"]);
    // Services joined Company on November 16, 2026, moved out of Settings at the owner's request. Company knowledge
    // joined on December 6, 2026. On December 9, 2026 Knowledge and Agreements were grouped under Library, and
    // Reports was folded into Home.
    expect(SHARED_ITEMS.map((item) => item.label)).toEqual(["Services", "Clients", "Buildings", "Cleaners", "Knowledge", "Agreements", "Revenue", "Workflows"]);
    // Move to Selestial left Company for Settings › Business › Import & Migration on December 21, 2026, and Workflows took its place.
    expect(SHARED_ITEMS.filter((item) => item.group === "library").map((item) => item.id)).toEqual(["knowledge", "agreements"]);
    expect(NAV_GROUPS.map((group) => group.label)).toEqual(["Library"]);
    expect(HOME_ITEMS.map((item) => item.id)).toEqual(["reports"]);
    // Help & Support sits just above Settings (December 2, 2026).
    expect(FOOTER_ITEMS.map((item) => item.label)).toEqual(["Help & Support", "Refer & earn", "Settings"]);
  });

  it("uses stable ids that are unique and separate from the labels", () => {
    expect(DEPARTMENTS.map((row) => row.id)).toEqual([...DEPARTMENT_IDS]);
    expect(AGENTS.map((agent) => agent.id)).toEqual([...AGENT_IDS]);
    const ids = [...DEPARTMENT_IDS, ...AGENT_IDS, ...NAV_ITEMS.map((item) => item.id)];
    expect(duplicates(AGENT_IDS.slice())).toEqual([]);
    expect(duplicates(NAV_ITEMS.map((item) => item.id))).toEqual([]);
    // An agent and a company-wide item never share an id. (The Team department and no agent share one either.)
    expect(duplicates([...AGENT_IDS, ...NAV_ITEMS.map((item) => item.id)])).toEqual([]);
    expect(duplicates([...DEPARTMENT_IDS, ...AGENT_IDS])).toEqual([]);
    for (const id of ids) expect(id, id).toMatch(KEBAB);
    for (const agent of AGENTS) {
      expect(duplicates(agent.tabs.map((tab) => tab.id)), agent.id).toEqual([]);
      expect(duplicates(agent.tabs.map((tab) => tab.label)), agent.id).toEqual([]);
      for (const tab of agent.tabs) expect(tab.id, `${agent.id}.${tab.id}`).toMatch(KEBAB);
    }
    expect(duplicates(allDestinations().map((row) => row.id))).toEqual([]);
  });

  it("puts every agent in exactly one real department", () => {
    for (const agent of AGENTS) expect(DEPARTMENT_IDS, agent.id).toContain(agent.department);
    expect(DEPARTMENT_IDS.map((id) => agentsIn(id).map((agent) => agent.id))).toEqual([
      ["marketing", "prospector", "sales", "retention"],
      ["dispatch", "quality", "customer-care"],
      // Team Coordinator was retired: departments need not have equal numbers of agents.
      ["recruiter"],
    ]);
    expect(DEPARTMENT_IDS.flatMap((id) => agentsIn(id))).toHaveLength(AGENTS.length);
    expect(DEFAULT_DEPARTMENT).toBe("operations");
    expect(LANDING_PATH).toBe("/app");
  });

  it("keeps the rules every agent's tabs follow", () => {
    for (const agent of AGENTS) {
      // The agent's rules are last and always read "Playbook"; a few keep older addresses so links still work. Conversation with the agent is never a sidebar tab.
      const setup = { recruiter: { id: "hiring-setup", label: "Playbook" }, "customer-care": { id: "care-setup", label: "Playbook" }, marketing: { id: "setup", label: "Playbook" }, prospector: { id: "strategy", label: "Playbook" } } as Record<string, { id: string; label: string }>;
      expect(agent.tabs.at(-1), agent.id).toMatchObject(setup[agent.id] ?? { id: "playbook", label: "Playbook" });
      expect(agent.tabs.filter((tab) => /chat|ask/i.test(tab.label)), agent.id).toEqual([]);
      expect(agent.responsibility.length, agent.id).toBeGreaterThan(10);
    }
    // Every agent has one Playbook; similar names stay with their owners.
    const owner = (label: string) => AGENTS.filter((agent) => agent.tabs.some((tab) => tab.label === label)).map((agent) => agent.id);
    expect(owner("Playbook")).toEqual(AGENTS.map((agent) => agent.id));
    expect(owner("Offers & Coverage")).toEqual(["dispatch"]);
    // Availability is the shared Cleaners record, not any agent's tab.
    expect(owner("Availability")).toEqual([]);
    expect(AGENTS.map((agent) => agent.id)).not.toContain("team-coordinator");
  });

  it("gives every destination one path of its own, with no conflicts", () => {
    const all = allDestinations();
    expect(duplicates(all.map((row) => row.destination.path))).toEqual([]);
    for (const { id, destination } of all) {
      expect(destination.path === APP_ROOT || destination.path.startsWith(`${APP_ROOT}/`), id).toBe(true);
      expect(destination.path, id).not.toMatch(/\/$|\s|[A-Z]/);
    }
    for (const agent of AGENTS) {
      expect(agent.overview.path).toBe(`/app/agents/${agent.id}`);
      for (const tab of agent.tabs) expect(tab.path).toBe(`/app/agents/${agent.id}/${tab.id}`);
    }
    // No company-wide item sits inside the space reserved for agents, and none shadows another.
    for (const item of NAV_ITEMS) {
      expect(item.path.startsWith("/app/agents"), item.id).toBe(false);
      for (const other of NAV_ITEMS) if (other !== item && item.path !== APP_ROOT) expect(other.path.startsWith(`${item.path}/`), `${other.id} under ${item.id}`).toBe(false);
    }
    // A page that stands in for a destination is an existing page, never another destination's own path.
    const own = new Set(all.map((row) => row.destination.path));
    for (const { id, destination } of all) {
      if (destination.availability.status === "interim") expect(own.has(destination.availability.servedBy), id).toBe(false);
    }
  });
});

describe("what is available today", () => {
  it("claims a destination is live only when its page exists, and never links to a missing page", () => {
    for (const { id, destination } of allDestinations()) {
      const { availability } = destination;
      if (availability.status === "live") {
        expect(hasPage(destination.path), `${id} is marked live`).toBe(true);
      } else if (availability.status === "interim") {
        expect(hasPage(destination.path), `${id} has its own page now; mark it live`).toBe(false);
        expect(hasPage(availability.servedBy), `${id} is served by ${availability.servedBy}`).toBe(true);
        expect(availability.missing.length, id).toBeGreaterThan(20);
      } else {
        expect(hasPage(destination.path), `${id} is planned${availability.notice ? " with a notice page" : "; a page now exists, so update its availability"}`).toBe(Boolean(availability.notice));
      }
      const href = hrefFor(destination);
      if (href !== null) expect(hasPage(href), id).toBe(true);
      expect(href === null, id).toBe(availability.status === "planned");
    }
  });

  it("accounts for every page under /app", () => {
    const live = allDestinations()
      .filter((row) => row.destination.availability.status === "live" || (row.destination.availability.status === "planned" && row.destination.availability.notice))
      .map((row) => row.destination.path);
    for (const pattern of APP_PAGES) {
      const known = live.includes(pattern) || EXISTING_ROUTES.some((route) => route.pattern === pattern) || SETTINGS_PAGES.some((page) => page.path === pattern) || CHAT_PAGES.some((page) => page.path === pattern) || AGREEMENT_PAGES.some((page) => page.path === pattern) || KNOWLEDGE_PAGES.some((page) => page.path === pattern) || SERVICES_PAGES.some((page) => page.path === pattern) || FINANCE_PAGES.some((page) => page.path === pattern) || CLEANER_PAGES.some((page) => page.path === pattern) || BOOKING_PAGES.some((page) => page.path === pattern) || RECRUITER_PAGES.some((page) => page.path === pattern) || MARKETING_PAGES.some((page) => page.path === pattern) || PROSPECTOR_PAGES.some((page) => page.path === pattern) || CLIENT_PAGES.some((page) => page.path === pattern) || SALES_PAGES.some((page) => page.path === pattern) || SETUP_PAGES.some((page) => page.path === pattern) || HELP_PAGES.some((page) => page.path === pattern) || INTEGRATION_PAGES.some((page) => page.path === pattern) || DEVELOPER_PAGES.some((page) => page.path === pattern) || AGENT_RUN_PAGES.some((page) => page.path === pattern) || OBJECTIVE_PAGES.some((page) => page.path === pattern) || WORKFLOW_PAGES.some((page) => page.path === pattern) || MIGRATION_PAGES.some((page) => page.path === pattern);
      expect(known, `${pattern} is a page that the navigation does not account for`).toBe(true);
    }
    for (const route of EXISTING_ROUTES) expect(APP_PAGES, route.pattern).toContain(route.pattern);
    // Every stand-in page is one of the listed existing routes, so its replacement is written down.
    for (const { id, destination } of allDestinations()) {
      if (destination.availability.status === "interim") {
        const servedBy = destination.availability.servedBy;
        expect(EXISTING_ROUTES.some((route) => served(servedBy, route.pattern)), id).toBe(true);
      }
    }
  });

  it("does not present an unbuilt agent as working, and agrees with the backend about which are built", () => {
    const mapped = AGENTS.filter((agent) => agent.backendAgent !== null);
    expect(mapped.map((agent) => agent.backendAgent).sort()).toEqual([...BACKEND_AGENTS].sort());
    for (const agent of AGENTS) {
      const built = agent.backendAgent !== null && AGENT_PROFILES[agent.backendAgent].built;
      expect(agent.workflow, agent.id).toBe(built ? "built" : "planned");
      if (agent.workflow === "planned") {
        // An agent with no workflow has no working overview: only a page saying what it will do (coming soon).
        expect(agent.overview.availability, agent.id).toEqual({ status: "planned", notice: true });
      }
    }
    // The backend groups the agents it knows into the same three departments, under the same names.
    expect(BACKEND_DEPARTMENTS.map((row) => [row.id, row.name])).toEqual(DEPARTMENTS.map((row) => [row.id, row.label]));
    for (const department of BACKEND_DEPARTMENTS) {
      for (const backendAgent of department.agents) expect(AGENTS.find((agent) => agent.backendAgent === backendAgent)?.department, backendAgent).toBe(department.id);
    }
    expect(BACKEND_DEPARTMENTS.flatMap((row) => row.agents).sort()).toEqual([...BACKEND_AGENTS].sort());
    // Every agent is built and released (Prospector since December 17, 2026).
    expect(AGENTS.filter((agent) => agent.workflow === "built").map((agent) => agent.id)).toEqual(["marketing", "prospector", "sales", "retention", "dispatch", "quality", "customer-care", "recruiter"]);
    // Beneath an agent that is not released, the sidebar lists only tabs that open a real page, never a row
    // of links to the same coming-soon page. A released agent lists every tab.
    for (const agent of AGENTS) {
      const listed = disclosedTabs(agent);
      if (agent.workflow === "built") expect(listed, agent.id).toEqual([...agent.tabs]);
      else for (const tab of listed) expect(hrefFor(tab), `${agent.id}.${tab.id}`).not.toBeNull();
    }
    expect(disclosedTabs(AGENTS.find((agent) => agent.id === "marketing")!).map((tab) => tab.id)).toEqual(["campaigns", "content-creative", "results", "setup"]);
    // Prospector, released, lists every tab.
    expect(disclosedTabs(AGENTS.find((agent) => agent.id === "prospector")!).map((tab) => tab.id)).toEqual(["accounts", "conversations", "strategy"]);
    // The plan carries no numbers or states of its own: badges get their values from the record.
    expect(JSON.stringify({ AGENTS, NAV_ITEMS })).not.toMatch(/"count"|"badge"|"status":"(working|active)"/);
  });

  it("shows destinations by role without treating that as authorization, and ignores whether an agent is paused", () => {
    const finance = SHARED_ITEMS.find((item) => item.id === "finance")!;
    expect(finance.minimumRole).toBe("owner");
    expect([mayShow(finance, "owner"), mayShow(finance, "manager"), mayShow(finance, "office")]).toEqual([true, false, false]);
    // Until the owner decides who may open something, it is shown to the Owner only.
    const undecided = { ...finance, minimumRole: "undecided" as const };
    expect([mayShow(undecided, "owner"), mayShow(undecided, "manager"), mayShow(undecided, "office")]).toEqual([true, false, false]);
    // Everything else is drawn for everyone in the company; what they may do there is checked in Convex.
    const workflows = SHARED_ITEMS.find((item) => item.id === "workflows")!;
    expect([mayShow(workflows, "owner"), mayShow(workflows, "manager"), mayShow(workflows, "office")]).toEqual([true, true, false]);
    for (const { id, destination } of allDestinations()) if (id !== "finance" && id !== "workflows") expect(mayShow(destination, "office"), id).toBe(true);
    for (const { id, destination } of allDestinations()) expect(mayShow(destination, "owner"), id).toBe(true);
    // mayShow takes a destination and a role and nothing else, so a paused agent cannot hide its records.
    expect(mayShow.length).toBe(2);
  });
});

describe("navigation behavior", () => {
  it("starts a new workspace on Operations, and remembers per person and per company", () => {
    expect(initialSidebarState()).toEqual({ department: "operations", expanded: [] });
    expect(sidebarStorageKey("user_1", "company_a")).not.toBe(sidebarStorageKey("user_1", "company_b"));
    expect(sidebarStorageKey("user_1", "company_a")).not.toBe(sidebarStorageKey("user_2", "company_a"));
    const state = { department: "team" as const, expanded: ["dispatch" as const, "recruiter" as const] };
    expect(parseSidebarState(serializeSidebarState(state))).toEqual(state);
    // Stored state that is missing, broken or names something that no longer exists falls back safely.
    for (const raw of [null, "", "not json", "{}", '{"department":"sales","expanded":"dispatch"}']) expect(parseSidebarState(raw)).toEqual(initialSidebarState());
    expect(parseSidebarState('{"department":"growth","expanded":["sales","books","sales"]}')).toEqual({ department: "growth", expanded: ["sales"] });
  });

  it("remembers that the sidebar is collapsed, through choosing a department and opening an agent's page", () => {
    const folded = toggleCollapsed({ department: "growth", expanded: ["sales"], chosen: true });
    expect(folded).toEqual({ department: "growth", expanded: ["sales"], chosen: true, collapsed: true });
    expect(parseSidebarState(serializeSidebarState(folded))).toEqual(folded);
    expect(selectDepartment(folded, "team").collapsed).toBe(true);
    expect(syncToPath(folded, "/app/agents/recruiter/hiring-setup")).toEqual({ department: "team", expanded: ["sales", "recruiter"], chosen: true, collapsed: true });
    expect(toggleCollapsed(folded)).toEqual({ department: "growth", expanded: ["sales"], chosen: true });
    // Only a clear yes collapses it.
    expect(parseSidebarState('{"department":"growth","expanded":[],"collapsed":"yes"}')).toEqual({ department: "growth", expanded: [] });
  });

  it("changes only the listed agents when a department is chosen", () => {
    const before = { department: "operations" as const, expanded: ["dispatch" as const] };
    const after = selectDepartment(before, "growth");
    expect(after).toEqual({ department: "growth", expanded: ["dispatch"], chosen: true });
    // It returns state and nothing else: there is no path in it to navigate to.
    expect(Object.keys(after).sort()).toEqual(["chosen", "department", "expanded"]);
  });

  it("lets several agents be open at once, and the arrow only opens and closes", () => {
    let state = initialSidebarState();
    state = toggleAgent(state, "quality");
    state = toggleAgent(state, "dispatch");
    state = toggleAgent(state, "sales");
    expect(state.expanded).toEqual(["sales", "dispatch", "quality"]);
    expect(state.department).toBe("operations");
    expect(toggleAgent(state, "dispatch").expanded).toEqual(["sales", "quality"]);
  });

  it("opens the right department, agent and tab for a deep link", () => {
    const start = { department: "growth" as const, expanded: ["sales" as const] };
    expect(activeFor("/app/agents/recruiter/hiring-setup")).toEqual({ item: null, agent: "recruiter", tab: "hiring-setup", department: "team" });
    expect(syncToPath(start, "/app/agents/recruiter/hiring-setup")).toEqual({ department: "team", expanded: ["sales", "recruiter"], chosen: true });
    // A record beneath a tab still highlights that tab; the overview highlights the agent alone.
    expect(activeFor("/app/agents/dispatch/live-jobs/j123?panel=1")).toMatchObject({ agent: "dispatch", tab: "live-jobs" });
    expect(activeFor("/app/agents/dispatch/")).toMatchObject({ agent: "dispatch", tab: null, department: "operations" });
    // Two tabs with the same name under different agents are told apart by the agent.
    expect(activeFor("/app/agents/dispatch/playbook")).toMatchObject({ agent: "dispatch", tab: "playbook", department: "operations" });
    // A company-wide page leaves the sidebar exactly as the person left it.
    for (const path of ["/app", "/app/approvals", "/app/inbox", "/app/customers", "/app/settings", "/app/somewhere-unknown"]) expect(syncToPath(start, path)).toBe(start);
    expect(activeFor("/app")).toMatchObject({ item: "home", agent: null });
    expect(activeFor("/app/unknown")).toEqual({ item: null, agent: null, tab: null, department: null });
    expect(resolvePath("/app/agents/nobody")).toBeNull();
  });

  it("consolidates Company by label and grouping only: every id, address and access area is as it was", () => {
    // December 9, 2026: Chat beside Inbox, Knowledge and Agreements under Library, Reports reached from Home.
    const was = {
      chat: { path: "/app/chat", minimumRole: "office" },
      knowledge: { path: "/app/knowledge", minimumRole: "office" },
      agreements: { path: "/app/agreements", minimumRole: "office" },
      reports: { path: "/app/reports", minimumRole: "office" },
      services: { path: "/app/services", minimumRole: "office" },
      customers: { path: "/app/clients", minimumRole: "office" },
      cleaners: { path: "/app/cleaners", minimumRole: "office" },
      finance: { path: "/app/finance", minimumRole: "owner" },
    } as const;
    for (const [id, look] of Object.entries(was)) expect(NAV_ITEMS.find((item) => item.id === id), id).toMatchObject(look);
    // December 18, 2026: Reports became Performance at its own address; /app/insights redirects there.
    expect(linkTo("reports")).toBe("/app/reports");
    // Library is a heading in the sidebar, not a page: its items keep their own addresses and trails.
    expect(breadcrumbsFor("/app/knowledge/review")).toEqual([
      { label: "Library", href: null },
      { label: "Knowledge", href: "/app/knowledge" },
    ]);
    expect(breadcrumbsFor("/app/agreements/all")).toEqual([
      { label: "Library", href: null },
      { label: "Agreements", href: "/app/agreements" },
    ]);
    expect(activeFor("/app/agreements/templates")).toMatchObject({ item: "agreements" });
    expect(activeFor("/app/knowledge")).toMatchObject({ item: "knowledge" });
    // The interim page is now a redirect, written down with what replaced it.
    expect(EXISTING_ROUTES.find((route) => route.pattern === "/app/insights")?.today).toContain("Performance");
  });

  it("puts Chat next to Inbox, for every department, with its conversations and history highlighting it", () => {
    const chat = PERSISTENT_ITEMS.find((item) => item.id === "chat")!;
    expect(chat).toMatchObject({ label: "Chat", section: "persistent", path: "/app/chat", availability: { status: "live" } });
    for (const role of ["owner", "manager", "office"] as const) expect(mayShow(chat, role)).toBe(true);
    for (const path of ["/app/chat", "/app/chat/abc123", "/app/chats", "/app/chats?q=price"]) expect(activeFor(path), path).toMatchObject({ item: "chat", agent: null });
    expect(breadcrumbsFor("/app/chat/abc123")).toEqual([{ label: "Chat", href: "/app/chat" }]);
    // A conversation page leaves the sidebar's department and open agents as they were.
    const state = { department: "team" as const, expanded: ["recruiter" as const] };
    expect(syncToPath(state, "/app/chat/abc123")).toBe(state);
    // Chat is a company destination, never an agent's tab.
    for (const agent of AGENTS) expect(agent.tabs.some((tab) => /chat/i.test(tab.label))).toBe(false);
    for (const page of CHAT_PAGES) expect(APP_PAGES, page.path).toContain(page.path);
    for (const page of AGREEMENT_PAGES) expect(APP_PAGES, page.path).toContain(page.path);
    for (const page of KNOWLEDGE_PAGES) expect(APP_PAGES, page.path).toContain(page.path);
    for (const page of SERVICES_PAGES) expect(APP_PAGES, page.path).toContain(page.path);
    for (const page of SALES_PAGES) expect(APP_PAGES, page.path).toContain(page.path);
    for (const page of SETUP_PAGES) expect(APP_PAGES, page.path).toContain(page.path);
    for (const page of HELP_PAGES) expect(APP_PAGES, page.path).toContain(page.path);
    for (const page of CLEANER_PAGES) expect(APP_PAGES, page.path).toContain(page.path);
    for (const page of CLIENT_PAGES) expect(APP_PAGES, page.path).toContain(page.path);
    for (const page of BOOKING_PAGES) expect(APP_PAGES, page.path).toContain(page.path);
  });

  it("keeps every Services page under its one Company entry", () => {
    for (const path of ["/app/services", "/app/services/studio", "/app/services/research/abc", "/app/services/changes/abc", "/app/services/abc123", "/app/services/new?mode=template"]) expect(activeFor(path), path).toMatchObject({ item: "services", agent: null });
    expect(breadcrumbsFor("/app/services/changes/abc")).toEqual([{ label: "Services", href: "/app/services" }]);
    // The old Settings page is a redirect, written down with what replaced it.
    expect(EXISTING_ROUTES.find((route) => route.pattern === "/app/settings/services")?.today).toContain("Services");
    for (const role of ["owner", "manager", "office"] as const) expect(mayShow(SHARED_ITEMS.find((item) => item.id === "services")!, role)).toBe(true);
  });

  it("highlights the right thing on today's pages", () => {
    expect(activeFor("/app/approvals")).toMatchObject({ item: "approvals" });
    expect(activeFor("/app/clients")).toMatchObject({ item: "customers" });
    expect(activeFor("/app/clients/abc123def456/properties")).toMatchObject({ item: "customers" });
    for (const path of ["/app/clients/all", "/app/clients/new", "/app/clients/abc123def456/details"]) {
      expect(activeFor(path), path).toMatchObject({ item: "customers" });
      expect(breadcrumbsFor(path), path).toEqual([{ label: "Clients", href: "/app/clients" }]);
    }
    expect(activeFor("/app/buildings")).toMatchObject({ item: "buildings" });
    expect(activeFor("/app/cleaners")).toMatchObject({ item: "cleaners" });
    // Performance (the reports destination) is reached from Home, and its trail starts there.
    expect(activeFor("/app/reports")).toMatchObject({ item: "reports" });
    expect(breadcrumbsFor("/app/reports")).toEqual([
      { label: "Home", href: "/app" },
      { label: "Performance", href: "/app/reports" },
    ]);
    // Dispatch's own screens highlight Dispatch and the tab; the visit panel's address does not change that.
    expect(activeFor("/app/agents/dispatch")).toMatchObject({ agent: "dispatch", tab: null, department: "operations" });
    expect(activeFor("/app/agents/dispatch/schedule")).toMatchObject({ agent: "dispatch", tab: "schedule", department: "operations" });
    expect(activeFor("/app/agents/dispatch/offers-coverage?open=job:abc12345")).toMatchObject({ agent: "dispatch", tab: "offers-coverage" });
    // Pages that only redirect, and department pages nothing points at, highlight nothing.
    for (const path of ["/app/decisions", "/app/records", "/app/team", "/app/schedule", "/app/departments/operations", "/app/departments/growth"]) expect(resolvePath(path), path).toBeNull();
  });

  it("builds breadcrumbs and links from the same definition", () => {
    expect(breadcrumbsFor("/app/agents/dispatch/schedule")).toEqual([
      { label: "Operations", href: null },
      { label: "Dispatch", href: "/app/agents/dispatch" },
      { label: "Schedule", href: "/app/agents/dispatch/schedule" },
    ]);
    expect(breadcrumbsFor("/app/agents/marketing/campaigns")).toEqual([
      { label: "Growth", href: null },
      { label: "Marketing", href: "/app/agents/marketing" },
      { label: "Campaigns", href: "/app/agents/marketing/campaigns" },
    ]);
    expect(breadcrumbsFor("/app/approvals")).toEqual([{ label: "Approvals", href: "/app/approvals" }]);
    expect(breadcrumbsFor("/app/calendar")).toEqual([{ label: "Calendar", href: "/app/calendar" }]);
    expect(activeFor("/app/calendar")).toEqual({ item: "calendar", agent: null, tab: null, department: null });
    expect(linkTo("calendar")).toBe("/app/calendar");
    // The old schedule address still goes to Dispatch's staffing view; Calendar does not take it over.
    expect(EXISTING_ROUTES.find((row) => row.pattern === "/app/schedule")?.today).toBe("Redirects to Dispatch › Schedule.");
    expect(breadcrumbsFor("/app/unknown")).toEqual([]);
    expect(linkTo("approvals")).toBe("/app/approvals");
    expect(linkTo("dispatch.schedule")).toBe("/app/agents/dispatch/schedule");
    expect(linkTo("dispatch.dispatch-board")).toBe("/app/agents/dispatch/dispatch-board");
    expect(linkTo("dispatch.offers-coverage")).toBe("/app/agents/dispatch/offers-coverage");
    expect(linkTo("dispatch.live-jobs")).toBe("/app/agents/dispatch/live-jobs");
    expect(linkTo("dispatch.action-links")).toBe("/app/agents/dispatch/action-links");
    expect(linkTo("dispatch.playbook")).toBe("/app/agents/dispatch/playbook");
    expect(linkTo("reports")).toBe("/app/reports");
    expect(linkTo("finance")).toBe("/app/finance");
    expect(linkTo("dispatch")).toBe("/app/agents/dispatch");
    expect(linkTo("quality")).toBe("/app/agents/quality");
    expect(linkTo("quality.cases")).toBe("/app/agents/quality/cases");
    expect(linkTo("quality.playbook")).toBe("/app/agents/quality/playbook");
    expect(linkTo("nothing")).toBeNull();
  });

  it("places the shared Sales workspace under the tab its draft belongs to, never by its address alone", () => {
    expect(linkTo("sales.internal-booking")).toBe("/app/agents/sales/internal-booking");
    expect(activeFor("/app/agents/sales/internal-booking")).toEqual({ item: null, agent: "sales", tab: "internal-booking", department: "growth" });
    expect(breadcrumbsFor("/app/agents/sales/internal-booking")).toEqual([
      { label: "Growth", href: null },
      { label: "Sales", href: "/app/agents/sales" },
      { label: "Internal Booking", href: "/app/agents/sales/internal-booking" },
    ]);
    // The workspace address alone is just Sales: "book" in the address does not make it Internal Booking.
    const workspace = "/app/agents/sales/book/k57abc123";
    expect(activeFor(workspace)).toMatchObject({ agent: "sales", tab: null });
    // The draft's mode says which tab, and switching the mode moves the highlight with it.
    expect(activeFor(workspace, { agent: "sales", tab: SALES_WORKSPACE_TAB.booking })).toMatchObject({ agent: "sales", tab: "internal-booking" });
    expect(activeFor(workspace, { agent: "sales", tab: SALES_WORKSPACE_TAB.proposal })).toMatchObject({ agent: "sales", tab: "quotes-proposals" });
    expect(breadcrumbsFor(`${workspace}?from=quotes`, { agent: "sales", tab: "quotes-proposals" }).map((crumb) => crumb.label)).toEqual(["Growth", "Sales", "Quotes & Proposals"]);
    expect(activeFor("/app/agents/sales/new?mode=booking", { agent: "sales", tab: "internal-booking" })).toMatchObject({ tab: "internal-booking" });
    // A hint never overrides a page's own place, another agent's page, or names a tab that does not exist.
    expect(activeFor("/app/agents/sales/pipeline", { agent: "sales", tab: "internal-booking" })).toMatchObject({ tab: "pipeline" });
    expect(activeFor("/app/agents/dispatch", { agent: "sales", tab: "internal-booking" })).toMatchObject({ agent: "dispatch", tab: null });
    expect(activeFor("/app/clients", { agent: "sales", tab: "internal-booking" })).toMatchObject({ item: "customers", agent: null });
    expect(activeFor(workspace, { agent: "sales", tab: "no-such-tab" })).toMatchObject({ agent: "sales", tab: null });
    expect(activeFor(workspace, null)).toMatchObject({ agent: "sales", tab: null });
  });

  it("puts what needs a person ahead of a general working indicator", () => {
    const working: Badge = { kind: "working", label: "Working" };
    const review: Badge = { kind: "attention", label: "3 to review", count: 3 };
    const decision: Badge = { kind: "decision", label: "1 for you", count: 1 };
    const urgent: Badge = { kind: "urgent", label: "2 unfilled", count: 2 };
    expect(BADGE_KINDS).toEqual(["urgent", "decision", "attention", "working"]);
    expect(topBadge([working, review, decision, urgent])).toBe(urgent);
    expect(topBadge([working, decision])).toBe(decision);
    expect(topBadge([working, review])).toBe(review);
    expect(topBadge([working])).toBe(working);
    expect(topBadge([])).toBeNull();
    // A badge with no words says nothing a person can read, so it is not shown.
    expect(topBadge([{ kind: "urgent", label: " " }, working])).toBe(working);
  });
});

describe("the phone's bar", () => {
  it("lights its own page, Home for Performance, and More for everything else", () => {
    const lit = (path: string) => phoneBarActive(activeFor(path));
    expect(PHONE_BAR).toEqual(["home", "approvals", "inbox", "calendar"]);
    expect(["/app", "/app/reports", "/app/approvals", "/app/inbox", "/app/calendar"].map(lit)).toEqual(["home", "home", "approvals", "inbox", "calendar"]);
    expect(["/app/chat", "/app/clients/abc", "/app/agents/dispatch/schedule", "/app/settings/billing"].map(lit)).toEqual(["more", "more", "more", "more"]);
  });

  it("names the place in the header: the agent on any of its pages, otherwise the destination", () => {
    expect(["/app", "/app/agents/dispatch/schedule", "/app/clients/abc/billing", "/app/settings/billing"].map(placeOf)).toEqual(["Home", "Dispatch", "Clients", "Settings"]);
  });

  it("is never covered: a page's own bar stands on it", () => {
    // Setup and Recruiter's guided setup are full screens of their own, without the bar.
    const alone = new Set(["setup/flow.tsx", "recruiter/guided-setup.tsx"]);
    const root = path.resolve(__dirname, "../../components/app");
    const files = readdirSync(root, { recursive: true }).map(String).filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx") && !alone.has(file.split(path.sep).join("/")));
    const under = files.filter((file) => /"[^"]*\bfixed\b(?=[^"]*\binset-x-0\b|[^"]*\bleft-app-content\b)[^"]*\bbottom-0\b[^"]*"/.test(readFileSync(path.join(root, file), "utf8")) && file !== "phone-nav.tsx");
    expect(under).toEqual([]);
  });
});

describe("Sidebar on a Recruiter-only plan", () => {
  it("starts on Team, then follows the person's choice or the page they open, and is remembered", async () => {
    const { initialSidebarState, parseSidebarState, selectDepartment, serializeSidebarState, shownDepartment, syncToPath } = await import("./navigation-helpers");
    const start = initialSidebarState();
    expect(shownDepartment(start, true)).toBe("team");
    expect(shownDepartment(start, false)).toBe(start.department);
    expect(shownDepartment(selectDepartment(start, "growth"), true)).toBe("growth");
    expect(shownDepartment(syncToPath(start, "/app/agents/dispatch"), true)).toBe("operations");
    expect(shownDepartment(parseSidebarState(serializeSidebarState(selectDepartment(start, "growth"))), true)).toBe("growth");
    expect(parseSidebarState(JSON.stringify({ department: "growth", expanded: [] })).chosen).toBeUndefined();
  });
});
