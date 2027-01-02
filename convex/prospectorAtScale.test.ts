/**
 * Prospector's five views for a company that has a lot of everything (docs/prospector/08-five-views.md): nothing it saved, was sent or was charged for
 * disappears because there is more than one page of it, and nothing on the screen says "all" when it isn't.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, drainScheduled, start, type T } from "../tests/harness";
import { cleaner, load, places, record, samRow, type Cleaner } from "../tests/directoryHarness";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { noticeOf } from "./lib/directory/samGov";

const NOW = Date.UTC(2027, 2, 1, 15, 0);
const DAY = 24 * 60 * 60 * 1000;

describe("a company with a lot of everything", () => {
  let t: T;
  let c: Cleaner;
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries({ PROSPECTOR_VIEWS: "on", PROSPECTOR_DIRECTORY: "on", PROSPECTOR_BIDS: "on" })) vi.stubEnv(name, value);
    t = start();
    c = await cleaner(t, "owner-large", "Large Cleaning");
  });
  const clock = () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  };
  afterEach(async () => {
    await drainScheduled(t);
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const org = (i: number, change: Partial<Doc<"prospectorOrganizations">> = {}) => ({ companyId: c.companyId, name: `Business ${String(i).padStart(4, "0")}`, nameKey: `business ${i}`, kind: "business", address: { city: "Austin", state: "TX", postalCode: "78701", lat: 30.267, lng: -97.743 }, source: { kind: "upload", at: NOW }, stage: "new", owner: "prospector", createdAt: NOW, updatedAt: NOW - i * 1000, ...change }) as never;
  async function accounts(n: number, change: (i: number) => Partial<Doc<"prospectorOrganizations">> = () => ({})) {
    const [first] = await t.run((ctx) => ctx.db.query("prospectorSettings").collect());
    if (!first) await t.run(async (ctx) => (await import("./lib/prospector/business")).openWorkspace(ctx as never, (await ctx.db.get(c.companyId))!, NOW));
    return t.run(async (ctx) => {
      const ids: Id<"prospectorOrganizations">[] = [];
      for (let i = 0; i < n; i += 1) ids.push(await ctx.db.insert("prospectorOrganizations", org(i, change(i))));
      return ids;
    });
  }
  const discover = (args: Record<string, unknown> = {}) => c.as.query(api.prospectorDiscover.businesses, { companyId: c.companyId, ...args });
  async function every(args: Record<string, unknown>) {
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const answer: Awaited<ReturnType<typeof discover>> = await discover({ ...args, ...(cursor ? { cursor } : {}) });
      ids.push(...answer.rows.map((row) => row.id));
      cursor = answer.cursor;
    } while (cursor);
    return ids;
  }

  it("lists every business that was saved, also when hundreds were saved in one moment", async () => {
    clock();
    // One upload saves all of its rows at the same instant.
    const ids = await accounts(950, (i) => ({ savedAt: i < 700 ? NOW : NOW - i }));
    const listed = await every({ view: "saved" });
    expect(listed).toHaveLength(950);
    expect(new Set(listed)).toEqual(new Set(ids));
    // And with a filter that most of them don't fit.
    await t.run(async (ctx) => {
      for (const id of ids.slice(900)) await ctx.db.patch(id, { target: "dental" });
    });
    expect(new Set(await every({ view: "saved", segments: ["dental"] }))).toEqual(new Set(ids.slice(900)));
  });

  it("lists every business of one big upload, whose rows all share a moment", async () => {
    clock();
    const ids = await accounts(900, () => ({ updatedAt: NOW, stage: "suitable" }));
    const listed = await every({ view: "all" });
    expect(listed).toHaveLength(900);
    expect(new Set(listed)).toEqual(new Set(ids));
  });

  it("says when a name search found more than it shows, and never calls that all of them", async () => {
    await load(t, places(Array.from({ length: 140 }, (_, i) => record({ name: `Summit Dental ${i}`, lat: 30.267 + (i % 12) * 0.005, lng: -97.743 + Math.floor(i / 12) * 0.004 }))));
    clock();
    expect(await discover({ search: "summit" })).toMatchObject({ cut: true, cursor: null });
    expect(await discover({ search: "summit dental 12" })).toMatchObject({ rows: expect.arrayContaining([expect.objectContaining({ name: "Summit Dental 12" })]) });
    expect(await discover({ search: "nobody here" })).toMatchObject({ cut: false, rows: [] });
  });

  it("puts the name that was typed first and the nearer one next, whichever state it is in", async () => {
    await load(t, places([...Array.from({ length: 70 }, (_, i) => record({ name: `Civic Dental ${i}`, lat: 30.3 + (i % 10) * 0.01, lng: -97.74 - Math.floor(i / 10) * 0.01 })), record({ name: "Civic Dental Oklahoma Line", state: "OK", zip: "73001", lat: 30.268, lng: -97.744 }), record({ name: "Dental Arts of Civic Park", lat: 30.2675, lng: -97.7431 })]));
    clock();
    const names = (await discover({ search: "civic dental" })).rows.map((row) => row.name);
    expect(names[0]).toBe("Civic Dental Oklahoma Line");
    expect(names).not.toContain("Dental Arts of Civic Park");
    expect((await discover({ search: "civic dental oklahoma line" })).rows[0]!.name).toBe("Civic Dental Oklahoma Line");
    // A state full of better matches far away doesn't push out the ones here.
    await load(t, places(Array.from({ length: 300 }, (_, i) => record({ name: "Civic Dental", lat: 29.4 + (i % 20) * 0.01, lng: -98.5 - Math.floor(i / 20) * 0.01, zip: "78205", city: "San Antonio" }))));
    expect((await discover({ search: "civic dental" })).rows).toHaveLength(60);
  });

  it("filters by a kind the company made up, and shows only its own businesses of that kind", async () => {
    await load(t, places([record({ name: "Alder Dental" }), record({ name: "Birch Gym", kind: "gym" })]));
    clock();
    const [mine] = await accounts(3, (i) => (i === 0 ? { target: "custom:breweries", savedAt: NOW } : {}));
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("prospectorSettings").first())!;
      await ctx.db.patch(settings._id, { customSegments: [{ key: "breweries", label: "Breweries", keywords: ["brewery"] }] as never });
    });
    expect((await every({ segments: ["custom:breweries"] }))).toEqual([mine]);
    // With one of Selestial's kinds beside it, both.
    expect((await discover({ segments: ["custom:breweries", "dental"] })).rows.map((row) => row.name).sort()).toEqual(["Alder Dental", "Business 0000"]);
  });

  it("finds a state's businesses and bids for a company with branches far apart", async () => {
    const far = { lat: 39.084, lng: -77.153 };
    await t.run(async (ctx) => {
      const row = (await ctx.db.get(c.companyId))!;
      await ctx.db.patch(c.companyId, { businessSettings: { ...row.businessSettings!, radii: [{ id: "a", label: "Austin", lat: 30.267, lng: -97.743, miles: 50 }, ...[[33.45, -112.07], [47.6, -122.33], [41.88, -87.63]].map(([lat, lng], i) => ({ id: `m${i}`, label: `Branch ${i}`, lat: lat!, lng: lng!, miles: 50 })), { id: "z", label: "Rockville", ...far, miles: 50 }] } });
    });
    await load(t, places([record({ name: "Austin Dental" }), record({ name: "Rockville Dental", ...far, zip: "20850", state: "MD", city: "Rockville" })]));
    clock();
    expect((await discover({ search: "dental" })).rows.map((row) => row.name).sort()).toEqual(["Austin Dental", "Rockville Dental"]);
    await t.mutation(internal.directory.saveNotices, { notices: [noticeOf(samRow({ noticeId: "md1", title: "Janitorial services, Rockville Annex", responseDeadLine: "2027-04-02T14:00:00-04:00", placeOfPerformance: { city: { name: "Rockville" }, state: { code: "MD" }, zip: "20850" } }), NOW)!], at: NOW } as never);
    const found = await c.as.query(api.prospectorDiscover.opportunities, { companyId: c.companyId });
    expect(found.rows.map((row) => row.title)).toContain("Janitorial services, Rockville Annex");
  });

  it("lists and counts every account by view, however many are newer", async () => {
    clock();
    // Twelve hundred newer ones of one kind, and behind them the few that matter.
    await accounts(1200);
    const ready = await accounts(5, (i) => ({ name: `Ready ${i}`, stage: "ready", updatedAt: NOW - 90 * DAY - i }));
    const page = (args: Record<string, unknown>) => c.as.query(api.prospectorDiscover.accounts, { companyId: c.companyId, ...args });
    const only = await page({ view: "ready" });
    expect(only).toMatchObject({ started: true, more: false, counts: { ready: { n: 5, over: false }, needs_contact: { n: 400, over: true }, all: { over: true } } });
    expect((only as { rows: { id: string }[] }).rows.map((row) => row.id)).toEqual(ready);
    const first = await page({});
    expect(first).toMatchObject({ more: true });
    expect((first as { rows: unknown[] }).rows).toHaveLength(60);
    const whole = (await page({ limit: 1300 })) as { rows: { id: string }[]; more: boolean };
    expect(whole.more).toBe(false);
    expect(new Set(whole.rows.map((row) => row.id)).size).toBe(1205);
  });

  describe("replies", () => {
    async function thread(i: number, change: { at: number; read?: boolean; waiting?: boolean; outbound?: number }) {
      const [organizationId] = await accounts(1, () => ({ name: `Writer ${i}`, nameKey: `writer ${i}`, stage: "replied" }));
      await t.run(async (ctx) => {
        const contactId = await ctx.db.insert("prospectorContacts", { companyId: c.companyId, organizationId: organizationId!, name: `Person ${i}`, role: "office_manager", roleBasis: "source", central: false, email: `p${i}@writer.example`, state: "replied", source: { kind: "upload", at: NOW }, createdAt: NOW, updatedAt: NOW } as never);
        const sequenceId = await ctx.db.insert("prospectorSequences", { companyId: c.companyId, organizationId: organizationId!, contactId, state: "answering", sent: 1, replyKey: String(i).padStart(32, "0"), angle: "walkthrough_proposal", factIds: [], startedAt: change.at, updatedAt: change.at } as never);
        const base = { companyId: c.companyId, sequenceId, organizationId: organizationId!, contactId, subject: "Cleaning", step: 1 };
        await ctx.db.insert("prospectorMessages", { ...base, direction: "in", kind: "reply", body: `Words of ${i}`, state: "received", receivedAt: change.at, category: "pricing", createdAt: change.at, ...(change.read ? { readAt: change.at + 1 } : {}) } as never);
        if (change.waiting) await ctx.db.insert("prospectorMessages", { ...base, direction: "out", kind: "answer", body: "An answer", state: "awaiting_approval", createdAt: change.at + 2 } as never);
        for (let n = 0; n < (change.outbound ?? 0); n += 1) await ctx.db.insert("prospectorMessages", { ...base, direction: "out", kind: "first", body: "Hello", state: "sent", sentAt: change.at + 10 + n, createdAt: change.at + 10 + n } as never);
      });
      return organizationId!;
    }
    const list = (limit?: number) => c.as.query(api.prospectorDiscover.replies, { companyId: c.companyId, ...(limit ? { limit } : {}) }) as Promise<{ rows: { organization: string; unread: boolean; waitingForYou: boolean }[]; more: boolean }>;

    it("never loses one that waits, however old it is or however much was sent since", async () => {
      clock();
      const old = Date.UTC(2027, 0, 5);
      await thread(1, { at: old, outbound: 700 });
      await thread(2, { at: old + 1, read: true, waiting: true });
      await thread(3, { at: old + 2, read: true });
      for (let i = 10; i < 70; i += 1) await thread(i, { at: NOW - i * 1000, read: true });
      const names = (await list(50)).rows.map((row) => row.organization);
      expect(names).toHaveLength(52);
      expect(names).toEqual(expect.arrayContaining(["Writer 1", "Writer 2"]));
      expect(names).not.toContain("Writer 3");
      const more = await list(100);
      expect(more.more).toBe(false);
      expect(more.rows).toHaveLength(63);
      // The tab counts what waits, and the strip leads with it.
      expect((await c.as.query(api.prospectorDiscover.shell, { companyId: c.companyId })).counts.replies).toBe(2);
      // The older screens read what came in by itself too, so sending a lot no longer hides an answer.
      const before = (await c.as.query(api.prospectorAccounts.conversations, { companyId: c.companyId, include: "people" })) as { rows: { organization: string }[] };
      expect(before.rows).toHaveLength(60);
    });

    it("marks a long conversation read to its last word", async () => {
      clock();
      const organizationId = await thread(1, { at: NOW - DAY, outbound: 60 });
      await t.run(async (ctx) => {
        const first = (await ctx.db.query("prospectorMessages").first())!;
        const { _id, _creationTime, readAt: _read, ...rest } = first;
        void _id, _creationTime, _read;
        await ctx.db.insert("prospectorMessages", { ...rest, body: "One more thing", receivedAt: NOW - 1000, createdAt: NOW - 1000 });
      });
      expect((await list()).rows[0]).toMatchObject({ unread: true });
      await c.as.mutation(api.prospectorDiscover.markRead, { companyId: c.companyId, organizationId });
      expect((await list()).rows[0]).toMatchObject({ unread: false });
    });
  });

  it("never takes one of the company's own customers for a business to win, whichever of thousands it is", async () => {
    await load(t, places([record({ name: "Harbor Dental, LLC", site: "https://harbor-dental.example" }), record({ name: "Quay Clinic", site: "https://quay-clinic.example", lat: 30.28 }), record({ name: "Nobody's Dental", lat: 30.29 })]));
    clock();
    const { isCustomer } = await import("./lib/prospector/fit");
    await t.run(async (ctx) => {
      for (let i = 0; i < 4001; i += 1) await ctx.db.insert("customers", { companyId: c.companyId, name: `Customer ${i}`, kind: "home", status: "active", createdAt: NOW - DAY } as never);
      // The two newest, past what one read holds: one by its name, and one under another name, known by its website.
      for (const [name, email] of [["Harbor Dental", "desk@else.example"], ["The Quay Partnership", "office@quay-clinic.example"]]) {
        const customerId = await ctx.db.insert("customers", { companyId: c.companyId, name: name!, email: email!, kind: "home", status: "active", createdAt: NOW } as never);
        await (await import("./lib/clients/directory")).refreshClient(ctx as never, customerId);
      }
    });
    const open = async (name: string) => {
      const id = (await discover()).rows.find((row) => row.name.startsWith(name))!.id;
      return { id: id as Id<"directoryPlaces">, place: (await c.as.query(api.prospectorDiscover.record, { companyId: c.companyId, id })) as { standing: { code: string } | null } };
    };
    for (const name of ["Harbor", "Quay"]) {
      const { id, place } = await open(name);
      expect(place.standing, name).toMatchObject({ code: "customer" });
      await expect(c.as.mutation(api.prospectorDiscover.save, { companyId: c.companyId, placeId: id })).rejects.toThrow();
    }
    expect((await open("Nobody")).place.standing).toBeNull();
    // What sending asks once more, and no other company's customers count.
    const harbor = { name: "Harbor Dental", nameKey: "harbor dental", domain: "harbor-dental.example" };
    expect(await t.run((ctx) => isCustomer(ctx, c.companyId, harbor))).toBe(true);
    const other = await t.run((ctx) => ctx.db.insert("companies", { name: "Other", timezone: "America/Chicago", pausedAgents: [], createdAt: NOW } as never));
    expect(await t.run((ctx) => isCustomer(ctx, other, harbor))).toBe(false);
    expect(await t.run((ctx) => isCustomer(ctx, c.companyId, { name: "Harbor", nameKey: "harbor", domain: "gmail.com" }))).toBe(false);
  });

  it("tells each person only what is theirs, and offers only what the server lets them do", async () => {
    clock();
    vi.stubEnv("PROSPECTOR_WALLET", "on");
    await accounts(3, () => ({ savedAt: NOW }));
    const team = async (subject: string, change: Partial<Doc<"members">>) => {
      const as = await addMember(t, c.as, c.companyId, subject, "manager");
      await t.run(async (ctx) => {
        const row = (await ctx.db.query("members").collect()).find((one) => one.userId === subject)!;
        await ctx.db.patch(row._id, change);
      });
      return as;
    };
    const see = async (as: Cleaner["as"]) => ({ shell: await as.query(api.prospectorDiscover.shell, { companyId: c.companyId }), wallet: await as.query(api.prospectorDiscover.wallet, { companyId: c.companyId }), accounts: (await as.query(api.prospectorDiscover.accounts, { companyId: c.companyId })) as { rows: unknown[] }, campaigns: await as.query(api.prospectorDiscover.campaigns, { companyId: c.companyId }) });
    expect(await see(await team("whole", {}))).toMatchObject({ shell: { canManage: true, credits: expect.anything() }, accounts: { rows: [{}, {}, {}] }, campaigns: { canManage: true } });
    // Kept to some branches: nothing of the whole company's, its balance included, and no made-up balance in its place.
    const limited = await team("limited", { scope: { branchIds: [], propertyIds: [] } });
    expect(await see(limited)).toMatchObject({ shell: { canManage: false, credits: null }, wallet: null, accounts: { rows: [] }, campaigns: { canManage: false } });
    // Given an area that isn't day-to-day work: they may look, and aren't offered what would be refused.
    const books = await team("books", { areas: ["finance"] });
    expect(await see(books)).toMatchObject({ shell: { canManage: false, credits: expect.anything() }, accounts: { rows: [{}, {}, {}] }, campaigns: { canManage: false } });
    const [organizationId] = await t.run(async (ctx) => (await ctx.db.query("prospectorOrganizations").collect()).map((row) => row._id));
    for (const as of [limited, books]) await expect(as.mutation(api.prospectorDiscover.setSaved, { companyId: c.companyId, organizationId: organizationId!, saved: false })).rejects.toThrow();
  });

  it("pages receipts without losing one, when many were made in the same moment", async () => {
    clock();
    await t.run(async (ctx) => {
      for (let i = 0; i < 95; i += 1) await ctx.db.insert("prospectorReceipts", { companyId: c.companyId, key: `k-${i}`, task: "prospector_email_lookup", units: 1, month: "2027-03", status: "charged", reservedCredits: 2, credits: 2, at: NOW });
    });
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { rows: { id: string }[]; next: string | null } = await c.as.query(api.prospectorDiscover.receipts, { companyId: c.companyId, ...(cursor ? { cursor } : {}) });
      ids.push(...page.rows.map((row) => row.id));
      cursor = page.next;
    } while (cursor);
    expect(new Set(ids).size).toBe(95);
    expect(ids).toHaveLength(95);
  });

  it("places an uploaded list on the map, so a business outside the area is refused before any price", async () => {
    clock();
    const asked: string[] = [];
    const zips: Record<string, [number, number]> = { "78701": [30.27, -97.74], "75201": [32.79, -96.8], "78664": [30.51, -97.65] };
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      if (url.hostname === "tigerweb.geo.census.gov") {
        const zip = /'(\d{5})'/.exec(url.searchParams.get("where") ?? "")![1]!;
        asked.push(zip);
        const at = zips[zip];
        return new Response(JSON.stringify({ features: at ? [{ attributes: { INTPTLAT: `+${at[0]}`, INTPTLON: String(at[1]) } }] : [] }));
      }
      if (url.hostname === "geocoding.geo.census.gov") {
        asked.push(url.searchParams.get("address")!);
        return new Response(JSON.stringify({ result: { addressMatches: [{ matchedAddress: "x", coordinates: { x: -97.6, y: 30.6 } }] } }));
      }
      return new Response("", { status: 599 });
    });
    await t.run(async (ctx) => {
      const row = (await ctx.db.get(c.companyId))!;
      // Round Rock's ZIP code is 17.6 miles out: too near the edge of eighteen to tell without the street.
      await ctx.db.patch(c.companyId, { businessSettings: { ...row.businessSettings!, serviceAreas: [], radii: [{ id: "a", label: "Austin", lat: 30.267, lng: -97.743, miles: 18 }] } });
    });
    const rows = [["Near", "78701"], ["Near too", "78701"], ["Far", "75201"], ["Edge", "78664"], ["Nowhere", "00001"]].map(([name, postalCode]) => ({ name: name!, website: `${name!.toLowerCase().replace(" ", "-")}.example`, street: "1 Main St", city: "Austin", state: "TX", postalCode: postalCode! }));
    await c.as.mutation(api.prospectorImports.importRows, { companyId: c.companyId, key: "map", fileName: "map.csv", rows, dryRun: false });
    await drainScheduled(t);
    vi.unstubAllGlobals();
    // Each ZIP code once, and one street address: nothing else about the list leaves.
    expect(asked.sort()).toEqual(["00001", "1 Main St, Austin, TX 78664", "75201", "78664", "78701"]);
    const quote = async (name: string) => {
      const id = await t.run(async (ctx) => (await ctx.db.query("prospectorOrganizations").collect()).find((row) => row.name === name)!._id);
      return (await c.as.query(api.prospectorDiscover.next, { companyId: c.companyId, organizationId: id }))!.quote!;
    };
    vi.stubEnv("HUNTER_API_KEY", "fixture");
    vi.stubEnv("HUNTER_PLATFORM_USE", "approved");
    expect(await quote("Near")).toMatchObject({ ok: true, check: null });
    expect(await quote("Far")).toMatchObject({ ok: false, code: "blocked", reason: expect.stringContaining("beyond your 18-mile area") });
    expect(await quote("Edge")).toMatchObject({ ok: false, reason: expect.stringContaining("beyond your 18-mile area") });
    expect(await quote("Nowhere")).toMatchObject({ ok: true, check: expect.stringContaining("can’t tell") });
  });

  it("gives back every row a list left out, not the first two hundred", async () => {
    clock();
    const rows = Array.from({ length: 900 }, (_, i) => ({ name: i % 2 ? `Kept ${i}` : "", email: "" }));
    const answer = await c.as.mutation(api.prospectorImports.importRows, { companyId: c.companyId, key: "big", fileName: "big.csv", rows: rows.map((row) => ({ name: row.name, ...(row.name ? { website: `${row.name.toLowerCase().replace(" ", "-")}.example` } : {}) })), dryRun: true });
    expect(answer.skipped).toHaveLength(450);
  });
});
