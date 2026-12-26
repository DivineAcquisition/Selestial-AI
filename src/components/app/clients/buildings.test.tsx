/**
 * Buildings, one building and its calendar as pages that answer one question first (docs/commercial/04-pages.md), drawn from
 * what the test backend answered (tests/fixtures/facilityScreens.json, commercialScreens.json).
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

import commercial from "../../../../tests/fixtures/commercialScreens.json";
import facility from "../../../../tests/fixtures/facilityScreens.json";
import { monthAfter, monthGrid } from "../sales/scope-calendar";
import { steadyIndex } from "../cleaners/bits";

const NOW = Date.UTC(2027, 2, 1, 16);
let search = "";
let answers: Record<string, unknown> = {};

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : answers[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
  useConvex: () => ({}),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/clients/buildings", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => NOW }));

const { BuildingsScreen, boardTitle } = await import("./buildings");
const { ClientProfileScreen } = await import("./profile");
const { shiftAnswer, shiftToShow } = await import("./building");

function page(node: React.ReactNode, query = "", role: "owner" | "manager" | "office" = "owner") {
  search = query;
  return renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Harbor Clean Co.", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
}
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const title = (html: string) => text(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? "").trim();
const board = facility["commercialFacilities:board"];
const view = facility["commercialFacilities:view"];
const withContract = { ...facility, ...commercial.contract, "commercialFacilities:view": { ...view, contract: { setupId: commercial.setupId, siteKey: "hq", title: "Nightly cleaning", status: "active" } } };
const building = (query = "") => page(<ClientProfileScreen customerId={facility.customerId} tab="properties" propertyId={facility.propertyId} />, query);

describe("the week of buildings", () => {
  it("answers with the places nobody has been asked to fill, and says who is on each shift", () => {
    answers = facility;
    const html = page(<BuildingsScreen />);
    expect(title(html)).toBe("1 spot open this week.");
    expect(html).toContain("Northwind HQ, Tue, Mar 2, 10:00 AM to 12:00 PM: Lena on it: 1 place open");
    expect(html).toContain('data-shift="open"');
    expect(html).toContain('data-shift="covered"');
    expect(text(html)).toContain("Mia can take Tuesday at Northwind HQ");
  });

  it("never counts an offer as cover, and tells the two apart", () => {
    const rows = board.rows as unknown as Parameters<typeof boardTitle>[0];
    const asked = rows.map((row) => ({ ...row, week: row.week.map((shift) => ({ ...shift, offersOut: shift.open })) }));
    expect(boardTitle(asked, board.days)).toBe("Waiting on 1 answer.");
    expect(boardTitle(rows.map((row) => ({ ...row, week: row.week.map((shift) => ({ ...shift, open: 0, offersOut: 0 })) })), board.days)).toBe("Every shift is covered.");
    expect(boardTitle(rows.map((row) => ({ ...row, week: [] })), board.days)).toBe("No shifts this week.");
  });

  it("offers nothing to someone who may not offer, and keeps the list with who answers for each building", () => {
    answers = { ...facility, "commercialFacilities:board": { ...board, canManage: false } };
    expect(page(<BuildingsScreen />, "", "office")).not.toContain("Hold to offer");
    answers = facility;
    const html = text(page(<BuildingsScreen />, "view=list"));
    expect(html).toContain("owner-a answers for it");
    expect(html).toContain("1 shift needs someone");
  });

  it("explains the plan when it leaves buildings out", () => {
    answers = { "commercialFacilities:board": { allowed: false, why: "Building crews aren't part of the Launch plan." } };
    expect(text(page(<BuildingsScreen />))).toContain("Your visits and their crews stay as they are.");
  });
});

describe("one building", () => {
  it("opens on the next place to fill, without the client's header, with a door to every part", () => {
    answers = withContract;
    const html = building();
    expect(title(html)).toBe("One spot open.");
    expect(html).toContain('aria-label="Offer this shift to Mia"');
    expect(html).not.toContain('aria-label="Client sections"');
    for (const part of ["shifts", "crew", "work", "access", "contract", "client", "details"]) expect(html).toContain(`?part=${part}"`);
    expect(text(html)).toContain("6 tasks, by day");
  });

  it("keeps every card the property page had behind the doors", () => {
    answers = withContract;
    const parts: Record<string, string[]> = {
      shifts: ["Shifts, next 14 days", "Days it is closed", "Recent visits"],
      crew: ["Regular crew", "Asked first", "Backups"],
      work: ["Monthly and quarterly work", "April 2027"],
      access: ["Access instructions", "Entry rules", "Safety", "Storage", "Answers for it"],
      contract: ["Nightly cleaning", "Service here"],
      client: ["Dana Whitfield"],
      details: ["The site", "Notes", "Quality", "Floor plans", "Open work here"],
    };
    for (const [part, words] of Object.entries(parts)) {
      const html = text(building(`part=${part}`));
      for (const word of words) expect(html, part).toContain(word);
    }
  });

  it("says what the shift comes down to", () => {
    const shift = view.shifts[0] as unknown as NonNullable<Parameters<typeof shiftAnswer>[0]>;
    expect(shiftAnswer(undefined)).toBe("Nothing booked.");
    expect(shiftAnswer({ ...shift, open: 3, offersOut: 1 })).toBe("2 spots open.");
    expect(shiftAnswer({ ...shift, open: 1, offersOut: 1 })).toBe("Waiting on an answer.");
    expect(shiftAnswer({ ...shift, open: 0, offersOut: 0 })).toBe("Covered.");
    // A covered shift tonight doesn't hide a short one tomorrow; a past one is never shown.
    const at = (hours: number, open: number) => ({ ...shift, jobId: `${hours}` as never, startsAt: NOW + hours * 3_600_000, endsAt: NOW + (hours + 2) * 3_600_000, open, offersOut: 0 });
    expect(shiftToShow([at(-5, 1), at(2, 0), at(26, 1)], NOW)?.jobId).toBe("26");
    expect(shiftToShow([at(-5, 1), at(2, 0)], NOW)?.jobId).toBe("2");
  });
});

describe("the calendar", () => {
  it("puts dates under the right weekday and turns months across a year", () => {
    const april = monthGrid("2027-04");
    expect(april.indexOf("2027-04-02") % 7).toBe(4);
    expect(april.at(-1)).toBe("2027-04-30");
    expect(monthGrid("2028-02").at(-1)).toBe("2028-02-29");
    expect(monthAfter("2027-12", 1)).toBe("2028-01");
    expect(monthAfter("2027-01", -1)).toBe("2026-12");
  });

  it("shows the visit's tasks and time, and the whole list beside it", () => {
    answers = withContract;
    const html = building("part=work");
    expect(html).toContain("Friday, April 2: Empty trash, Clean restrooms, Dust surfaces, Detail floors, Extract carpet");
    expect(text(html)).toContain("5 tasks, 3 h 30 min");
    expect(text(html)).toContain("First Friday of each quarter");
  });
});

describe("colours", () => {
  it("gives every name a colour, the same one each time, and doesn't give a list one colour", () => {
    const names = ["Ana Ruiz", "Bea Thompson", "Jo Park", "Lena Voss", "Mia Kerr", "Rosa Mendez", "Chris Lee", "Dee Morgan", "Pulse Gym", "First Mutual", "Northwind HQ", "Harbor Clinic"];
    const at = names.map((name) => steadyIndex(name, 6));
    expect(at.every((index) => Number.isInteger(index) && index >= 0 && index < 6)).toBe(true);
    expect(at).toEqual(names.map((name) => steadyIndex(name, 6)));
    expect(new Set(at).size).toBeGreaterThanOrEqual(4);
  });
});
