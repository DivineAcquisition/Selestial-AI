/** The building's sections, drawn from what the test backend answered (tests/fixtures/facilityScreens.json). */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import recorded from "../../../../tests/fixtures/facilityScreens.json";
import type { Id } from "../../../../convex/_generated/dataModel";
import { shiftTime } from "@/lib/app/shifts";
import { FacilityLocked, FacilityShifts, Closures, CrewCard, FloorPlans, RunningCard } from "./facility";

vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => vi.fn(), useAction: () => vi.fn() }));
vi.mock("@/components/app/company", () => ({ useCompany: () => ({ companyId: "company_test" }) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => Date.UTC(2027, 2, 1, 16) }));
afterEach(() => vi.clearAllMocks());

type View = Parameters<typeof FacilityShifts>[0]["view"];
const view = recorded["commercialFacilities:view"] as unknown as View;
const propertyId = recorded.propertyId as Id<"properties">;

describe("a building's page", () => {
  it("says how many places are accepted, who has them, and what is wrong", () => {
    const html = renderToStaticMarkup(<FacilityShifts view={view} />);
    expect(html).toContain("1 of 2 accepted");
    expect(html).toContain("People were told this shift is still short.");
    expect(html).toContain("The building is closed then: Inventory day.");
    expect(html).toContain("Find someone");
  });

  it("shows an offer as waiting, never as cover", () => {
    const [shift] = view.shifts;
    const html = renderToStaticMarkup(<FacilityShifts view={{ ...view, shifts: [{ ...shift!, required: 1, accepted: 0, open: 1, offersOut: 1, crew: [{ ...shift!.crew[0]!, stage: "offered" }] }] }} />);
    expect(html).toContain("Offered, no answer yet");
    expect(html).toContain("0 of 1 accepted");
    expect(html).not.toContain("Covered");
    expect(html).not.toContain("Find someone"); // Everyone needed has been asked.
  });

  it("gives the office the facts and none of the controls", () => {
    const office = { ...view, canManage: false, options: null };
    const html = renderToStaticMarkup(<><FacilityShifts view={office} /><CrewCard view={office} propertyId={propertyId} /><RunningCard view={office} propertyId={propertyId} /><Closures view={office} propertyId={propertyId} /><FloorPlans view={office} propertyId={propertyId} /></>);
    expect(html).toContain("Closet by the freight elevator");
    expect(html).not.toMatch(/Find someone|Can&#x27;t come|Add a closure|Add a floor plan|>Edit</);
  });

  it("explains the plan where the plan leaves it out", () => {
    const html = renderToStaticMarkup(<FacilityLocked why="Building crews and shift coverage isn't part of the Launch plan." />);
    expect(html).toContain("isn&#x27;t part of the Launch plan");
    expect(html).not.toContain("<button");
  });

  it("names the day a night shift ends, and the clock when it isn't the company's", () => {
    const night = { startsAt: Date.UTC(2027, 2, 3, 4), endsAt: Date.UTC(2027, 2, 3, 11) };
    expect(shiftTime(night, "America/Chicago")).toBe("Tue, Mar 2, 10:00 PM to Wed, Mar 3, 5:00 AM");
    expect(shiftTime(night, "America/Denver", "America/Chicago")).toBe("Tue, Mar 2, 9:00 PM to Wed, Mar 3, 4:00 AM MST");
    expect(shiftTime({ startsAt: Date.UTC(2027, 2, 3, 0), endsAt: Date.UTC(2027, 2, 3, 6) }, "America/Chicago")).toBe("Tue, Mar 2, 6:00 PM to 12:00 AM");
  });
});
