/**
 * Discover (docs/prospector/08-five-views.md): local businesses in the company's own service area, free to look at, filter and save.
 *
 * What is listed comes from records already here: the shared directory of places (lib/directory), and the businesses this company
 * found, uploaded or added. Looking asks no outside source, needs no mailbox, no data provider and no credits, and
 * writes nothing.
 *
 *  - The service area is the company's own (Settings › Company profile). Each row is checked against it, and no area lists nothing.
 *  - The directory is read outward from where the company works, a bounded piece at a time, with a cursor that names the last row
 *    read. A page never repeats a row, or skips one that was there when it was read.
 *  - A place the company already has is shown as that account, from the account's own record, so every view says the same.
 *  - Nothing found has a reason and something to do about it (`emptyOf`), and a source that is off or down never hides
 *    what the others have.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { coverageAnswer, evaluateCoverage, normalizePostalCode, type CoverageConfig } from "../coverage";
import { areaOfCell, areasToLoad, beyondListed, cellsToRead, squaresToSearch } from "../directory/cells";
import { areaAnswer, hasCoverageConfig, prospectingArea } from "./area";
import { currentVerification } from "./contacts";
import { nameKeyOf } from "./fit";
import { isOn, isStopped } from "./release";
import { settingsOf, targetLabel } from "./settings";
import { isSegment, SEGMENT_DEFS, SEGMENTS, STAGE_WORDS, type Stage } from "./spec";
import { placeWords, WATCHES } from "./watches";
import { placesFor } from "./places";
import { contactsOf, leadContact, searchAccounts } from "./workspace";

type Ctx = QueryCtx | MutationCtx;
type Org = Doc<"prospectorOrganizations">;
type Place = Doc<"directoryPlaces">;

export const DISCOVER_VIEWS = ["all", "signals", "saved"] as const;
export type DiscoverView = (typeof DISCOVER_VIEWS)[number];
export const CONTACT_FILTERS = ["verified", "none"] as const;

const PAGE = 20;
/** Rows read from one square at a time, and the most work one answer does before it gives back what it has. */
const PIECE = 40;
const BUDGET = { rows: 1200, reads: 400 };
const SEARCH_TAKE = 120;
/** The most matches a search by name lists, and the most saved rows one page reads to find its own. */
const SEARCH_SHOWN = 60;
const SAVED_READ = 400;

export type DiscoverArgs = { view?: DiscoverView; search?: string; segments?: string[]; miles?: number; contact?: (typeof CONTACT_FILTERS)[number]; cursor?: string | null };

export type Row = {
  /** What to open, whichever of the three it is: its address is the id alone. */
  id: Id<"directoryPlaces"> | Id<"prospectorOrganizations"> | Id<"prospectorSpotted">;
  from: "directory" | "accounts" | "watch";
  name: string;
  segment: string | null;
  kind: string | null;
  place: string | null;
  /** Straight-line, and only when both ends are known. Never estimated. */
  miles: number | null;
  signal: { kind: string; label: string } | null;
  saved: boolean;
  account: { id: Id<"prospectorOrganizations">; stage: Stage; words: string } | null;
  contact: "verified" | "unverified" | "none";
};

const clean = (value: string | undefined) => (value ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 80);
const where = (city: string | undefined, region: string | undefined) => [city, region].filter(Boolean).join(", ") || null;

/** The company's own record of a place, when it has one: saved from it, or the same name at the same ZIP code or website. */
export async function accountOf(ctx: Ctx, companyId: Id<"companies">, place: Pick<Place, "_id" | "nameKey" | "postalCode" | "domain">): Promise<Org | null> {
  const linked = await ctx.db.query("prospectorOrganizations").withIndex("by_company_place", (q) => q.eq("companyId", companyId).eq("placeId", place._id)).first();
  if (linked) return linked;
  const named = await ctx.db.query("prospectorOrganizations").withIndex("by_company_name", (q) => q.eq("companyId", companyId).eq("nameKey", place.nameKey)).take(10);
  // A branch of the same chain in another ZIP code is another place, and isn't taken for this one.
  return named.find((org) => org.placeId === undefined && (org.address?.postalCode ? normalizePostalCode(org.address.postalCode) === place.postalCode : Boolean(place.domain) && org.domain === place.domain)) ?? null;
}

async function contactState(ctx: Ctx, org: Org | null, now: number): Promise<Row["contact"]> {
  if (!org) return "none";
  const contact = leadContact(org, await contactsOf(ctx, org));
  return contact?.email ? (currentVerification(contact, now) === "valid" ? "verified" : "unverified") : "none";
}

/** What the company's watches found about businesses, by name, newest first. One read for a whole page. */
async function signalsOf(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"prospectorSpotted">[]> {
  const rows = [];
  for (const status of ["new", "added"] as const) rows.push(...(await ctx.db.query("prospectorSpotted").withIndex("by_company_status_at", (q) => q.eq("companyId", companyId).eq("status", status)).order("desc").take(150)));
  return rows.filter((row) => WATCHES[row.kind].adds).sort((a, b) => b.at - a.at);
}
const SIGNAL_WORDS: Record<string, string> = { openings: "Just opened", expansions: "Growing" };

// ── The cursor ────────────────────────────────────────────────────────────────────────────────────────

/** Where the next page starts: in the directory, after a row of one square; or in the company's own list or its saved ones, after one row. */
type Cursor = { in: "directory"; key: string; segment: string; sortKey: string } | ({ in: "own" | "saved" } & Spot);
/** One row of a list kept by a moment. Hundreds can share the moment (one upload), so when it was made tells them apart. */
type Spot = { at: number; made: number };
const write = (cursor: Cursor) => JSON.stringify(cursor.in === "directory" ? ["d", cursor.key, cursor.segment, cursor.sortKey] : [cursor.in === "own" ? "o" : "s", cursor.at, cursor.made]);
/** A cursor nobody here wrote starts the list again. It can only ever point into the reader's own area and records. */
function read(value: string | null | undefined): Cursor | null {
  if (!value) return null;
  try {
    const parts = JSON.parse(value) as unknown[];
    if (parts[0] === "d" && parts.slice(1).every((part) => typeof part === "string")) return { in: "directory", key: parts[1] as string, segment: parts[2] as string, sortKey: parts[3] as string };
    if ((parts[0] === "o" || parts[0] === "s") && typeof parts[1] === "number" && typeof parts[2] === "number") return { in: parts[0] === "o" ? "own" : "saved", at: parts[1], made: parts[2] };
  } catch {
    /* Not one of ours. */
  }
  return null;
}

// ── Reading the directory ─────────────────────────────────────────────────────────────────────────────

/** One piece of one square or ZIP code, in the index's order, from just after the cursor. */
async function piece(ctx: Ctx, key: string, segment: string | null, after: { segment: string; sortKey: string } | null, take: number): Promise<Place[]> {
  const zip = key.startsWith("z:") ? key.slice(2) : null;
  const table = ctx.db.query("directoryPlaces");
  const within = (kind: string, from: string | null) =>
    zip
      ? table.withIndex("by_postal", (q) => (from ? q.eq("postalCode", zip).eq("segment", kind).gt("sortKey", from) : q.eq("postalCode", zip).eq("segment", kind)))
      : table.withIndex("by_cell", (q) => (from ? q.eq("cell", key).eq("segment", kind).gt("sortKey", from) : q.eq("cell", key).eq("segment", kind)));
  if (segment) return within(segment, after?.sortKey ?? null).take(take);
  const rows = after ? await within(after.segment, after.sortKey).take(take) : [];
  if (rows.length < take) {
    const rest = ctx.db.query("directoryPlaces");
    const more = zip
      ? rest.withIndex("by_postal", (q) => (after ? q.eq("postalCode", zip).gt("segment", after.segment) : q.eq("postalCode", zip)))
      : rest.withIndex("by_cell", (q) => (after ? q.eq("cell", key).gt("segment", after.segment) : q.eq("cell", key)));
    rows.push(...(await more.take(take - rows.length)));
  }
  return rows;
}

type Walk = { places: { place: Place; miles: number | null }[]; next: Cursor | null; seen: number; outside: number; filtered: number };

/**
 * Walks the company's squares outward from the cursor until there is a page, the area ends or the budget does. A page is in order
 * of distance. The next one can begin a little nearer than the last ended, by less than a square, which is about a mile.
 */
async function walk(ctx: Ctx, area: CoverageConfig, filter: { segments: string[]; miles?: number }, from: Extract<Cursor, { in: "directory" }> | null): Promise<Walk> {
  const walked = await walkSquares(ctx, area, filter, from);
  // Places listed by ZIP code have no distance, and stay after those that do, in the order they were read.
  return { ...walked, places: walked.places.map((row, i) => ({ row, i })).sort((a, b) => (a.row.miles ?? 1e9) - (b.row.miles ?? 1e9) || a.i - b.i).map(({ row }) => row) };
}

async function walkSquares(ctx: Ctx, area: CoverageConfig, filter: { segments: string[]; miles?: number }, from: Extract<Cursor, { in: "directory" }> | null): Promise<Walk> {
  const keys = cellsToRead(area);
  const start = from ? keys.indexOf(from.key) : 0;
  const out: Walk = { places: [], next: null, seen: 0, outside: 0, filtered: 0 };
  // The area changed since the last page and this square isn't in it any more: what is left is unknown, so the list ends.
  if (start < 0) return out;
  const loaded = new Map<string, boolean>();
  const segments: (string | null)[] = filter.segments.length ? [...filter.segments].sort() : [null];
  let reads = 0;
  const isLoaded = async (key: string) => {
    const at = key.startsWith("z:") ? key : areaOfCell(key);
    if (!loaded.has(at)) {
      reads += 1;
      loaded.set(at, (await ctx.db.query("directoryAreas").withIndex("by_key", (q) => q.eq("key", at)).unique()) !== null);
    }
    return loaded.get(at)!;
  };
  for (let i = start; i < keys.length; i += 1) {
    const key = keys[i]!;
    const resuming = i === start && from !== null;
    if (!(await isLoaded(key))) continue;
    const zip = key.startsWith("z:");
    for (const segment of segments) {
      if (resuming && segment !== null && segment < from!.segment) continue;
      let after = resuming && (segment === null || segment === from!.segment) ? { segment: from!.segment, sortKey: from!.sortKey } : null;
      for (;;) {
        if (out.places.length >= PAGE || out.seen >= BUDGET.rows || reads >= BUDGET.reads) {
          // Nothing read from this square yet: the next page starts at its beginning.
          out.next = { in: "directory", key, segment: after?.segment ?? segment ?? "", sortKey: after?.sortKey ?? "" };
          return out;
        }
        reads += 1;
        const rows = await piece(ctx, key, segment, after, PIECE);
        out.seen += rows.length;
        const found: Walk["places"] = [];
        for (const place of rows) {
          const coverage = evaluateCoverage(area, { postalCode: place.postalCode ?? "", lat: place.lat, lng: place.lng });
          // Listed by ZIP code and inside a circle too: it was shown with the circle.
          if (coverageAnswer(coverage) !== true) out.outside += 1;
          else if (zip && area.radii.length && inCircle(area, place)) continue;
          else {
            const miles = milesOf(area, place);
            if (filter.miles !== undefined && (miles === null || miles > filter.miles)) out.filtered += 1;
            else found.push({ place, miles });
          }
        }
        out.places.push(...found);
        if (rows.length < PIECE) break;
        after = { segment: rows.at(-1)!.segment, sortKey: rows.at(-1)!.sortKey };
      }
    }
  }
  return out;
}

const circles = (area: CoverageConfig): CoverageConfig => ({ ...area, serviceAreas: [] });
const inCircle = (area: CoverageConfig, place: Pick<Place, "lat" | "lng" | "postalCode">) => coverageAnswer(evaluateCoverage(circles(area), { postalCode: place.postalCode ?? "", lat: place.lat, lng: place.lng })) === true;

/** How far a place is from the nearest middle of the company's circles, in a straight line. A company with only ZIP codes has no middle. */
function milesOf(area: CoverageConfig, place: { lat?: number; lng?: number }): number | null {
  if (!area.radii.length || place.lat === undefined || place.lng === undefined) return null;
  const coverage = evaluateCoverage({ serviceAreas: [], excludedAreas: [], radii: area.radii }, { postalCode: "", lat: place.lat, lng: place.lng });
  return coverage.state === "in" && coverage.by === "radius" ? coverage.miles : coverage.state === "out" && coverage.why === "beyond_radius" ? coverage.miles : null;
}

// ── Rows ──────────────────────────────────────────────────────────────────────────────────────────────

type Shared = { signals: Map<string, { kind: string; label: string }>; custom: Doc<"prospectorSettings">["customSegments"]; now: number };

async function placeRow(ctx: Ctx, companyId: Id<"companies">, place: Place, miles: number | null, shared: Shared): Promise<Row> {
  const org = await accountOf(ctx, companyId, place);
  if (org) return orgRow(ctx, org, miles, shared, place);
  return { id: place._id, from: "directory", name: place.name, segment: place.segment, kind: targetLabel(place.segment, shared.custom), place: where(place.city, place.region), miles, signal: shared.signals.get(place.nameKey) ?? null, saved: false, account: null, contact: "none" };
}

async function orgRow(ctx: Ctx, org: Org, miles: number | null, shared: Shared, place?: Place): Promise<Row> {
  const segment = org.target ?? place?.segment ?? null;
  return {
    id: org._id,
    from: "accounts",
    name: org.name,
    segment,
    kind: segment ? targetLabel(segment, shared.custom) : null,
    place: where(org.address?.city ?? place?.city, org.address?.state ?? place?.region),
    miles,
    signal: shared.signals.get(org.nameKey) ?? null,
    saved: org.savedAt !== undefined,
    account: { id: org._id, stage: org.stage, words: STAGE_WORDS[org.stage] },
    contact: await contactState(ctx, org, shared.now),
  };
}

/** Whether an account belongs in Discover's list: inside the area or not yet placed, and not one that was ruled out. */
const listed = (org: Org, area: CoverageConfig) => org.stage !== "set_aside" && org.stage !== "do_not_contact" && areaAnswer(area, org.address).inside !== false;

/** Whether the directory already lists this account, so it isn't shown twice. */
async function inDirectory(ctx: Ctx, org: Org): Promise<boolean> {
  if (org.placeId && (await ctx.db.get(org.placeId))) return true;
  if (!org.address?.postalCode) return false;
  return (await ctx.db.query("directoryPlaces").withIndex("by_name", (q) => q.eq("nameKey", org.nameKey).eq("postalCode", normalizePostalCode(org.address!.postalCode!))).first()) !== null;
}

/** The company's own businesses the directory doesn't list, newest change first. */
async function own(ctx: Ctx, companyId: Id<"companies">, area: CoverageConfig, directory: boolean, match: (org: Org) => boolean, from: Spot | null, room: number): Promise<{ orgs: Org[]; next: Cursor | null; filtered: number }> {
  const table = () => ctx.db.query("prospectorOrganizations");
  const rows = from ? await table().withIndex("by_company_updated", (q) => q.eq("companyId", companyId).eq("updatedAt", from.at).lt("_creationTime", from.made)).order("desc").take(300) : [];
  if (rows.length < 300) rows.push(...(await table().withIndex("by_company_updated", (q) => (from ? q.eq("companyId", companyId).lt("updatedAt", from.at) : q.eq("companyId", companyId))).order("desc").take(300 - rows.length)));
  const orgs: Org[] = [];
  let filtered = 0;
  for (const [i, org] of rows.entries()) {
    if (orgs.length >= room) return { orgs, next: { in: "own", at: rows[i - 1]!.updatedAt, made: rows[i - 1]!._creationTime }, filtered };
    if (!listed(org, area) || (directory && (await inDirectory(ctx, org)))) continue;
    if (match(org)) orgs.push(org);
    else filtered += 1;
  }
  const last = rows.at(-1);
  return { orgs, next: rows.length === 300 && last ? { in: "own", at: last.updatedAt, made: last._creationTime } : null, filtered };
}

// ── The list ──────────────────────────────────────────────────────────────────────────────────────────

export async function listBusinesses(ctx: QueryCtx, company: Doc<"companies">, args: DiscoverArgs, now: number) {
  const settings = await settingsOf(ctx, company._id);
  const area = prospectingArea(company, { excludedPostalCodes: settings?.excludedPostalCodes ?? [] });
  const on = isOn("directory", company._id) && !isStopped("directory", company._id);
  const view = args.view ?? "all";
  const search = clean(args.search);
  const custom = settings?.customSegments ?? [];
  const segments = [...new Set(args.segments ?? [])].filter((key) => isSegment(key) || custom.some((row) => `custom:${row.key}` === key));
  // The directory knows Selestial's own kinds. A kind the company made up is only ever on its own businesses.
  const directoryKinds = !segments.length || segments.some(isSegment);
  const filtering = segments.length > 0 || args.miles !== undefined || args.contact !== undefined;
  const found = await signalsOf(ctx, company._id);
  const shared: Shared = { signals: new Map([...found].reverse().map((row) => [nameKeyOf(row.name), { kind: row.kind, label: SIGNAL_WORDS[row.kind] ?? WATCHES[row.kind].label }])), custom, now };
  const match = (org: Org) => (!segments.length || (org.target !== undefined && segments.includes(org.target))) && (args.miles === undefined || (milesOf(area, org.address ?? {}) ?? Infinity) <= args.miles);
  const keep = (row: Row) => args.contact === undefined || (args.contact === "verified" ? row.contact === "verified" : row.contact !== "verified");
  const base = { area: { set: hasCoverageConfig(area), words: placeWords(await placesFor(ctx, company)) || null, miles: area.radii.length > 0, beyond: beyondListed(area) }, directory: on };
  const answer = async (rows: Row[], next: Cursor | null, counts: { seen: number; outside: number; filtered: number }, /** A search that found more than it shows. */ cut = false) => {
    const kept = rows.filter(keep);
    const hidden = counts.filtered + rows.length - kept.length;
    return { ...base, rows: kept, cut, cursor: next ? write(next) : null, empty: kept.length || next || args.cursor ? null : await emptyOf(ctx, company, area, { view, search, filtering, on, hidden, outside: counts.outside }) };
  };

  if (view === "saved") {
    const from = read(args.cursor);
    const since = from?.in === "saved" ? from : null;
    const table = () => ctx.db.query("prospectorOrganizations");
    const rows = since ? await table().withIndex("by_company_saved", (q) => q.eq("companyId", company._id).eq("savedAt", since.at).lt("_creationTime", since.made)).order("desc").take(SAVED_READ) : [];
    if (rows.length < SAVED_READ) rows.push(...(await table().withIndex("by_company_saved", (q) => (since ? q.eq("companyId", company._id).gt("savedAt", 0).lt("savedAt", since.at) : q.eq("companyId", company._id).gt("savedAt", 0))).order("desc").take(SAVED_READ - rows.length)));
    const orgs: Org[] = [];
    let hidden = 0;
    let next: Org | null = rows.length === SAVED_READ ? rows.at(-1)! : null;
    for (const [i, org] of rows.entries()) {
      if (orgs.length >= PAGE * 2) {
        next = rows[i - 1]!;
        break;
      }
      if (match(org) && (!search || clean(org.name).includes(search))) orgs.push(org);
      else hidden += 1;
    }
    return answer(await Promise.all(orgs.map((org) => orgRow(ctx, org, milesOf(area, org.address ?? {}), shared))), next ? { in: "saved", at: next.savedAt!, made: next._creationTime } : null, { seen: rows.length, outside: 0, filtered: hidden });
  }

  if (view === "signals") {
    const rows: Row[] = [];
    for (const row of found) {
      if (search && !clean(row.name).includes(search)) continue;
      const org = row.organizationId ? await ctx.db.get(row.organizationId) : null;
      const signal = { kind: row.kind, label: SIGNAL_WORDS[row.kind] ?? WATCHES[row.kind].label };
      if (org && org.companyId === company._id) rows.push({ ...(await orgRow(ctx, org, milesOf(area, org.address ?? {}), shared)), signal });
      else rows.push({ id: row._id, from: "watch", name: row.name, segment: null, kind: null, place: row.place, miles: null, signal, saved: false, account: null, contact: "none" });
    }
    const kept = rows.filter((row) => (!segments.length || (row.segment !== null && segments.includes(row.segment))) && (args.miles === undefined || (row.miles ?? Infinity) <= args.miles));
    return answer(kept, null, { seen: found.length, outside: 0, filtered: rows.length - kept.length });
  }

  if (!base.area.set) return answer([], null, { seen: 0, outside: 0, filtered: 0 });

  if (search) {
    const rows: Row[] = [];
    const seen = new Set<string>();
    let outside = 0;
    let hidden = 0;
    let cut = false;
    if (on && directoryKinds) {
      // Every square of the map the area touches is asked at once, and what each gives is put in one order.
      const squares = await squaresOf(ctx, area);
      const each = Math.max(20, Math.min(SEARCH_TAKE, Math.floor((SEARCH_TAKE * 3) / Math.max(1, squares.length))));
      const found = await Promise.all(squares.map((square) => ctx.db.query("directoryPlaces").withSearchIndex("search_name", (q) => q.search("name", search).eq("square", square)).take(each)));
      cut = found.some((places) => places.length === each);
      const words = search.split(" ");
      const inside: { place: Doc<"directoryPlaces">; miles: number | null; rank: number }[] = [];
      for (const place of found.flat()) {
        if (coverageAnswer(evaluateCoverage(area, { postalCode: place.postalCode ?? "", lat: place.lat, lng: place.lng })) !== true) {
          outside += 1;
          continue;
        }
        const miles = milesOf(area, place);
        if ((segments.length && !segments.includes(place.segment)) || (args.miles !== undefined && (miles ?? Infinity) > args.miles)) {
          hidden += 1;
          continue;
        }
        const name = clean(place.name);
        inside.push({ place, miles, rank: name.includes(search) ? 0 : words.every((word) => name.includes(word)) ? 1 : 2 });
      }
      // Nothing here at all: whether that name is somewhere else, so the screen can say it is outside the area and not that it doesn't exist.
      if (!inside.length && !outside && !hidden) outside = (await ctx.db.query("directoryPlaces").withSearchIndex("search_name", (q) => q.search("name", search)).take(20)).filter((place) => clean(place.name).includes(search)).length;
      if (inside.length > SEARCH_SHOWN) cut = true;
      inside.sort((a, b) => a.rank - b.rank || (a.miles ?? Infinity) - (b.miles ?? Infinity));
      for (const row of await Promise.all(inside.slice(0, SEARCH_SHOWN).map(({ place, miles }) => placeRow(ctx, company._id, place, miles, shared)))) {
        if (!seen.has(row.id)) rows.push(row);
        seen.add(row.id);
      }
    }
    const recent = await ctx.db.query("prospectorOrganizations").withIndex("by_company_updated", (q) => q.eq("companyId", company._id)).order("desc").take(300);
    const mine = await searchAccounts(ctx as QueryCtx, company._id, search, recent);
    if (mine.length > SEARCH_SHOWN) cut = true;
    const own = mine.slice(0, SEARCH_SHOWN).filter((org) => listed(org, area) && !seen.has(org._id));
    const matching = own.filter((org) => match(org));
    hidden += own.length - matching.length;
    rows.push(...(await Promise.all(matching.map((org) => orgRow(ctx, org, milesOf(area, org.address ?? {}), shared)))));
    return answer(rows, null, { seen: rows.length, outside, filtered: hidden }, cut);
  }

  const from = read(args.cursor);
  const rows: Row[] = [];
  let outside = 0;
  let filtered = 0;
  if (on && directoryKinds && from?.in !== "own") {
    const walked = await walk(ctx, area, { segments: segments.filter(isSegment), ...(args.miles !== undefined ? { miles: args.miles } : {}) }, from?.in === "directory" ? from : null);
    outside = walked.outside;
    filtered = walked.filtered;
    rows.push(...(await Promise.all(walked.places.map(({ place, miles }) => placeRow(ctx, company._id, place, miles, shared)))));
    if (walked.next) return answer(rows, walked.next, { seen: walked.seen, outside, filtered });
  }
  const mine = await own(ctx, company._id, area, on, match, from?.in === "own" ? from : null, Math.max(PAGE - rows.length, 5));
  rows.push(...(await Promise.all(mine.orgs.map((org) => orgRow(ctx, org, milesOf(area, org.address ?? {}), shared)))));
  return answer(rows, mine.next, { seen: rows.length, outside, filtered: filtered + mine.filtered });
}

/** The most loading areas read for one answer: five branches of fifty miles each, and room to spare. */
const AREAS_READ = 1600;
const loadedAreas = async (ctx: Ctx, keys: readonly string[]) => (await Promise.all(keys.slice(0, AREAS_READ).map((key) => ctx.db.query("directoryAreas").withIndex("by_key", (q) => q.eq("key", key)).unique()))).filter((row) => row !== null);

/** The squares a search by name looks in, the nearest first. A company that lists ZIP codes is found by a business in each. */
async function squaresOf(ctx: Ctx, area: CoverageConfig): Promise<string[]> {
  const out = new Set(squaresToSearch(area));
  const zips = [...new Set(area.serviceAreas)].slice(0, 400);
  for (const place of await Promise.all(zips.map((zip) => ctx.db.query("directoryPlaces").withIndex("by_postal", (q) => q.eq("postalCode", zip)).first()))) if (place) out.add(place.square);
  return [...out].slice(0, 40);
}

/** The states a company's loaded area lies in, the ones with most of it first: what the bid list looks through. */
export async function regionsIn(ctx: Ctx, area: CoverageConfig): Promise<string[]> {
  const out = new Map<string, number>();
  for (const row of await loadedAreas(ctx, areasToLoad(area))) for (const region of row.regions) out.set(region, (out.get(region) ?? 0) + 1);
  return [...out.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([region]) => region).slice(0, 20);
}

// ── Coverage, and nothing found ───────────────────────────────────────────────────────────────────────

/** How much of the company's area is loaded, and from when. */
export async function coverageOf(ctx: Ctx, company: Pick<Doc<"companies">, "_id" | "businessSettings">, area: CoverageConfig) {
  const keys = areasToLoad(area);
  const rows = await loadedAreas(ctx, keys);
  const loaded = rows.length;
  let businesses = 0;
  let oldest: { at: number; release: string } | null = null;
  for (const row of rows) {
    businesses += Object.values(row.counts).reduce((sum, n) => sum + n, 0);
    if (!oldest || row.loadedAt < oldest.at) oldest = { at: row.loadedAt, release: row.release };
  }
  const state = !isOn("directory", company._id) ? ("off" as const) : isStopped("directory", company._id) ? ("stopped" as const) : !keys.length ? ("no_area" as const) : !loaded ? ("none" as const) : loaded < Math.min(keys.length, AREAS_READ) ? ("part" as const) : ("all" as const);
  return { state, loaded, parts: keys.length, /** In the squares that were loaded, whose corners can reach past the area. */ businesses, oldest };
}

export const EMPTY_REASONS = ["no_area", "no_coverage", "source_off", "source_stopped", "filters", "no_match", "outside", "none_saved", "no_signals", "nothing_yet"] as const;
export type EmptyReason = (typeof EMPTY_REASONS)[number];
export type Remedy = "edit_area" | "clear_filters" | "clear_search" | "see_all" | "see_accounts" | "import" | "sources" | "watches";

const EMPTY: Record<EmptyReason, { title: string; words: string; remedies: Remedy[] }> = {
  no_area: { title: "Where do you work?", words: "Set your service area, and the businesses in it show here. Nothing is guessed from your company’s name.", remedies: ["edit_area", "import"] },
  no_coverage: { title: "Your area isn’t loaded yet", words: "Selestial hasn’t loaded businesses for your service area yet. You can work from your own list meanwhile.", remedies: ["import", "see_accounts"] },
  source_off: { title: "No businesses here yet", words: "The business directory isn’t on for your company yet. Import a list, or look at what Prospector already found.", remedies: ["import", "see_accounts"] },
  source_stopped: { title: "The directory is paused", words: "Selestial stopped the business directory for now. Your own businesses are still here.", remedies: ["see_accounts", "import"] },
  filters: { title: "Your filters hide everything", words: "There are businesses here, but none of them fits every filter you chose.", remedies: ["clear_filters"] },
  no_match: { title: "No business by that name", words: "Nothing in your service area has that name. Check the spelling, or look at every business.", remedies: ["clear_search", "see_accounts"] },
  outside: { title: "Found, but outside your area", words: "There are businesses by that name, but not inside your service area.", remedies: ["clear_search", "edit_area"] },
  none_saved: { title: "Nothing saved yet", words: "Press the bookmark beside a business and it waits for you here. Saving is free.", remedies: ["see_all"] },
  no_signals: { title: "No signals right now", words: "Watches look for businesses that just opened or are growing. None of them found one that is waiting for you.", remedies: ["watches", "see_all"] },
  nothing_yet: { title: "No businesses in your area", words: "Your area was loaded, and none of the kinds of business Prospector works with is in it.", remedies: ["edit_area", "import"] },
};

async function emptyOf(ctx: Ctx, company: Doc<"companies">, area: CoverageConfig, input: { view: DiscoverView; search: string; filtering: boolean; on: boolean; hidden: number; outside: number }): Promise<{ reason: EmptyReason; title: string; words: string; remedies: Remedy[] }> {
  const say = (reason: EmptyReason) => ({ reason, ...EMPTY[reason] });
  if (input.hidden > 0 && input.filtering) return say("filters");
  if (input.view === "saved") return say(input.search ? "no_match" : "none_saved");
  if (input.view === "signals") return say(input.search ? "no_match" : "no_signals");
  if (!hasCoverageConfig(area)) return say("no_area");
  const coverage = await coverageOf(ctx, company, area);
  if (input.search) return say(input.outside > 0 ? "outside" : "no_match");
  if (coverage.state === "off") return say("source_off");
  if (coverage.state === "stopped") return say("source_stopped");
  if (coverage.state === "none") return say("no_coverage");
  return say(input.filtering ? "filters" : "nothing_yet");
}

/** The kinds a person can filter by: the ones they chose first, then the rest. */
export function kindsToFilter(settings: Doc<"prospectorSettings"> | null) {
  const chosen = settings?.targets ?? [];
  const custom = (settings?.customSegments ?? []).map((row) => ({ key: `custom:${row.key}`, label: row.label }));
  const all = [...SEGMENTS.map((key) => ({ key: key as string, label: SEGMENT_DEFS[key].label })), ...custom];
  return [...all.filter((row) => chosen.includes(row.key)), ...all.filter((row) => !chosen.includes(row.key))].map((row) => ({ ...row, chosen: chosen.includes(row.key) }));
}
