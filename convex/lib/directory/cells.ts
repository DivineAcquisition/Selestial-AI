/**
 * How the shared directory is divided, so a company's service area is read a little at a time and never as a whole table.
 *
 * Three grids over the same map. A place is filed under its cell, a fiftieth of a degree (about a mile across), under its
 * loading area, a tenth of a degree (about seven), and under its search square, half a degree (about thirty). Discover walks a
 * company's cells outward from where it works, so the nearest businesses come first. The loader fills whole loading areas, and an
 * area's row says it was loaded, and when. A search by name asks the search squares, so a common word finds what is near and not the
 * best match in a whole state.
 *
 * A company that lists ZIP codes is read by ZIP code instead. Which cell or ZIP a place is filed under never decides whether
 * it is in the service area: lib/coverage.ts does, on every row. Pure.
 */
import { milesBetween, normalizePostalCode, type CoverageConfig, type Radius } from "../coverage";

const CELLS = 50;
const AREAS = 10;
const SQUARES = 2;
const PER = { c: CELLS, a: AREAS, s: SQUARES } as const;
/**
 * A circle can be 150 miles wide. Discover lists what is within this distance of its center; a search by name still covers the
 * whole circle. What is left out is said on the screen.
 */
export const LISTED_MILES = 50;

export type Box = { west: number; south: number; east: number; north: number };

const index = (degrees: number, per: number) => Math.floor(Math.round(degrees * per * 1e6) / 1e6);
const keyOf = (prefix: string, per: number) => (lat: number, lng: number) => `${prefix}:${index(lat, per)}:${index(lng, per)}`;

export const cellOf = keyOf("c", CELLS);
export const loadAreaOf = keyOf("a", AREAS);
export const searchSquareOf = keyOf("s", SQUARES);

/** The box a cell or a loading area covers; null for a ZIP code. */
export function boxOf(key: string): Box | null {
  const match = /^([cas]):(-?\d+):(-?\d+)$/.exec(key);
  if (!match) return null;
  const per = PER[match[1] as keyof typeof PER];
  const south = Number(match[2]) / per;
  const west = Number(match[3]) / per;
  return { west, south, east: west + 1 / per, north: south + 1 / per };
}

/** The loading area a cell is part of. */
export function areaOfCell(cell: string): string {
  const box = boxOf(cell)!;
  return loadAreaOf(box.south + 0.5 / CELLS, box.west + 0.5 / CELLS);
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
/** The distance from a point to the nearest edge of a box; zero inside it. */
const milesToBox = (point: { lat: number; lng: number }, box: Box) => milesBetween(point, { lat: clamp(point.lat, box.south, box.north), lng: clamp(point.lng, box.west, box.east) });

/** The squares of one grid a circle touches, with how far each is from its center. */
function touched(circle: Pick<Radius, "lat" | "lng" | "miles">, prefix: keyof typeof PER): { key: string; miles: number }[] {
  const per = PER[prefix];
  // A search by name covers the whole circle.
  const reach = prefix === "s" ? circle.miles : Math.min(circle.miles, LISTED_MILES);
  const dLat = reach / 69;
  const dLng = reach / (69.172 * Math.max(0.2, Math.cos((circle.lat * Math.PI) / 180)));
  const out: { key: string; miles: number }[] = [];
  for (let y = index(circle.lat - dLat, per); y <= index(circle.lat + dLat, per); y += 1) {
    for (let x = index(circle.lng - dLng, per); x <= index(circle.lng + dLng, per); x += 1) {
      const key = `${prefix}:${y}:${x}`;
      const miles = milesToBox(circle, boxOf(key)!);
      if (miles <= reach) out.push({ key, miles });
    }
  }
  return out;
}

function grid(area: CoverageConfig, prefix: keyof typeof PER): string[] {
  const nearest = new Map<string, number>();
  for (const circle of area.radii) for (const { key, miles } of touched(circle, prefix)) nearest.set(key, Math.min(miles, nearest.get(key) ?? Infinity));
  return [...nearest.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).map(([key]) => key);
}

function zips(area: CoverageConfig): string[] {
  const excluded = new Set(area.excludedAreas);
  return [...new Set(area.serviceAreas.map(normalizePostalCode))].filter((zip) => /^\d{5}$/.test(zip) && !excluded.has(zip)).sort().map((zip) => `z:${zip}`);
}

/** What Discover reads, in order: the cells of a company's circles, nearest first, then its ZIP codes. No area is nothing, never "anywhere". */
export const cellsToRead = (area: CoverageConfig): string[] => [...grid(area, "c"), ...zips(area)];

/** The search squares its circles touch, nearest first. */
export const squaresToSearch = (area: CoverageConfig): string[] => grid(area, "s");

/** What has to be loaded for it: the loading areas its circles touch, and its ZIP codes. */
export const areasToLoad = (area: CoverageConfig): string[] => [...grid(area, "a"), ...zips(area)];

/** Whether part of the area is farther out than Discover lists. */
export const beyondListed = (area: CoverageConfig): boolean => area.radii.some((circle) => circle.miles > LISTED_MILES);
