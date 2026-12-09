import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = { role: "owner" as "owner" | "manager" | "office", open: [] as unknown[] };
vi.mock("convex/react", () => ({ useMutation: () => async () => null, useQuery: () => ({ open: state.open, recent: [] }) }));
vi.mock("@/components/app/company", () => ({ useCompany: () => ({ companyId: "c1", role: state.role, timezone: "America/Chicago" }), canManage: (role: string) => role !== "office" }));

const { SituationCard, SituationCards } = await import("./situation-cards");

const situation = {
  situationId: "s1",
  kind: "capacity_shortfall",
  status: "open",
  severity: "critical",
  title: "Not enough cleaner time on 2027-03-02",
  summary: "Booked work is 3 hours more than the ready team said it can work on 2027-03-02.",
  response: "Selestial suggests asking Recruiter to find cleaners for these days. Nothing is sent to Recruiter until you decide.",
  needsOwner: true,
  responseState: "awaiting_owner",
  reliability: { level: "high", reasons: ["Based on scheduled visits and the team's stated availability."] },
  days: [{ day: "2027-03-02", availableMinutes: 540, committedMinutes: 0, openMinutes: 720, openVisits: 6, utilization: 1.33, shortMinutes: 180 }],
  areas: [],
  skills: [],
  options: [{ kind: "add_one", label: "One more cleaner on the short days", clears: true, shortDaysLeft: 0, shortMinutesLeft: 0, cleanersAdded: 1 }],
  handoff: null,
  explanation: { rationale: "Level: Ask me first.", alternatives: [], checks: [{ name: "Authority", status: "requires_approval", detail: "Ask me first." }], assumptions: [], evidence: [{ fact: "x", kind: "verified" }] },
  firstSeenAt: 0,
  lastSeenAt: 0,
  closedAt: null,
} as never;

describe("Situation cards", () => {
  beforeEach(() => {
    state.role = "owner";
    state.open = [];
  });

  it("answers what happened, why it matters and what Selestial is doing, with the evidence one press away", () => {
    const page = renderToStaticMarkup(<SituationCard situation={situation} />);
    const order = ["Not enough cleaner time", "Booked work is 3 hours more", "Selestial suggests asking Recruiter"].map((text) => page.indexOf(text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Progressive disclosure: how it was decided is collapsed until asked for.
    expect(page).toContain('aria-expanded="false"');
    expect(page).not.toContain("How it was decided");
  });

  it("gives the Owner the decision, and tells anyone else it is the Owner's", () => {
    expect(renderToStaticMarkup(<SituationCard situation={situation} />)).toContain("Ask Recruiter to find cleaners");
    state.role = "manager";
    const page = renderToStaticMarkup(<SituationCard situation={situation} />);
    expect(page).not.toContain("Ask Recruiter to find cleaners");
    expect(page).toContain("The Owner decides this.");
  });

  it("shows nothing when nothing is happening", () => {
    expect(renderToStaticMarkup(<SituationCards />)).toBe("");
    state.open = [situation];
    expect(renderToStaticMarkup(<SituationCards />)).toContain("Happening across the business");
  });
});
