/**
 * Discover (docs/prospector/08-five-views.md): what is listed, to whom, why nothing is, and that looking and saving never cost
 * anything. Every business is invented (tests/directoryHarness.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, NOW, refusal, start, type T } from "../tests/harness";
import { cleaner, HOME, ledger, load, places, record, RELEASE, type Cleaner } from "../tests/directoryHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { areasToLoad, cellOf, cellsToRead, loadAreaOf } from "./lib/directory/cells";
import { isPersonListing, placeOf, segmentOf } from "./lib/directory/overture";
import { nameKeyOf } from "./lib/prospector/fit";
import { isOn, isStopped } from "./lib/prospector/release";

const list = (c: Cleaner, args: Record<string, unknown> = {}) => c.as.query(api.prospectorDiscover.businesses, { companyId: c.companyId, ...args });
const names = (answer: { rows: { name: string }[] }) => answer.rows.map((row) => row.name);
const placeId = (id: string) => id as Id<"directoryPlaces">;
/** Every page, in order. */
async function all(c: Cleaner, args: Record<string, unknown> = {}) {
  const rows = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const answer: Awaited<ReturnType<typeof list>> = await list(c, { ...args, cursor });
    rows.push(...answer.rows);
    cursor = answer.cursor;
    pages += 1;
  } while (cursor && pages < 200);
  return { rows, pages };
}

describe("the directory's own rules", () => {
  it("keeps a business, and says why it leaves the rest out", () => {
    const why = (change: Parameters<typeof record>[0]) => {
      const answer = placeOf(record(change));
      return answer.ok ? "kept" : answer.why;
    };
    expect(why({ name: "Linden Dental Studio" })).toBe("kept");
    expect(why({ name: "Linden Dental Studio", status: "permanently_closed" })).toBe("closed");
    expect(why({ name: "Linden Dental Studio", confidence: 0.4 })).toBe("unsure");
    expect(why({ name: "Linden Dental Studio", license: "ODbL-1.0" })).toBe("license");
    expect(why({ name: "Corner Taxi", kind: "taxi_or_ride_share_service" })).toBe("kind");
    expect(why({ name: "Test Bitcoin ATM", kind: "convenience_store" })).toBe("kind");
    expect(why({ name: "Pat Rivera, DDS" })).toBe("person");
    expect(why({ name: "  " })).toBe("no_name");
    // A site with no website is a real place. A record with an email address on it keeps none.
    const bare = placeOf({ ...record({ name: "Old Mill Warehouse", kind: "b2b_transportation_and_storage_service", site: null, phone: null }), emails: ["someone@old-mill.example"] } as never);
    expect(bare.ok && bare.place.domain).toBeUndefined();
    expect(JSON.stringify(bare)).not.toContain("someone@");
  });

  it("tells a practice from one person who works there", () => {
    for (const name of ["Dr. Kim Whitman", "Zia Rizvi, DDS", "John Park DMD", "Jack Cousin CPA"]) expect(isPersonListing(name, "dental"), name).toBe(true);
    for (const name of ["Rivera Dental, PC", "Dr. Park's Dental Studio", "Advanced Endodontics, PLLC", "Campbell Clark Law Firm"]) expect(isPersonListing(name, "dental"), name).toBe(false);
    expect(isPersonListing("Dr. Pepper Museum", "retail")).toBe(false);
  });

  it("maps a kind from its finer name first, and never guesses one", () => {
    const of = (basic_category: string, primary?: string) => segmentOf({ basic_category, taxonomy: { primary: primary ?? basic_category } });
    expect(of("real_estate_service", "property_management")).toBe("property_management");
    expect(of("real_estate_service", "real_estate_agent")).toBeNull();
    expect(of("professional_service", "coworking_space")).toBe("coworking");
    expect(of("professional_service", "janitorial_service")).toBeNull();
    expect(of("jewish_place_of_worship")).toBe("worship");
    expect(of("hardware_home_and_garden_store")).toBe("retail");
  });

  it("walks the squares of an area nearest first, and no area is nothing", () => {
    const area = { serviceAreas: ["78701", "bad"], excludedAreas: [], radii: [{ id: "a", label: "Austin", ...HOME, miles: 10 }] };
    const cells = cellsToRead(area);
    expect(cells[0]).toBe(cellOf(HOME.lat, HOME.lng));
    expect(cells.at(-1)).toBe("z:78701");
    expect(new Set(cells).size).toBe(cells.length);
    expect(areasToLoad(area)).toContain(loadAreaOf(HOME.lat, HOME.lng));
    expect(cellsToRead({ serviceAreas: [], excludedAreas: [], radii: [] })).toEqual([]);
    expect(cellsToRead({ serviceAreas: ["78701"], excludedAreas: ["78701"], radii: [] })).toEqual([]);
  });

  it("opens a switch only for the companies it names, and a stop stops", () => {
    const a = "company-a" as Id<"companies">;
    expect(isOn("views", a, {})).toBe(false);
    expect(isOn("views", a, { PROSPECTOR_VIEWS: "off" })).toBe(false);
    expect(isOn("views", a, { PROSPECTOR_VIEWS: "true" })).toBe(false);
    expect(isOn("views", a, { PROSPECTOR_VIEWS: "on" })).toBe(true);
    expect(isOn("views", a, { PROSPECTOR_VIEWS: "company-b, company-a" })).toBe(true);
    expect(isOn("views", a, { PROSPECTOR_VIEWS: "company-ab" })).toBe(false);
    expect(isStopped("lookups", null, { PROSPECTOR_STOP: "bids, lookups" })).toBe(true);
    expect(isStopped("outreach", null, { PROSPECTOR_STOP: "bids, lookups" })).toBe(false);
    expect(isStopped("outreach", null, { PROSPECTOR_STOP: "all" })).toBe(true);
    // One company alone: nobody else is stopped, and a shared job goes on.
    const [one, other] = ["c1", "c2"] as Id<"companies">[];
    expect(isStopped("lookups", one!, { PROSPECTOR_STOP: "bids, lookups:c1" })).toBe(true);
    expect(isStopped("lookups", other!, { PROSPECTOR_STOP: "bids, lookups:c1" })).toBe(false);
    expect(isStopped("outreach", one!, { PROSPECTOR_STOP: "all:c1" })).toBe(true);
    expect(isStopped("outreach", other!, { PROSPECTOR_STOP: "all:c1" })).toBe(false);
    expect(isStopped("bids", null, { PROSPECTOR_STOP: "all:c1" })).toBe(false);
  });
});

describe("Discover", () => {
  let t: T;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.stubEnv("PROSPECTOR_VIEWS", "on");
    vi.stubEnv("PROSPECTOR_DIRECTORY", "on");
    t = start();
  });
  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("is closed until it is switched on for the company, for reading and for saving", async () => {
    const c = await cleaner(t);
    vi.stubEnv("PROSPECTOR_VIEWS", "some-other-company");
    expect(await refusal(list(c))).toMatch(/isn't on for your company/);
    expect(await refusal(c.as.query(api.prospectorDiscover.shell, { companyId: c.companyId }))).toMatch(/isn't on for your company/);
    expect((await c.as.query(api.companies.get, { companyId: c.companyId })).prospectorViews).toBeUndefined();
    vi.stubEnv("PROSPECTOR_VIEWS", c.companyId);
    expect((await c.as.query(api.companies.get, { companyId: c.companyId })).prospectorViews).toBe(true);
    expect((await list(c)).rows).toEqual([]);
  });

  it("lists the nearest businesses first, with no setup, mailbox, source or credits, and writes nothing", async () => {
    const c = await cleaner(t);
    await load(t, places([record({ name: "Far Clinic", lat: HOME.lat + 0.14, zip: "78753" }), record({ name: "Near Dental", lat: HOME.lat + 0.005 }), record({ name: "Middle Gym", kind: "gym", lat: HOME.lat + 0.07, zip: "78751" }), record({ name: "Waco Dental", lat: 31.55, lng: -97.15, zip: "76701", city: "Waco" })]));
    const before = await ledger(t, c.companyId);
    const answer = await list(c);
    expect(names(answer)).toEqual(["Near Dental", "Middle Gym", "Far Clinic"]);
    expect(answer.rows[0]).toMatchObject({ kind: "Dental practices", place: "Austin, TX", saved: false, account: null, contact: "none", signal: null });
    expect(answer.rows[0]!.miles).toBeLessThan(answer.rows[1]!.miles!);
    expect(answer.empty).toBeNull();
    expect(await ledger(t, c.companyId)).toEqual(before);
    expect(await t.run((ctx) => ctx.db.query("prospectorSettings").collect())).toEqual([]);
  });

  it("pages through everything once, in a steady order, filters included", async () => {
    const c = await cleaner(t);
    // One crowded building, one busy street, and the rest spread out, so a page ends inside a square as well as between them.
    const made = Array.from({ length: 230 }, (_, i) => record({ name: `Business ${String(i).padStart(3, "0")}`, kind: ["dental_clinic", "gym", "restaurant"][i % 3]!, lat: HOME.lat + (i < 90 ? 0 : (i % 13) * 0.011), lng: HOME.lng + (i < 90 ? 0 : (i % 7) * 0.013), street: `${i} Main St` }));
    await load(t, places(made));
    const { rows, pages } = await all(c);
    expect(pages).toBeGreaterThan(3);
    expect(rows).toHaveLength(230);
    expect(new Set(rows.map((row) => row.id)).size).toBe(230);
    expect((await all(c)).rows.map((row) => row.id)).toEqual(rows.map((row) => row.id));
    const gyms = (await all(c, { segments: ["fitness"] })).rows;
    expect(gyms).toHaveLength(77);
    expect(new Set(gyms.map((row) => row.segment))).toEqual(new Set(["fitness"]));
    const near = (await all(c, { miles: 2 })).rows;
    expect(near.length).toBeGreaterThan(89);
    expect(near.every((row) => row.miles! <= 2)).toBe(true);
    // A cursor nobody here wrote starts again, rather than failing or reading anything else.
    expect((await list(c, { cursor: "../../etc" })).rows.length).toBeGreaterThan(0);
  });

  it("keeps a branch whose headquarters is elsewhere, offices that share a website, and two businesses at one address", async () => {
    const c = await cleaner(t);
    const site = "https://bigfit.example";
    await load(t, places([
      record({ name: "Big Fit", kind: "gym", site, street: "1 Congress Ave", zip: "78701" }),
      record({ name: "Big Fit", kind: "gym", site, street: "900 Lamar Blvd", zip: "78703", lng: HOME.lng - 0.03 }),
      record({ name: "Big Fit Headquarters", kind: "corporate_or_business_office", site, lat: 41.88, lng: -87.63, zip: "60601", city: "Chicago", state: "IL" }),
      record({ name: "Ash Law", kind: "attorney_or_law_firm", street: "50 Tower Rd", zip: "78701" }),
      record({ name: "Birch Accounting", kind: "financial_service", primary: "accountant", street: "50 Tower Rd", zip: "78701" }),
      record({ name: "Big Fit", kind: "gym", site, street: "1 Congress Ave.", zip: "78701", confidence: 0.7 }),
    ]));
    expect(names(await list(c)).sort()).toEqual(["Ash Law", "Big Fit", "Big Fit", "Birch Accounting"]);
  });

  it("works by ZIP code for a company that lists them, and honors the ones it leaves out", async () => {
    const c = await cleaner(t, "owner-zips", "Zip Cleaning", { zips: ["78701", "78703"], excluded: ["78703"] });
    await load(t, places([record({ name: "Inside" }), record({ name: "Left Out", zip: "78703" }), record({ name: "Elsewhere", zip: "78745", lat: HOME.lat - 0.05 })]));
    const answer = await list(c);
    expect(names(answer)).toEqual(["Inside"]);
    // There is no middle to measure from, so no distance is claimed.
    expect(answer.rows[0]!.miles).toBeNull();
  });

  it("finds by name inside the area, and says when the only match is outside it", async () => {
    const c = await cleaner(t);
    await load(t, places([record({ name: "Cedar Park Residences", kind: "apartment" }), record({ name: "Ridgeline Gym", kind: "gym", lat: HOME.lat + 0.25, zip: "78613" })]));
    expect(names(await list(c, { search: "cedar" }))).toEqual(["Cedar Park Residences"]);
    expect((await list(c, { search: "ridgeline" })).empty).toMatchObject({ reason: "outside" });
    expect((await list(c, { search: "nobody" })).empty).toMatchObject({ reason: "no_match", remedies: ["clear_search", "see_accounts"] });
  });

  it("says which of the reasons there is nothing, each with something to do", async () => {
    const none = await cleaner(t, "owner-none", "No Area Cleaning", {});
    expect((await list(none)).empty).toMatchObject({ reason: "no_area", remedies: ["edit_area", "import"] });
    const c = await cleaner(t);
    expect((await list(c)).empty).toMatchObject({ reason: "no_coverage" });
    expect((await list(c, { view: "saved" })).empty).toMatchObject({ reason: "none_saved" });
    expect((await list(c, { view: "signals" })).empty).toMatchObject({ reason: "no_signals" });
    await load(t, places([record({ name: "Only Dental" })]));
    expect((await list(c, { segments: ["hospitality"] })).empty).toMatchObject({ reason: "filters", remedies: ["clear_filters"] });
    expect((await list(c, { contact: "verified" })).empty).toMatchObject({ reason: "filters" });
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("directoryPlaces").collect()) await ctx.db.delete(row._id);
    });
    expect((await list(c)).empty).toMatchObject({ reason: "nothing_yet" });
    vi.stubEnv("PROSPECTOR_STOP", "directory");
    expect((await list(c)).empty).toMatchObject({ reason: "source_stopped" });
    vi.stubEnv("PROSPECTOR_DIRECTORY", "");
    expect((await list(c)).empty).toMatchObject({ reason: "source_off", remedies: ["import", "see_accounts"] });
  });

  it("still shows the company's own businesses when the directory is off, and each of them once when it is on", async () => {
    // An uploaded list is placed on the map by the Census, which can't place these.
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ features: [] })));
    const c = await cleaner(t);
    await c.as.mutation(api.prospector.start, { companyId: c.companyId });
    await c.as.mutation(api.prospectorImports.importRows, { companyId: c.companyId, key: "list-1", fileName: "list.csv", dryRun: false, rows: [
      { name: "Uploaded Offices LLC", website: "uploaded.example", city: "Austin", state: "TX", postalCode: "78701", street: "1 Test St" },
      { name: "Both Lists Dental", website: "both.example", city: "Austin", state: "TX", postalCode: "78701", street: "2 Test St" },
      { name: "Both Lists Dental", website: "both.example", city: "Austin", state: "TX", postalCode: "78701", street: "2 Test St" },
    ] });
    await load(t, places([record({ name: "Both Lists Dental, Inc.", site: "https://both.example" }), record({ name: "Directory Gym", kind: "gym" })]));
    const answer = await list(c);
    expect(names(answer).sort()).toEqual(["Both Lists Dental", "Directory Gym", "Uploaded Offices LLC"]);
    expect(answer.rows.find((row) => row.name === "Both Lists Dental")!.account).not.toBeNull();
    vi.stubEnv("PROSPECTOR_DIRECTORY", "");
    expect(names(await list(c)).sort()).toEqual(["Both Lists Dental", "Uploaded Offices LLC"]);
    // Uploading and looking looked nobody up and wrote to nobody.
    expect(await ledger(t, c.companyId)).toMatchObject({ receipts: 0, executions: 0, messages: 0, runs: 0 });
  });

  it("saves in one press, free, once, and shows the same account everywhere", async () => {
    const c = await cleaner(t);
    await load(t, places([record({ name: "Linden Dental Studio", zip: "78701" }), record({ name: "Other Dental" })]));
    const row = (await list(c)).rows.find((one) => one.name === "Linden Dental Studio")!;
    const first = await c.as.mutation(api.prospectorDiscover.save, { companyId: c.companyId, placeId: placeId(row.id) });
    const again = await Promise.all(Array.from({ length: 5 }, () => c.as.mutation(api.prospectorDiscover.save, { companyId: c.companyId, placeId: placeId(row.id) })));
    expect(first.created).toBe(true);
    expect(again.every((one) => one.organizationId === first.organizationId && !one.created)).toBe(true);
    const shown = (await list(c)).rows.find((one) => one.name === "Linden Dental Studio")!;
    expect(shown).toMatchObject({ id: first.organizationId, from: "accounts", saved: true, account: { id: first.organizationId, stage: "new" } });
    expect(names(await list(c, { view: "saved" }))).toEqual(["Linden Dental Studio"]);
    const accounts = await c.as.query(api.prospectorAccounts.accounts, { companyId: c.companyId });
    expect(accounts.started && accounts.rows.map((one) => one.id)).toEqual([first.organizationId]);
    expect(await c.as.query(api.prospectorDiscover.record, { companyId: c.companyId, id: row.id })).toEqual({ type: "account", organizationId: first.organizationId });
    expect(await ledger(t, c.companyId)).toMatchObject({ receipts: 0, executions: 0, messages: 0, runs: 0 });
  });

  it("takes a save back while nothing happened since, and after that takes off only the mark", async () => {
    const c = await cleaner(t);
    await load(t, places([record({ name: "Linden Dental Studio" })]));
    const key = (await list(c)).rows[0]!.id;
    const save = () => c.as.mutation(api.prospectorDiscover.save, { companyId: c.companyId, placeId: placeId(key) });
    const off = (organizationId: Id<"prospectorOrganizations">) => c.as.mutation(api.prospectorDiscover.setSaved, { companyId: c.companyId, organizationId, saved: false });
    expect(await off((await save()).organizationId)).toEqual({ kept: false });
    expect((await list(c)).rows[0]).toMatchObject({ id: key, saved: false, account: null });
    const { organizationId } = await save();
    await c.as.mutation(api.prospectorTouches.record, { companyId: c.companyId, organizationId, kind: "call", outcome: "no_answer" } as never);
    expect(await off(organizationId)).toEqual({ kept: true });
    expect(names(await list(c, { view: "saved" }))).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("prospectorTouches").collect())).toHaveLength(1);
    expect((await list(c)).rows[0]).toMatchObject({ id: organizationId, saved: false });
  });

  it("never saves a customer, a business on the do-not-contact list, or one outside the area", async () => {
    const c = await cleaner(t);
    await load(t, places([record({ name: "Happy Client Dental" }), record({ name: "Leave Us Alone Gym", kind: "gym" }), record({ name: "Far Dental", lat: 31.5, zip: "76701" })]));
    await c.as.mutation(api.customers.create, { companyId: c.companyId, name: "Happy Client Dental", kind: "commercial" } as never);
    await t.run((ctx) => ctx.db.insert("prospectorExclusions", { companyId: c.companyId, kind: "name", value: nameKeyOf("Leave Us Alone Gym"), reason: "Asked us.", addedBy: { kind: "reply" }, createdAt: NOW }));
    const ids = await t.run(async (ctx) => Object.fromEntries((await ctx.db.query("directoryPlaces").collect()).map((row) => [row.name, row._id])));
    const save = (name: string) => refusal(c.as.mutation(api.prospectorDiscover.save, { companyId: c.companyId, placeId: ids[name]! }));
    expect(await save("Happy Client Dental")).toBe("Already one of your customers.");
    expect(await save("Leave Us Alone Gym")).toBe("On your do-not-contact list.");
    expect(await save("Far Dental")).toMatch(/outside your service area/);
    expect(await c.as.query(api.prospectorDiscover.record, { companyId: c.companyId, id: ids["Happy Client Dental"]! })).toMatchObject({ type: "place", standing: { code: "customer" } });
    // A link to a place outside the area opens nothing.
    expect(await c.as.query(api.prospectorDiscover.record, { companyId: c.companyId, id: ids["Far Dental"]! })).toBeNull();
  });

  it("keeps companies apart: one's saves, lists and notes are never another's", async () => {
    const a = await cleaner(t, "owner-a", "Alpha Cleaning");
    const b = await cleaner(t, "owner-b", "Beta Cleaning");
    await load(t, places([record({ name: "Shared Street Dental" })]));
    const key = (await list(a)).rows[0]!.id;
    const { organizationId } = await a.as.mutation(api.prospectorDiscover.save, { companyId: a.companyId, placeId: placeId(key) });
    expect((await list(b)).rows[0]).toMatchObject({ id: key, saved: false, account: null });
    expect((await list(b, { view: "saved" })).rows).toEqual([]);
    expect(await b.as.query(api.prospectorDiscover.next, { companyId: b.companyId, organizationId })).toBeNull();
    expect(await refusal(b.as.mutation(api.prospectorDiscover.setSaved, { companyId: b.companyId, organizationId, saved: false }))).toMatch(/isn't in this company/);
    expect(await refusal(b.as.query(api.prospectorDiscover.businesses, { companyId: a.companyId }))).toMatch(/Not found|Not allowed/);
  });

  it("lets office staff look, and only an Owner or a manager save", async () => {
    const c = await cleaner(t);
    await load(t, places([record({ name: "Linden Dental Studio" })]));
    const office = await addMember(t, c.as, c.companyId, "office-views", "office");
    const answer = await office.query(api.prospectorDiscover.businesses, { companyId: c.companyId });
    expect(answer.rows).toHaveLength(1);
    expect(await refusal(office.mutation(api.prospectorDiscover.save, { companyId: c.companyId, placeId: placeId(answer.rows[0]!.id) }))).toBe("Not allowed.");
  });

  it("sets a business aside without losing anything, and takes it up again", async () => {
    const c = await cleaner(t);
    await load(t, places([record({ name: "Linden Dental Studio" })]));
    const { organizationId } = await c.as.mutation(api.prospectorDiscover.save, { companyId: c.companyId, placeId: placeId((await list(c)).rows[0]!.id) });
    await c.as.mutation(api.prospectorDiscover.setAside, { companyId: c.companyId, organizationId, reason: "Too small" });
    expect(await t.run((ctx) => ctx.db.get(organizationId))).toMatchObject({ stage: "set_aside", setAsideReason: "Too small", savedAt: expect.any(Number) });
    await c.as.mutation(api.prospectorDiscover.takeUp, { companyId: c.companyId, organizationId });
    expect(await t.run((ctx) => ctx.db.get(organizationId))).toMatchObject({ stage: "new" });
  });

  it("refreshes an area without emptying it, and drops what the new release no longer has", async () => {
    const c = await cleaner(t);
    const stays = record({ name: "Stays Dental", id: "aaaaaaaa-0000-4000-8000-000000000001" });
    await load(t, places([stays, record({ name: "Closes Dental", id: "aaaaaaaa-0000-4000-8000-000000000002" })]));
    const saved = await c.as.mutation(api.prospectorDiscover.save, { companyId: c.companyId, placeId: placeId((await list(c)).rows.find((row) => row.name === "Closes Dental")!.id) });
    await load(t, places([{ ...stays, names: { primary: "Stays Dental Studio" } }]), "2027-01-20.0");
    expect(await t.run(async (ctx) => (await ctx.db.query("directoryPlaces").collect()).map((row) => [row.name, row.release]))).toEqual([["Stays Dental Studio", "2027-01-20.0"]]);
    // What a company saved is its own record: it stays when the directory lets go of it.
    expect(names(await list(c)).sort()).toEqual(["Closes Dental", "Stays Dental Studio"]);
    expect((await list(c, { view: "saved" })).rows[0]!.account!.id).toBe(saved.organizationId);
  });

  it("tells the loader only which squares are wanted, and only for companies it is on for", async () => {
    const a = await cleaner(t, "owner-a", "Alpha Cleaning", { miles: 5 });
    await cleaner(t, "owner-b", "Beta Cleaning", { zips: ["10001"] });
    vi.stubEnv("PROSPECTOR_DIRECTORY", a.companyId);
    const { areas, cursor } = await t.query(internal.directory.wanted, { cursor: null });
    expect(cursor).toBeNull();
    expect(areas.map((area) => area.key)).toContain(loadAreaOf(HOME.lat, HOME.lng));
    expect(areas.map((area) => area.key)).not.toContain("z:10001");
    expect(Object.keys(areas[0]!).sort()).toEqual(["box", "key", "release"]);
    await load(t, places([record({ name: "One" })]));
    expect((await t.query(internal.directory.wanted, { cursor: null })).areas.find((area) => area.key === loadAreaOf(HOME.lat, HOME.lng))!.release).toBe(RELEASE);
  });
});
