import { describe, expect, it, vi } from "vitest";

vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => vi.fn(), useAction: () => vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { kindOf, layOut } = await import("./look");
const { tripDirections } = await import("./visits");
const { hoursWords } = await import("./compose");
const { SEGMENTS } = await import("../../../../convex/lib/prospector/spec");

describe("Prospector's drawings and links", () => {
  it("has a building for every kind of business, and an office for one it doesn't know", () => {
    // Only offices, coworking and property managers share the office building on purpose.
    expect(SEGMENTS.filter((segment) => kindOf(segment) === "office").sort()).toEqual(["coworking", "office", "property_management"]);
    expect([kindOf(null), kindOf("custom:labs")]).toEqual(["office", "office"]);
  });

  it("places stops as they lie: north up, east right, and inside the picture", () => {
    const at = (id: string, lat: number, lng: number) => ({ id, point: { lat, lng } });
    const [south, north, east] = layOut([at("s", 30.26, -97.75), at("n", 30.28, -97.75), at("e", 30.26, -97.73)]);
    expect(north!.y).toBeLessThan(south!.y);
    expect(east!.x).toBeGreaterThan(south!.x);
    expect(east!.y).toBe(south!.y);
    for (const spot of [south!, north!, east!]) expect(spot.x >= 60 && spot.x <= 580 && spot.y >= 100 && spot.y <= 480).toBe(true);
    // One stop, or two at the same address, still land in the middle.
    expect(layOut([at("a", 30, -97), at("b", 30, -97)])).toEqual([{ id: "a", x: 320, y: 287 }, { id: "b", x: 320, y: 287 }]);
    expect(layOut([])).toEqual([]);
  });

  it("opens the whole trip in order, and one stop on its own", () => {
    const stop = (street: string) => ({ street, town: "Austin, TX 78701" });
    const url = new URL(tripDirections([stop("1 A St"), stop("2 B St"), stop("3 C St")]));
    expect(url.searchParams.get("destination")).toBe("3 C St, Austin, TX 78701");
    expect(url.searchParams.get("waypoints")).toBe("1 A St, Austin, TX 78701|2 B St, Austin, TX 78701");
    expect(new URL(tripDirections([stop("1 A St")])).searchParams.get("waypoints")).toBeNull();
  });

  it("says sending hours the way people do", () => {
    expect([hoursWords(8, 17), hoursWords(9, 12)]).toEqual(["8 to 5", "9 to 12"]);
  });
});
