import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

let path = "/app";
vi.mock("next/navigation", () => ({ usePathname: () => path }));

import { CompanyProvider } from "@/components/app/company";
import { AGENTS, NAV_ITEMS } from "@/lib/app/navigation";
import { areaOfPath, forAreas, isWorkPath } from "@/lib/app/navigation-helpers";
import { destinationsFor } from "@/lib/app/palette";

import { type Area, areasFor, LOOK_ONLY_WORDS } from "../../../convex/lib/areas";
import { AreaGate } from "./area-gate";
import { whereWords } from "./settings/people";

const HIRING = areasFor(["recruiting"])!;
const DISPATCHER = areasFor(["operations"])!;
const open = (areas?: readonly Area[], role: "owner" | "manager" = "manager") =>
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Brightside", timezone: "America/Chicago", role, areas }}>
      <AreaGate>the page</AreaGate>
    </CompanyProvider>,
  ).replace(/&#x27;/g, "'");

describe("a page outside the areas someone was given", () => {
  beforeEach(() => void (path = "/app"));

  it("says so and asks for nothing, and opens for everyone else", () => {
    path = "/app/agents/recruiter/applicants";
    expect(open(DISPATCHER)).toContain("Your access doesn't include Hiring");
    expect(open(DISPATCHER)).not.toContain("the page");
    for (const page of [open(HIRING), open(), open(DISPATCHER, "owner")]) expect(page).toContain("the page");
    path = "/app/reports";
    expect(open(HIRING)).toContain("Your access doesn't include Reports");
  });

  it("tells someone who may only look, on pages of day-to-day work and nowhere else", () => {
    path = "/app/clients/abc";
    expect(open(HIRING)).toContain(LOOK_ONLY_WORDS);
    expect(open(HIRING)).toContain("the page");
    expect(open(DISPATCHER)).toBe("the page");
    for (const elsewhere of ["/app", "/app/chat", "/app/settings/notifications", "/app/agents/recruiter"]) {
      path = elsewhere;
      expect(open(HIRING), elsewhere).toBe("the page");
    }
    expect([areaOfPath("/app/agents/recruiters"), isWorkPath("/app/clientsx")]).toEqual([null, false]);
  });
});

describe("the menu and search", () => {
  const ids = (areas?: readonly Area[]) => forAreas([...NAV_ITEMS, ...AGENTS], areas).map((row) => row.id as string);

  it("leave out what someone's job doesn't hold, and change nothing for anyone without a limit", () => {
    expect(ids()).toHaveLength(NAV_ITEMS.length + AGENTS.length);
    expect(ids(DISPATCHER)).not.toContain("recruiter");
    expect(ids(DISPATCHER)).toEqual(expect.arrayContaining(["dispatch", "inbox", "customers", "calendar"]));
    // Hiring keeps the records to look at, not the tools that work on them.
    expect(ids(HIRING)).toEqual(expect.arrayContaining(["recruiter", "customers", "cleaners", "calendar", "chat", "settings", "help"]));
    for (const id of ["dispatch", "sales", "inbox", "workflows", "reports"]) expect(ids(HIRING)).not.toContain(id);
  });

  it("search offers what the menu does", () => {
    const access = AGENTS.map((agent) => ({ agent: agent.id, state: "included" }));
    const found = destinationsFor({ role: "manager", access, areas: HIRING }, true).map((row) => row.agent ?? row.key);
    expect(found).toContain("recruiter");
    expect(found).not.toContain("dispatch");
  });
});

it("says where someone works only when something is left out", () => {
  expect(whereWords(null)).toBeNull();
  expect(whereWords(HIRING)).toBe("Applicants, interviews and offers");
  expect(whereWords(areasFor(["operations", "reporting"]))).toBe("Day-to-day work, Reports");
});
